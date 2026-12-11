import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookMarked,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Phone,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  XCircle,
} from 'lucide-react';
import { downloadMarkdownFile } from '../lib/exportUtils.ts';
import { EmployeePortrait } from './EmployeePortrait.tsx';
import { ModelPickerField } from './ModelPickerField.tsx';
import { RichOutputRenderer } from './RichOutputRenderer.tsx';
import type {
  DepartmentConfig,
  DepartmentId,
  DirectiveRecord,
  DirectiveScope,
  EmployeeRecord,
  ModelProviderId,
  ProviderCapability,
} from '../shared/types.ts';

interface WorkHubViewProps {
  directives: DirectiveRecord[];
  employees: EmployeeRecord[];
  departments: DepartmentConfig[];
  providers: ProviderCapability[];
  defaultProvider: ModelProviderId;
  defaultModel: string;
  onIssueDirective: (input: {
    prompt: string;
    provider: ModelProviderId;
    model: string;
    requireApprovalGate: boolean;
    scope?: DirectiveScope;
    targetDepartments?: DepartmentId[];
  }) => Promise<unknown>;
  onRetryDirective: (directiveId: string) => Promise<unknown>;
  onRetrySubtask: (directiveId: string, subtaskId: string) => Promise<unknown>;
  onAssignDirectTask: (input: {
    employeeId: string;
    prompt: string;
    provider: ModelProviderId;
    model: string;
  }) => Promise<string>;
  onSaveToVault: (input: {
    title: string;
    content: string;
    departmentId: DepartmentId | 'all';
    tags: string[];
  }) => Promise<unknown>;
  onOpenEmployee: (employeeId: string, openVoice?: boolean) => void;
  onOpenSettings: () => void;
  onOpenAnalytics: () => void;
}

type TargetMode = 'all_depts' | 'pick_depts' | 'single_worker';
type FeedFilter = 'directives' | 'worker_outputs';

const QUICK_WORK_TEMPLATES = [
  {
    label: 'Complete Launch Plan',
    mode: 'all_depts' as TargetMode,
    prompt:
      'Create a complete launch plan for our new SaaS/AI product: technical architecture, product roadmap, viral growth campaign, enterprise sales pitch, pricing budget, and security compliance checklist.',
  },
  {
    label: 'Client Proposal & Pricing',
    mode: 'pick_depts' as TargetMode,
    depts: ['sales', 'product', 'finance'] as DepartmentId[],
    prompt:
      'Prepare a client-ready enterprise proposal, scope timeline, and ROI pricing tiers we can send today.',
  },
  {
    label: 'Marketing & Growth Sprint',
    mode: 'pick_depts' as TargetMode,
    depts: ['growth', 'sales'] as DepartmentId[],
    prompt:
      'Build a 14-day multi-channel customer acquisition campaign with cold outreach scripts, landing page copy, and KPI targets.',
  },
  {
    label: 'Bangla Business Brief',
    mode: 'all_depts' as TargetMode,
    prompt:
      'আমাদের নতুন সার্ভিসের জন্য সব ডিপার্টমেন্ট মিলে একটি পূর্ণাঙ্গ বিজনেস প্ল্যান, মার্কেটিং স্ট্র্যাটেজি, প্রাইসিং ও টেকনিক্যাল রোডম্যাপ তৈরি করে জমা দাও।',
  },
];

export function WorkHubView({
  directives,
  employees,
  departments,
  providers,
  defaultProvider,
  defaultModel,
  onIssueDirective,
  onRetryDirective,
  onRetrySubtask,
  onAssignDirectTask,
  onSaveToVault,
  onOpenEmployee,
  onOpenSettings,
  onOpenAnalytics,
}: WorkHubViewProps) {
  const operationalDepts = useMemo(
    () => departments.filter((d) => d.id !== 'exec'),
    [departments]
  );

  const [targetMode, setTargetMode] = useState<TargetMode>('all_depts');
  const [selectedDepts, setSelectedDepts] = useState<DepartmentId[]>(['eng', 'product', 'growth']);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('emp-ceo-01');
  const [workerSearch, setWorkerSearch] = useState('');
  const [prompt, setPrompt] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [provider, setProvider] = useState<ModelProviderId>(defaultProvider);
  const [model, setModel] = useState(defaultModel);
  const [requireApprovalGate, setRequireApprovalGate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitNotice, setSubmitNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(
    null
  );

  const [feedFilter, setFeedFilter] = useState<FeedFilter>('directives');
  const [selectedDirectiveId, setSelectedDirectiveId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedVaultId, setSavedVaultId] = useState<string | null>(null);

  const anyConfigured = useMemo(() => providers.some((p) => p.configured), [providers]);
  const activeProvCap = useMemo(
    () => providers.find((p) => p.id === provider) ?? providers[0],
    [providers, provider]
  );
  const employeeMap = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees]
  );

  const filteredWorkers = useMemo(() => {
    const q = workerSearch.trim().toLowerCase();
    if (!q) return employees.slice(0, 32);
    return employees
      .filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.role.toLowerCase().includes(q) ||
          e.departmentId.toLowerCase().includes(q)
      )
      .slice(0, 32);
  }, [employees, workerSearch]);

  const activeDirective = useMemo(() => {
    if (directives.length === 0) return null;
    if (selectedDirectiveId) {
      return directives.find((d) => d.id === selectedDirectiveId) ?? directives[0];
    }
    return directives[0];
  }, [directives, selectedDirectiveId]);

  const recentWorkerOutputs = useMemo(() => {
    const rows: Array<{
      id: string;
      employee: EmployeeRecord;
      title: string;
      outputSummary: string;
      tokensUsed: number;
      costUsd: number;
      completedAt: string;
    }> = [];
    for (const emp of employees) {
      for (const item of emp.taskHistory) {
        if (!item.outputSummary) continue;
        rows.push({
          id: `${emp.id}_${item.id}`,
          employee: emp,
          title: item.title,
          outputSummary: item.outputSummary,
          tokensUsed: item.tokensUsed,
          costUsd: item.costUsd,
          completedAt: item.completedAt ?? '',
        });
      }
    }
    return rows.sort((a, b) => b.completedAt.localeCompare(a.completedAt)).slice(0, 30);
  }, [employees]);

  const toggleDept = (deptId: DepartmentId) => {
    setSelectedDepts((prev) =>
      prev.includes(deptId) ? prev.filter((d) => d !== deptId) : [...prev, deptId]
    );
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleVaultSave = async (
    id: string,
    title: string,
    content: string,
    departmentId: DepartmentId | 'all'
  ) => {
    await onSaveToVault({
      title: title.slice(0, 120),
      content: content.slice(0, 7800),
      departmentId,
      tags: ['verified-submission', departmentId],
    });
    setSavedVaultId(id);
    window.setTimeout(() => setSavedVaultId((prev) => (prev === id ? null : prev)), 2200);
  };

  const handleStartWork = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = prompt.trim();
    if (!cleaned || submitting) return;
    if (targetMode === 'pick_depts' && selectedDepts.length === 0) {
      setSubmitNotice({ tone: 'err', text: 'Select at least 1 department to assign this work.' });
      return;
    }

    setSubmitting(true);
    setSubmitNotice(null);
    const useProvider = activeProvCap?.configured
      ? provider
      : (providers.find((p) => p.configured)?.id ?? defaultProvider);
    const useModel =
      activeProvCap?.configured && model.trim()
        ? model.trim()
        : (providers.find((p) => p.id === useProvider)?.models[0]?.id ?? defaultModel);

    try {
      if (targetMode === 'single_worker') {
        await onAssignDirectTask({
          employeeId: selectedWorkerId,
          prompt: cleaned,
          provider: useProvider,
          model: useModel,
        });
        const w = employeeMap.get(selectedWorkerId);
        setFeedFilter('worker_outputs');
        setPrompt('');
        setSubmitNotice({
          tone: 'ok',
          text: `${w?.name ?? 'Worker'} completed & submitted the deliverable below!`,
        });
      } else {
        await onIssueDirective({
          prompt: cleaned,
          provider: useProvider,
          model: useModel,
          requireApprovalGate,
          scope: targetMode === 'all_depts' ? 'all' : 'selected',
          targetDepartments: targetMode === 'pick_depts' ? selectedDepts : undefined,
        });
        setFeedFilter('directives');
        setSelectedDirectiveId(null);
        setPrompt('');
        setSubmitNotice({
          tone: 'ok',
          text:
            targetMode === 'all_depts'
              ? 'All 7 departments + CEO Aria Vance are executing & verifying deliverables live!'
              : `Selected ${selectedDepts.length} department(s) are executing & verifying deliverables live!`,
        });
      }
    } catch (err: unknown) {
      setSubmitNotice({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Unable to start task.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const completedCount = activeDirective
    ? activeDirective.subtasks.filter((t) => t.status === 'completed').length
    : 0;
  const totalCount = activeDirective ? activeDirective.subtasks.length : 0;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-6">
      {/* Header + Quick Navigation Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-display text-xl sm:text-2xl font-semibold text-white">
            Tasks & Department Submissions
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400">
            Assign real work to all 7 departments or any worker, track QA verification, and export
            deliverables in one place.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenAnalytics}
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#141820] hover:bg-[#1B212E] border border-white/[0.1] text-xs text-zinc-200 inline-flex items-center gap-1.5"
          >
            <BarChart3 className="w-3.5 h-3.5 text-[#7CA2F0]" />
            <span>Analytics</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#141820] hover:bg-[#1B212E] border border-[#C9A461]/35 text-xs text-[#F2D399] inline-flex items-center gap-1.5"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>API Keys</span>
          </button>
        </div>
      </div>

      {/* Warning if no API key configured yet */}
      {!anyConfigured && (
        <div className="p-4 rounded-xl bg-amber-500/12 border border-amber-400/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Connect an AI API Key first</p>
              <p className="text-amber-200/80 mt-0.5">
                Add your Gemini, OpenRouter, OpenAI, or Custom API key so all 104 workers can
                execute tasks.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#0A0C10] text-xs font-semibold"
          >
            Add API Key Now
          </button>
        </div>
      )}

      {/* Simple 3-Step Work Composer */}
      <form
        onSubmit={handleStartWork}
        className="bg-[#141820] border border-[#C9A461]/30 rounded-2xl p-4 sm:p-6 space-y-4 shadow-xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#C9A461]">
            Step 1 · Choose Who Executes
          </span>
          <span className="text-[11px] font-mono text-zinc-400">
            Active Engine: {defaultProvider} · {defaultModel}
          </span>
        </div>

        {/* 3 Clear Target Mode Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => setTargetMode('all_depts')}
            className={`p-3 rounded-xl border text-left transition-all ${
              targetMode === 'all_depts'
                ? 'bg-[#1B2230] border-[#C9A461] text-white'
                : 'bg-[#0A0C10] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold text-xs">
              <Building2 className="w-4 h-4 text-[#C9A461]" />
              <span>All 7 Departments</span>
            </div>
            <p className="text-[11px] text-zinc-400 mt-1">
              Every department executes & submits verified deliverables + CEO report.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setTargetMode('pick_depts')}
            className={`p-3 rounded-xl border text-left transition-all ${
              targetMode === 'pick_depts'
                ? 'bg-[#1B2230] border-[#7CA2F0] text-white'
                : 'bg-[#0A0C10] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold text-xs">
              <Users className="w-4 h-4 text-[#7CA2F0]" />
              <span>Pick Departments</span>
            </div>
            <p className="text-[11px] text-zinc-400 mt-1">
              Choose specific teams (Eng, Marketing, Sales, Finance, Product, AI, Ops).
            </p>
          </button>

          <button
            type="button"
            onClick={() => setTargetMode('single_worker')}
            className={`p-3 rounded-xl border text-left transition-all ${
              targetMode === 'single_worker'
                ? 'bg-[#1B2230] border-emerald-400 text-white'
                : 'bg-[#0A0C10] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold text-xs">
              <User className="w-4 h-4 text-emerald-400" />
              <span>1-on-1 Worker</span>
            </div>
            <p className="text-[11px] text-zinc-400 mt-1">
              Assign a focused task directly to any of the 104 specialists or managers.
            </p>
          </button>
        </div>

        {/* Conditional Picker for Pick Departments or 1-on-1 Worker */}
        {targetMode === 'pick_depts' && (
          <div className="p-3 rounded-xl bg-[#0A0C10] border border-white/[0.08] space-y-2">
            <span className="text-[11px] font-medium text-zinc-300">
              Select Departments ({selectedDepts.length} selected):
            </span>
            <div className="flex flex-wrap gap-1.5">
              {operationalDepts.map((d) => {
                const picked = selectedDepts.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => toggleDept(d.id)}
                    className={`min-h-[36px] px-3 py-1 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                      picked
                        ? 'bg-[#7CA2F0]/20 border-[#7CA2F0] text-white'
                        : 'bg-[#141820] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {picked && <Check className="w-3.5 h-3.5 text-[#7CA2F0]" />}
                    <span>{d.shortName}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {targetMode === 'single_worker' && (
          <div className="p-3 rounded-xl bg-[#0A0C10] border border-white/[0.08] space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={workerSearch}
                onChange={(e) => setWorkerSearch(e.target.value)}
                placeholder="Search worker by name, role, or department..."
                className="min-h-[40px] bg-[#141820] border border-white/[0.1] rounded-lg px-3 text-xs text-zinc-100 placeholder:text-zinc-500"
              />
              <select
                value={selectedWorkerId}
                onChange={(e) => setSelectedWorkerId(e.target.value)}
                aria-label="Choose AI worker"
                className="min-h-[40px] bg-[#141820] border border-white/[0.1] rounded-lg px-2.5 text-xs text-zinc-100"
              >
                {filteredWorkers.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} — {emp.role} ({emp.departmentId.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Step 2: Prompt + Templates */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#C9A461]">
              Step 2 · Describe the Real Work (Bangla or English)
            </span>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_WORK_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => {
                    setPrompt(tpl.prompt);
                    setTargetMode(tpl.mode);
                    if (tpl.depts) setSelectedDepts(tpl.depts);
                  }}
                  className="min-h-[30px] px-2.5 py-1 rounded-md bg-[#0A0C10] hover:bg-[#1B212E] border border-white/[0.08] text-[11px] text-zinc-300 inline-flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3 text-[#C9A461]" />
                  <span>{tpl.label}</span>
                </button>
              ))}
            </div>
          </div>

          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Write what you want done — e.g. 'Build a complete product launch strategy, pricing model, engineering checklist, and marketing copy in Bangla/English'..."
            className="w-full bg-[#0A0C10] border border-white/[0.12] rounded-xl p-3.5 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/80 resize-y leading-relaxed"
          />
        </div>

        {/* Optional Advanced Engine Override */}
        <div>
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="text-[11px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1"
          >
            {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>Model & Approval Options</span>
          </button>

          {showAdvanced && (
            <div className="mt-2.5 p-3 rounded-xl bg-[#0A0C10] border border-white/[0.08] space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={provider}
                  onChange={(e) => {
                    const next = e.target.value as ModelProviderId;
                    setProvider(next);
                    const first = providers.find((p) => p.id === next)?.models[0]?.id;
                    if (first) setModel(first);
                  }}
                  className="min-h-[40px] bg-[#141820] border border-white/[0.1] rounded-lg px-2.5 text-xs text-zinc-100"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id} disabled={!p.configured}>
                      {p.name} {p.configured ? '' : '(Key Needed)'}
                    </option>
                  ))}
                </select>
                <ModelPickerField
                  providerCap={activeProvCap}
                  value={model}
                  onChange={setModel}
                  ariaLabel="Task model override"
                  className="min-h-[40px] bg-[#141820] border border-white/[0.1] rounded-lg px-2.5 text-xs text-zinc-100"
                />
              </div>

              {targetMode !== 'single_worker' && (
                <label className="flex items-center justify-between gap-2 text-xs text-zinc-300 cursor-pointer">
                  <span>Require my manual approval before teams execute</span>
                  <input
                    type="checkbox"
                    checked={requireApprovalGate}
                    onChange={(e) => setRequireApprovalGate(e.target.checked)}
                    className="w-4 h-4 accent-[#C9A461]"
                  />
                </label>
              )}
            </div>
          )}
        </div>

        {submitNotice && (
          <div
            className={`p-3 rounded-xl text-xs border ${
              submitNotice.tone === 'ok'
                ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200'
                : 'bg-rose-500/12 border-rose-500/35 text-rose-200'
            }`}
          >
            {submitNotice.text}
          </div>
        )}

        <button
          type="submit"
          disabled={!prompt.trim() || submitting}
          className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#F3F4F6] hover:bg-white disabled:opacity-45 text-[#0A0C10] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Executing & Verifying Deliverables...</span>
            </>
          ) : (
            <>
              <Send className="w-4 h-4" />
              <span>
                {targetMode === 'all_depts'
                  ? 'Assign to All 7 Departments & Start Work'
                  : targetMode === 'pick_depts'
                    ? `Assign to ${selectedDepts.length} Selected Department(s)`
                    : 'Assign Task to Selected Worker'}
              </span>
            </>
          )}
        </button>
      </form>

      {/* Switcher between Department Projects & Individual Worker Deliverables */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex p-1 rounded-xl bg-[#141820] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setFeedFilter('directives')}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              feedFilter === 'directives'
                ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Department Projects ({directives.length})
          </button>
          <button
            type="button"
            onClick={() => setFeedFilter('worker_outputs')}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              feedFilter === 'worker_outputs'
                ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            1-on-1 Worker Submissions ({recentWorkerOutputs.length})
          </button>
        </div>
      </div>

      {/* SECTION A: Department Directives & QA Verification Board */}
      {feedFilter === 'directives' && (
        <div className="space-y-4">
          {!activeDirective ? (
            <div className="p-8 rounded-2xl bg-[#141820] border border-white/[0.08] text-center space-y-2">
              <Briefcase className="w-7 h-7 text-[#C9A461] mx-auto" />
              <p className="text-sm font-semibold text-zinc-100">No department tasks run yet</p>
              <p className="text-xs text-zinc-400 max-w-md mx-auto">
                Pick a template above or type any real task — every chosen department will execute,
                verify its submission, and show the full report here.
              </p>
            </div>
          ) : (
            <>
              {directives.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                  {directives.slice(0, 8).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setSelectedDirectiveId(d.id)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs border whitespace-nowrap shrink-0 transition-colors ${
                        d.id === activeDirective.id
                          ? 'bg-[#1D2330] border-[#C9A461]/60 text-white font-medium'
                          : 'bg-[#141820] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {d.title.slice(0, 34)}
                      {d.title.length > 34 ? '…' : ''}
                    </button>
                  ))}
                </div>
              )}

              {/* Directive Overview + Department QA Matrix */}
              <div className="p-4 sm:p-5 rounded-2xl bg-[#141820] border border-white/[0.08] space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-base sm:text-lg font-semibold text-white">
                        {activeDirective.title}
                      </h2>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase ${
                          activeDirective.status === 'completed'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : activeDirective.status === 'failed'
                              ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                              : 'bg-[#7CA2F0]/15 text-[#9EC0FF] border border-[#7CA2F0]/30'
                        }`}
                      >
                        {activeDirective.status}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400">{activeDirective.prompt}</p>
                    <p className="text-[11px] font-mono text-zinc-500">
                      {completedCount}/{totalCount} deliverables submitted ·{' '}
                      {activeDirective.totalTokens.toLocaleString()} tokens · $
                      {activeDirective.estimatedCostUsd.toFixed(4)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {activeDirective.status === 'failed' && (
                      <button
                        type="button"
                        onClick={() => void onRetryDirective(activeDirective.id)}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#C9A461] text-[#0A0C10] text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Retry All</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const md = [
                          `# ${activeDirective.title}`,
                          activeDirective.finalSynthesis,
                          ...activeDirective.subtasks.map(
                            (s) => `## ${s.departmentId.toUpperCase()} — ${s.title}\n\n${s.deliverable}`
                          ),
                        ]
                          .filter(Boolean)
                          .join('\n\n---\n\n');
                        downloadMarkdownFile(`orbit-${activeDirective.title}`, md);
                      }}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0A0C10] hover:bg-[#1B202B] border border-white/[0.1] text-xs text-zinc-200 inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5 text-[#C9A461]" />
                      <span>Export .md</span>
                    </button>
                  </div>
                </div>

                {/* Department QA Verification Summary Grid */}
                {activeDirective.subtasks.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                    {Array.from(new Set(activeDirective.subtasks.map((s) => s.departmentId))).map(
                      (deptId) => {
                        const tasks = activeDirective.subtasks.filter(
                          (s) => s.departmentId === deptId
                        );
                        const done = tasks.filter((s) => s.status === 'completed').length;
                        const failed = tasks.filter((s) => s.status === 'failed').length;
                        const review = activeDirective.departmentReviews?.find(
                          (r) => r.departmentId === deptId
                        );
                        const allOk = done === tasks.length && tasks.length > 0;
                        return (
                          <div
                            key={deptId}
                            className={`p-2.5 rounded-xl border text-xs ${
                              allOk
                                ? 'bg-emerald-500/10 border-emerald-500/30'
                                : failed > 0
                                  ? 'bg-rose-500/10 border-rose-500/30'
                                  : 'bg-[#0A0C10] border-white/[0.08]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1 font-semibold">
                              <span className="uppercase text-zinc-100">{deptId}</span>
                              {allOk ? (
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                              ) : failed > 0 ? (
                                <XCircle className="w-3.5 h-3.5 text-rose-400" />
                              ) : (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#7CA2F0]" />
                              )}
                            </div>
                            <p className="text-[11px] text-zinc-400 mt-1">
                              {done}/{tasks.length} Verified
                            </p>
                            {review && (
                              <p className="text-[10px] text-zinc-500 truncate mt-0.5">
                                {review.managerName}
                              </p>
                            )}
                          </div>
                        );
                      }
                    )}
                  </div>
                )}

                {/* CEO Executive Synthesis */}
                {activeDirective.finalSynthesis && (
                  <div className="rounded-xl bg-[#0A0C10] border border-emerald-500/30 overflow-hidden">
                    <div className="px-4 py-2.5 bg-emerald-500/10 border-b border-emerald-500/20 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-emerald-200 inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        <span>Final CEO Executive Summary</span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void handleVaultSave(
                              activeDirective.id,
                              activeDirective.title,
                              activeDirective.finalSynthesis,
                              'all'
                            )
                          }
                          className="min-h-[30px] px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.15] text-[11px] text-zinc-100 inline-flex items-center gap-1"
                        >
                          <BookMarked className="w-3 h-3 text-[#C9A461]" />
                          <span>
                            {savedVaultId === activeDirective.id ? 'Saved ✓' : 'Save to Vault'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopy(activeDirective.id, activeDirective.finalSynthesis)
                          }
                          className="min-h-[30px] px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.15] text-[11px] text-zinc-100 inline-flex items-center gap-1"
                        >
                          {copiedId === activeDirective.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedId === activeDirective.id ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    </div>
                    <div className="p-4">
                      <RichOutputRenderer text={activeDirective.finalSynthesis} />
                    </div>
                  </div>
                )}

                {/* Individual Department Deliverables */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {activeDirective.subtasks.map((sub) => {
                    const assignee = employeeMap.get(sub.assigneeId);
                    const isRetrying = retryingId === sub.id;
                    return (
                      <div
                        key={sub.id}
                        className="rounded-xl bg-[#0A0C10] border border-white/[0.08] p-4 flex flex-col justify-between space-y-3"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#182030] text-[#9EC0FF]">
                                {sub.departmentId}
                              </span>
                              <h3 className="text-sm font-semibold text-white mt-1.5">
                                {sub.title}
                              </h3>
                              <p className="text-[11px] text-zinc-400">
                                By {assignee?.name ?? sub.assigneeId} ({assignee?.role ?? 'Specialist'})
                              </p>
                            </div>
                            {sub.status === 'completed' ? (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] text-emerald-300 font-medium shrink-0">
                                {sub.qaVerified ? 'Verified ✓' : 'Submitted'}
                              </span>
                            ) : sub.status === 'failed' ? (
                              <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-[10px] text-rose-300 font-medium shrink-0">
                                Failed
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-[#7CA2F0]/15 border border-[#7CA2F0]/30 text-[10px] text-[#9EC0FF] font-medium shrink-0 inline-flex items-center gap-1">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                Working
                              </span>
                            )}
                          </div>

                          {sub.deliverable ? (
                            <div className="pt-2 border-t border-white/[0.06] max-h-64 overflow-y-auto pr-1">
                              <RichOutputRenderer text={sub.deliverable} />
                            </div>
                          ) : (
                            <p className="text-xs text-zinc-400 pt-2 border-t border-white/[0.06]">
                              {sub.brief}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06]">
                          {sub.deliverable && sub.status === 'completed' && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleCopy(sub.id, sub.deliverable)}
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#141820] hover:bg-[#1D2330] text-[11px] text-zinc-200 inline-flex items-center gap-1"
                              >
                                <Copy className="w-3 h-3" />
                                <span>{copiedId === sub.id ? 'Copied' : 'Copy'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleVaultSave(
                                    sub.id,
                                    `${sub.departmentId.toUpperCase()}: ${sub.title}`,
                                    sub.deliverable,
                                    sub.departmentId
                                  )
                                }
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#141820] hover:bg-[#1D2330] text-[11px] text-zinc-200 inline-flex items-center gap-1"
                              >
                                <BookMarked className="w-3 h-3 text-[#C9A461]" />
                                <span>{savedVaultId === sub.id ? 'Saved ✓' : 'Save Vault'}</span>
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={isRetrying}
                            onClick={async () => {
                              setRetryingId(sub.id);
                              try {
                                await onRetrySubtask(activeDirective.id, sub.id);
                              } finally {
                                setRetryingId(null);
                              }
                            }}
                            className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#141820] hover:bg-[#1D2330] text-[11px] text-[#F2D399] inline-flex items-center gap-1 ml-auto"
                          >
                            {isRetrying ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <RotateCcw className="w-3 h-3" />
                            )}
                            <span>{sub.status === 'failed' ? 'Retry Task' : 'Re-run'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* SECTION B: 1-on-1 Worker Submissions */}
      {feedFilter === 'worker_outputs' && (
        <div className="space-y-3">
          {recentWorkerOutputs.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#141820] border border-white/[0.08] text-center space-y-2">
              <User className="w-7 h-7 text-emerald-400 mx-auto" />
              <p className="text-sm font-semibold text-zinc-100">No 1-on-1 worker outputs yet</p>
              <p className="text-xs text-zinc-400">
                Select &ldquo;1-on-1 Worker&rdquo; above to assign a focused task directly to any
                specialist.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {recentWorkerOutputs.map((row) => (
                <div
                  key={row.id}
                  className="p-4 rounded-xl bg-[#141820] border border-white/[0.08] space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <EmployeePortrait employee={row.employee} size="sm" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{row.title}</p>
                        <p className="text-[11px] text-zinc-400 truncate">
                          {row.employee.name} · {row.employee.departmentId.toUpperCase()}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenEmployee(row.employee.id, true)}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 text-[11px] font-medium inline-flex items-center gap-1 shrink-0"
                    >
                      <Phone className="w-3 h-3" />
                      <span>Talk</span>
                    </button>
                  </div>

                  <div className="p-3 rounded-lg bg-[#0A0C10] border border-white/[0.06] max-h-60 overflow-y-auto">
                    <RichOutputRenderer text={row.outputSummary} />
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                    <span>
                      {row.tokensUsed.toLocaleString()} tok · ${row.costUsd.toFixed(4)}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopy(row.id, row.outputSummary)}
                        className="px-2 py-1 rounded bg-[#0A0C10] text-zinc-200 hover:text-white inline-flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedId === row.id ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleVaultSave(
                            row.id,
                            row.title,
                            row.outputSummary,
                            row.employee.departmentId
                          )
                        }
                        className="px-2 py-1 rounded bg-[#0A0C10] text-zinc-200 hover:text-white inline-flex items-center gap-1"
                      >
                        <BookMarked className="w-3 h-3 text-[#C9A461]" />
                        <span>{savedVaultId === row.id ? 'Saved ✓' : 'Save Vault'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
