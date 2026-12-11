import { useEffect, useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  Check,
  Copy,
  Pause,
  Play,
  Plus,
  Shield,
  Trash2,
  UserPlus,
  Webhook,
} from 'lucide-react';
import { CustomApiEnginePanel } from './CustomApiEnginePanel.tsx';
import { ModelPickerField } from './ModelPickerField.tsx';
import type {
  AnySecretSlotId,
  CustomApiFormat,
  CustomSecretSlotId,
  DepartmentConfig,
  DepartmentId,
  EmployeeRecord,
  ExecutiveMember,
  ExecutiveRole,
  GovernancePolicy,
  KnowledgeArtifact,
  ModelProviderId,
  ProviderCapability,
  ScheduleCadence,
  ScheduledWorkflow,
  SecretSlotStatus,
} from '../shared/types.ts';

interface WorkflowsGovernanceViewProps {
  workflows: ScheduledWorkflow[];
  governance: GovernancePolicy;
  executiveMembers: ExecutiveMember[];
  connectedViewers: number;
  providers: ProviderCapability[];
  secretSlots: SecretSlotStatus[];
  employees: EmployeeRecord[];
  departments: DepartmentConfig[];
  onCreateWorkflow: (params: {
    name: string;
    prompt: string;
    cadence: ScheduleCadence;
    provider: ModelProviderId;
    model: string;
    requireApprovalGate: boolean;
    followUpMeeting?: boolean;
  }) => Promise<unknown>;
  onToggleWorkflow: (id: string, enabled: boolean) => Promise<void>;
  onRunWorkflowNow: (id: string) => Promise<void>;
  onDeleteWorkflow: (id: string) => Promise<void>;
  knowledgeArtifacts?: KnowledgeArtifact[];
  onCreateKnowledgeArtifact?: (params: {
    title: string;
    content: string;
    departmentId: DepartmentId | 'all';
    tags?: string[];
  }) => Promise<unknown>;
  onDeleteKnowledgeArtifact?: (id: string) => Promise<void>;
  onUpdateGovernance: (patch: Partial<GovernancePolicy>) => Promise<void>;
  onAddExecutiveMember: (name: string, email: string, role: ExecutiveRole) => Promise<void>;
  onRemoveExecutiveMember: (id: string) => Promise<void>;
  onSaveCustomProvider: (params: {
    id?: string;
    name: string;
    baseUrl: string;
    apiFormat: CustomApiFormat;
    authEnvVar: CustomSecretSlotId;
    authHeaderName?: 'Authorization' | 'x-api-key' | 'api-key';
    authScheme?: 'Bearer' | 'raw';
    models: string[];
    inputPer1MUsd?: number;
    outputPer1MUsd?: number;
  }) => Promise<unknown>;
  onDeleteCustomProvider: (providerId: string) => Promise<void>;
  onTestCustomProvider: (providerId: string) => Promise<{
    latencyMs: number;
    model: string;
    sampleReply: string;
  }>;
  onApplyProviderToWorkspace: (params: {
    provider: ModelProviderId;
    model: string;
    specialistModel?: string;
    scope: 'all' | DepartmentId;
  }) => Promise<number>;
  onAddProviderModels: (providerId: ModelProviderId, models: string[]) => Promise<string[]>;
  onRemoveProviderModel: (providerId: ModelProviderId, model: string) => Promise<void>;
  onFetchProviderModels: (providerId: ModelProviderId) => Promise<string[]>;
  onSaveSecretSlot: (slot: AnySecretSlotId, value: string) => Promise<void>;
  onDeleteSecretSlot: (slot: AnySecretSlotId) => Promise<void>;
}

const WORKFLOW_TEMPLATES = [
  {
    name: 'Daily FinOps Spend & Efficiency Brief',
    prompt:
      'Audit current API token utilization across all departments and recommend concrete model routing optimizations to stay within our budget cap.',
    cadence: 'daily' as ScheduleCadence,
  },
  {
    name: 'Hourly Security & Approval Governance Sweep',
    prompt:
      'Review pending human approvals, security controls, and cross-department delivery risks, then brief the executive team.',
    cadence: 'hourly' as ScheduleCadence,
  },
];

export function WorkflowsGovernanceView({
  workflows,
  governance,
  executiveMembers,
  connectedViewers,
  providers,
  secretSlots,
  employees,
  departments,
  onCreateWorkflow,
  onToggleWorkflow,
  onRunWorkflowNow,
  onDeleteWorkflow,
  knowledgeArtifacts = [],
  onCreateKnowledgeArtifact,
  onDeleteKnowledgeArtifact,
  onUpdateGovernance,
  onAddExecutiveMember,
  onRemoveExecutiveMember,
  onSaveCustomProvider,
  onDeleteCustomProvider,
  onTestCustomProvider,
  onApplyProviderToWorkspace,
  onAddProviderModels,
  onRemoveProviderModel,
  onFetchProviderModels,
  onSaveSecretSlot,
  onDeleteSecretSlot,
}: WorkflowsGovernanceViewProps) {
  const [mobileSection, setMobileSection] = useState<'engine' | 'workflows' | 'vault' | 'governance'>(
    'engine'
  );
  const [wfName, setWfName] = useState('');
  const [wfPrompt, setWfPrompt] = useState('');
  const [cadence, setCadence] = useState<ScheduleCadence>('daily');
  const [provider, setProvider] = useState<ModelProviderId>(governance.defaultProvider);
  const [model, setModel] = useState(governance.defaultExecutiveModel);
  const [requireGate, setRequireGate] = useState(true);
  const [followUpMeeting, setFollowUpMeeting] = useState(false);
  const [creatingWf, setCreatingWf] = useState(false);
  const [copiedWebhookId, setCopiedWebhookId] = useState<string | null>(null);

  const [vaultTitle, setVaultTitle] = useState('');
  const [vaultContent, setVaultContent] = useState('');
  const [vaultDept, setVaultDept] = useState<DepartmentId | 'all'>('all');
  const [vaultTags, setVaultTags] = useState('');
  const [savingVault, setSavingVault] = useState(false);

  const [budgetCap, setBudgetCap] = useState(String(governance.budgetCapUsd));
  const [webhookUrl, setWebhookUrl] = useState(governance.notificationWebhookUrl ?? '');
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<ExecutiveRole>('approver');
  const [addingMember, setAddingMember] = useState(false);

  useEffect(() => {
    setProvider(governance.defaultProvider);
    setModel(governance.defaultExecutiveModel);
  }, [governance.defaultProvider, governance.defaultExecutiveModel]);

  useEffect(() => {
    setBudgetCap(String(governance.budgetCapUsd));
  }, [governance.budgetCapUsd]);

  useEffect(() => {
    setWebhookUrl(governance.notificationWebhookUrl ?? '');
  }, [governance.notificationWebhookUrl]);

  const activeProvCap = providers.find((p) => p.id === provider) ?? providers[0];

  const handleCreateWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim() || wfPrompt.trim().length < 4 || creatingWf) return;
    setCreatingWf(true);
    try {
      await onCreateWorkflow({
        name: wfName.trim(),
        prompt: wfPrompt.trim(),
        cadence,
        provider,
        model,
        requireApprovalGate: requireGate,
        followUpMeeting,
      });
      setWfName('');
      setWfPrompt('');
      setFollowUpMeeting(false);
    } catch {
      // Error banner is displayed by useOrbitOffice
    } finally {
      setCreatingWf(false);
    }
  };

  const handleCreateKnowledge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateKnowledgeArtifact || !vaultTitle.trim() || vaultContent.trim().length < 4 || savingVault) {
      return;
    }
    setSavingVault(true);
    try {
      await onCreateKnowledgeArtifact({
        title: vaultTitle.trim(),
        content: vaultContent.trim(),
        departmentId: vaultDept,
        tags: vaultTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setVaultTitle('');
      setVaultContent('');
      setVaultTags('');
    } catch {
      // Error banner handled by hook
    } finally {
      setSavingVault(false);
    }
  };

  const handleCopyWebhook = async (wfId: string) => {
    const url = `${window.location.origin}/api/webhooks/workflows/${wfId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedWebhookId(wfId);
      window.setTimeout(() => setCopiedWebhookId((prev) => (prev === wfId ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSaveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    try {
      await onUpdateGovernance({ notificationWebhookUrl: webhookUrl.trim() });
    } catch {
      // Handled by hook
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(budgetCap);
    if (!Number.isFinite(num) || num < 0.01) return;
    setSavingPolicy(true);
    try {
      await onUpdateGovernance({ budgetCapUsd: num });
    } catch {
      // Error banner is displayed by useOrbitOffice
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberName.trim() || !memberEmail.trim() || addingMember) return;
    setAddingMember(true);
    try {
      await onAddExecutiveMember(memberName.trim(), memberEmail.trim(), memberRole);
      setMemberName('');
      setMemberEmail('');
    } catch {
      // Error banner is displayed by useOrbitOffice
    } finally {
      setAddingMember(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-6 sm:space-y-10">
      <div className="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-xl sm:text-2xl font-semibold text-zinc-100">
            AI Engine, Scheduled Workflows & Governance
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400">
            Connect any Custom AI API to run all 104 workers, automate recurring directives, and
            enforce spend ceilings.
          </p>
        </div>
        <div className="text-xs text-zinc-400">
          Connected Executives:{' '}
          <span className="font-mono tabular-nums text-zinc-100">{connectedViewers}</span>
        </div>
      </div>

      {/* Mobile Segmented Switcher */}
      <div className="lg:hidden grid grid-cols-4 gap-1 p-1 bg-[#141820] border border-white/[0.08] rounded-xl">
        <button
          type="button"
          onClick={() => setMobileSection('engine')}
          className={`min-h-[40px] rounded-lg text-[11px] font-medium transition-colors ${
            mobileSection === 'engine'
              ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          AI Engine
        </button>
        <button
          type="button"
          onClick={() => setMobileSection('workflows')}
          className={`min-h-[40px] rounded-lg text-[11px] font-medium transition-colors ${
            mobileSection === 'workflows'
              ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Workflows ({workflows.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileSection('vault')}
          className={`min-h-[40px] rounded-lg text-[11px] font-medium transition-colors ${
            mobileSection === 'vault'
              ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Vault ({knowledgeArtifacts.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileSection('governance')}
          className={`min-h-[40px] rounded-lg text-[11px] font-medium transition-colors ${
            mobileSection === 'governance'
              ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Guardrails
        </button>
      </div>

      {/* Section 0: Universal Custom AI API & Full-Project Engine */}
      <section className={mobileSection === 'engine' ? 'block' : 'hidden lg:block'}>
        <CustomApiEnginePanel
          providers={providers}
          secretSlots={secretSlots}
          governance={governance}
          employees={employees}
          departments={departments}
          onSaveCustomProvider={onSaveCustomProvider}
          onDeleteCustomProvider={onDeleteCustomProvider}
          onTestCustomProvider={onTestCustomProvider}
          onApplyProviderToWorkspace={onApplyProviderToWorkspace}
          onAddProviderModels={onAddProviderModels}
          onRemoveProviderModel={onRemoveProviderModel}
          onFetchProviderModels={onFetchProviderModels}
          onSaveSecretSlot={onSaveSecretSlot}
          onDeleteSecretSlot={onDeleteSecretSlot}
          onUpdateGovernance={onUpdateGovernance}
        />
      </section>

      {/* Section 1: Scheduled Autonomous Workflows */}
      <section
        className={`${
          mobileSection === 'workflows' ? 'grid' : 'hidden lg:grid'
        } lg:grid-cols-12 gap-5 sm:gap-6 items-start lg:pt-4 lg:border-t lg:border-white/[0.08]`}
      >
        <form
          onSubmit={handleCreateWorkflow}
          className="lg:col-span-5 bg-[#141820] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-zinc-100 inline-flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#C9A461]" />
              <span>Create Scheduled Workflow</span>
            </h2>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {WORKFLOW_TEMPLATES.map((tpl) => (
              <button
                key={tpl.name}
                type="button"
                onClick={() => {
                  setWfName(tpl.name);
                  setWfPrompt(tpl.prompt);
                  setCadence(tpl.cadence);
                }}
                className="min-h-[34px] text-xs text-zinc-300 hover:text-white bg-[#1B202B] hover:bg-[#232938] border border-white/[0.07] px-2.5 py-1.5 rounded-md transition-colors text-left"
              >
                {tpl.name}
              </button>
            ))}
          </div>

          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">Workflow Name</span>
            <input
              type="text"
              value={wfName}
              onChange={(e) => setWfName(e.target.value)}
              maxLength={140}
              placeholder="e.g., Weekly Platform Reliability Brief"
              className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 py-2 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">Executive Directive Prompt</span>
            <textarea
              value={wfPrompt}
              onChange={(e) => setWfPrompt(e.target.value)}
              rows={3}
              maxLength={4000}
              placeholder="Describe the recurring directive Aria Vance should delegate..."
              className="w-full bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 py-2.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75 resize-none"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">Cadence</span>
              <select
                value={cadence}
                onChange={(e) => setCadence(e.target.value as ScheduleCadence)}
                className="w-full min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              >
                <option value="manual">Manual Only</option>
                <option value="every_5m">Every 5 min</option>
                <option value="every_15m">Every 15 min</option>
                <option value="hourly">Hourly</option>
                <option value="daily">Daily</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">Provider</span>
              <select
                value={provider}
                onChange={(e) => {
                  const next = e.target.value as ModelProviderId;
                  setProvider(next);
                  const m = providers.find((p) => p.id === next)?.models[0]?.id;
                  if (m) setModel(m);
                }}
                className="w-full min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="block space-y-1">
              <span className="text-xs text-zinc-400">Model</span>
              <ModelPickerField
                providerCap={activeProvCap}
                value={model}
                onChange={setModel}
                ariaLabel="Workflow model"
                className="min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer min-h-[38px]">
            <input
              type="checkbox"
              checked={requireGate}
              onChange={(e) => setRequireGate(e.target.checked)}
              className="w-4 h-4 rounded border-zinc-600 bg-[#0A0C10] accent-[#C9A461]"
            />
            <span>Pause each scheduled run for human approval</span>
          </label>

          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer min-h-[38px]">
            <input
              type="checkbox"
              checked={followUpMeeting}
              onChange={(e) => setFollowUpMeeting(e.target.checked)}
              className="w-4 h-4 rounded border-zinc-600 bg-[#0A0C10] accent-[#C9A461]"
            />
            <span>Auto-convene boardroom debrief meeting upon completion</span>
          </label>

          <button
            type="submit"
            disabled={creatingWf || wfName.trim().length < 2 || wfPrompt.trim().length < 4}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0A0C10] bg-[#F3F4F6] hover:bg-white disabled:opacity-40 rounded-lg transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{creatingWf ? 'Saving...' : 'Save Workflow'}</span>
          </button>
        </form>

        <div className="lg:col-span-7 space-y-3">
          <h2 className="font-display text-sm font-semibold text-zinc-200">
            Active & Saved Workflows ({workflows.length})
          </h2>
          {workflows.length === 0 ? (
            <div className="bg-[#141820] border border-white/[0.08] rounded-xl p-8 text-center space-y-1.5">
              <p className="text-sm font-medium text-zinc-200">No scheduled workflows configured</p>
              <p className="text-xs text-zinc-400">
                Create a workflow to trigger recurring or one-click executive runs.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {workflows.map((wf) => (
                <div
                  key={wf.id}
                  className="bg-[#141820] border border-white/[0.08] rounded-xl p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-sm font-semibold text-zinc-100 truncate">{wf.name}</h3>
                      <div className="text-xs text-zinc-400 flex items-center gap-2 flex-wrap">
                        <span className={wf.enabled ? 'text-[#34B37E]' : 'text-zinc-500'}>
                          {wf.enabled ? 'Active' : 'Paused'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{wf.cadence}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{wf.model}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{wf.runCount} runs</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onRunWorkflowNow(wf.id)}
                        className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0A0C10] bg-[#F3F4F6] hover:bg-white rounded-md transition-colors whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Run Now</span>
                      </button>
                      {wf.cadence !== 'manual' && (
                        <button
                          type="button"
                          onClick={() => onToggleWorkflow(wf.id, !wf.enabled)}
                          title={wf.enabled ? 'Pause schedule' : 'Resume schedule'}
                          aria-label={wf.enabled ? 'Pause schedule' : 'Resume schedule'}
                          className="min-h-[40px] min-w-[40px] sm:min-h-[34px] sm:min-w-[34px] inline-flex items-center justify-center text-zinc-300 hover:text-white bg-[#1B202B] hover:bg-[#232938] rounded-md transition-colors"
                        >
                          {wf.enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteWorkflow(wf.id)}
                        title="Delete workflow"
                        aria-label="Delete workflow"
                        className="min-h-[40px] min-w-[40px] sm:min-h-[34px] sm:min-w-[34px] inline-flex items-center justify-center text-zinc-400 hover:text-[#D9535F] bg-[#1B202B]/80 rounded-md transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-zinc-300 leading-relaxed">{wf.prompt}</p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {wf.followUpMeeting && (
                        <span className="px-2 py-0.5 rounded bg-[#C9A461]/12 text-[#F2D399] border border-[#C9A461]/30">
                          Auto-Debrief
                        </span>
                      )}
                      {wf.runHistory?.slice(0, 4).map((run) => (
                        <span
                          key={run.directiveId}
                          className={`px-2 py-0.5 rounded font-mono text-[10px] ${
                            run.status === 'completed'
                              ? 'bg-emerald-500/12 text-emerald-300'
                              : run.status === 'failed' || run.status === 'rejected'
                                ? 'bg-rose-500/12 text-rose-300'
                                : 'bg-[#6B93E8]/12 text-[#9EC0FF]'
                          }`}
                        >
                          {run.status}
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyWebhook(wf.id)}
                      className="inline-flex items-center gap-1 text-zinc-400 hover:text-white px-2 py-1 rounded bg-[#0A0C10] border border-white/[0.08]"
                    >
                      {copiedWebhookId === wf.id ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" />
                          <span>Webhook Copied</span>
                        </>
                      ) : (
                        <>
                          <Webhook className="w-3 h-3 text-[#C9A461]" />
                          <span>Copy Webhook URL</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Section 1B: Shared Company Knowledge Vault */}
      {onCreateKnowledgeArtifact && (
        <section
          className={`${
            mobileSection === 'vault' ? 'grid' : 'hidden lg:grid'
          } lg:grid-cols-12 gap-5 sm:gap-6 items-start lg:pt-4 lg:border-t lg:border-white/[0.08]`}
        >
          <form
            onSubmit={handleCreateKnowledge}
            className="lg:col-span-5 bg-[#141820] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-3.5"
          >
            <div className="space-y-1">
              <h2 className="font-display text-sm font-semibold text-zinc-100 inline-flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#C9A461]" />
                <span>Company Knowledge Vault</span>
              </h2>
              <p className="text-xs text-zinc-400">
                Pin SOPs, brand voice, pricing policies, or technical context shared across AI teams.
              </p>
            </div>

            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">Document Title</span>
              <input
                type="text"
                value={vaultTitle}
                onChange={(e) => setVaultTitle(e.target.value)}
                maxLength={140}
                placeholder="e.g., Q4 Enterprise SLA & Pricing Guardrails"
                className="w-full min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 py-2 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
              />
            </label>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Scope</span>
                <select
                  value={vaultDept}
                  onChange={(e) => setVaultDept(e.target.value as DepartmentId | 'all')}
                  className="w-full min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
                >
                  <option value="all">Company-Wide</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.shortName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Tags (comma-sep)</span>
                <input
                  type="text"
                  value={vaultTags}
                  onChange={(e) => setVaultTags(e.target.value)}
                  placeholder="pricing, sla, policy"
                  className="w-full min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 py-2 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">Pinned Context</span>
              <textarea
                value={vaultContent}
                onChange={(e) => setVaultContent(e.target.value)}
                rows={4}
                maxLength={8000}
                placeholder="Paste authoritative specs, guidelines, metrics, or product rules..."
                className="w-full bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 py-2.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75 resize-none"
              />
            </label>

            <button
              type="submit"
              disabled={savingVault || vaultTitle.trim().length < 2 || vaultContent.trim().length < 4}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0A0C10] bg-[#C9A461] hover:bg-[#D8B472] disabled:opacity-40 rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{savingVault ? 'Pinning...' : 'Pin to Knowledge Vault'}</span>
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            <h2 className="font-display text-sm font-semibold text-zinc-200">
              Pinned Knowledge Documents ({knowledgeArtifacts.length})
            </h2>
            {knowledgeArtifacts.length === 0 ? (
              <div className="bg-[#141820] border border-white/[0.08] rounded-xl p-8 text-center space-y-1.5">
                <p className="text-sm font-medium text-zinc-200">Knowledge Vault is empty</p>
                <p className="text-xs text-zinc-400">
                  Add company docs on the left or ask AI agents to save research deliverables here.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {knowledgeArtifacts.map((doc) => (
                  <div
                    key={doc.id}
                    className="bg-[#141820] border border-white/[0.08] rounded-xl p-4 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-zinc-100 truncate">{doc.title}</p>
                        <p className="text-[11px] text-zinc-400">
                          {doc.departmentId === 'all'
                            ? 'Company-Wide'
                            : doc.departmentId.toUpperCase()}{' '}
                          · {doc.createdBy}
                          {doc.tags.length > 0 ? ` · ${doc.tags.join(', ')}` : ''}
                        </p>
                      </div>
                      {onDeleteKnowledgeArtifact && (
                        <button
                          type="button"
                          onClick={() => void onDeleteKnowledgeArtifact(doc.id)}
                          aria-label={`Delete ${doc.title}`}
                          className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center text-zinc-400 hover:text-rose-400 bg-[#1B202B] rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap line-clamp-4">
                      {doc.content}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Section 2: Governance Guardrails & Executive Role Access */}
      <section
        className={`${
          mobileSection === 'governance' ? 'grid' : 'hidden lg:grid'
        } lg:grid-cols-2 gap-5 sm:gap-6 lg:pt-4 lg:border-t lg:border-white/[0.08]`}
      >
        {/* Policy Controls */}
        <div className="bg-[#141820] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-5">
          <div className="space-y-1">
            <h2 className="font-display text-sm font-semibold text-zinc-100 inline-flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#C9A461]" />
              <span>Orchestration & Cost Guardrails</span>
            </h2>
            <p className="text-xs text-zinc-400">
              Enforced directly on the Node.js orchestrator before every directive and delegation.
            </p>
          </div>

          <form onSubmit={handleSaveBudget} className="flex flex-col sm:flex-row sm:items-end gap-2.5 sm:gap-3">
            <label className="flex-1 space-y-1">
              <span className="text-xs text-zinc-400">Session API Budget Cap (USD)</span>
              <input
                type="number"
                step="0.10"
                min="0.01"
                max="10000"
                value={budgetCap}
                onChange={(e) => setBudgetCap(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 py-2 text-base sm:text-xs font-mono tabular-nums text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              />
            </label>
            <button
              type="submit"
              disabled={savingPolicy}
              className="min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-medium text-zinc-100 bg-[#1B202B] hover:bg-[#232938] border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap"
            >
              {savingPolicy ? 'Saving...' : 'Update Cap'}
            </button>
          </form>

          <div className="space-y-3 text-xs">
            <label className="flex items-center justify-between gap-4 cursor-pointer min-h-[40px]">
              <span className="text-zinc-300">
                Auto-require human approval when cumulative API spend reaches cap
              </span>
              <input
                type="checkbox"
                checked={governance.autoGateOverBudget}
                onChange={(e) => onUpdateGovernance({ autoGateOverBudget: e.target.checked })}
                className="w-4 h-4 shrink-0 rounded border-zinc-600 bg-[#0A0C10] accent-[#C9A461]"
              />
            </label>

            <label className="flex items-center justify-between gap-4 cursor-pointer min-h-[40px]">
              <span className="text-zinc-300">
                Auto-gate directives flagged as high risk by AI CEO
              </span>
              <input
                type="checkbox"
                checked={governance.autoGateHighRisk}
                onChange={(e) => onUpdateGovernance({ autoGateHighRisk: e.target.checked })}
                className="w-4 h-4 shrink-0 rounded border-zinc-600 bg-[#0A0C10] accent-[#C9A461]"
              />
            </label>

            <label className="flex items-center justify-between gap-4 cursor-pointer min-h-[40px]">
              <span className="text-zinc-300">
                Hard Budget Stop (block new directives & workflows if spend reaches cap)
              </span>
              <input
                type="checkbox"
                checked={Boolean(governance.hardBudgetStop)}
                onChange={(e) => onUpdateGovernance({ hardBudgetStop: e.target.checked })}
                className="w-4 h-4 shrink-0 rounded border-zinc-600 bg-[#0A0C10] accent-[#C9A461]"
              />
            </label>

            <form onSubmit={handleSaveWebhook} className="pt-2 border-t border-white/[0.06] space-y-1.5">
              <span className="text-xs text-zinc-400 block">
                Outbound Webhook Alert URL (Slack / Discord / Zapier)
              </span>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://hooks.slack.com/services/..."
                  className="flex-1 min-w-0 min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 py-1.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
                />
                <button
                  type="submit"
                  disabled={savingPolicy}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-zinc-100 bg-[#1B202B] hover:bg-[#232938] border border-white/[0.08] rounded-lg shrink-0"
                >
                  Save Hook
                </button>
              </div>
            </form>

            <div className="flex items-center justify-between gap-4 pt-1">
              <span className="text-zinc-300">Max specialists delegated per department</span>
              <div className="flex items-center gap-1 p-0.5 bg-[#0A0C10] border border-white/[0.08] rounded-lg shrink-0">
                {([1, 2] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => onUpdateGovernance({ maxSpecialistsPerDepartment: n })}
                    className={`min-h-[36px] min-w-[36px] px-3 py-1 text-xs font-mono rounded-md transition-colors ${
                      governance.maxSpecialistsPerDepartment === n
                        ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Multi-User Executive Roles */}
        <div className="bg-[#141820] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-sm font-semibold text-zinc-100 inline-flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#C9A461]" />
              <span>Executive Permissions & Access Control</span>
            </h2>
            <p className="text-xs text-zinc-400">
              Manage workspace roles for directive approvals and operational oversight.
            </p>
          </div>

          <form onSubmit={handleAddMember} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
              placeholder="Name"
              maxLength={80}
              className="sm:col-span-4 min-h-[44px] sm:min-h-[36px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 sm:px-2.5 py-2 sm:py-1.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
            />
            <input
              type="email"
              value={memberEmail}
              onChange={(e) => setMemberEmail(e.target.value)}
              placeholder="email@company.com"
              maxLength={120}
              className="sm:col-span-4 min-h-[44px] sm:min-h-[36px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 sm:px-2.5 py-2 sm:py-1.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
            />
            <div className="grid grid-cols-2 sm:contents gap-2">
              <select
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value as ExecutiveRole)}
                className="sm:col-span-2 min-h-[44px] sm:min-h-[36px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 sm:px-2 py-1.5 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              >
                <option value="approver">Approver</option>
                <option value="observer">Observer</option>
              </select>
              <button
                type="submit"
                disabled={addingMember || !memberName.trim() || !memberEmail.trim()}
                className="sm:col-span-2 min-h-[44px] sm:min-h-[36px] px-3 py-1.5 text-xs font-semibold text-[#0A0C10] bg-[#F3F4F6] hover:bg-white disabled:opacity-40 rounded-lg transition-colors"
              >
                Add
              </button>
            </div>
          </form>

          <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-lg bg-[#0A0C10]">
            {executiveMembers.map((m) => (
              <div key={m.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-zinc-100 truncate">{m.name}</p>
                  <p className="text-[11px] text-zinc-400 truncate">{m.email}</p>
                </div>
                <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                  <span className="capitalize text-zinc-300 font-medium">{m.role}</span>
                  {m.role !== 'owner' && (
                    <button
                      type="button"
                      onClick={() => onRemoveExecutiveMember(m.id)}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-zinc-500 hover:text-[#D9535F] transition-colors"
                      title="Remove member"
                      aria-label={`Remove ${m.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
