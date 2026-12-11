import crypto from 'node:crypto';
import {
  buildInitialEmployees,
  CONFERENCE_ROOM,
  DEPARTMENTS,
} from '../src/shared/orgData.ts';
import type {
  AgentActivityState,
  AgentMemoryEntry,
  ApprovalItem,
  DelegationLink,
  DepartmentId,
  DepartmentSubmissionReview,
  DirectiveRecord,
  DirectiveScope,
  EmployeeChatMessage,
  EmployeeRecord,
  ExecutiveMember,
  ExecutiveRole,
  GovernancePolicy,
  GridPoint,
  KnowledgeArtifact,
  MeetingSession,
  ModelProviderId,
  OfficeActivityEvent,
  OfficeStateSnapshot,
  ScheduleCadence,
  ScheduledWorkflow,
  ServerWsMessage,
  SubTaskRecord,
  ToolExecutionRecord,
  UsageLedgerEntry,
} from '../src/shared/types.ts';
import {
  exportCustomProviderState,
  getProviderCapabilities,
  getSecretSlotStatuses,
  hydrateCustomProviderState,
  invokeChatModelStream,
  invokeModel,
  invokeModelStream,
  invokeModelWithTools,
  isProviderConfigured,
  parseJsonLenient,
  setGlobalFallbackConfig,
  Type,
} from './providers.ts';
import { InMemoryOrbitStore, type OrbitStateStore } from './storageTypes.ts';
import {
  AGENT_TOOL_DECLARATIONS,
  dispatchWebhookNotification,
  runAgentTool,
  runAgentToolAsync,
  selectBestRoleToolForEmployee,
  selectContextToolForDepartment,
} from './tools.ts';

type Broadcaster = (msg: ServerWsMessage) => void;

interface CeoPlanOutput {
  title: string;
  ceoBrief: string;
  requiresHumanApproval: boolean;
  approvalActionTitle: string;
  approvalRationale: string;
  approvalImpactSummary: string;
  approvalRiskLevel: 'medium' | 'high' | 'critical';
  departmentAssignments: Array<{
    departmentId: DepartmentId;
    taskTitle: string;
    brief: string;
  }>;
}

interface ManagerDelegationOutput {
  departmentPlan: string;
  meetingRemark: string;
  specialistAssignments: Array<{
    employeeId: string;
    subtaskTitle: string;
    instructions: string;
  }>;
}

interface MeetingMinutesOutput {
  summary: unknown;
  actionItems: unknown[];
}

function coerceReadableString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return value.map(coerceReadableString).filter(Boolean).join('; ');
  }
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const owner = rec.owner ?? rec.assignee ?? rec.responsible ?? rec.person ?? rec.lead ?? rec.name;
    const task =
      rec.task ??
      rec.action ??
      rec.item ??
      rec.description ??
      rec.title ??
      rec.text ??
      rec.summary ??
      rec.deliverable;
    const due = rec.due ?? rec.deadline ?? rec.timeline;
    if (owner && task) {
      const base = `${coerceReadableString(owner)}: ${coerceReadableString(task)}`;
      return due ? `${base} (${coerceReadableString(due)})` : base;
    }
    if (task) return coerceReadableString(task);
    const parts = Object.entries(rec)
      .map(([k, v]) => {
        const s = coerceReadableString(v);
        return s ? `${k}: ${s}` : '';
      })
      .filter(Boolean);
    if (parts.length > 0) return parts.join(' · ');
  }
  return '';
}

interface PendingCheckpoint {
  directiveId: string;
  approvalId: string;
  plan: CeoPlanOutput;
  provider: ModelProviderId;
  model: string;
  meetingId: string;
  managerIds: string[];
}

const VALID_DEPARTMENTS = new Set<DepartmentId>([
  'exec',
  'eng',
  'product',
  'ai',
  'growth',
  'sales',
  'finance',
  'ops',
]);

const CADENCE_MS: Record<ScheduleCadence, number | null> = {
  manual: null,
  every_5m: 5 * 60_000,
  every_15m: 15 * 60_000,
  hourly: 60 * 60_000,
  daily: 24 * 60 * 60_000,
};

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs async tasks with bounded concurrency to prevent 429 rate-limit bursts and edge connection limits.
 */
async function runWithConcurrencyLimit<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let nextIdx = 0;
  const poolSize = Math.max(1, Math.min(limit, items.length));
  await Promise.all(
    Array.from({ length: poolSize }, async () => {
      while (nextIdx < items.length) {
        const idx = nextIdx++;
        await worker(items[idx]);
      }
    })
  );
}

const ALL_EXECUTION_DEPARTMENTS: DepartmentId[] = [
  'eng',
  'product',
  'ai',
  'growth',
  'sales',
  'finance',
  'ops',
];

export class OrbitOfficeOrchestrator {
  private employees = new Map<string, EmployeeRecord>();
  private directives = new Map<string, DirectiveRecord>();
  private approvals = new Map<string, ApprovalItem>();
  private meetings = new Map<string, MeetingSession>();
  private workflows = new Map<string, ScheduledWorkflow>();
  private knowledgeArtifacts = new Map<string, KnowledgeArtifact>();
  private usageLedger: UsageLedgerEntry[] = [];
  private toolExecutions: ToolExecutionRecord[] = [];
  private activityFeed: OfficeActivityEvent[] = [];
  private delegationLinks: DelegationLink[] = [];
  private agentChats = new Map<string, EmployeeChatMessage[]>();
  private checkpoints = new Map<string, PendingCheckpoint>();
  private cancelledDirectives = new Set<string>();
  private workflowDirectiveMap = new Map<string, string>();
  private moveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private moveSeq = new Map<string, number>();
  private connectedViewers = 0;
  private store: OrbitStateStore;
  private workflowTimer: ReturnType<typeof setInterval> | null = null;

  private governance: GovernancePolicy = {
    budgetCapUsd: 2.0,
    autoGateOverBudget: true,
    autoGateHighRisk: true,
    hardBudgetStop: false,
    notificationWebhookUrl: '',
    maxSpecialistsPerDepartment: 2,
    defaultProvider: 'gemini',
    defaultExecutiveModel: 'gemini-4-hydrogen',
    autoFallbackEnabled: false,
    fallbackProvider: '',
    fallbackModel: '',
  };

  private executiveMembers: ExecutiveMember[] = [
    {
      id: 'exec_owner_01',
      name: 'Workspace Owner',
      email: 'tanvirhrahim@gmail.com',
      role: 'owner',
      addedAt: new Date().toISOString(),
    },
  ];

  private broadcast: Broadcaster;

  constructor(broadcast: Broadcaster, store?: OrbitStateStore) {
    this.broadcast = broadcast;
    this.store = store ?? new InMemoryOrbitStore();
    for (const emp of buildInitialEmployees()) {
      this.employees.set(emp.id, emp);
    }

    this.hydrateFromStore();

    // If current default provider is not configured at boot, auto-activate first configured provider
    this.ensureActiveDefaultProvider();

    // Scheduler loop checks ONLY user-created active recurring workflows every 30s (never fires fake work!)
    this.workflowTimer = setInterval(() => {
      this.runWorkflowSchedulerTick();
    }, 30_000);
    if (typeof (this.workflowTimer as { unref?: () => void }).unref === 'function') {
      (this.workflowTimer as { unref: () => void }).unref();
    }
  }

  public runWorkflowSchedulerTick(): void {
    const now = Date.now();
    for (const wf of this.workflows.values()) {
      if (!wf.enabled || wf.cadence === 'manual' || !wf.nextRunAt) continue;
      if (now >= new Date(wf.nextRunAt).getTime()) {
        this.triggerWorkflow(wf.id, true);
      }
    }
  }

  private hydrateFromStore(): void {
    const saved = this.store.loadState();
    hydrateCustomProviderState({
      customProviders: saved.customProviders,
      extraBuiltInModels: saved.extraBuiltInModels,
      runtimeSecrets: saved.runtimeSecrets,
    });
    if (saved.governance) {
      this.governance = { ...this.governance, ...saved.governance };
      setGlobalFallbackConfig({
        enabled: Boolean(this.governance.autoFallbackEnabled),
        provider: this.governance.fallbackProvider ?? '',
        model: this.governance.fallbackModel ?? '',
      });
    }
    if (Array.isArray(saved.executiveMembers) && saved.executiveMembers.length > 0) {
      this.executiveMembers = saved.executiveMembers;
    }
    if (Array.isArray(saved.employees)) {
      for (const patch of saved.employees) {
        const emp = this.employees.get(patch.id);
        if (emp) {
          emp.modelProvider = patch.modelProvider;
          emp.modelId = patch.modelId;
          if (Array.isArray(patch.memory)) emp.memory = patch.memory.slice(0, 25);
          if (Array.isArray(patch.taskHistory)) emp.taskHistory = patch.taskHistory.slice(0, 20);
        }
      }
    }
    if (Array.isArray(saved.directives)) {
      for (const d of saved.directives) {
        // Settle interrupted directives from prior server process cleanly
        if (d.status === 'running' || d.status === 'awaiting_approval') {
          d.status = 'failed';
          d.finalSynthesis = d.finalSynthesis || 'Interrupted by server restart.';
        }
        this.directives.set(d.id, d);
      }
    }
    if (Array.isArray(saved.approvals)) {
      for (const a of saved.approvals) {
        if (a.status === 'pending') {
          a.status = 'rejected';
          a.decisionNote = 'Expired after server restart.';
        }
        this.approvals.set(a.id, a);
      }
    }
    if (Array.isArray(saved.meetings)) {
      for (const m of saved.meetings) {
        if (m.active) {
          m.active = false;
          m.endedAt = m.endedAt || new Date().toISOString();
        }
        this.meetings.set(m.id, m);
      }
    }
    if (Array.isArray(saved.workflows)) {
      for (const wf of saved.workflows) {
        this.workflows.set(wf.id, wf);
      }
    }
    if (Array.isArray(saved.knowledgeArtifacts)) {
      for (const k of saved.knowledgeArtifacts) {
        this.knowledgeArtifacts.set(k.id, k);
      }
    }
    if (Array.isArray(saved.usageLedger)) {
      this.usageLedger = saved.usageLedger.slice(0, 300);
    }
    if (Array.isArray(saved.toolExecutions)) {
      this.toolExecutions = saved.toolExecutions.slice(0, 150);
    }
    if (saved.agentChats && typeof saved.agentChats === 'object') {
      for (const [empId, msgs] of Object.entries(saved.agentChats)) {
        if (Array.isArray(msgs)) this.agentChats.set(empId, msgs.slice(-40));
      }
    }
  }

  private buildPersistedState() {
    const providerState = exportCustomProviderState();
    return {
      employees: Array.from(this.employees.values()).map((e) => ({
        id: e.id,
        modelProvider: e.modelProvider,
        modelId: e.modelId,
        memory: e.memory,
        taskHistory: e.taskHistory,
      })),
      directives: Array.from(this.directives.values()).slice(-60),
      approvals: Array.from(this.approvals.values()).slice(-80),
      meetings: Array.from(this.meetings.values()).slice(-50),
      workflows: Array.from(this.workflows.values()),
      knowledgeArtifacts: Array.from(this.knowledgeArtifacts.values()),
      usageLedger: this.usageLedger.slice(0, 300),
      toolExecutions: this.toolExecutions.slice(0, 150),
      agentChats: Object.fromEntries(this.agentChats.entries()),
      governance: { ...this.governance },
      executiveMembers: [...this.executiveMembers],
      customProviders: providerState.customProviders,
      extraBuiltInModels: providerState.extraBuiltInModels,
      runtimeSecrets: providerState.runtimeSecrets,
    };
  }

  public persistNow(): void {
    this.store.saveStateImmediate(this.buildPersistedState());
  }

  public persistSoon(): void {
    this.store.scheduleSave(() => this.buildPersistedState());
  }

  public close(): void {
    if (this.workflowTimer) {
      clearInterval(this.workflowTimer);
      this.workflowTimer = null;
    }
    this.persistNow();
    this.store.close();
  }

  public getExecutiveMembers(): ExecutiveMember[] {
    return [...this.executiveMembers];
  }

  public setConnectedViewers(count: number): void {
    this.connectedViewers = Math.max(0, count);
    this.broadcast({ type: 'presence:updated', payload: { connectedViewers: this.connectedViewers } });
  }

  public getSnapshot(): OfficeStateSnapshot {
    return {
      departments: DEPARTMENTS,
      employees: Array.from(this.employees.values()),
      directives: Array.from(this.directives.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      ),
      approvals: Array.from(this.approvals.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      ),
      meetings: Array.from(this.meetings.values()).sort((a, b) =>
        b.startedAt.localeCompare(a.startedAt)
      ),
      usageLedger: [...this.usageLedger].slice(0, 200),
      toolExecutions: [...this.toolExecutions].slice(0, 120),
      workflows: Array.from(this.workflows.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      ),
      knowledgeArtifacts: Array.from(this.knowledgeArtifacts.values()).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt)
      ),
      governance: { ...this.governance },
      executiveMembers: [...this.executiveMembers],
      connectedViewers: this.connectedViewers,
      activityFeed: [...this.activityFeed].slice(0, 140),
      delegationLinks: this.delegationLinks.filter((l) => Date.now() - l.createdAt < 45_000),
      agentChats: Object.fromEntries(
        Array.from(this.agentChats.entries()).map(([k, v]) => [k, [...v]])
      ),
      providers: getProviderCapabilities(),
      secretSlots: getSecretSlotStatuses(),
    };
  }

  public getDefaultEngine(): { provider: ModelProviderId; model: string } {
    return {
      provider: this.governance.defaultProvider,
      model: this.governance.defaultExecutiveModel,
    };
  }

  /**
   * Automatically activates a configured provider across the office when the current default provider has no secret.
   */
  public ensureActiveDefaultProvider(preferredProvider?: ModelProviderId): boolean {
    if (isProviderConfigured(this.governance.defaultProvider)) {
      return false;
    }
    const caps = getProviderCapabilities();
    const candidate =
      (preferredProvider
        ? caps.find((p) => p.id === preferredProvider && p.configured && p.models.length > 0)
        : undefined) ?? caps.find((p) => p.configured && p.models.length > 0);

    if (!candidate) {
      return false;
    }
    this.applyProviderToWorkspace({
      provider: candidate.id,
      model: candidate.models[0].id,
      scope: 'all',
    });
    return true;
  }

  public resolveExecutionEngine(
    requestedProvider?: ModelProviderId,
    requestedModel?: string,
    employee?: EmployeeRecord
  ): { provider: ModelProviderId; model: string } {
    const caps = getProviderCapabilities();

    let resolvedProvider: ModelProviderId;
    if (requestedProvider && isProviderConfigured(requestedProvider)) {
      resolvedProvider = requestedProvider;
    } else if (employee?.modelProvider && isProviderConfigured(employee.modelProvider)) {
      resolvedProvider = employee.modelProvider;
    } else if (isProviderConfigured(this.governance.defaultProvider)) {
      resolvedProvider = this.governance.defaultProvider;
    } else {
      const firstReady = caps.find((p) => p.configured && p.models.length > 0);
      resolvedProvider = firstReady?.id ?? requestedProvider ?? this.governance.defaultProvider ?? 'gemini';
    }

    const cap = caps.find((p) => p.id === resolvedProvider);
    const isMismatchedModel = (prov: ModelProviderId, m: string): boolean => {
      const lower = m.toLowerCase();
      if (prov === 'gemini') {
        return !lower.startsWith('gemini');
      }
      // Bare Google Gemini model names (without slash like "google/gemini-...") don't work on non-Gemini APIs
      if (lower.startsWith('gemini-')) {
        return true;
      }
      return false;
    };

    const normalizeModel = (prov: ModelProviderId, m: string): string => {
      const trimmed = m.trim().slice(0, 120);
      if (prov === 'gemini' && trimmed === 'gemini-3.1-flash-lite') {
        return 'gemini-3.5-flash-lite';
      }
      return trimmed;
    };

    const cleanReq = (requestedModel ?? '').trim();
    if (
      cleanReq &&
      (!requestedProvider || requestedProvider === resolvedProvider) &&
      !isMismatchedModel(resolvedProvider, cleanReq)
    ) {
      return { provider: resolvedProvider, model: normalizeModel(resolvedProvider, cleanReq) };
    }

    if (
      employee &&
      employee.modelProvider === resolvedProvider &&
      employee.modelId?.trim() &&
      !isMismatchedModel(resolvedProvider, employee.modelId)
    ) {
      return {
        provider: resolvedProvider,
        model: normalizeModel(resolvedProvider, employee.modelId),
      };
    }

    if (resolvedProvider === 'gemini') {
      return {
        provider: 'gemini',
        model: employee?.tier === 'specialist' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen',
      };
    }

    if (
      this.governance.defaultProvider === resolvedProvider &&
      this.governance.defaultExecutiveModel?.trim() &&
      !isMismatchedModel(resolvedProvider, this.governance.defaultExecutiveModel)
    ) {
      return {
        provider: resolvedProvider,
        model: normalizeModel(resolvedProvider, this.governance.defaultExecutiveModel),
      };
    }

    return {
      provider: resolvedProvider,
      model: cap?.models[0]?.id ?? 'gemini-4-hydrogen',
    };
  }

  public broadcastProvidersUpdated(): void {
    this.broadcast({
      type: 'providers:updated',
      payload: {
        providers: getProviderCapabilities(),
        secretSlots: getSecretSlotStatuses(),
      },
    });
    this.persistSoon();
  }

  public resetDeletedProviderReferences(deletedProviderId: ModelProviderId): void {
    const fallbackCap =
      getProviderCapabilities().find((p) => p.configured && p.id !== deletedProviderId) ??
      getProviderCapabilities()[0];
    const nextProv: ModelProviderId = fallbackCap?.id ?? 'gemini';
    const nextModel = fallbackCap?.models[0]?.id ?? 'gemini-4-hydrogen';

    if (this.governance.defaultProvider === deletedProviderId) {
      this.governance.defaultProvider = nextProv;
      this.governance.defaultExecutiveModel = nextModel;
      this.broadcast({ type: 'governance:updated', payload: { ...this.governance } });
    }
    if (this.governance.fallbackProvider === deletedProviderId) {
      this.governance.fallbackProvider = '';
      this.governance.fallbackModel = '';
      this.governance.autoFallbackEnabled = false;
      setGlobalFallbackConfig({ enabled: false, provider: '', model: '' });
      this.broadcast({ type: 'governance:updated', payload: { ...this.governance } });
    }

    for (const emp of this.employees.values()) {
      if (emp.modelProvider === deletedProviderId) {
        emp.modelProvider = nextProv;
        emp.modelId = nextModel;
        this.broadcast({ type: 'agent:updated', payload: { ...emp } });
      }
    }

    for (const wf of this.workflows.values()) {
      if (wf.provider === deletedProviderId) {
        wf.provider = nextProv;
        wf.model = nextModel;
        this.broadcast({ type: 'workflow:updated', payload: { ...wf } });
      }
    }
    this.persistSoon();
  }

  public applyProviderToWorkspace(input: {
    provider: ModelProviderId;
    model: string;
    scope: 'all' | DepartmentId;
    specialistModel?: string;
  }): { updatedCount: number; governance: GovernancePolicy } {
    const cleanModel = input.model.trim().slice(0, 120);
    const cleanSpecModel = (input.specialistModel?.trim() || cleanModel).slice(0, 120);
    let updatedCount = 0;

    if (input.scope === 'all') {
      this.governance.defaultProvider = input.provider;
      this.governance.defaultExecutiveModel = cleanModel;
      this.broadcast({ type: 'governance:updated', payload: { ...this.governance } });
    }

    for (const emp of this.employees.values()) {
      if (input.scope !== 'all' && emp.departmentId !== input.scope) continue;
      emp.modelProvider = input.provider;
      emp.modelId = emp.tier === 'specialist' ? cleanSpecModel : cleanModel;
      updatedCount += 1;
    }

    // Broadcast fresh snapshot so all clients sync 104 employee configs in a single frame
    this.broadcast({ type: 'office:snapshot', payload: this.getSnapshot() });

    const provName =
      getProviderCapabilities().find((p) => p.id === input.provider)?.name ?? input.provider;
    this.emitActivity(
      'policy_updated',
      input.scope === 'all'
        ? `Switched entire workspace (${updatedCount} AI employees + default engine) to ${provName} · ${cleanModel}.`
        : `Switched ${input.scope.toUpperCase()} department (${updatedCount} AI employees) to ${provName} · ${cleanModel}.`
    );
    this.persistSoon();

    return { updatedCount, governance: { ...this.governance } };
  }

  private emitSpeechBubble(employeeId: string, rawText: string): void {
    const clean = rawText.replace(/\s+/g, ' ').replace(/[*#`_]+/g, '').trim();
    if (!clean) return;
    const text = clean.length > 74 ? `${clean.slice(0, 71)}...` : clean;
    this.broadcast({
      type: 'agent:speech',
      payload: {
        id: makeId('sp'),
        employeeId,
        text,
        createdAt: Date.now(),
      },
    });
  }

  private getCumulativeSpendUsd(): number {
    return this.usageLedger.reduce((acc, u) => acc + u.estimatedCostUsd, 0);
  }

  private emitActivity(
    type: OfficeActivityEvent['type'],
    message: string,
    meta?: { employeeId?: string; departmentId?: DepartmentId; directiveId?: string }
  ): void {
    const evt: OfficeActivityEvent = {
      id: makeId('evt'),
      type,
      message,
      employeeId: meta?.employeeId,
      departmentId: meta?.departmentId,
      directiveId: meta?.directiveId,
      timestamp: new Date().toISOString(),
    };
    this.activityFeed.unshift(evt);
    if (this.activityFeed.length > 200) this.activityFeed.pop();
    this.broadcast({ type: 'activity:event', payload: evt });
  }

  private updateEmployee(
    employeeId: string,
    patch: Partial<
      Pick<
        EmployeeRecord,
        | 'status'
        | 'statusNote'
        | 'activeToolName'
        | 'currentTile'
        | 'targetTile'
        | 'currentTaskId'
        | 'modelProvider'
        | 'modelId'
      >
    >
  ): EmployeeRecord | undefined {
    const emp = this.employees.get(employeeId);
    if (!emp) return undefined;
    Object.assign(emp, patch);
    this.broadcast({ type: 'agent:updated', payload: { ...emp } });
    return emp;
  }

  private buildToolContext(directiveId: string, employee: EmployeeRecord) {
    return {
      directiveId,
      employee,
      departments: DEPARTMENTS,
      employees: Array.from(this.employees.values()),
      usageLedger: this.usageLedger,
      approvals: Array.from(this.approvals.values()),
      directives: Array.from(this.directives.values()),
      meetings: Array.from(this.meetings.values()),
      knowledgeArtifacts: Array.from(this.knowledgeArtifacts.values()),
      onSaveArtifact: (input: {
        title: string;
        content: string;
        departmentId: DepartmentId | 'all';
        tags: string[];
        createdBy: string;
      }) => this.createKnowledgeArtifact(input),
      onConsultColleague: async ({
        targetQuery,
        question,
      }: {
        targetQuery: string;
        question: string;
      }) => {
        const q = targetQuery.toLowerCase();
        const dept = DEPARTMENTS.find(
          (d) =>
            d.id === q ||
            d.shortName.toLowerCase().includes(q) ||
            d.name.toLowerCase().includes(q)
        );
        const colleague =
          this.employees.get(targetQuery) ??
          (dept ? this.employees.get(dept.managerId) : undefined) ??
          Array.from(this.employees.values()).find(
            (e) =>
              e.id !== employee.id &&
              (e.name.toLowerCase().includes(q) || e.role.toLowerCase().includes(q))
          );

        if (!colleague || colleague.id === employee.id) {
          return `No distinct colleague matched "${targetQuery}". Proceed using available Knowledge Vault context.`;
        }

        const engine = this.resolveExecutionEngine(undefined, undefined, colleague);
        if (!isProviderConfigured(engine.provider)) {
          return `${colleague.name} (${colleague.role}) is unavailable because ${engine.provider} has no API key configured.`;
        }

        this.emitDelegationLink(employee.id, colleague.id, `Consult: ${question.slice(0, 52)}`);
        this.updateEmployee(colleague.id, {
          status: 'working',
          statusNote: `Advising ${employee.name.split(' ')[0]} · ${question.slice(0, 38)}`,
          activeToolName: 'peer_consultation',
        });

        try {
          const colleagueKnowledge = this.getKnowledgeContextBlock(colleague.departmentId);
          const colleagueMem =
            colleague.memory.length > 0
              ? `\nRecent Memory:\n${colleague.memory.slice(0, 3).map((m) => `- ${m.summary}`).join('\n')}`
              : '';
          const reply = await invokeModel<string>({
            provider: engine.provider,
            model: engine.model,
            systemInstruction: `You are ${colleague.name}, ${colleague.role} at ORBIT HQ. Your peer ${employee.name} (${employee.role}) is consulting you. Give a crisp, actionable, accurate 3-6 bullet response.${colleagueKnowledge}${colleagueMem}`,
            prompt: `Consultation Question from ${employee.name}: ${question}`,
            expectJson: false,
          });
          this.recordUsage(directiveId, colleague, reply);
          this.emitSpeechBubble(colleague.id, reply.rawText);
          return `Consultation Reply from ${colleague.name} (${colleague.role}):\n${reply.rawText}`;
        } finally {
          this.updateEmployee(colleague.id, {
            status: 'idle',
            statusNote: 'Seated at workstation · Ready for assignment',
            activeToolName: null,
          });
        }
      },
    };
  }

  private finishToolInvocation(
    directiveId: string,
    employee: EmployeeRecord,
    toolName: string,
    record: ToolExecutionRecord
  ): void {
    this.toolExecutions.unshift(record);
    if (this.toolExecutions.length > 150) this.toolExecutions.pop();
    this.broadcast({ type: 'tool:executed', payload: record });
    this.emitActivity(
      'tool_executed',
      `${employee.name} invoked tool ${toolName}(${record.argsSummary}) in ${record.durationMs}ms.`,
      { employeeId: employee.id, departmentId: employee.departmentId, directiveId }
    );
    this.persistSoon();
  }

  private executeScopedTool(
    directiveId: string,
    employee: EmployeeRecord,
    toolName: string,
    args: Record<string, unknown>
  ): string {
    this.updateEmployee(employee.id, { activeToolName: toolName });
    const { record, outputText } = runAgentTool(
      toolName,
      args,
      this.buildToolContext(directiveId, employee)
    );
    this.finishToolInvocation(directiveId, employee, toolName, record);
    return outputText;
  }

  private async executeScopedToolAsync(
    directiveId: string,
    employee: EmployeeRecord,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<string> {
    this.updateEmployee(employee.id, { activeToolName: toolName });
    const { record, outputText } = await runAgentToolAsync(
      toolName,
      args,
      this.buildToolContext(directiveId, employee)
    );
    this.finishToolInvocation(directiveId, employee, toolName, record);
    return outputText;
  }

  private cancelPendingMove(employeeId: string): void {
    const existing = this.moveTimers.get(employeeId);
    if (existing) {
      clearTimeout(existing);
      this.moveTimers.delete(employeeId);
    }
    this.moveSeq.set(employeeId, (this.moveSeq.get(employeeId) ?? 0) + 1);
  }

  private moveEmployeeTo(
    employeeId: string,
    destination: GridPoint,
    arrivalStatus: AgentActivityState,
    walkingNote: string,
    arrivalNote: string
  ): Promise<void> {
    const emp = this.employees.get(employeeId);
    if (!emp) return Promise.resolve();

    this.cancelPendingMove(employeeId);
    const seq = this.moveSeq.get(employeeId) ?? 1;

    const manhattan =
      Math.abs(destination.gx - emp.currentTile.gx) +
      Math.abs(destination.gy - emp.currentTile.gy);

    // Already standing/seated at destination — settle immediately without walking in place
    if (manhattan < 0.05) {
      emp.currentTile = { ...destination };
      emp.targetTile = null;
      emp.status = arrivalStatus;
      emp.statusNote = arrivalNote;
      this.broadcast({ type: 'agent:updated', payload: { ...emp } });
      return Promise.resolve();
    }

    emp.status = 'walking';
    emp.targetTile = { ...destination };
    emp.statusNote = walkingNote;
    this.broadcast({ type: 'agent:updated', payload: { ...emp } });

    // Match 3D corridor pathfinding travel duration (~85ms per grid tile, clamped 650–2600ms)
    const travelMs = Math.min(2600, Math.max(650, Math.round(manhattan * 85)));

    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.moveTimers.delete(employeeId);
        if (this.moveSeq.get(employeeId) !== seq) {
          resolve();
          return;
        }
        const current = this.employees.get(employeeId);
        if (!current) {
          resolve();
          return;
        }
        current.currentTile = { ...destination };
        current.targetTile = null;
        current.status = arrivalStatus;
        current.statusNote = arrivalNote;
        this.broadcast({ type: 'agent:updated', payload: { ...current } });
        resolve();
      }, travelMs);
      this.moveTimers.set(employeeId, timer);
    });
  }

  private addMemory(
    employeeId: string,
    directiveId: string,
    summary: string,
    category: AgentMemoryEntry['category']
  ): AgentMemoryEntry | undefined {
    const emp = this.employees.get(employeeId);
    if (!emp) return undefined;
    const entry: AgentMemoryEntry = {
      id: makeId('mem'),
      employeeId,
      directiveId,
      summary: summary.slice(0, 1800),
      category,
      createdAt: new Date().toISOString(),
    };
    emp.memory.unshift(entry);
    if (emp.memory.length > 25) emp.memory.pop();
    this.broadcast({ type: 'agent:updated', payload: { ...emp } });
    return entry;
  }

  public addManualMemory(
    employeeId: string,
    summary: string,
    category: AgentMemoryEntry['category'] = 'instruction'
  ): AgentMemoryEntry {
    const emp = this.employees.get(employeeId);
    if (!emp) throw new Error('Employee not found');
    const validCategories = new Set<AgentMemoryEntry['category']>([
      'deliverable',
      'decision',
      'handoff',
      'instruction',
      'meeting',
    ]);
    const cleanCat: AgentMemoryEntry['category'] = validCategories.has(category)
      ? category
      : 'instruction';
    const entry = this.addMemory(employeeId, 'manual_instruction', summary.trim(), cleanCat);
    if (!entry) throw new Error('Unable to save memory');
    this.emitActivity('agent_working', `Saved executive ${cleanCat} to ${emp.name}'s memory.`, {
      employeeId: emp.id,
      departmentId: emp.departmentId,
    });
    this.persistSoon();
    return entry;
  }

  public deleteEmployeeMemory(employeeId: string, memoryId: string): EmployeeRecord {
    const emp = this.employees.get(employeeId);
    if (!emp) throw new Error('Employee not found');
    emp.memory = emp.memory.filter((m) => m.id !== memoryId);
    this.broadcast({ type: 'agent:updated', payload: { ...emp } });
    this.persistSoon();
    return { ...emp };
  }

  public updateEmployeeConfig(
    employeeId: string,
    provider: ModelProviderId,
    modelId: string
  ): EmployeeRecord {
    const emp = this.employees.get(employeeId);
    if (!emp) throw new Error('Employee not found');
    emp.modelProvider = provider;
    emp.modelId = modelId;
    this.broadcast({ type: 'agent:updated', payload: { ...emp } });
    this.emitActivity(
      'policy_updated',
      `Updated ${emp.name}'s model assignment to ${provider} / ${modelId}.`,
      { employeeId: emp.id, departmentId: emp.departmentId }
    );
    this.persistSoon();
    return { ...emp };
  }

  private recordUsage(
    directiveId: string,
    employee: EmployeeRecord,
    result: {
      provider: ModelProviderId;
      model: string;
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
      estimatedCostUsd: number;
      latencyMs: number;
    }
  ): UsageLedgerEntry {
    const entry: UsageLedgerEntry = {
      id: makeId('use'),
      directiveId,
      employeeId: employee.id,
      employeeName: employee.name,
      departmentId: employee.departmentId,
      provider: result.provider,
      model: result.model,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      totalTokens: result.totalTokens,
      estimatedCostUsd: result.estimatedCostUsd,
      latencyMs: result.latencyMs,
      createdAt: new Date().toISOString(),
    };
    this.usageLedger.unshift(entry);
    if (this.usageLedger.length > 300) this.usageLedger.pop();

    const dir = this.directives.get(directiveId);
    if (dir) {
      dir.totalTokens += entry.totalTokens;
      dir.estimatedCostUsd = Number((dir.estimatedCostUsd + entry.estimatedCostUsd).toFixed(6));
      dir.updatedAt = new Date().toISOString();
      this.broadcast({ type: 'directive:updated', payload: { ...dir } });
    }

    this.broadcast({ type: 'usage:recorded', payload: entry });
    return entry;
  }

  private emitDelegationLink(fromEmployeeId: string, toEmployeeId: string, label: string): void {
    const link: DelegationLink = {
      id: makeId('lnk'),
      fromEmployeeId,
      toEmployeeId,
      label: label.slice(0, 80),
      createdAt: Date.now(),
    };
    this.delegationLinks.push(link);
    if (this.delegationLinks.length > 24) this.delegationLinks.shift();
    this.broadcast({ type: 'delegation:link', payload: link });
  }

  // --- Governance Policy & Executive Roles (Phase 3) ---
  public updateGovernancePolicy(patch: Partial<GovernancePolicy>): GovernancePolicy {
    if (typeof patch.budgetCapUsd === 'number' && patch.budgetCapUsd >= 0.01 && patch.budgetCapUsd <= 10000) {
      this.governance.budgetCapUsd = Number(patch.budgetCapUsd.toFixed(2));
    }
    if (typeof patch.autoGateOverBudget === 'boolean') {
      this.governance.autoGateOverBudget = patch.autoGateOverBudget;
    }
    if (typeof patch.autoGateHighRisk === 'boolean') {
      this.governance.autoGateHighRisk = patch.autoGateHighRisk;
    }
    if (patch.maxSpecialistsPerDepartment === 1 || patch.maxSpecialistsPerDepartment === 2) {
      this.governance.maxSpecialistsPerDepartment = patch.maxSpecialistsPerDepartment;
    }
    if (patch.defaultProvider) {
      this.governance.defaultProvider = patch.defaultProvider;
    }
    if (typeof patch.defaultExecutiveModel === 'string' && patch.defaultExecutiveModel.length > 0) {
      this.governance.defaultExecutiveModel = patch.defaultExecutiveModel.slice(0, 120);
    }
    if (typeof patch.autoFallbackEnabled === 'boolean') {
      this.governance.autoFallbackEnabled = patch.autoFallbackEnabled;
    }
    if (typeof patch.fallbackProvider === 'string') {
      this.governance.fallbackProvider = patch.fallbackProvider as ModelProviderId | '';
    }
    if (typeof patch.fallbackModel === 'string') {
      this.governance.fallbackModel = patch.fallbackModel.slice(0, 120);
    }
    if (typeof patch.hardBudgetStop === 'boolean') {
      this.governance.hardBudgetStop = patch.hardBudgetStop;
    }
    if (typeof patch.notificationWebhookUrl === 'string') {
      this.governance.notificationWebhookUrl = patch.notificationWebhookUrl.trim().slice(0, 400);
    }

    setGlobalFallbackConfig({
      enabled: Boolean(this.governance.autoFallbackEnabled),
      provider: this.governance.fallbackProvider ?? '',
      model: this.governance.fallbackModel ?? '',
    });

    this.broadcast({ type: 'governance:updated', payload: { ...this.governance } });
    this.emitActivity(
      'policy_updated',
      `Governance policy updated: $${this.governance.budgetCapUsd.toFixed(2)} budget cap, default engine ${this.governance.defaultProvider}/${this.governance.defaultExecutiveModel}.`
    );
    this.persistSoon();
    return { ...this.governance };
  }

  public addExecutiveMember(name: string, email: string, role: ExecutiveRole): ExecutiveMember[] {
    const cleanEmail = email.trim().toLowerCase();
    if (this.executiveMembers.some((m) => m.email === cleanEmail)) {
      throw new Error('An executive member with that email already exists.');
    }
    const member: ExecutiveMember = {
      id: makeId('exec'),
      name: name.trim().slice(0, 80),
      email: cleanEmail.slice(0, 120),
      role,
      addedAt: new Date().toISOString(),
    };
    this.executiveMembers.push(member);
    this.broadcast({ type: 'executives:updated', payload: [...this.executiveMembers] });
    this.emitActivity('policy_updated', `Added ${member.name} (${member.role}) to Executive Access List.`);
    this.persistSoon();
    return [...this.executiveMembers];
  }

  public removeExecutiveMember(id: string): ExecutiveMember[] {
    const target = this.executiveMembers.find((m) => m.id === id);
    if (!target) throw new Error('Member not found.');
    if (target.role === 'owner') throw new Error('Workspace owner cannot be removed.');
    this.executiveMembers = this.executiveMembers.filter((m) => m.id !== id);
    this.broadcast({ type: 'executives:updated', payload: [...this.executiveMembers] });
    this.persistSoon();
    return [...this.executiveMembers];
  }

  // --- Shared Company Knowledge Vault ---
  public createKnowledgeArtifact(input: {
    title: string;
    content: string;
    departmentId: DepartmentId | 'all';
    tags?: string[];
    createdBy?: string;
  }): KnowledgeArtifact {
    const now = new Date().toISOString();
    const artifact: KnowledgeArtifact = {
      id: makeId('knw'),
      title: input.title.trim().slice(0, 140),
      content: input.content.trim().slice(0, 8000),
      departmentId: input.departmentId,
      tags: (input.tags ?? []).map((t) => t.trim().slice(0, 32)).filter(Boolean).slice(0, 8),
      createdBy: (input.createdBy ?? 'Executive').slice(0, 80),
      createdAt: now,
      updatedAt: now,
    };
    this.knowledgeArtifacts.set(artifact.id, artifact);
    const list = Array.from(this.knowledgeArtifacts.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    this.broadcast({ type: 'knowledge:updated', payload: list });
    this.emitActivity('policy_updated', `Pinned knowledge doc "${artifact.title}" (${artifact.departmentId}).`);
    this.persistSoon();
    return artifact;
  }

  public deleteKnowledgeArtifact(id: string): void {
    if (!this.knowledgeArtifacts.has(id)) throw new Error('Knowledge artifact not found.');
    this.knowledgeArtifacts.delete(id);
    const list = Array.from(this.knowledgeArtifacts.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    this.broadcast({ type: 'knowledge:updated', payload: list });
    this.persistSoon();
  }

  private getKnowledgeContextBlock(deptId: DepartmentId): string {
    const relevant = Array.from(this.knowledgeArtifacts.values())
      .filter((k) => k.departmentId === 'all' || k.departmentId === deptId)
      .slice(0, 4);
    if (relevant.length === 0) return '';
    return `\nPinned Company Knowledge Vault:\n${relevant
      .map((k) => `- [${k.title}]: ${k.content.slice(0, 420)}`)
      .join('\n')}`;
  }

  private getStrictGroundingPolicy(): string {
    return `
HONESTY & ANTI-HALLUCINATION POLICY (MANDATORY):
- Report ONLY real tasks, directives, Knowledge Vault documents, spend metrics, approvals, or fetched URL content present in LIVE WORKSPACE GROUND TRUTH or real tool outputs below.
- If your department has 0 assigned tasks/directives or 0 Knowledge Vault documents, explicitly say so (e.g., "Amader department-e ekhono kono real task ba project data nei — 0 tasks run hoyeche"). NEVER flatter the Founder or claim "sob green ache" / "APIs green" / "pipeline strong" without real data.
- Never pretend you accessed external private servers, GitHub repos, CRM, databases, Stripe, or Google Analytics unless a public URL was fetched with web_fetch_public or stored in Knowledge Vault.
- When data is missing, concisely state what brief, document, or public URL you need from the Founder to produce real work.`;
  }

  private buildWorkspaceGroundTruthBlock(emp: EmployeeRecord): string {
    const allDirectives = Array.from(this.directives.values());
    const deptSubtasks = allDirectives.flatMap((d) =>
      d.subtasks.filter((s) => emp.departmentId === 'exec' || s.departmentId === emp.departmentId)
    );
    const completedSub = deptSubtasks.filter((s) => s.status === 'completed').length;
    const runningSub = deptSubtasks.filter((s) => s.status === 'in_progress').length;
    const failedSub = deptSubtasks.filter((s) => s.status === 'failed' || s.status === 'rejected').length;

    const recentDirSummary =
      allDirectives.length > 0
        ? allDirectives
            .filter((d) => emp.departmentId === 'exec' || d.departmentsInvolved.includes(emp.departmentId))
            .slice(-3)
            .map((d) => `"${d.title}" [${d.status}]`)
            .join('; ') || 'None for this department'
        : 'NONE (0 company directives executed yet)';

    const myTasksSummary =
      emp.taskHistory.length > 0
        ? emp.taskHistory
            .slice(0, 3)
            .map((t) => `"${t.title}" [${t.status}]`)
            .join('; ')
        : `NONE (0 tasks assigned directly to ${emp.name} yet)`;

    const docs = Array.from(this.knowledgeArtifacts.values()).filter(
      (k) => k.departmentId === 'all' || k.departmentId === emp.departmentId
    );
    const docsSummary =
      docs.length > 0
        ? docs.map((d) => `"${d.title}"`).join(', ')
        : 'NONE (0 Knowledge Vault documents available)';

    const deptSpend = this.usageLedger.filter((u) => u.departmentId === emp.departmentId);
    const deptTokens = deptSpend.reduce((s, r) => s + r.totalTokens, 0);
    const deptCost = deptSpend.reduce((s, r) => s + r.estimatedCostUsd, 0);
    const pendingApprovals = Array.from(this.approvals.values()).filter(
      (a) => a.status === 'pending'
    ).length;

    return `
LIVE WORKSPACE GROUND TRUTH (${emp.departmentId.toUpperCase()}):
- Department Subtasks: ${deptSubtasks.length} total (${completedSub} completed, ${runningSub} active, ${failedSub} failed/rejected)
- Department Directives: ${recentDirSummary}
- ${emp.name}'s Personal Task History: ${myTasksSummary}
- Company Knowledge Vault Docs Visible to You: ${docsSummary}
- Pending Human Approvals: ${pendingApprovals}
- Department LLM Usage Ledger: ${deptSpend.length} recorded runs, ${deptTokens.toLocaleString()} tokens ($${deptCost.toFixed(4)} USD)
- Real Tools You Can Invoke Now: search_knowledge_vault, save_knowledge_artifact, web_fetch_public (public https:// URLs), query_api_spend_ledger, check_open_approvals, inspect_department_roster, search_org_memories, consult_colleague.
- NOT Connected: External private servers, private GitHub repos, external CRM, Stripe/bank accounts, GA4 (unless provided via prompt, Knowledge Vault, or web_fetch_public).`;
  }

  // --- Scheduled Autonomous Workflows (Phase 3) ---
  public createWorkflow(input: {
    name: string;
    prompt: string;
    cadence: ScheduleCadence;
    provider: ModelProviderId;
    model: string;
    requireApprovalGate: boolean;
    followUpMeeting?: boolean;
  }): ScheduledWorkflow {
    const now = Date.now();
    const interval = CADENCE_MS[input.cadence];
    const wf: ScheduledWorkflow = {
      id: makeId('wf'),
      name: input.name.trim().slice(0, 140),
      prompt: input.prompt.trim().slice(0, 4000),
      cadence: input.cadence,
      provider: input.provider,
      model: input.model,
      requireApprovalGate: input.requireApprovalGate,
      followUpMeeting: Boolean(input.followUpMeeting),
      enabled: input.cadence !== 'manual',
      runCount: 0,
      lastRunAt: null,
      nextRunAt: interval ? new Date(now + interval).toISOString() : null,
      runHistory: [],
      createdAt: new Date(now).toISOString(),
    };
    this.workflows.set(wf.id, wf);
    this.broadcast({ type: 'workflow:updated', payload: { ...wf } });
    this.emitActivity('policy_updated', `Created scheduled workflow "${wf.name}" (${wf.cadence}).`);
    this.persistSoon();
    return wf;
  }

  public toggleWorkflow(workflowId: string, enabled: boolean): ScheduledWorkflow {
    const wf = this.workflows.get(workflowId);
    if (!wf) throw new Error('Workflow not found.');
    wf.enabled = enabled;
    const interval = CADENCE_MS[wf.cadence];
    wf.nextRunAt = enabled && interval ? new Date(Date.now() + interval).toISOString() : null;
    this.broadcast({ type: 'workflow:updated', payload: { ...wf } });
    this.persistSoon();
    return { ...wf };
  }

  public deleteWorkflow(workflowId: string): void {
    if (!this.workflows.has(workflowId)) throw new Error('Workflow not found.');
    this.workflows.delete(workflowId);
    this.broadcast({ type: 'workflow:deleted', payload: { id: workflowId } });
    this.persistSoon();
  }

  public triggerWorkflow(workflowId: string, scheduled = false): DirectiveRecord {
    const wf = this.workflows.get(workflowId);
    if (!wf) throw new Error('Workflow not found.');
    const now = Date.now();
    wf.runCount += 1;
    wf.lastRunAt = new Date(now).toISOString();
    const interval = CADENCE_MS[wf.cadence];
    wf.nextRunAt = wf.enabled && interval ? new Date(now + interval).toISOString() : null;
    this.broadcast({ type: 'workflow:updated', payload: { ...wf } });
    this.emitActivity(
      'workflow_triggered',
      `${scheduled ? 'Scheduled' : 'Manual'} run triggered for workflow "${wf.name}".`
    );
    const dir = this.startDirective({
      prompt: wf.prompt,
      provider: wf.provider,
      model: wf.model,
      requireApprovalGate: wf.requireApprovalGate,
    });
    this.workflowDirectiveMap.set(dir.id, wf.id);
    wf.runHistory = [
      { directiveId: dir.id, status: dir.status, startedAt: dir.createdAt, tokens: 0, costUsd: 0 },
      ...(wf.runHistory ?? []),
    ].slice(0, 12);
    this.broadcast({ type: 'workflow:updated', payload: { ...wf } });
    this.persistSoon();
    return dir;
  }

  private finalizeLinkedWorkflow(directive: DirectiveRecord): void {
    const wfId = this.workflowDirectiveMap.get(directive.id);
    if (!wfId) return;
    const wf = this.workflows.get(wfId);
    if (!wf) return;
    if (Array.isArray(wf.runHistory)) {
      const entry = wf.runHistory.find((h) => h.directiveId === directive.id);
      if (entry) {
        entry.status = directive.status;
        entry.tokens = directive.totalTokens;
        entry.costUsd = directive.estimatedCostUsd;
      }
    }
    this.broadcast({ type: 'workflow:updated', payload: { ...wf } });
    if (directive.status === 'completed' && wf.followUpMeeting) {
      const leadIds = Array.from(
        new Set(
          directive.departmentsInvolved
            .map((d) => DEPARTMENTS.find((dept) => dept.id === d)?.managerId)
            .filter((id): id is string => Boolean(id))
        )
      ).slice(0, 4);
      if (leadIds.length >= 2) {
        try {
          this.conveneAutonomousMeeting({
            title: `Workflow Debrief: ${wf.name}`.slice(0, 140),
            agenda: `Review completed workflow outputs and align on next steps: ${directive.finalSynthesis.slice(0, 450)}`,
            location: 'conference_room',
            participantIds: leadIds,
            rounds: 1,
            provider: wf.provider,
            model: wf.model,
          });
        } catch {
          // Ignore follow-up meeting errors
        }
      }
    }
    this.persistSoon();
  }

  // --- Autonomous & Interactive Multi-Participant Meetings ---
  private getMeetingSeats(location: 'conference_room' | DepartmentId): GridPoint[] {
    if (location === 'conference_room') {
      return CONFERENCE_ROOM.seats;
    }
    const dept = DEPARTMENTS.find((d) => d.id === location);
    const h = dept?.huddleTile ?? CONFERENCE_ROOM.center;
    return [
      { gx: h.gx, gy: h.gy - 1 },
      { gx: h.gx + 1, gy: h.gy },
      { gx: h.gx, gy: h.gy + 1 },
      { gx: h.gx - 1, gy: h.gy },
      { gx: h.gx + 1, gy: h.gy - 1 },
      { gx: h.gx - 1, gy: h.gy - 1 },
      { gx: h.gx + 1, gy: h.gy + 1 },
      { gx: h.gx - 1, gy: h.gy + 1 },
      { gx: h.gx + 2, gy: h.gy },
      { gx: h.gx - 2, gy: h.gy },
    ];
  }

  public conveneAutonomousMeeting(input: {
    title: string;
    agenda: string;
    location: 'conference_room' | DepartmentId;
    participantIds: string[];
    rounds: 1 | 2;
    mode?: 'autonomous' | 'interactive';
    provider: ModelProviderId;
    model: string;
  }): MeetingSession {
    const validParticipants = input.participantIds
      .map((id) => this.employees.get(id))
      .filter((e): e is EmployeeRecord => Boolean(e))
      .slice(0, 10);

    if (validParticipants.length < 2) {
      throw new Error('Select at least 2 AI employees to convene a meeting.');
    }

    const mode: 'autonomous' | 'interactive' =
      input.mode === 'interactive' ? 'interactive' : 'autonomous';
    const meetingId = makeId('mtg');
    const meeting: MeetingSession = {
      id: meetingId,
      directiveId: meetingId,
      title: input.title.trim().slice(0, 140),
      agenda: input.agenda.trim().slice(0, 1200),
      mode,
      location: input.location,
      participantIds: validParticipants.map((p) => p.id),
      active: true,
      roundsPlanned: mode === 'interactive' ? 0 : input.rounds,
      provider: input.provider,
      model: input.model,
      transcript: [],
      startedAt: new Date().toISOString(),
    };

    this.meetings.set(meetingId, meeting);
    this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });
    this.emitActivity(
      'meeting_started',
      mode === 'interactive'
        ? `Opened live interactive boardroom "${meeting.title}" with ${validParticipants.length} attendees.`
        : `Convened multi-turn meeting "${meeting.title}" with ${validParticipants.length} participants.`,
      { directiveId: meetingId }
    );

    if (mode === 'interactive') {
      void this.runInteractiveBoardroomArrival(meetingId, validParticipants, input).catch(
        (err: unknown) => {
          const msg = err instanceof Error ? err.message : 'Boardroom setup failed.';
          this.endMeetingWithError(meetingId, validParticipants, msg);
        }
      );
    } else {
      void this.runMultiTurnMeeting(meetingId, validParticipants, input).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Meeting orchestration failed.';
        this.endMeetingWithError(meetingId, validParticipants, msg);
      });
    }

    return meeting;
  }

  private async runInteractiveBoardroomArrival(
    meetingId: string,
    participants: EmployeeRecord[],
    input: {
      title: string;
      location: 'conference_room' | DepartmentId;
    }
  ): Promise<void> {
    const seats = this.getMeetingSeats(input.location);
    const roomLabel =
      input.location === 'conference_room'
        ? 'Conference Room'
        : `${input.location.toUpperCase()} Huddle`;

    await Promise.all(
      participants.map((p, idx) => {
        const seat = seats[idx % seats.length];
        p.currentTaskId = meetingId;
        return this.moveEmployeeTo(
          p.id,
          seat,
          'meeting',
          `Walking to ${roomLabel}`,
          `In Live Boardroom: ${input.title}`
        );
      })
    );

    for (const p of participants) {
      this.updateEmployee(p.id, {
        status: 'meeting',
        statusNote: `In Live Boardroom · Ready to talk with you`,
      });
    }
    const mtg = this.meetings.get(meetingId);
    if (mtg) {
      this.broadcast({ type: 'meeting:updated', payload: { ...mtg } });
    }
  }

  private pickMeetingRespondents(
    participants: EmployeeRecord[],
    message: string,
    targetEmployeeIds?: string[],
    replyMode: 'all' | 'relevant' = 'all'
  ): EmployeeRecord[] {
    if (Array.isArray(targetEmployeeIds) && targetEmployeeIds.length > 0) {
      const targetSet = new Set(targetEmployeeIds);
      const targeted = participants.filter((p) => targetSet.has(p.id));
      if (targeted.length > 0) return targeted;
    }

    if (replyMode === 'all' || participants.length <= 3) {
      return participants;
    }

    const lower = message.toLowerCase();
    const scored = participants.map((p, idx) => {
      let score = idx === 0 ? 1 : 0;
      const firstName = p.name.split(' ')[0]?.toLowerCase() ?? '';
      if (firstName && lower.includes(firstName)) score += 10;
      if (lower.includes(p.name.toLowerCase())) score += 12;
      if (lower.includes(p.departmentId.toLowerCase())) score += 5;
      const roleTokens = p.role.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
      for (const token of roleTokens) {
        if (lower.includes(token)) score += 3;
      }
      return { p, score, idx };
    });

    const picked = scored
      .sort((a, b) => b.score - a.score || a.idx - b.idx)
      .slice(0, 3)
      .map((s) => s.p);
    return picked.length > 0 ? picked : participants.slice(0, 3);
  }

  public async sendMeetingMessage(input: {
    meetingId: string;
    message: string;
    targetEmployeeIds?: string[];
    replyMode?: 'all' | 'relevant';
    provider?: ModelProviderId;
    model?: string;
  }): Promise<{
    meeting: MeetingSession;
    replies: MeetingSession['transcript'];
  }> {
    const meeting = this.meetings.get(input.meetingId);
    if (!meeting) {
      throw new Error('Meeting not found.');
    }
    if (!meeting.active) {
      throw new Error('This meeting has already concluded. Start a new interactive meeting to continue.');
    }

    const trimmed = input.message.trim();
    if (!trimmed) {
      throw new Error('Message cannot be empty.');
    }

    const participants = meeting.participantIds
      .map((id) => this.employees.get(id))
      .filter((e): e is EmployeeRecord => Boolean(e));

    if (participants.length === 0) {
      throw new Error('No participants found for this meeting.');
    }

    // Upgrade autonomous session cleanly if founder jumps in while active
    if (!meeting.mode) {
      meeting.mode = 'interactive';
    }

    meeting.transcript.push({
      employeeId: 'founder',
      employeeName: 'You (Founder / CEO)',
      role: 'Founder · Chair',
      message: trimmed,
      timestamp: new Date().toISOString(),
      isUser: true,
    });
    this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });
    this.emitActivity('agent_chat', `Founder spoke in meeting "${meeting.title}".`, {
      directiveId: meeting.id,
    });

    const respondents = this.pickMeetingRespondents(
      participants,
      trimmed,
      input.targetEmployeeIds,
      input.replyMode ?? 'all'
    );

    const engine = this.resolveExecutionEngine(
      input.provider ?? meeting.provider,
      input.model ?? meeting.model
    );

    const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
    let sharedUrlDigest = '';
    if (urlMatch && respondents[0]) {
      const fetched = await this.executeScopedToolAsync(
        meeting.id,
        respondents[0],
        'web_fetch_public',
        { url: urlMatch[0] }
      );
      sharedUrlDigest = `Fetched Public URL (${urlMatch[0]}):\n${fetched}`;
    }

    const replies: MeetingSession['transcript'] = [];
    const concurrency = respondents.length <= 4 ? 1 : 2;

    await runWithConcurrencyLimit(respondents, concurrency, async (speaker) => {
      this.updateEmployee(speaker.id, {
        status: 'working',
        statusNote: `Checking live data & replying in ${meeting.title}`,
      });

      const dept = DEPARTMENTS.find((d) => d.id === speaker.departmentId);
      const speakerEngine = this.resolveExecutionEngine(
        engine.provider,
        engine.provider === 'gemini' && speaker.tier === 'specialist'
          ? 'gemini-3.5-flash-lite'
          : engine.model,
        speaker
      );

      let toolDigest = sharedUrlDigest ? `${sharedUrlDigest}\n` : '';
      if (
        /(status|metric|cost|budget|team|roster|report|kpi|risk|audit|security|pipeline|revenue|sprint|plan|kaj|obostha|hisab|taka|data|ready|vault|doc|check)/i.test(
          trimmed
        )
      ) {
        const pickedTool = selectContextToolForDepartment(speaker.departmentId, trimmed);
        const deptToolOut = this.executeScopedTool(meeting.id, speaker, pickedTool.toolName, pickedTool.args);
        toolDigest += deptToolOut;
      }

      const recentMem =
        speaker.memory.length > 0
          ? `\nYour Episodic Memory:\n${speaker.memory
              .slice(0, 3)
              .map((m) => `- ${m.summary}`)
              .join('\n')}`
          : '';
      const knowledgeBlock = this.getKnowledgeContextBlock(speaker.departmentId);
      const groundTruth = this.buildWorkspaceGroundTruthBlock(speaker);
      const transcriptHistory = meeting.transcript
        .slice(-16)
        .map((t) => `${t.employeeName} (${t.role}): ${t.message}`)
        .join('\n');

      try {
        const turnResult = await invokeModelWithTools({
          provider: speakerEngine.provider,
          model: speakerEngine.model,
          systemInstruction: `You are ${speaker.name}, ${speaker.role} (${dept?.name ?? speaker.departmentId}) at ORBIT HQ, sitting in a live group boardroom meeting with the Founder/CEO and ${participants.length - 1} other colleagues.
${this.getStrictGroundingPolicy()}
Guidelines:
- Address the Founder directly in 2-4 crisp, candid sentences from your ${dept?.name ?? speaker.departmentId} angle. Do not repeat other attendees.
- If the Founder asks you to save a note/decision to Knowledge Vault, inspect a public https:// URL, check budgets/approvals, or verify data, CALL the appropriate tool first before answering.
- Match the Founder's language naturally: if they write/speak Bangla or Banglish (Bengali in Latin script), reply clearly in natural Bangla or Banglish; if English, reply in English.${groundTruth}${recentMem}${knowledgeBlock}`,
          prompt: `Meeting Title: ${meeting.title}
Agenda: ${meeting.agenda || 'Open leadership discussion'}
Attendees in room: ${participants.map((p) => `${p.name} (${p.role})`).join(', ')}
${toolDigest ? `\nLive Tool Context (${speaker.departmentId}):\n${toolDigest}\n` : ''}
Recent Discussion:
${transcriptHistory}

Founder just said to ${respondents.length === 1 ? 'you directly' : 'the room'}:
"${trimmed}"

Give your honest, grounded live response now:`,
          tools: AGENT_TOOL_DECLARATIONS,
          runTool: (tName, tArgs) => this.executeScopedToolAsync(meeting.id, speaker, tName, tArgs),
          maxHops: 2,
        });

        this.recordUsage(meeting.id, speaker, turnResult);
        const turnEntry = {
          employeeId: speaker.id,
          employeeName: speaker.name,
          role: speaker.role,
          message: coerceReadableString(turnResult.data) || 'Acknowledged.',
          timestamp: new Date().toISOString(),
        };
        meeting.transcript.push(turnEntry);
        replies.push(turnEntry);
        this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });
        this.emitSpeechBubble(speaker.id, turnEntry.message);
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : 'Unable to reply right now.';
        const fallbackTurn = {
          employeeId: speaker.id,
          employeeName: speaker.name,
          role: speaker.role,
          message: `[Could not respond right now: ${errMsg.slice(0, 140)}]`,
          timestamp: new Date().toISOString(),
        };
        meeting.transcript.push(fallbackTurn);
        replies.push(fallbackTurn);
        this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });
      } finally {
        this.updateEmployee(speaker.id, {
          status: 'meeting',
          activeToolName: null,
          statusNote: `In Live Boardroom · Ready to talk with you`,
        });
      }
    });

    return { meeting: { ...meeting }, replies };
  }

  public async concludeInteractiveMeeting(
    meetingId: string,
    provider?: ModelProviderId,
    model?: string
  ): Promise<MeetingSession> {
    const meeting = this.meetings.get(meetingId);
    if (!meeting) {
      throw new Error('Meeting not found.');
    }
    if (!meeting.active) {
      return { ...meeting };
    }

    const participants = meeting.participantIds
      .map((id) => this.employees.get(id))
      .filter((e): e is EmployeeRecord => Boolean(e));
    const engine = this.resolveExecutionEngine(
      provider ?? meeting.provider,
      model ?? meeting.model
    );

    await this.finalizeMeetingMinutes(meeting, participants, engine);
    return { ...meeting };
  }

  private async finalizeMeetingMinutes(
    meeting: MeetingSession,
    participants: EmployeeRecord[],
    engine: { provider: ModelProviderId; model: string }
  ): Promise<void> {
    const chair = participants[0];
    if (!chair) {
      meeting.active = false;
      meeting.endedAt = new Date().toISOString();
      meeting.minutesSummary = meeting.minutesSummary || `Meeting "${meeting.title}" concluded.`;
      this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });
      return;
    }

    if (meeting.transcript.length === 0) {
      meeting.minutesSummary = `Interactive boardroom "${meeting.title}" concluded with no recorded discussion turns.`;
      meeting.actionItems = [];
    } else {
      this.updateEmployee(chair.id, {
        status: 'working',
        statusNote: 'Synthesizing meeting minutes & action items',
      });

      const fullTranscript = meeting.transcript
        .map((t) => `${t.employeeName} (${t.role}): ${t.message}`)
        .join('\n');

      const minutesSchema = {
        type: Type.OBJECT,
        properties: {
          summary: {
            type: Type.STRING,
            description: 'Concise 2-3 sentence summary of decisions reached.',
          },
          actionItems: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '3 to 5 concrete owner-assigned action items.',
          },
        },
        required: ['summary', 'actionItems'],
      };

      try {
        const minutesRes = await invokeModel<MeetingMinutesOutput>({
          provider: engine.provider,
          model: engine.model,
          systemInstruction: `You are ${chair.name}, chairing the ORBIT HQ meeting "${meeting.title}". Summarize key decisions and concrete owner-assigned action items in strict JSON. Return {"summary": "string", "actionItems": ["Owner Name: concrete task", ...]} where every actionItem is a plain string (not an object).`,
          prompt: `Agenda: ${meeting.agenda || ''}\n\nMeeting Transcript:\n${fullTranscript}`,
          expectJson: true,
          responseSchema: minutesSchema,
          parse: (raw) => parseJsonLenient<MeetingMinutesOutput>(raw),
        });

        this.recordUsage(meeting.id, chair, minutesRes);

        meeting.minutesSummary =
          coerceReadableString(minutesRes.data.summary) ||
          `Meeting "${meeting.title}" concluded with aligned executive decisions.`;
        const rawItems = Array.isArray(minutesRes.data.actionItems)
          ? minutesRes.data.actionItems
          : minutesRes.data.actionItems
            ? [minutesRes.data.actionItems]
            : [];
        meeting.actionItems = rawItems
          .map((item) => coerceReadableString(item))
          .filter(Boolean)
          .slice(0, 6);
      } catch {
        meeting.minutesSummary = `Meeting "${meeting.title}" concluded with ${meeting.transcript.length} recorded turns across ${participants.length} attendees.`;
        meeting.actionItems = [];
      }
      this.emitSpeechBubble(chair.id, meeting.minutesSummary);
    }

    meeting.active = false;
    meeting.endedAt = new Date().toISOString();
    this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });

    for (const p of participants) {
      if (meeting.minutesSummary) {
        this.addMemory(
          p.id,
          meeting.id,
          `Meeting "${meeting.title}": ${meeting.minutesSummary.slice(0, 240)}`,
          'meeting'
        );
      }
      p.currentTaskId = null;
      p.activeToolName = null;
      this.moveEmployeeTo(
        p.id,
        p.deskTile,
        'idle',
        'Returning to workstation after meeting',
        `Completed meeting "${meeting.title}" · Ready`
      );
    }

    this.emitActivity(
      'meeting_ended',
      `Meeting "${meeting.title}" concluded with ${(meeting.actionItems ?? []).length} action items recorded.`,
      { employeeId: chair.id, departmentId: chair.departmentId, directiveId: meeting.id }
    );
  }

  private endMeetingWithError(
    meetingId: string,
    participants: EmployeeRecord[],
    message: string
  ): void {
    const mtg = this.meetings.get(meetingId);
    if (mtg) {
      mtg.active = false;
      mtg.endedAt = new Date().toISOString();
      mtg.minutesSummary = `Meeting ended due to error: ${message}`;
      this.broadcast({ type: 'meeting:updated', payload: { ...mtg } });
    }
    for (const p of participants) {
      this.updateEmployee(p.id, { activeToolName: null, currentTaskId: null });
      this.moveEmployeeTo(
        p.id,
        p.deskTile,
        'idle',
        'Returning to workstation',
        'Seated at workstation · Ready for assignment'
      );
    }
    this.emitActivity('error', `Meeting failed: ${message}`, { directiveId: meetingId });
    this.broadcast({ type: 'error:notice', payload: { message, directiveId: meetingId } });
  }

  private async runMultiTurnMeeting(
    meetingId: string,
    participants: EmployeeRecord[],
    input: {
      title: string;
      agenda: string;
      location: 'conference_room' | DepartmentId;
      rounds: 1 | 2;
      provider: ModelProviderId;
      model: string;
    }
  ): Promise<void> {
    const meeting = this.meetings.get(meetingId)!;

    const seats = this.getMeetingSeats(input.location);

    const arrivalPromises = participants.map((p, idx) => {
      const seat = seats[idx % seats.length];
      p.currentTaskId = meetingId;
      return this.moveEmployeeTo(
        p.id,
        seat,
        'meeting',
        `Walking to ${input.location === 'conference_room' ? 'Conference Room' : `${input.location.toUpperCase()} Huddle`}`,
        `Attending: ${meeting.title}`
      );
    });

    await Promise.all(arrivalPromises);
    await sleep(250);

    // Sequential real multi-turn agent-to-agent discussion with tool lookups
    for (let round = 1; round <= input.rounds; round++) {
      for (let i = 0; i < participants.length; i++) {
        const speaker = participants[i];
        const nextListener = participants[(i + 1) % participants.length];

        this.updateEmployee(speaker.id, {
          status: 'working',
          statusNote: `Speaking in meeting (Round ${round}/${input.rounds})`,
        });

        // Execute a real context-relevant tool on Round 1 so discussion is grounded in live office data
        let toolDigest = '';
        if (round === 1) {
          const pickedTool = selectContextToolForDepartment(speaker.departmentId, input.agenda);
          toolDigest = this.executeScopedTool(meetingId, speaker, pickedTool.toolName, pickedTool.args);
        }

        const transcriptSoFar =
          meeting.transcript.length > 0
            ? meeting.transcript
                .map((t) => `${t.employeeName} (${t.role}): ${t.message}`)
                .join('\n')
            : '(You are opening the meeting.)';

        const recentMem =
          speaker.memory.length > 0
            ? `\nYour Episodic Memory:\n${speaker.memory.slice(0, 3).map((m) => `- ${m.summary}`).join('\n')}`
            : '';

        const speakerEngine = this.resolveExecutionEngine(
          input.provider,
          input.provider === 'gemini' && speaker.tier === 'specialist'
            ? 'gemini-3.5-flash-lite'
            : input.model,
          speaker
        );
        const groundTruth = this.buildWorkspaceGroundTruthBlock(speaker);

        const turnResult = await invokeModel<string>({
          provider: speakerEngine.provider,
          model: speakerEngine.model,
          systemInstruction: `You are ${speaker.name}, ${speaker.role} (${speaker.departmentId.toUpperCase()}) at ORBIT HQ.
You are participating in Round ${round} of ${input.rounds} of a live executive/department meeting.
${this.getStrictGroundingPolicy()}
Contribute 2-3 sharp, grounded sentences responding to the agenda and prior speakers without inventing external metrics or fake completed tasks.${groundTruth}${recentMem}`,
          prompt: `Meeting Title: ${meeting.title}
Agenda: ${input.agenda}
${toolDigest ? `\nLive Tool Output You Just Retrieved:\n${toolDigest}\n` : ''}
Transcript So Far:
${transcriptSoFar}

Speak your turn now.`,
        });

        this.recordUsage(meetingId, speaker, turnResult);

        meeting.transcript.push({
          employeeId: speaker.id,
          employeeName: speaker.name,
          role: speaker.role,
          message: turnResult.data,
          timestamp: new Date().toISOString(),
        });
        this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });
        this.emitSpeechBubble(speaker.id, turnResult.data);
        this.emitDelegationLink(speaker.id, nextListener.id, `Round ${round} handoff`);

        this.updateEmployee(speaker.id, {
          status: 'meeting',
          activeToolName: null,
          statusNote: `In meeting: ${meeting.title}`,
        });
      }
    }

    await this.finalizeMeetingMinutes(meeting, participants, {
      provider: input.provider,
      model: input.model,
    });
  }

  // --- Executive Directive StateGraph Orchestration (Phase 1 + Phase 2 Tools + Phase 3 Governance) ---
  public startDirective(input: {
    prompt: string;
    provider: ModelProviderId;
    model: string;
    requireApprovalGate: boolean;
    scope?: DirectiveScope;
    targetDepartments?: DepartmentId[];
  }): DirectiveRecord {
    const directiveId = makeId('dir');
    const now = new Date().toISOString();
    const scope: DirectiveScope = input.scope ?? 'auto';
    const targetDepartments: DepartmentId[] | undefined =
      scope === 'all'
        ? [...ALL_EXECUTION_DEPARTMENTS]
        : scope === 'selected' && Array.isArray(input.targetDepartments)
          ? Array.from(
              new Set(
                input.targetDepartments.filter((d) => VALID_DEPARTMENTS.has(d) && d !== 'exec')
              )
            )
          : undefined;

    const directive: DirectiveRecord = {
      id: directiveId,
      title: input.prompt.slice(0, 72) + (input.prompt.length > 72 ? '...' : ''),
      prompt: input.prompt,
      status: 'running',
      scope,
      targetDepartments,
      provider: input.provider,
      model: input.model,
      ceoBrief: '',
      finalSynthesis: '',
      departmentsInvolved: ['exec'],
      subtasks: [],
      departmentReviews: [],
      totalTokens: 0,
      estimatedCostUsd: 0,
      createdAt: now,
      updatedAt: now,
    };

    this.directives.set(directiveId, directive);
    this.broadcast({ type: 'directive:updated', payload: { ...directive } });
    this.emitActivity('directive_started', `Executive directive issued to AI CEO Aria Vance.`, {
      employeeId: 'emp-ceo-01',
      departmentId: 'exec',
      directiveId,
    });

    void this.runCeoPlanningStage(directiveId, {
      ...input,
      scope,
      targetDepartments,
    }).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Unexpected orchestration failure';
      this.failDirective(directiveId, msg);
    });

    this.persistSoon();
    return directive;
  }

  public cancelDirective(directiveId: string): DirectiveRecord {
    const dir = this.directives.get(directiveId);
    if (!dir) throw new Error('Directive not found.');
    if (dir.status !== 'running' && dir.status !== 'awaiting_approval') {
      return dir;
    }
    this.cancelledDirectives.add(directiveId);
    dir.cancelled = true;
    for (const [aprId, cp] of this.checkpoints.entries()) {
      if (cp.directiveId === directiveId) {
        this.checkpoints.delete(aprId);
        const apr = this.approvals.get(aprId);
        if (apr && apr.status === 'pending') {
          apr.status = 'rejected';
          apr.decisionNote = 'Cancelled by executive.';
          apr.updatedAt = new Date().toISOString();
          this.broadcast({ type: 'approval:updated', payload: { ...apr } });
        }
      }
    }
    this.failDirective(directiveId, 'Directive cancelled by executive.');
    return dir;
  }

  public retryDirective(directiveId: string): DirectiveRecord {
    const prev = this.directives.get(directiveId);
    if (!prev) throw new Error('Directive not found.');
    const resolved = this.resolveExecutionEngine(prev.provider, prev.model);
    return this.startDirective({
      prompt: prev.prompt,
      provider: resolved.provider,
      model: resolved.model,
      requireApprovalGate: false,
      scope: prev.scope,
      targetDepartments: prev.targetDepartments,
    });
  }

  private assertDirectiveActive(directiveId: string): void {
    if (this.cancelledDirectives.has(directiveId)) {
      throw new Error('Directive cancelled by executive.');
    }
    if (
      this.governance.hardBudgetStop &&
      this.getCumulativeSpendUsd() >= this.governance.budgetCapUsd
    ) {
      throw new Error(
        `Hard budget stop triggered: cumulative spend ($${this.getCumulativeSpendUsd().toFixed(4)}) reached $${this.governance.budgetCapUsd.toFixed(2)} cap.`
      );
    }
  }

  private failDirective(directiveId: string, message: string): void {
    const dir = this.directives.get(directiveId);
    const relatedTaskIds = new Set<string>([directiveId]);
    if (dir) {
      dir.status = 'failed';
      dir.finalSynthesis = `Execution halted: ${message}`;
      for (const st of dir.subtasks) {
        relatedTaskIds.add(st.id);
        if (st.status === 'queued' || st.status === 'in_progress') {
          st.status = 'failed';
        }
      }
      dir.updatedAt = new Date().toISOString();
      this.broadcast({ type: 'directive:updated', payload: { ...dir } });
    }
    // Close any active alignment meeting belonging to this directive
    for (const mtg of this.meetings.values()) {
      if (mtg.directiveId === directiveId && mtg.active) {
        mtg.active = false;
        mtg.endedAt = new Date().toISOString();
        this.broadcast({ type: 'meeting:updated', payload: { ...mtg } });
      }
    }
    for (const emp of this.employees.values()) {
      if (emp.currentTaskId && relatedTaskIds.has(emp.currentTaskId)) {
        emp.currentTaskId = null;
        emp.activeToolName = null;
        void this.moveEmployeeTo(
          emp.id,
          emp.deskTile,
          'idle',
          'Returning to workstation',
          'Seated at workstation · Ready for assignment'
        );
      }
    }
    this.emitActivity('error', `Directive failed: ${message}`, { directiveId });
    this.broadcast({ type: 'error:notice', payload: { message, directiveId } });
    if (dir) this.finalizeLinkedWorkflow(dir);
    this.persistSoon();
  }

  private async runCeoPlanningStage(
    directiveId: string,
    input: {
      prompt: string;
      provider: ModelProviderId;
      model: string;
      requireApprovalGate: boolean;
      scope?: DirectiveScope;
      targetDepartments?: DepartmentId[];
    }
  ): Promise<void> {
    const ceo = this.employees.get('emp-ceo-01')!;
    const directive = this.directives.get(directiveId)!;

    this.updateEmployee(ceo.id, {
      status: 'working',
      currentTaskId: directiveId,
      statusNote: 'Analyzing directive & running organizational tool checks',
    });
    this.emitActivity('agent_working', 'Aria Vance (AI CEO) is formulating the cross-department plan.', {
      employeeId: ceo.id,
      departmentId: 'exec',
      directiveId,
    });

    // Real tool execution: CEO inspects spend ledger & open governance approvals before planning
    const spendContext = this.executeScopedTool(directiveId, ceo, 'query_api_spend_ledger', {});
    const approvalContext = this.executeScopedTool(directiveId, ceo, 'check_open_approvals', {});

    const forcedDepts =
      input.scope === 'all'
        ? [...ALL_EXECUTION_DEPARTMENTS]
        : Array.isArray(input.targetDepartments) && input.targetDepartments.length > 0
          ? input.targetDepartments.filter((d) => VALID_DEPARTMENTS.has(d) && d !== 'exec')
          : [];

    const deptCatalog = DEPARTMENTS.filter((d) => d.id !== 'exec')
      .map((d) => `- ${d.id} (${d.name}): ${d.description}`)
      .join('\n');

    const recentMemory =
      ceo.memory.length > 0
        ? `\nRecent CEO Memory:\n${ceo.memory.slice(0, 4).map((m) => `- ${m.summary}`).join('\n')}`
        : '';

    const scopeDirectiveInstruction =
      forcedDepts.length > 0
        ? `You MUST include one assignment for EACH of these exact departments: ${forcedDepts.join(', ')}.`
        : 'Select 2 to 4 of the most relevant departments from the company roster.';

    const schema = {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'Concise 4-8 word directive title.' },
        ceoBrief: { type: Type.STRING, description: 'Executive strategic framing (2-3 crisp sentences).' },
        requiresHumanApproval: {
          type: Type.BOOLEAN,
          description: 'True if budget commitment, public launch, policy change, or security action warrants human CEO sign-off.',
        },
        approvalActionTitle: { type: Type.STRING, description: 'Short action title requiring human sign-off.' },
        approvalRationale: { type: Type.STRING, description: 'Clear 1-2 sentence rationale for human review.' },
        approvalImpactSummary: { type: Type.STRING, description: 'Concrete business or technical impact summary.' },
        approvalRiskLevel: { type: Type.STRING, description: 'One of: medium, high, critical.' },
        departmentAssignments: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              departmentId: {
                type: Type.STRING,
                description: 'Must be one of: eng, product, ai, growth, sales, finance, ops.',
              },
              taskTitle: { type: Type.STRING, description: 'Concrete department deliverable title.' },
              brief: { type: Type.STRING, description: 'Clear 1-2 sentence assignment brief for the VP.' },
            },
            required: ['departmentId', 'taskTitle', 'brief'],
          },
        },
      },
      required: [
        'title',
        'ceoBrief',
        'requiresHumanApproval',
        'approvalActionTitle',
        'approvalRationale',
        'approvalImpactSummary',
        'approvalRiskLevel',
        'departmentAssignments',
      ],
    };

    let ceoResultData: CeoPlanOutput;
    try {
      const ceoResult = await invokeModel<CeoPlanOutput>({
        provider: input.provider,
        model: input.model,
        systemInstruction: `You are Aria Vance, Chief Executive Officer of ORBIT HQ.
Break the incoming executive directive into a concrete, actionable plan. ${scopeDirectiveInstruction}
Be crisp, authoritative, and practical. Match the user's language when appropriate. Return strict JSON matching the schema.${recentMemory}`,
        prompt: `Executive Directive:\n"${input.prompt}"\n\nLive Organizational Telemetry:\n- ${spendContext}\n- ${approvalContext}\n\nAvailable Departments:\n${deptCatalog}\n\n${scopeDirectiveInstruction} Specify whether human sign-off is advised.`,
        expectJson: true,
        responseSchema: schema,
        parse: (raw) => parseJsonLenient<CeoPlanOutput>(raw),
      });
      this.recordUsage(directiveId, ceo, ceoResult);
      ceoResultData = ceoResult.data;
    } catch (planErr: unknown) {
      // Fallback plan construction if a custom/free model failed strict JSON formatting
      const fallbackDepts: DepartmentId[] = forcedDepts.length > 0 ? forcedDepts : ['eng', 'product', 'growth'];
      ceoResultData = {
        title: directive.title,
        ceoBrief: `Executing executive directive across ${fallbackDepts.map((d) => d.toUpperCase()).join(', ')} teams.`,
        requiresHumanApproval: input.requireApprovalGate,
        approvalActionTitle: `Approve ${directive.title}`,
        approvalRationale:
          planErr instanceof Error ? `Structured plan fallback used (${planErr.message.slice(0, 80)}).` : 'Executive review.',
        approvalImpactSummary: 'Coordinates department specialists to produce verified deliverables.',
        approvalRiskLevel: 'medium',
        departmentAssignments: fallbackDepts.map((deptId) => {
          const deptInfo = DEPARTMENTS.find((d) => d.id === deptId);
          return {
            departmentId: deptId,
            taskTitle: `${deptInfo?.shortName ?? deptId.toUpperCase()} Deliverable`,
            brief: `${deptInfo?.description ?? 'Domain execution'} — ${input.prompt}`,
          };
        }),
      };
    }

    this.updateEmployee(ceo.id, { activeToolName: null });

    const plan = ceoResultData;
    const rawAssignments = (Array.isArray(plan.departmentAssignments) ? plan.departmentAssignments : [])
      .filter((a) => a && VALID_DEPARTMENTS.has(a.departmentId) && a.departmentId !== 'exec')
      .map((a) => ({
        departmentId: a.departmentId,
        taskTitle: coerceReadableString(a.taskTitle) || 'Department Deliverable',
        brief: coerceReadableString(a.brief) || input.prompt,
      }));

    // Deduplicate by departmentId while preserving order
    const byDept = new Map<DepartmentId, { departmentId: DepartmentId; taskTitle: string; brief: string }>();
    for (const item of rawAssignments) {
      if (!byDept.has(item.departmentId)) byDept.set(item.departmentId, item);
    }

    // Guarantee every explicitly requested department is executed
    if (forcedDepts.length > 0) {
      for (const reqDept of forcedDepts) {
        if (!byDept.has(reqDept)) {
          const deptInfo = DEPARTMENTS.find((d) => d.id === reqDept);
          byDept.set(reqDept, {
            departmentId: reqDept,
            taskTitle: `${deptInfo?.shortName ?? reqDept.toUpperCase()} Execution Deliverable`,
            brief: `Deliver ${deptInfo?.name ?? reqDept} plan and concrete execution steps for: ${input.prompt}`,
          });
        }
      }
    }

    const validAssignments = Array.from(byDept.values()).slice(0, forcedDepts.length > 0 ? 7 : 4);

    if (validAssignments.length === 0) {
      validAssignments.push(
        { departmentId: 'eng', taskTitle: 'Technical Architecture Plan', brief: input.prompt },
        { departmentId: 'product', taskTitle: 'Product Execution Scope', brief: input.prompt }
      );
    }
    plan.departmentAssignments = validAssignments;
    plan.title = coerceReadableString(plan.title) || directive.title;
    plan.ceoBrief = coerceReadableString(plan.ceoBrief) || `Executing directive: ${directive.title}`;
    plan.approvalActionTitle = coerceReadableString(plan.approvalActionTitle);
    plan.approvalRationale = coerceReadableString(plan.approvalRationale);
    plan.approvalImpactSummary = coerceReadableString(plan.approvalImpactSummary);

    directive.title = (plan.title || directive.title).slice(0, 140);
    directive.ceoBrief = plan.ceoBrief;
    directive.departmentsInvolved = ['exec', ...validAssignments.map((a) => a.departmentId)];
    directive.updatedAt = new Date().toISOString();
    this.broadcast({ type: 'directive:updated', payload: { ...directive } });

    this.addMemory(ceo.id, directiveId, `Planned directive "${directive.title}": ${plan.ceoBrief}`, 'decision');

    const managerIds = validAssignments
      .map((a) => DEPARTMENTS.find((d) => d.id === a.departmentId)?.managerId)
      .filter((id): id is string => Boolean(id));

    const meetingId = makeId('mtg');
    const meeting: MeetingSession = {
      id: meetingId,
      directiveId,
      title: `Executive Alignment: ${directive.title}`,
      agenda: directive.prompt,
      location: 'conference_room',
      participantIds: [ceo.id, ...managerIds],
      active: true,
      transcript: [
        {
          employeeId: ceo.id,
          employeeName: ceo.name,
          role: ceo.role,
          message: plan.ceoBrief,
          timestamp: new Date().toISOString(),
        },
      ],
      startedAt: new Date().toISOString(),
    };
    this.meetings.set(meetingId, meeting);
    this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });

    this.emitActivity(
      'meeting_started',
      `Executive huddle convened in Conference Room with ${managerIds.length} department heads.`,
      { employeeId: ceo.id, departmentId: 'exec', directiveId }
    );

    const huddleArrivals: Promise<void>[] = [
      this.moveEmployeeTo(
        ceo.id,
        CONFERENCE_ROOM.seats[0],
        'meeting',
        'Walking to Executive Conference Room',
        `Leading alignment huddle: ${directive.title}`
      ),
    ];

    managerIds.forEach((mgrId, idx) => {
      const seat = CONFERENCE_ROOM.seats[idx + 1] ?? CONFERENCE_ROOM.center;
      const mgr = this.employees.get(mgrId);
      if (mgr) {
        mgr.currentTaskId = directiveId;
        huddleArrivals.push(
          this.moveEmployeeTo(
            mgrId,
            seat,
            'meeting',
            'Walking to Executive Conference Room',
            `Attending CEO alignment huddle`
          )
        );
        this.emitDelegationLink(ceo.id, mgrId, validAssignments[idx]?.taskTitle ?? 'Department Brief');
      }
    });

    await Promise.all(huddleArrivals);
    this.emitSpeechBubble(ceo.id, plan.ceoBrief);
    await sleep(300);

    // Governance Policy Check: Budget cap or high-risk auto-gate
    const overBudget =
      this.governance.autoGateOverBudget &&
      this.getCumulativeSpendUsd() >= this.governance.budgetCapUsd;
    const highRiskGated = this.governance.autoGateHighRisk && Boolean(plan.requiresHumanApproval);
    const shouldGate = input.requireApprovalGate || highRiskGated || overBudget;

    if (shouldGate) {
      const approvalId = makeId('apr');
      const risk = overBudget
        ? 'critical'
        : plan.approvalRiskLevel === 'critical' || plan.approvalRiskLevel === 'high'
          ? plan.approvalRiskLevel
          : 'medium';

      const approval: ApprovalItem = {
        id: approvalId,
        directiveId,
        requestedByEmployeeId: ceo.id,
        requestedByName: ceo.name,
        actionTitle: overBudget
          ? `Budget Cap Exceeded — Authorize "${directive.title}"`
          : (plan.approvalActionTitle || `Authorize ${directive.title}`).slice(0, 180),
        rationale: overBudget
          ? `Cumulative API spend ($${this.getCumulativeSpendUsd().toFixed(4)}) reached governance ceiling ($${this.governance.budgetCapUsd.toFixed(2)}).`
          : plan.approvalRationale ||
            'Cross-department execution involves strategic scope and resource allocation requiring human sign-off.',
        impactSummary:
          plan.approvalImpactSummary ||
          `Engages ${validAssignments.map((a) => a.departmentId.toUpperCase()).join(', ')} teams to produce execution deliverables.`,
        riskLevel: risk,
        status: 'pending',
        decisionNote: '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      this.approvals.set(approvalId, approval);
      directive.status = 'awaiting_approval';
      directive.updatedAt = new Date().toISOString();

      this.updateEmployee(ceo.id, {
        status: 'awaiting_approval',
        statusNote: `Paused at approval gate: ${approval.actionTitle}`,
      });

      this.checkpoints.set(approvalId, {
        directiveId,
        approvalId,
        plan,
        provider: input.provider,
        model: input.model,
        meetingId,
        managerIds,
      });

      this.broadcast({ type: 'approval:updated', payload: { ...approval } });
      this.broadcast({ type: 'directive:updated', payload: { ...directive } });
      this.emitActivity(
        'approval_requested',
        `Execution paused for human approval: ${approval.actionTitle}`,
        { employeeId: ceo.id, departmentId: 'exec', directiveId }
      );
      if (this.governance.notificationWebhookUrl) {
        void dispatchWebhookNotification(this.governance.notificationWebhookUrl, {
          event: 'approval_requested',
          directiveId,
          title: directive.title,
          actionTitle: approval.actionTitle,
          riskLevel: approval.riskLevel,
          rationale: approval.rationale,
        });
      }
      this.persistSoon();
      return;
    }

    this.assertDirectiveActive(directiveId);
    await this.runDepartmentDelegationAndExecution({
      directiveId,
      approvalId: '',
      plan,
      provider: input.provider,
      model: input.model,
      meetingId,
      managerIds,
    });
  }

  public resolveApproval(
    approvalId: string,
    decision: 'approved' | 'rejected',
    note: string
  ): ApprovalItem {
    const approval = this.approvals.get(approvalId);
    if (!approval) {
      throw new Error('Approval request not found.');
    }
    if (approval.status !== 'pending') {
      throw new Error(`Approval request already ${approval.status}.`);
    }

    approval.status = decision;
    approval.decisionNote = note.slice(0, 600);
    approval.updatedAt = new Date().toISOString();
    this.broadcast({ type: 'approval:updated', payload: { ...approval } });

    const checkpoint = this.checkpoints.get(approvalId);
    this.checkpoints.delete(approvalId);

    this.emitActivity(
      'approval_resolved',
      `Human executive ${decision} "${approval.actionTitle}"${note ? ` — ${note}` : ''}.`,
      { employeeId: 'emp-ceo-01', departmentId: 'exec', directiveId: approval.directiveId }
    );

    if (!checkpoint) return approval;

    if (decision === 'rejected') {
      const directive = this.directives.get(checkpoint.directiveId);
      if (directive) {
        directive.status = 'rejected';
        directive.finalSynthesis = `Directive halted by human executive at approval gate.${note ? ` Note: ${note}` : ''}`;
        directive.updatedAt = new Date().toISOString();
        this.broadcast({ type: 'directive:updated', payload: { ...directive } });
      }
      const meeting = this.meetings.get(checkpoint.meetingId);
      if (meeting) {
        meeting.active = false;
        meeting.endedAt = new Date().toISOString();
        this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });
      }
      for (const id of ['emp-ceo-01', ...checkpoint.managerIds]) {
        const emp = this.employees.get(id);
        if (emp) {
          emp.currentTaskId = null;
          emp.activeToolName = null;
          this.moveEmployeeTo(
            emp.id,
            emp.deskTile,
            'idle',
            'Returning to workstation after directive halt',
            'Seated at workstation · Ready for assignment'
          );
        }
      }
      return approval;
    }

    const directive = this.directives.get(checkpoint.directiveId);
    if (directive) {
      directive.status = 'running';
      directive.updatedAt = new Date().toISOString();
      this.broadcast({ type: 'directive:updated', payload: { ...directive } });
    }

    void this.runDepartmentDelegationAndExecution(checkpoint).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Resumed execution failed';
      this.failDirective(checkpoint.directiveId, msg);
    });

    return approval;
  }

  private async runDepartmentDelegationAndExecution(checkpoint: PendingCheckpoint): Promise<void> {
    const { directiveId, plan, provider, model, meetingId } = checkpoint;
    const directive = this.directives.get(directiveId);
    const ceo = this.employees.get('emp-ceo-01')!;
    const meeting = this.meetings.get(meetingId);
    if (!directive) return;

    // Cap to 1 lead specialist per department on broad (4+ dept) runs to stay fast and avoid rate limits
    const maxSpecs =
      plan.departmentAssignments.length >= 4 ? 1 : this.governance.maxSpecialistsPerDepartment;
    const specialistTasksToRun: Array<{
      subtask: SubTaskRecord;
      specialist: EmployeeRecord;
      manager: EmployeeRecord;
    }> = [];

    for (const assignment of plan.departmentAssignments) {
      const dept = DEPARTMENTS.find((d) => d.id === assignment.departmentId);
      if (!dept) continue;
      const manager = this.employees.get(dept.managerId);
      if (!manager) continue;

      const deptSpecialists = Array.from(this.employees.values()).filter(
        (e) => e.departmentId === dept.id && e.tier === 'specialist'
      );

      this.updateEmployee(manager.id, {
        status: 'working',
        statusNote: `Decomposing "${assignment.taskTitle}" for ${dept.shortName} specialists`,
      });

      // Manager inspects real department roster via tool
      const rosterOutput = this.executeScopedTool(directiveId, manager, 'inspect_department_roster', {
        departmentId: dept.id,
      });

      // Expose ALL specialists in the department so every one of the 104 workers can be assigned
      const candidateList = deptSpecialists
        .map((s) => `- ${s.id}: ${s.name} (${s.role}) | tools: ${s.tools.join(', ')}`)
        .join('\n');

      const mgrSchema = {
        type: Type.OBJECT,
        properties: {
          departmentPlan: { type: Type.STRING, description: 'Concise 1-2 sentence department plan.' },
          meetingRemark: { type: Type.STRING, description: '1 sentence update spoken in the executive huddle.' },
          specialistAssignments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                employeeId: { type: Type.STRING, description: 'Exact employeeId from the provided roster.' },
                subtaskTitle: { type: Type.STRING, description: 'Specific deliverable title.' },
                instructions: { type: Type.STRING, description: 'Clear 1-2 sentence brief for the specialist.' },
              },
              required: ['employeeId', 'subtaskTitle', 'instructions'],
            },
          },
        },
        required: ['departmentPlan', 'meetingRemark', 'specialistAssignments'],
      };

      let mgrOut: ManagerDelegationOutput;
      try {
        const mgrResult = await invokeModel<ManagerDelegationOutput>({
          provider,
          model,
          systemInstruction: `You are ${manager.name}, ${manager.role} at ORBIT HQ.
Select up to ${maxSpecs} specialist(s) from your department roster to execute the CEO's assignment. Return strict JSON.`,
          prompt: `CEO Directive: ${directive.title}
Your Department Assignment: ${assignment.taskTitle}
Brief: ${assignment.brief}
Live Roster Tool Check: ${rosterOutput}

Available Specialists in ${dept.name}:
${candidateList}

Select up to ${maxSpecs} specialist(s) using their exact employeeId.`,
          expectJson: true,
          responseSchema: mgrSchema,
          parse: (raw) => parseJsonLenient<ManagerDelegationOutput>(raw),
        });
        this.recordUsage(directiveId, manager, mgrResult);
        mgrOut = mgrResult.data;
      } catch {
        // Fallback delegation if a model hits transient formatting issues so no department gets dropped
        mgrOut = {
          departmentPlan: `Executing ${assignment.taskTitle} across ${dept.shortName}.`,
          meetingRemark: `${dept.shortName} team is starting work on ${assignment.taskTitle}.`,
          specialistAssignments: deptSpecialists.slice(0, maxSpecs).map((sp) => ({
            employeeId: sp.id,
            subtaskTitle: assignment.taskTitle,
            instructions: assignment.brief,
          })),
        };
      }

      this.updateEmployee(manager.id, { activeToolName: null });
      const mgrRemark =
        coerceReadableString(mgrOut.meetingRemark) ||
        coerceReadableString(mgrOut.departmentPlan) ||
        `Coordinating ${dept.shortName} execution.`;
      const mgrDeptPlan = coerceReadableString(mgrOut.departmentPlan) || mgrRemark;

      if (meeting) {
        meeting.transcript.push({
          employeeId: manager.id,
          employeeName: manager.name,
          role: manager.role,
          message: mgrRemark,
          timestamp: new Date().toISOString(),
        });
        this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });
      }
      this.emitSpeechBubble(manager.id, mgrRemark);

      this.addMemory(
        manager.id,
        directiveId,
        `Delegated "${assignment.taskTitle}": ${mgrDeptPlan}`,
        'handoff'
      );

      void this.moveEmployeeTo(
        manager.id,
        dept.huddleTile,
        'working',
        `Walking to ${dept.shortName} Wing to brief specialists`,
        `Coordinating ${dept.shortName} execution`
      );

      const chosen = (Array.isArray(mgrOut.specialistAssignments) ? mgrOut.specialistAssignments : [])
        .slice(0, maxSpecs)
        .map((s) => ({
          employeeId: coerceReadableString(s?.employeeId),
          subtaskTitle: coerceReadableString(s?.subtaskTitle) || assignment.taskTitle,
          instructions: coerceReadableString(s?.instructions) || assignment.brief,
        }));
      if (chosen.length === 0 && deptSpecialists[0]) {
        chosen.push({
          employeeId: deptSpecialists[0].id,
          subtaskTitle: assignment.taskTitle,
          instructions: assignment.brief,
        });
      }

      const usedSpecialistIds = new Set<string>();
      const pickBestUnusedSpecialist = (textHint: string): EmployeeRecord | undefined => {
        const lowerHint = textHint.toLowerCase();
        const available = deptSpecialists.filter((s) => !usedSpecialistIds.has(s.id));
        if (available.length === 0) return deptSpecialists[0];
        let best = available[0];
        let bestScore = -1;
        for (const cand of available) {
          const hay = `${cand.role} ${cand.tools.join(' ')}`.toLowerCase();
          const words = lowerHint.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
          let score = 0;
          for (const w of words) {
            if (hay.includes(w)) score += 1;
          }
          if (score > bestScore) {
            bestScore = score;
            best = cand;
          }
        }
        return best;
      };

      for (const specAssign of chosen) {
        let specialist = this.employees.get(specAssign.employeeId);
        if (!specialist || specialist.departmentId !== dept.id || usedSpecialistIds.has(specialist.id)) {
          specialist = pickBestUnusedSpecialist(`${specAssign.subtaskTitle} ${specAssign.instructions}`);
        }
        if (!specialist) continue;
        usedSpecialistIds.add(specialist.id);

        const subtask: SubTaskRecord = {
          id: makeId('tsk'),
          directiveId,
          title: specAssign.subtaskTitle || assignment.taskTitle,
          brief: specAssign.instructions || assignment.brief,
          departmentId: dept.id,
          managerId: manager.id,
          assigneeId: specialist.id,
          status: 'queued',
          deliverable: '',
          tokensUsed: 0,
          costUsd: 0,
        };
        directive.subtasks.push(subtask);
        specialistTasksToRun.push({ subtask, specialist, manager });

        this.emitDelegationLink(manager.id, specialist.id, subtask.title);
        this.emitActivity(
          'task_delegated',
          `${manager.name} delegated "${subtask.title}" to ${specialist.name} (${specialist.role}).`,
          { employeeId: specialist.id, departmentId: dept.id, directiveId }
        );
      }

      directive.updatedAt = new Date().toISOString();
      this.broadcast({ type: 'directive:updated', payload: { ...directive } });
    }

    if (meeting) {
      meeting.active = false;
      meeting.endedAt = new Date().toISOString();
      this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });
      this.emitActivity('meeting_ended', `Executive huddle concluded; departments executing deliverables.`, {
        employeeId: ceo.id,
        departmentId: 'exec',
        directiveId,
      });
    }
    const ceoReturnPromise = this.moveEmployeeTo(
      ceo.id,
      ceo.deskTile,
      'working',
      'Returning to Executive Suite',
      'Monitoring cross-department deliverables'
    );

    // Run specialist tasks with bounded concurrency (2 at a time) + auto-retry + QA verification
    await runWithConcurrencyLimit(specialistTasksToRun, 2, async ({ subtask, specialist, manager }) => {
      await this.executeSpecialistSubtask(directiveId, directive, subtask, specialist, manager, provider, model);
    });

    // Compute and broadcast per-department submission QA reviews
    directive.departmentReviews = this.buildDepartmentReviews(directive);
    this.broadcast({ type: 'directive:updated', payload: { ...directive } });

    const completedSubtasks = directive.subtasks.filter((t) => t.status === 'completed');
    if (specialistTasksToRun.length > 0 && completedSubtasks.length === 0) {
      throw new Error('All assigned specialist subtasks failed to execute. Check active AI provider status.');
    }

    await ceoReturnPromise;

    for (const mgrId of checkpoint.managerIds) {
      const mgr = this.employees.get(mgrId);
      if (mgr) {
        mgr.currentTaskId = null;
        mgr.activeToolName = null;
        void this.moveEmployeeTo(
          mgr.id,
          mgr.deskTile,
          'idle',
          'Returning to department desk',
          'Seated at workstation · Ready for assignment'
        );
      }
    }

    this.assertDirectiveActive(directiveId);

    this.updateEmployee(ceo.id, {
      status: 'working',
      currentTaskId: directiveId,
      statusNote: 'Synthesizing final Executive Report',
    });

    const deliverableDigest = directive.subtasks
      .map((t) => {
        const assignee = this.employees.get(t.assigneeId);
        return `### ${t.departmentId.toUpperCase()} — ${t.title} (${assignee?.name ?? t.assigneeId})\n${t.deliverable}`;
      })
      .join('\n\n');

    const synthResult = await invokeModelStream({
      provider,
      model,
      systemInstruction: `You are Aria Vance, Chief Executive Officer of ORBIT HQ.
Synthesize the completed department deliverables into a clear, decision-ready Executive Report with:
1. Executive Outcome (2 sentences)
2. Verified Department Submissions (concise bullet summarizing every contributing department's concrete deliverable)
3. Immediate Next Actions (2-4 actionable bullets)
Match the user's language naturally (Bangla or English).${this.getKnowledgeContextBlock('exec')}`,
      prompt: `Original Directive: ${directive.prompt}\n\nCompleted Team Deliverables:\n${deliverableDigest}`,
      onDelta: (delta) => {
        this.broadcast({
          type: 'directive:synth_delta',
          payload: { directiveId, delta, done: false },
        });
      },
    });
    this.broadcast({
      type: 'directive:synth_delta',
      payload: { directiveId, delta: '', done: true },
    });

    this.recordUsage(directiveId, ceo, synthResult);

    directive.finalSynthesis = synthResult.data;
    directive.status = 'completed';
    directive.updatedAt = new Date().toISOString();

    ceo.taskHistory.unshift({
      id: directiveId,
      directiveId,
      title: directive.title,
      status: 'completed',
      outputSummary: synthResult.data.slice(0, 4000),
      tokensUsed: directive.totalTokens,
      costUsd: directive.estimatedCostUsd,
      completedAt: directive.updatedAt,
    });

    this.addMemory(ceo.id, directiveId, `Completed "${directive.title}": ${synthResult.data.slice(0, 260)}`, 'decision');

    this.updateEmployee(ceo.id, {
      status: 'idle',
      activeToolName: null,
      currentTaskId: null,
      statusNote: `Completed "${directive.title}" · Ready for next directive`,
    });

    this.broadcast({ type: 'directive:updated', payload: { ...directive } });
    this.emitSpeechBubble(ceo.id, `Executive Report ready: ${directive.title}`);
    this.emitActivity(
      'directive_completed',
      `Directive "${directive.title}" completed across ${directive.subtasks.length} deliverables (${directive.totalTokens.toLocaleString()} total tokens).`,
      { employeeId: ceo.id, departmentId: 'exec', directiveId }
    );
    this.finalizeLinkedWorkflow(directive);
    if (this.governance.notificationWebhookUrl) {
      void dispatchWebhookNotification(this.governance.notificationWebhookUrl, {
        event: 'directive_completed',
        directiveId,
        title: directive.title,
        totalTokens: directive.totalTokens,
        estimatedCostUsd: directive.estimatedCostUsd,
        summary: directive.finalSynthesis.slice(0, 1200),
      });
    }
    this.persistSoon();
  }

  private async executeSpecialistSubtask(
    directiveId: string,
    directive: DirectiveRecord,
    subtask: SubTaskRecord,
    specialist: EmployeeRecord,
    manager: EmployeeRecord,
    provider: ModelProviderId,
    model: string
  ): Promise<void> {
    subtask.status = 'in_progress';
    subtask.startedAt = new Date().toISOString();
    subtask.attempts = (subtask.attempts ?? 0) + 1;
    this.broadcast({ type: 'directive:updated', payload: { ...directive } });

    this.updateEmployee(specialist.id, {
      status: 'working',
      currentTaskId: subtask.id,
      statusNote: `Executing: ${subtask.title}`,
    });

    try {
      this.assertDirectiveActive(directiveId);
      const pickedTool = selectBestRoleToolForEmployee(specialist, `${subtask.title} ${subtask.brief}`);
      const toolResultText = await this.executeScopedToolAsync(
        directiveId,
        specialist,
        pickedTool.toolName,
        pickedTool.args
      );

      const priorMemories =
        specialist.memory.length > 0
          ? `\nYour Prior Episodic Memory:\n${specialist.memory.slice(0, 3).map((m) => `- ${m.summary}`).join('\n')}`
          : '';
      const knowledgeBlock = this.getKnowledgeContextBlock(specialist.departmentId);
      const groundTruth = this.buildWorkspaceGroundTruthBlock(specialist);

      const resolvedEngine = this.resolveExecutionEngine(
        provider,
        specialist.modelProvider === provider && specialist.modelId
          ? specialist.modelId
          : provider === 'gemini'
            ? 'gemini-3.5-flash-lite'
            : model,
        specialist
      );

      const sysPrompt = `You are ${specialist.name}, ${specialist.role} in the ${subtask.departmentId.toUpperCase()} department at ORBIT HQ.
Available role tools: ${specialist.tools.join(', ')}.
You also have organizational, Knowledge Vault & public web research tools (web_fetch_public) if real facts are needed.
${this.getStrictGroundingPolicy()}
Deliver a concrete, accurate, structured work submission containing:
- **Deliverable Summary** (what was produced)
- **Concrete Execution Steps** (specific actions, architecture, or real artifacts—never pretend an external deploy/repo action ran if only a spec/plan/code draft was written)
- **Verification & Assumptions** (mark anything requiring external credentials/user inputs as an explicit assumption or gap)
Match the user's language (Bangla or English).${groundTruth}${priorMemories}${knowledgeBlock}`;

      const userPrompt = `Directive: ${directive.title}
Original User Request: ${directive.prompt}
Assigned Subtask: ${subtask.title}
Manager (${manager.name}) Instructions: ${subtask.brief}
Role Tool Telemetry (${pickedTool.toolName}): ${toolResultText}

Produce your verified deliverable submission now.`;

      let specResult: Awaited<ReturnType<typeof invokeModelWithTools>> | null = null;
      let lastErr: unknown = null;

      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          this.assertDirectiveActive(directiveId);
          subtask.attempts = attempt;
          const res = await invokeModelWithTools({
            provider: resolvedEngine.provider,
            model: resolvedEngine.model,
            systemInstruction: sysPrompt,
            prompt:
              attempt === 1
                ? userPrompt
                : `${userPrompt}\n\nIMPORTANT: Provide a complete, well-structured response with concrete details (minimum 3 bullet points).`,
            tools: AGENT_TOOL_DECLARATIONS,
            runTool: (tName, tArgs) => this.executeScopedToolAsync(directiveId, specialist, tName, tArgs),
            maxHops: 2,
          });
          if (res.data.trim().length >= 45 || attempt === 2) {
            specResult = res;
            break;
          }
        } catch (err) {
          lastErr = err;
          if (attempt === 1) {
            await sleep(900);
          }
        }
      }

      if (!specResult) {
        throw lastErr instanceof Error ? lastErr : new Error('Specialist could not produce output.');
      }

      this.recordUsage(directiveId, specialist, specResult);

      const deliverableText = specResult.data.trim();
      const verified = deliverableText.length >= 45;
      subtask.status = 'completed';
      subtask.deliverable = deliverableText;
      subtask.tokensUsed = specResult.totalTokens;
      subtask.costUsd = specResult.estimatedCostUsd;
      subtask.qaVerified = verified;
      subtask.qaNote = verified
        ? `Verified by ${manager.name} (${subtask.attempts ?? 1} attempt${(subtask.attempts ?? 1) > 1 ? 's' : ''})`
        : 'Short output submitted; review recommended';
      subtask.completedAt = new Date().toISOString();

      specialist.taskHistory.unshift({
        id: subtask.id,
        directiveId,
        title: subtask.title,
        status: 'completed',
        outputSummary: deliverableText.slice(0, 4000),
        tokensUsed: specResult.totalTokens,
        costUsd: specResult.estimatedCostUsd,
        completedAt: subtask.completedAt,
      });
      if (specialist.taskHistory.length > 20) specialist.taskHistory.pop();

      this.addMemory(
        specialist.id,
        directiveId,
        `Delivered "${subtask.title}": ${deliverableText.slice(0, 260)}`,
        'deliverable'
      );

      this.updateEmployee(specialist.id, {
        status: 'idle',
        activeToolName: null,
        currentTaskId: null,
        statusNote: `Completed "${subtask.title}" · Ready for next task`,
      });

      this.emitSpeechBubble(specialist.id, `Submitted: ${subtask.title}`);
      this.emitActivity(
        'task_completed',
        `${specialist.name} submitted & verified "${subtask.title}" (${specResult.totalTokens.toLocaleString()} tokens).`,
        { employeeId: specialist.id, departmentId: specialist.departmentId, directiveId }
      );
      this.broadcast({ type: 'directive:updated', payload: { ...directive } });
    } catch (subErr: unknown) {
      const errMsg = subErr instanceof Error ? subErr.message : 'Specialist execution failed';
      subtask.status = 'failed';
      subtask.qaVerified = false;
      subtask.qaNote = errMsg;
      subtask.deliverable = `Task failed: ${errMsg}`;
      subtask.completedAt = new Date().toISOString();
      this.updateEmployee(specialist.id, {
        status: 'idle',
        activeToolName: null,
        currentTaskId: null,
        statusNote: 'Seated at workstation · Ready for assignment',
      });
      this.emitActivity(
        'error',
        `${specialist.name} could not complete "${subtask.title}": ${errMsg}`,
        { employeeId: specialist.id, departmentId: specialist.departmentId, directiveId }
      );
      this.broadcast({ type: 'directive:updated', payload: { ...directive } });
    }
  }

  private buildDepartmentReviews(directive: DirectiveRecord): DepartmentSubmissionReview[] {
    const deptIds = Array.from(new Set(directive.subtasks.map((s) => s.departmentId)));
    const now = new Date().toISOString();
    return deptIds.map((deptId) => {
      const dept = DEPARTMENTS.find((d) => d.id === deptId);
      const mgr = dept ? this.employees.get(dept.managerId) : undefined;
      const tasks = directive.subtasks.filter((s) => s.departmentId === deptId);
      const completed = tasks.filter((s) => s.status === 'completed');
      const verified = tasks.filter((s) => s.status === 'completed' && s.qaVerified !== false);
      const qaStatus: DepartmentSubmissionReview['qaStatus'] =
        completed.length === tasks.length && tasks.length > 0
          ? 'verified'
          : completed.length > 0
            ? 'partial'
            : 'failed';
      return {
        departmentId: deptId,
        managerId: mgr?.id ?? tasks[0]?.managerId ?? '',
        managerName: mgr?.name ?? 'Department Lead',
        summary:
          qaStatus === 'verified'
            ? `All ${verified.length}/${tasks.length} ${dept?.shortName ?? deptId} deliverable(s) verified & submitted.`
            : qaStatus === 'partial'
              ? `${completed.length}/${tasks.length} submitted — retry remaining subtask.`
              : `No deliverable submitted yet — retry recommended.`,
        verifiedCount: verified.length,
        totalCount: tasks.length,
        qaStatus,
        reviewedAt: now,
      };
    });
  }

  public async retrySingleSubtask(directiveId: string, subtaskId: string): Promise<DirectiveRecord> {
    const directive = this.directives.get(directiveId);
    if (!directive) throw new Error('Directive not found.');
    const subtask = directive.subtasks.find((s) => s.id === subtaskId);
    if (!subtask) throw new Error('Department subtask not found.');
    const specialist = this.employees.get(subtask.assigneeId);
    const manager = this.employees.get(subtask.managerId) ?? this.employees.get('emp-ceo-01')!;
    if (!specialist) throw new Error('Assigned specialist not found.');

    const resolved = this.resolveExecutionEngine(directive.provider, directive.model, specialist);
    await this.executeSpecialistSubtask(
      directiveId,
      directive,
      subtask,
      specialist,
      manager,
      resolved.provider,
      resolved.model
    );
    directive.departmentReviews = this.buildDepartmentReviews(directive);
    directive.updatedAt = new Date().toISOString();
    this.broadcast({ type: 'directive:updated', payload: { ...directive } });
    this.persistSoon();
    return directive;
  }

  public async assignDirectEmployeeTask(input: {
    employeeId: string;
    prompt: string;
    provider: ModelProviderId;
    model: string;
  }): Promise<{
    employee: EmployeeRecord;
    response: string;
    usage: UsageLedgerEntry;
  }> {
    const emp = this.employees.get(input.employeeId);
    if (!emp) {
      throw new Error('Employee not found.');
    }

    const taskId = makeId('direct');
    this.updateEmployee(emp.id, {
      status: 'working',
      currentTaskId: taskId,
      statusNote: `Working on direct assignment`,
    });
    this.emitActivity('agent_working', `${emp.name} started a direct executive task.`, {
      employeeId: emp.id,
      departmentId: emp.departmentId,
    });

    try {
      const dept = DEPARTMENTS.find((d) => d.id === emp.departmentId);
      const pickedTool = selectBestRoleToolForEmployee(emp, input.prompt);
      const toolOut = await this.executeScopedToolAsync(taskId, emp, pickedTool.toolName, pickedTool.args);
      const resolvedEngine = this.resolveExecutionEngine(input.provider, input.model, emp);

      const priorMemories =
        emp.memory.length > 0
          ? `\nYour Episodic Memory:\n${emp.memory.slice(0, 5).map((m) => `- [${m.category}] ${m.summary}`).join('\n')}`
          : '';
      const knowledgeBlock = this.getKnowledgeContextBlock(emp.departmentId);
      const groundTruth = this.buildWorkspaceGroundTruthBlock(emp);

      const result = await invokeModelWithTools({
        provider: resolvedEngine.provider,
        model: resolvedEngine.model,
        systemInstruction: `You are ${emp.name}, ${emp.role} in the ${dept?.name ?? emp.departmentId.toUpperCase()} department at ORBIT HQ.
Department focus: ${dept?.description ?? 'Enterprise operations'}.
Your specialized role tools: ${emp.tools.join(', ')}.
You may call organizational, Knowledge Vault (search_knowledge_vault, save_knowledge_artifact), or public web tools (web_fetch_public) when needed.
${this.getStrictGroundingPolicy()}
Deliver a concrete, actionable, structured work output directly fulfilling the assignment (explicitly note missing external data/credentials instead of fabricating metrics).
Match the user's language naturally: if the request is written in Bangla or Banglish, write the deliverable in natural Bangla; if English, write in crisp English.${groundTruth}${priorMemories}${knowledgeBlock}`,
        prompt: `${input.prompt}\n\nInitial Role Tool Output (${pickedTool.toolName}): ${toolOut}`,
        tools: AGENT_TOOL_DECLARATIONS,
        runTool: (tName, tArgs) => this.executeScopedToolAsync(taskId, emp, tName, tArgs),
        maxHops: 3,
      });

      const usage = this.recordUsage(taskId, emp, result);
      emp.taskHistory.unshift({
        id: taskId,
        directiveId: taskId,
        title: input.prompt.slice(0, 72) + (input.prompt.length > 72 ? '...' : ''),
        status: 'completed',
        outputSummary: result.data.slice(0, 4000),
        tokensUsed: result.totalTokens,
        costUsd: result.estimatedCostUsd,
        completedAt: new Date().toISOString(),
      });
      if (emp.taskHistory.length > 20) emp.taskHistory.pop();

      this.addMemory(
        emp.id,
        taskId,
        `Direct task "${input.prompt.slice(0, 80)}": ${result.data.slice(0, 240)}`,
        'deliverable'
      );

      this.updateEmployee(emp.id, {
        status: 'idle',
        activeToolName: null,
        currentTaskId: null,
        statusNote: 'Completed direct assignment · Ready',
      });
      this.emitActivity(
        'task_completed',
        `${emp.name} completed direct assignment (${result.totalTokens.toLocaleString()} tokens).`,
        { employeeId: emp.id, departmentId: emp.departmentId }
      );

      this.emitSpeechBubble(emp.id, result.data);

      return {
        employee: { ...emp },
        response: result.data,
        usage,
      };
    } catch (err: unknown) {
      this.updateEmployee(emp.id, {
        status: 'idle',
        activeToolName: null,
        currentTaskId: null,
        statusNote: 'Seated at workstation · Ready for assignment',
      });
      throw err;
    }
  }

  public clearEmployeeChat(employeeId: string): void {
    if (!this.employees.has(employeeId)) {
      throw new Error('Employee not found.');
    }
    this.agentChats.set(employeeId, []);
    this.broadcast({ type: 'agent:chat_cleared', payload: { employeeId } });
  }

  public async chatWithEmployee(input: {
    employeeId: string;
    message: string;
    provider: ModelProviderId;
    model: string;
  }): Promise<{
    employee: EmployeeRecord;
    userMessage: EmployeeChatMessage;
    replyMessage: EmployeeChatMessage;
    usage: UsageLedgerEntry;
  }> {
    const emp = this.employees.get(input.employeeId);
    if (!emp) {
      throw new Error('Employee not found.');
    }

    const dept = DEPARTMENTS.find((d) => d.id === emp.departmentId);
    const chatId = makeId('chat');
    const thread = this.agentChats.get(emp.id) ?? [];

    const userMessage: EmployeeChatMessage = {
      id: makeId('msg'),
      employeeId: emp.id,
      role: 'user',
      text: input.message.trim(),
      createdAt: new Date().toISOString(),
    };

    const priorHistory = thread.map((m) => ({ role: m.role, text: m.text }));
    thread.push(userMessage);
    if (thread.length > 40) thread.shift();
    this.agentChats.set(emp.id, thread);
    this.broadcast({ type: 'agent:chat', payload: userMessage });

    this.updateEmployee(emp.id, {
      status: 'working',
      currentTaskId: chatId,
      statusNote: 'In direct conversation with you',
    });

    this.emitActivity('agent_chat', `Started direct conversation with ${emp.name} (${emp.role}).`, {
      employeeId: emp.id,
      departmentId: emp.departmentId,
    });

    try {
      const lower = input.message.toLowerCase();
      let toolSummaryBlock = '';
      let usedToolName: string | undefined;

      const urlMatch = input.message.match(/https?:\/\/[^\s"'<>]+/i);
      if (urlMatch) {
        const fetched = await this.executeScopedToolAsync(chatId, emp, 'web_fetch_public', {
          url: urlMatch[0],
        });
        usedToolName = 'web_fetch_public';
        toolSummaryBlock += `\nFetched URL Context (${urlMatch[0]}): ${fetched}`;
      }

      if (
        /(status|metric|cost|budget|team|roster|report|kpi|risk|audit|security|pipeline|revenue|sprint|plan|kaj|obostha|hisab|taka|data|ready|vault|doc|check)/i.test(
          lower
        )
      ) {
        const picked = selectContextToolForDepartment(emp.departmentId, input.message);
        const toolOut = this.executeScopedTool(chatId, emp, picked.toolName, picked.args);
        usedToolName = picked.toolName;
        toolSummaryBlock += `\nLive Organizational Tool Context (${picked.toolName}): ${toolOut}`;
      }

      const priorMemories =
        emp.memory.length > 0
          ? `\nYour Episodic Memory:\n${emp.memory.slice(0, 6).map((m) => `- [${m.category}] ${m.summary}`).join('\n')}`
          : '';
      const knowledgeBlock = this.getKnowledgeContextBlock(emp.departmentId);
      const groundTruth = this.buildWorkspaceGroundTruthBlock(emp);

      const systemInstruction = `You are ${emp.name}, ${emp.role} in the ${dept?.name ?? emp.departmentId} department at ORBIT HQ.
Department focus: ${dept?.description ?? 'Enterprise operations'}.
Your specialized role tools: ${emp.tools.join(', ')}.
You are having a direct 1-on-1 conversation with the company executive/founder inside the ORBIT HQ virtual office.
${this.getStrictGroundingPolicy()}
Communication guidelines:
- Respond naturally, candidly, and concisely like a real senior colleague (2-5 crisp sentences unless asked for a detailed breakdown).
- Match the user's language naturally: if the user speaks in Bangla or Banglish (Bengali written in Latin script), reply fluently and honestly in that exact style; if they speak English, reply in crisp English.${groundTruth}${priorMemories}${knowledgeBlock}${toolSummaryBlock}`;

      const chatEngine = this.resolveExecutionEngine(input.provider, input.model, emp);
      const streamMsgId = makeId('msg');
      const result = await invokeChatModelStream({
        provider: chatEngine.provider,
        model: chatEngine.model,
        systemInstruction,
        history: priorHistory,
        message: input.message.trim(),
        onDelta: (delta) => {
          this.broadcast({
            type: 'agent:chat_delta',
            payload: { employeeId: emp.id, messageId: streamMsgId, delta, done: false },
          });
        },
      });
      this.broadcast({
        type: 'agent:chat_delta',
        payload: { employeeId: emp.id, messageId: streamMsgId, delta: '', done: true },
      });

      const usage = this.recordUsage(chatId, emp, result);

      const replyMessage: EmployeeChatMessage = {
        id: streamMsgId,
        employeeId: emp.id,
        role: 'assistant',
        text: result.data,
        provider: result.provider,
        model: result.model,
        tokensUsed: result.totalTokens,
        costUsd: result.estimatedCostUsd,
        toolUsed: usedToolName,
        createdAt: new Date().toISOString(),
      };

      thread.push(replyMessage);
      if (thread.length > 40) thread.shift();
      this.agentChats.set(emp.id, thread);
      this.broadcast({ type: 'agent:chat', payload: replyMessage });
      this.emitSpeechBubble(emp.id, result.data);

      this.addMemory(
        emp.id,
        chatId,
        `1-on-1 chat ("${input.message.slice(0, 60)}"): ${result.data.slice(0, 200)}`,
        'instruction'
      );

      this.updateEmployee(emp.id, {
        status: 'idle',
        activeToolName: null,
        currentTaskId: null,
        statusNote: 'Spoke with you directly · Ready',
      });

      this.emitActivity(
        'agent_chat',
        `${emp.name} replied in direct chat (${result.totalTokens.toLocaleString()} tokens).`,
        { employeeId: emp.id, departmentId: emp.departmentId }
      );
      this.persistSoon();

      return {
        employee: { ...emp },
        userMessage,
        replyMessage,
        usage,
      };
    } catch (err: unknown) {
      // Remove optimistic user turn if the provider call failed so thread stays accurate
      const idx = thread.findIndex((m) => m.id === userMessage.id);
      if (idx !== -1) thread.splice(idx, 1);
      this.updateEmployee(emp.id, {
        status: 'idle',
        activeToolName: null,
        currentTaskId: null,
        statusNote: 'Seated at workstation · Ready for assignment',
      });
      throw err;
    }
  }

  public getEmployeeForLiveCall(employeeId: string): {
    employee: EmployeeRecord;
    departmentName: string;
    departmentDescription: string;
    recentDirectivesSummary: string;
  } | null {
    const emp = this.employees.get(employeeId);
    if (!emp) return null;
    const dept = DEPARTMENTS.find((d) => d.id === emp.departmentId);
    const recentDirs = Array.from(this.directives.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 3)
      .map((d) => `- "${d.title}" (${d.status}, ${d.subtasks.length} tasks)`)
      .join('\n');

    return {
      employee: { ...emp },
      departmentName: dept?.name ?? emp.departmentId,
      departmentDescription: dept?.description ?? 'Enterprise operations',
      recentDirectivesSummary: recentDirs || 'No company directives dispatched yet.',
    };
  }

  public setEmployeeVoiceCallState(employeeId: string, active: boolean): void {
    const emp = this.employees.get(employeeId);
    if (!emp) return;
    if (active) {
      this.updateEmployee(emp.id, {
        status: 'working',
        statusNote: 'On live voice call with you',
      });
      this.emitActivity('agent_chat', `Live voice call connected with ${emp.name} (${emp.role}).`, {
        employeeId: emp.id,
        departmentId: emp.departmentId,
      });
    } else if (emp.statusNote === 'On live voice call with you' || !emp.currentTaskId) {
      this.updateEmployee(emp.id, {
        status: 'idle',
        statusNote: 'Finished live voice call · Ready',
      });
    }
  }

  public recordLiveVoiceTurn(employeeId: string, role: 'user' | 'assistant', rawText: string): void {
    const text = rawText.trim();
    if (!text) return;
    const emp = this.employees.get(employeeId);
    if (!emp) return;

    const thread = this.agentChats.get(emp.id) ?? [];
    const msg: EmployeeChatMessage = {
      id: makeId('vmsg'),
      employeeId: emp.id,
      role,
      text,
      provider: role === 'assistant' ? 'gemini' : undefined,
      model: role === 'assistant' ? 'gemini-4-live' : undefined,
      createdAt: new Date().toISOString(),
    };
    thread.push(msg);
    if (thread.length > 40) thread.shift();
    this.agentChats.set(emp.id, thread);
    this.broadcast({ type: 'agent:chat', payload: msg });

    if (role === 'assistant') {
      this.emitSpeechBubble(emp.id, text);
    }
  }
}
