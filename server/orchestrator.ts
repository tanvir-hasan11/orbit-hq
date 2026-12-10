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
  DirectiveRecord,
  EmployeeChatMessage,
  EmployeeRecord,
  ExecutiveMember,
  ExecutiveRole,
  GovernancePolicy,
  GridPoint,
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
  getProviderCapabilities,
  getSecretSlotStatuses,
  invokeChatModel,
  invokeModel,
  isProviderConfigured,
  setGlobalFallbackConfig,
  Type,
} from './providers.ts';
import {
  runAgentTool,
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

export class OrbitOfficeOrchestrator {
  private employees = new Map<string, EmployeeRecord>();
  private directives = new Map<string, DirectiveRecord>();
  private approvals = new Map<string, ApprovalItem>();
  private meetings = new Map<string, MeetingSession>();
  private workflows = new Map<string, ScheduledWorkflow>();
  private usageLedger: UsageLedgerEntry[] = [];
  private toolExecutions: ToolExecutionRecord[] = [];
  private activityFeed: OfficeActivityEvent[] = [];
  private delegationLinks: DelegationLink[] = [];
  private agentChats = new Map<string, EmployeeChatMessage[]>();
  private checkpoints = new Map<string, PendingCheckpoint>();
  private moveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private moveSeq = new Map<string, number>();
  private connectedViewers = 0;

  private governance: GovernancePolicy = {
    budgetCapUsd: 2.0,
    autoGateOverBudget: true,
    autoGateHighRisk: true,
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

  constructor(broadcast: Broadcaster) {
    this.broadcast = broadcast;
    for (const emp of buildInitialEmployees()) {
      this.employees.set(emp.id, emp);
    }

    // If Gemini is not configured at boot, auto-activate the first configured provider (e.g. Custom API / OpenAI / Anthropic)
    if (!isProviderConfigured('gemini')) {
      const firstReady = getProviderCapabilities().find((p) => p.configured && p.models.length > 0);
      if (firstReady) {
        const firstModel = firstReady.models[0].id;
        this.governance.defaultProvider = firstReady.id;
        this.governance.defaultExecutiveModel = firstModel;
        for (const emp of this.employees.values()) {
          emp.modelProvider = firstReady.id;
          emp.modelId = firstModel;
        }
      }
    }

    // Scheduler loop checks ONLY user-created active recurring workflows every 30s (never fires fake work!)
    setInterval(() => {
      const now = Date.now();
      for (const wf of this.workflows.values()) {
        if (!wf.enabled || wf.cadence === 'manual' || !wf.nextRunAt) continue;
        if (now >= new Date(wf.nextRunAt).getTime()) {
          this.triggerWorkflow(wf.id, true);
        }
      }
    }, 30_000).unref();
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

  private executeScopedTool(
    directiveId: string,
    employee: EmployeeRecord,
    toolName: string,
    args: Record<string, unknown>
  ): string {
    this.updateEmployee(employee.id, { activeToolName: toolName });
    const { record, outputText } = runAgentTool(toolName, args, {
      directiveId,
      employee,
      departments: DEPARTMENTS,
      employees: Array.from(this.employees.values()),
      usageLedger: this.usageLedger,
      approvals: Array.from(this.approvals.values()),
      directives: Array.from(this.directives.values()),
      meetings: Array.from(this.meetings.values()),
    });
    this.toolExecutions.unshift(record);
    if (this.toolExecutions.length > 150) this.toolExecutions.pop();
    this.broadcast({ type: 'tool:executed', payload: record });
    this.emitActivity(
      'tool_executed',
      `${employee.name} invoked tool ${toolName}(${record.argsSummary}) in ${record.durationMs}ms.`,
      { employeeId: employee.id, departmentId: employee.departmentId, directiveId }
    );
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

  public addManualMemory(employeeId: string, summary: string): AgentMemoryEntry {
    const emp = this.employees.get(employeeId);
    if (!emp) throw new Error('Employee not found');
    const entry = this.addMemory(employeeId, 'manual_instruction', summary.trim(), 'instruction');
    if (!entry) throw new Error('Unable to save memory');
    this.emitActivity('agent_working', `Saved executive instruction to ${emp.name}'s memory.`, {
      employeeId: emp.id,
      departmentId: emp.departmentId,
    });
    return entry;
  }

  public deleteEmployeeMemory(employeeId: string, memoryId: string): EmployeeRecord {
    const emp = this.employees.get(employeeId);
    if (!emp) throw new Error('Employee not found');
    emp.memory = emp.memory.filter((m) => m.id !== memoryId);
    this.broadcast({ type: 'agent:updated', payload: { ...emp } });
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
    return [...this.executiveMembers];
  }

  public removeExecutiveMember(id: string): ExecutiveMember[] {
    const target = this.executiveMembers.find((m) => m.id === id);
    if (!target) throw new Error('Member not found.');
    if (target.role === 'owner') throw new Error('Workspace owner cannot be removed.');
    this.executiveMembers = this.executiveMembers.filter((m) => m.id !== id);
    this.broadcast({ type: 'executives:updated', payload: [...this.executiveMembers] });
    return [...this.executiveMembers];
  }

  // --- Scheduled Autonomous Workflows (Phase 3) ---
  public createWorkflow(input: {
    name: string;
    prompt: string;
    cadence: ScheduleCadence;
    provider: ModelProviderId;
    model: string;
    requireApprovalGate: boolean;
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
      enabled: input.cadence !== 'manual',
      runCount: 0,
      lastRunAt: null,
      nextRunAt: interval ? new Date(now + interval).toISOString() : null,
      createdAt: new Date(now).toISOString(),
    };
    this.workflows.set(wf.id, wf);
    this.broadcast({ type: 'workflow:updated', payload: { ...wf } });
    this.emitActivity('policy_updated', `Created scheduled workflow "${wf.name}" (${wf.cadence}).`);
    return wf;
  }

  public toggleWorkflow(workflowId: string, enabled: boolean): ScheduledWorkflow {
    const wf = this.workflows.get(workflowId);
    if (!wf) throw new Error('Workflow not found.');
    wf.enabled = enabled;
    const interval = CADENCE_MS[wf.cadence];
    wf.nextRunAt = enabled && interval ? new Date(Date.now() + interval).toISOString() : null;
    this.broadcast({ type: 'workflow:updated', payload: { ...wf } });
    return { ...wf };
  }

  public deleteWorkflow(workflowId: string): void {
    if (!this.workflows.has(workflowId)) throw new Error('Workflow not found.');
    this.workflows.delete(workflowId);
    this.broadcast({ type: 'workflow:deleted', payload: { id: workflowId } });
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
    return this.startDirective({
      prompt: wf.prompt,
      provider: wf.provider,
      model: wf.model,
      requireApprovalGate: wf.requireApprovalGate,
    });
  }

  // --- Autonomous Multi-Turn Department Meetings (Phase 2) ---
  public conveneAutonomousMeeting(input: {
    title: string;
    agenda: string;
    location: 'conference_room' | DepartmentId;
    participantIds: string[];
    rounds: 1 | 2;
    provider: ModelProviderId;
    model: string;
  }): MeetingSession {
    const validParticipants = input.participantIds
      .map((id) => this.employees.get(id))
      .filter((e): e is EmployeeRecord => Boolean(e))
      .slice(0, 5);

    if (validParticipants.length < 2) {
      throw new Error('Select at least 2 AI employees to convene a meeting.');
    }

    const meetingId = makeId('mtg');
    const meeting: MeetingSession = {
      id: meetingId,
      directiveId: meetingId,
      title: input.title.trim().slice(0, 140),
      agenda: input.agenda.trim().slice(0, 1200),
      location: input.location,
      participantIds: validParticipants.map((p) => p.id),
      active: true,
      roundsPlanned: input.rounds,
      transcript: [],
      startedAt: new Date().toISOString(),
    };

    this.meetings.set(meetingId, meeting);
    this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });
    this.emitActivity(
      'meeting_started',
      `Convened multi-turn meeting "${meeting.title}" with ${validParticipants.length} participants.`,
      { directiveId: meetingId }
    );

    void this.runMultiTurnMeeting(meetingId, validParticipants, input).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Meeting orchestration failed.';
      this.endMeetingWithError(meetingId, validParticipants, msg);
    });

    return meeting;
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

    // Determine physical seating tiles in Conference Room or Department Huddle Pod
    const seats: GridPoint[] =
      input.location === 'conference_room'
        ? CONFERENCE_ROOM.seats
        : (() => {
            const dept = DEPARTMENTS.find((d) => d.id === input.location);
            const h = dept?.huddleTile ?? CONFERENCE_ROOM.center;
            return [
              { gx: h.gx, gy: h.gy - 1 },
              { gx: h.gx + 1, gy: h.gy },
              { gx: h.gx, gy: h.gy + 1 },
              { gx: h.gx - 1, gy: h.gy },
              { gx: h.gx + 1, gy: h.gy - 1 },
            ];
          })();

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

        const turnResult = await invokeModel<string>({
          provider: speakerEngine.provider,
          model: speakerEngine.model,
          systemInstruction: `You are ${speaker.name}, ${speaker.role} (${speaker.departmentId.toUpperCase()}) at ORBIT HQ.
You are participating in Round ${round} of ${input.rounds} of a live executive/department meeting.
Contribute 2-3 sharp, substantive sentences responding to the agenda and prior speakers. Avoid filler or pleasantries.${recentMem}`,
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

    // Meeting Chair synthesizes structured Minutes & Action Items
    const chair = participants[0];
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
        summary: { type: Type.STRING, description: 'Concise 2-3 sentence summary of decisions reached.' },
        actionItems: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '3 to 5 concrete owner-assigned action items.',
        },
      },
      required: ['summary', 'actionItems'],
    };

    const minutesRes = await invokeModel<MeetingMinutesOutput>({
      provider: input.provider,
      model: input.model,
      systemInstruction: `You are ${chair.name}, chairing the ORBIT HQ meeting "${meeting.title}". Summarize key decisions and concrete owner-assigned action items in strict JSON. Return {"summary": "string", "actionItems": ["Owner Name: concrete task", ...]} where every actionItem is a plain string (not an object).`,
      prompt: `Agenda: ${input.agenda}\n\nMeeting Transcript:\n${fullTranscript}`,
      expectJson: true,
      responseSchema: minutesSchema,
      parse: (raw) => JSON.parse(raw) as MeetingMinutesOutput,
    });

    this.recordUsage(meetingId, chair, minutesRes);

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
    meeting.active = false;
    meeting.endedAt = new Date().toISOString();
    this.broadcast({ type: 'meeting:updated', payload: { ...meeting } });
    this.emitSpeechBubble(chair.id, meeting.minutesSummary);

    // Persist episodic meeting memory to every participant and return them to desks
    for (const p of participants) {
      this.addMemory(
        p.id,
        meetingId,
        `Meeting "${meeting.title}": ${meeting.minutesSummary.slice(0, 240)}`,
        'meeting'
      );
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
      `Meeting "${meeting.title}" concluded with ${meeting.actionItems.length} action items recorded.`,
      { employeeId: chair.id, departmentId: chair.departmentId, directiveId: meetingId }
    );
  }

  // --- Executive Directive StateGraph Orchestration (Phase 1 + Phase 2 Tools + Phase 3 Governance) ---
  public startDirective(input: {
    prompt: string;
    provider: ModelProviderId;
    model: string;
    requireApprovalGate: boolean;
  }): DirectiveRecord {
    const directiveId = makeId('dir');
    const now = new Date().toISOString();
    const directive: DirectiveRecord = {
      id: directiveId,
      title: input.prompt.slice(0, 72) + (input.prompt.length > 72 ? '...' : ''),
      prompt: input.prompt,
      status: 'running',
      provider: input.provider,
      model: input.model,
      ceoBrief: '',
      finalSynthesis: '',
      departmentsInvolved: ['exec'],
      subtasks: [],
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

    void this.runCeoPlanningStage(directiveId, input).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Unexpected orchestration failure';
      this.failDirective(directiveId, msg);
    });

    return directive;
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
  }

  private async runCeoPlanningStage(
    directiveId: string,
    input: {
      prompt: string;
      provider: ModelProviderId;
      model: string;
      requireApprovalGate: boolean;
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

    const deptCatalog = DEPARTMENTS.filter((d) => d.id !== 'exec')
      .map((d) => `- ${d.id} (${d.name}): ${d.description}`)
      .join('\n');

    const recentMemory =
      ceo.memory.length > 0
        ? `\nRecent CEO Memory:\n${ceo.memory.slice(0, 4).map((m) => `- ${m.summary}`).join('\n')}`
        : '';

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

    const ceoResult = await invokeModel<CeoPlanOutput>({
      provider: input.provider,
      model: input.model,
      systemInstruction: `You are Aria Vance, Chief Executive Officer of ORBIT HQ.
Break the incoming executive directive into a concrete, actionable plan delegated to 2 or 3 of the most relevant departments from the company roster.
Be crisp, authoritative, and practical. Return strict JSON matching the schema.${recentMemory}`,
      prompt: `Executive Directive:\n"${input.prompt}"\n\nLive Organizational Telemetry:\n- ${spendContext}\n- ${approvalContext}\n\nAvailable Departments:\n${deptCatalog}\n\nSelect 2 to 3 departments and specify whether human sign-off is advised.`,
      expectJson: true,
      responseSchema: schema,
      parse: (raw) => JSON.parse(raw) as CeoPlanOutput,
    });

    this.updateEmployee(ceo.id, { activeToolName: null });
    this.recordUsage(directiveId, ceo, ceoResult);

    const plan = ceoResult.data;
    const validAssignments = (Array.isArray(plan.departmentAssignments) ? plan.departmentAssignments : [])
      .filter((a) => a && VALID_DEPARTMENTS.has(a.departmentId) && a.departmentId !== 'exec')
      .map((a) => ({
        departmentId: a.departmentId,
        taskTitle: coerceReadableString(a.taskTitle) || 'Department Deliverable',
        brief: coerceReadableString(a.brief) || input.prompt,
      }))
      .slice(0, 3);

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
      return;
    }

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

    const maxSpecs = this.governance.maxSpecialistsPerDepartment;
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
        parse: (raw) => JSON.parse(raw) as ManagerDelegationOutput,
      });

      this.updateEmployee(manager.id, { activeToolName: null });
      this.recordUsage(directiveId, manager, mgrResult);
      const mgrOut = mgrResult.data;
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

    await Promise.all(
      specialistTasksToRun.map(async ({ subtask, specialist, manager }) => {
        subtask.status = 'in_progress';
        subtask.startedAt = new Date().toISOString();
        this.broadcast({ type: 'directive:updated', payload: { ...directive } });

        this.updateEmployee(specialist.id, {
          status: 'working',
          currentTaskId: subtask.id,
          statusNote: `Executing: ${subtask.title}`,
        });

        try {
          // Specialist invokes their best matching specialized role tool with live workspace data
          const pickedTool = selectBestRoleToolForEmployee(specialist, `${subtask.title} ${subtask.brief}`);
          const toolResultText = this.executeScopedTool(
            directiveId,
            specialist,
            pickedTool.toolName,
            pickedTool.args
          );

          const priorMemories =
            specialist.memory.length > 0
              ? `\nYour Prior Episodic Memory:\n${specialist.memory.slice(0, 3).map((m) => `- ${m.summary}`).join('\n')}`
              : '';

          const resolvedEngine = this.resolveExecutionEngine(
            provider,
            specialist.modelProvider === provider && specialist.modelId
              ? specialist.modelId
              : provider === 'gemini'
                ? 'gemini-3.5-flash-lite'
                : model,
            specialist
          );

          const specResult = await invokeModel<string>({
            provider: resolvedEngine.provider,
            model: resolvedEngine.model,
            systemInstruction: `You are ${specialist.name}, ${specialist.role} in the ${subtask.departmentId.toUpperCase()} department at ORBIT HQ.
Available role tools: ${specialist.tools.join(', ')}.
Deliver a concise, concrete, high-signal executive work output (3-5 crisp bullet points, no fluff).${priorMemories}`,
            prompt: `Directive: ${directive.title}
Assigned Subtask: ${subtask.title}
Manager (${manager.name}) Instructions: ${subtask.brief}
Live Tool Result (${pickedTool.toolName}): ${toolResultText}

Produce your concrete deliverable now.`,
          });

          this.recordUsage(directiveId, specialist, specResult);

          subtask.status = 'completed';
          subtask.deliverable = specResult.data;
          subtask.tokensUsed = specResult.totalTokens;
          subtask.costUsd = specResult.estimatedCostUsd;
          subtask.completedAt = new Date().toISOString();

          specialist.taskHistory.unshift({
            id: subtask.id,
            directiveId,
            title: subtask.title,
            status: 'completed',
            outputSummary: specResult.data.slice(0, 4000),
            tokensUsed: specResult.totalTokens,
            costUsd: specResult.estimatedCostUsd,
            completedAt: subtask.completedAt,
          });
          if (specialist.taskHistory.length > 20) specialist.taskHistory.pop();

          this.addMemory(
            specialist.id,
            directiveId,
            `Delivered "${subtask.title}": ${specResult.data.slice(0, 260)}`,
            'deliverable'
          );

          this.updateEmployee(specialist.id, {
            status: 'idle',
            activeToolName: null,
            currentTaskId: null,
            statusNote: `Completed "${subtask.title}" · Ready for next task`,
          });

          this.emitSpeechBubble(specialist.id, `Delivered: ${subtask.title}`);
          this.emitActivity(
            'task_completed',
            `${specialist.name} completed "${subtask.title}" (${specResult.totalTokens.toLocaleString()} tokens).`,
            { employeeId: specialist.id, departmentId: specialist.departmentId, directiveId }
          );
          this.broadcast({ type: 'directive:updated', payload: { ...directive } });
        } catch (subErr: unknown) {
          const errMsg = subErr instanceof Error ? subErr.message : 'Specialist execution failed';
          subtask.status = 'failed';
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
      })
    );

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

    const synthResult = await invokeModel<string>({
      provider,
      model,
      systemInstruction: `You are Aria Vance, Chief Executive Officer of ORBIT HQ.
Synthesize the completed department deliverables into a concise, decision-ready Executive Report with:
1. Executive Outcome (2 sentences)
2. Key Department Deliverables (3-4 crisp bullets)
3. Immediate Next Actions (2-3 concrete bullets)`,
      prompt: `Original Directive: ${directive.prompt}\n\nCompleted Team Deliverables:\n${deliverableDigest}`,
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
      const toolOut = this.executeScopedTool(taskId, emp, pickedTool.toolName, pickedTool.args);
      const resolvedEngine = this.resolveExecutionEngine(input.provider, input.model, emp);

      const priorMemories =
        emp.memory.length > 0
          ? `\nYour Episodic Memory:\n${emp.memory.slice(0, 5).map((m) => `- [${m.category}] ${m.summary}`).join('\n')}`
          : '';

      const result = await invokeModel<string>({
        provider: resolvedEngine.provider,
        model: resolvedEngine.model,
        systemInstruction: `You are ${emp.name}, ${emp.role} in the ${dept?.name ?? emp.departmentId.toUpperCase()} department at ORBIT HQ.
Department focus: ${dept?.description ?? 'Enterprise operations'}.
Your specialized role tools: ${emp.tools.join(', ')}.
Deliver a concrete, actionable, structured work output directly fulfilling the assignment (no fluff or disclaimers).
Match the user's language naturally: if the request is written in Bangla or Banglish, write the deliverable in natural Bangla; if English, write in crisp English.${priorMemories}`,
        prompt: `${input.prompt}\n\nLive Role Tool Output (${pickedTool.toolName}): ${toolOut}`,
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

      if (
        /(status|metric|cost|budget|team|roster|report|kpi|risk|audit|security|pipeline|revenue|sprint|plan)/i.test(
          lower
        )
      ) {
        const picked = selectContextToolForDepartment(emp.departmentId, input.message);
        const toolOut = this.executeScopedTool(chatId, emp, picked.toolName, picked.args);
        usedToolName = picked.toolName;
        toolSummaryBlock = `\nLive Organizational Tool Context (${picked.toolName}): ${toolOut}`;
      }

      const priorMemories =
        emp.memory.length > 0
          ? `\nYour Episodic Memory:\n${emp.memory.slice(0, 6).map((m) => `- [${m.category}] ${m.summary}`).join('\n')}`
          : '';

      const systemInstruction = `You are ${emp.name}, ${emp.role} in the ${dept?.name ?? emp.departmentId} department at ORBIT HQ.
Department focus: ${dept?.description ?? 'Enterprise operations'}.
Your specialized role tools: ${emp.tools.join(', ')}.
You are having a direct 1-on-1 conversation with the company executive/founder inside the ORBIT HQ virtual office.
Communication guidelines:
- Respond naturally, warmly, and concisely like a real senior colleague speaking directly with you (2-5 crisp sentences unless asked for a detailed breakdown).
- Match the user's language naturally: if the user speaks in Bangla or Banglish (Bengali written in Latin script), reply fluently and professionally in that exact style; if they speak English, reply in crisp English.
- Stay grounded in your actual role, department, and live organizational context; never invent fake metrics.${priorMemories}${toolSummaryBlock}`;

      const chatEngine = this.resolveExecutionEngine(input.provider, input.model, emp);
      const result = await invokeChatModel({
        provider: chatEngine.provider,
        model: chatEngine.model,
        systemInstruction,
        history: priorHistory,
        message: input.message.trim(),
      });

      const usage = this.recordUsage(chatId, emp, result);

      const replyMessage: EmployeeChatMessage = {
        id: makeId('msg'),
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
