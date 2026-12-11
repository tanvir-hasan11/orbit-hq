import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Command,
  Copy,
  Download,
  FileText,
  GitBranch,
  Loader2,
  Printer,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Users,
} from 'lucide-react';
import { downloadMarkdownFile } from '../lib/exportUtils.ts';
import { ModelPickerField } from './ModelPickerField.tsx';
import { RichOutputRenderer } from './RichOutputRenderer.tsx';
import type {
  DirectiveRecord,
  DirectiveScope,
  EmployeeRecord,
  ModelProviderId,
  ProviderCapability,
} from '../shared/types.ts';

interface CeoCommandDrawerProps {
  directives: DirectiveRecord[];
  employees: EmployeeRecord[];
  providers: ProviderCapability[];
  defaultProvider: ModelProviderId;
  defaultModel: string;
  pendingApprovalsCount: number;
  onIssueDirective: (input: {
    prompt: string;
    provider: ModelProviderId;
    model: string;
    requireApprovalGate: boolean;
    scope?: DirectiveScope;
  }) => Promise<unknown>;
  onCancelDirective?: (directiveId: string) => Promise<void>;
  onRetryDirective?: (directiveId: string) => Promise<unknown>;
  onSelectEmployee: (employeeId: string) => void;
  onOpenApprovals: () => void;
}

const DIRECTIVE_TEMPLATES = [
  {
    label: 'Launch AI Copilot',
    prompt:
      'Launch a new enterprise AI Copilot tier next quarter: coordinate Engineering, Product, Growth, and Finance to produce a rollout plan, pricing structure, and launch messaging. Gate final public release pricing for human executive approval.',
  },
  {
    label: 'Cut Cloud & API Cost 35%',
    prompt:
      'Audit our cloud infrastructure and LLM API spend across Engineering, AI Research, and Finance to cut unit costs by 35% without degrading p99 latency.',
  },
  {
    label: 'Enterprise Security Audit',
    prompt:
      'Coordinate Engineering, Ops/Compliance, and Sales to prepare a SOC-2 Type II readiness summary and customer security trust package.',
  },
];

export function CeoCommandDrawer({
  directives,
  employees,
  providers,
  defaultProvider,
  defaultModel,
  pendingApprovalsCount,
  onIssueDirective,
  onCancelDirective,
  onRetryDirective,
  onSelectEmployee,
  onOpenApprovals,
}: CeoCommandDrawerProps) {
  const [prompt, setPrompt] = useState('');
  const [scope, setScope] = useState<DirectiveScope>('auto');
  const [provider, setProvider] = useState<ModelProviderId>(defaultProvider);
  const [model, setModel] = useState(defaultModel);
  const [requireApprovalGate, setRequireApprovalGate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [composerOpen, setComposerOpen] = useState(true);
  const [selectedDirectiveId, setSelectedDirectiveId] = useState<string | null>(null);
  const [expandedSubtaskId, setExpandedSubtaskId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  useEffect(() => {
    setProvider(defaultProvider);
    setModel(defaultModel);
  }, [defaultProvider, defaultModel]);

  const employeeMap = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees]
  );

  const activeProviderCap = useMemo(
    () => providers.find((p) => p.id === provider) ?? providers[0],
    [providers, provider]
  );

  const activeDirective = useMemo(() => {
    if (directives.length === 0) return null;
    if (selectedDirectiveId) {
      return directives.find((d) => d.id === selectedDirectiveId) ?? directives[0];
    }
    return directives[0];
  }, [directives, selectedDirectiveId]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Ignore if clipboard unavailable
    }
  };

  const handleExportDirectiveMarkdown = (dir: DirectiveRecord) => {
    const subtasksMd = dir.subtasks
      .map((s) => {
        const assignee = employeeMap.get(s.assigneeId)?.name ?? s.assigneeId;
        return `### ${s.title} (${s.departmentId.toUpperCase()} · ${assignee})\n\n${s.deliverable || s.brief}`;
      })
      .join('\n\n---\n\n');
    const md = [
      `# ORBIT HQ Executive Directive Report`,
      `**Title:** ${dir.title}`,
      `**Status:** ${dir.status.toUpperCase()}`,
      `**Engine:** ${dir.provider} / ${dir.model}`,
      `**Usage:** ${dir.totalTokens.toLocaleString()} tokens · $${dir.estimatedCostUsd.toFixed(4)}`,
      `**Created:** ${new Date(dir.createdAt).toLocaleString()}`,
      '',
      `## Original Prompt`,
      dir.prompt,
      dir.ceoBrief ? `\n## CEO Strategic Plan\n${dir.ceoBrief}` : '',
      dir.finalSynthesis ? `\n## Final CEO Executive Output\n${dir.finalSynthesis}` : '',
      subtasksMd ? `\n## Department Deliverables\n\n${subtasksMd}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    downloadMarkdownFile(`orbit-directive-${dir.title}`, md);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onIssueDirective({ prompt: trimmed, provider, model, requireApprovalGate, scope });
      setPrompt('');
      setSelectedDirectiveId(null);
      setComposerOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const completedCount = activeDirective
    ? activeDirective.subtasks.filter((t) => t.status === 'completed').length
    : 0;
  const totalCount = activeDirective ? activeDirective.subtasks.length : 0;

  const pipelineStep = useMemo(() => {
    if (!activeDirective) return 0;
    if (activeDirective.status === 'completed') return 4;
    if (activeDirective.status === 'awaiting_approval') return 2;
    if (activeDirective.status === 'running' && totalCount > 0) return 3;
    return 1;
  }, [activeDirective, totalCount]);

  return (
    <div className="h-full flex flex-col bg-[#141820] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] bg-[#101319] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-semibold text-white flex items-center gap-2">
            <Command className="w-4 h-4 text-[#C9A461] shrink-0" />
            <span className="truncate">Company Command</span>
          </h2>
          <p className="text-[11px] text-zinc-400 truncate mt-0.5">
            Assign multi-department work to CEO Aria Vance & get full reports
          </p>
        </div>
        {directives.length > 0 && (
          <button
            type="button"
            onClick={() => setComposerOpen((prev) => !prev)}
            className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#1A202C] hover:bg-[#232B3A] border border-white/[0.08] text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1 shrink-0"
          >
            <span>{composerOpen ? 'Hide Form' : 'New Directive'}</span>
            {composerOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-3.5 sm:px-4 py-3.5 space-y-4">
        {/* Pending Approval Alert */}
        {pendingApprovalsCount > 0 && (
          <button
            type="button"
            onClick={onOpenApprovals}
            className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/20 border border-amber-400/40 flex items-center justify-between gap-2 text-left transition-colors"
          >
            <span className="flex items-center gap-2 text-xs font-medium text-amber-200 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate">
                {pendingApprovalsCount} approval{pendingApprovalsCount > 1 ? 's' : ''} paused — tap
                to approve & resume
              </span>
            </span>
            <ArrowRight className="w-4 h-4 text-amber-300 shrink-0" />
          </button>
        )}

        {/* Directive Composer */}
        {composerOpen && (
          <form
            onSubmit={handleSubmit}
            className="p-3.5 rounded-xl bg-[#0C1017] border border-white/[0.08] space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-100">
                New Company Directive
              </span>
              <span className="text-[10px] text-zinc-500">Bangla or English</span>
            </div>

            {/* Quick Template Chips */}
            <div className="flex flex-wrap gap-1.5">
              {DIRECTIVE_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => setPrompt(tpl.prompt)}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#151A25] hover:bg-[#1E2535] border border-white/[0.07] text-[11px] text-zinc-300 hover:text-white inline-flex items-center gap-1.5 transition-colors"
                >
                  <Sparkles className="w-3 h-3 text-[#C9A461] shrink-0" />
                  <span>{tpl.label}</span>
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe a company goal (e.g., 'Launch our mobile app in 30 days with pricing, engineering & marketing plans')..."
              className="w-full bg-[#090B10] border border-white/[0.1] rounded-xl p-3 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/70 resize-none leading-relaxed"
            />

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setScope('auto')}
                className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium border transition-colors ${
                  scope === 'auto'
                    ? 'bg-[#1D2330] border-[#C9A461]/60 text-white'
                    : 'bg-[#090B10] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Smart Team (2–4 Depts)
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium border transition-colors ${
                  scope === 'all'
                    ? 'bg-[#1D2330] border-[#C9A461]/60 text-white'
                    : 'bg-[#090B10] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                All 7 Departments
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={provider}
                onChange={(e) => {
                  const next = e.target.value as ModelProviderId;
                  setProvider(next);
                  const cap = providers.find((p) => p.id === next);
                  const firstModel = cap?.models[0]?.id;
                  if (firstModel) setModel(firstModel);
                }}
                aria-label="Model provider"
                className="min-h-[42px] bg-[#090B10] border border-white/[0.1] rounded-lg px-2.5 text-base sm:text-xs text-zinc-200 focus:outline-none"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id} disabled={!p.configured}>
                    {p.name}
                    {p.configured ? '' : ' (Key Needed)'}
                  </option>
                ))}
              </select>

              <ModelPickerField
                providerCap={activeProviderCap}
                value={model}
                onChange={setModel}
                ariaLabel="Executive model"
                className="min-h-[42px] bg-[#090B10] border border-white/[0.1] rounded-lg px-2.5 text-base sm:text-xs text-zinc-200 focus:outline-none"
              />
            </div>

            <label className="flex items-center justify-between gap-3 px-3 py-2.5 min-h-[42px] rounded-lg bg-[#090B10] border border-white/[0.08] cursor-pointer">
              <span className="text-xs text-zinc-300">
                Pause for my approval before specialists execute
              </span>
              <input
                type="checkbox"
                checked={requireApprovalGate}
                onChange={(e) => setRequireApprovalGate(e.target.checked)}
                className="w-4 h-4 accent-[#C9A461] shrink-0"
              />
            </label>

            <button
              type="submit"
              disabled={!prompt.trim() || submitting}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#C9A461] hover:bg-[#D8B472] disabled:opacity-45 text-[#0A0C10] font-semibold text-xs inline-flex items-center justify-center gap-2 transition-colors"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Mobilizing Leadership Team...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Dispatch to CEO & Teams</span>
                </>
              )}
            </button>
          </form>
        )}

        {/* Empty State Explainer */}
        {!activeDirective ? (
          <div className="p-4 rounded-xl bg-[#0A0C10] border border-white/[0.07] space-y-3">
            <p className="text-xs font-semibold text-zinc-100">
              Two Easy Ways to Give Work in ORBIT HQ
            </p>
            <div className="space-y-2 text-xs text-zinc-400 leading-relaxed">
              <div className="p-2.5 rounded-lg bg-[#121620] border border-white/[0.06]">
                <p className="font-medium text-[#F2D399]">
                  1. Full Team Directive (Right Here)
                </p>
                <p className="text-[11px] mt-0.5">
                  Send a company goal above → CEO Aria Vance calls a boardroom huddle → Managers
                  walk & delegate → Specialists deliver outputs → Full Executive Report appears
                  right here.
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#121620] border border-white/[0.06]">
                <p className="font-medium text-emerald-300">
                  2. 1-on-1 Live Voice Call or Direct Task
                </p>
                <p className="text-[11px] mt-0.5">
                  Tap any of the 104 workers in the 3D office or Staff list to call them live by
                  voice or assign an instant 1-on-1 task.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            {/* Directive Selector if multiple exist */}
            {directives.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {directives.slice(0, 6).map((d) => {
                  const selected = d.id === activeDirective.id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setSelectedDirectiveId(d.id)}
                      className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 border transition-colors ${
                        selected
                          ? 'bg-[#1D2330] border-[#C9A461]/55 text-white'
                          : 'bg-[#0A0C10] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {d.title.slice(0, 26)}
                      {d.title.length > 26 ? '…' : ''}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Active Directive Header + 4-Step Visual Progress Tracker */}
            <div className="p-3.5 rounded-xl bg-[#0C1017] border border-white/[0.08] space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold text-white leading-snug">
                    {activeDirective.title}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-500 tabular-nums mt-1">
                    {activeDirective.totalTokens.toLocaleString()} tok · $
                    {activeDirective.estimatedCostUsd.toFixed(4)}
                  </p>
                </div>
                <span
                  className={`px-2 py-1 rounded-lg text-[10px] font-semibold uppercase tracking-wide shrink-0 ${
                    activeDirective.status === 'completed'
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : activeDirective.status === 'awaiting_approval'
                        ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                        : activeDirective.status === 'failed' || activeDirective.status === 'rejected'
                          ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                          : 'bg-[#6B93E8]/15 text-[#9EC0FF] border border-[#6B93E8]/30'
                  }`}
                >
                  {activeDirective.status.replace('_', ' ')}
                </span>
              </div>

              {/* 4-Step Live Pipeline Bar */}
              <div className="grid grid-cols-4 gap-1 text-[10px]">
                {[
                  { step: 1, label: 'CEO Plan' },
                  { step: 2, label: 'Gate' },
                  { step: 3, label: `Team ${completedCount}/${totalCount || '–'}` },
                  { step: 4, label: 'Output' },
                ].map((s) => {
                  const done = pipelineStep > s.step || (s.step === 4 && activeDirective.status === 'completed');
                  const current = pipelineStep === s.step && activeDirective.status !== 'completed';
                  return (
                    <div
                      key={s.step}
                      className={`px-2 py-1.5 rounded-lg border text-center truncate ${
                        done
                          ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300 font-medium'
                          : current
                            ? 'bg-[#C9A461]/15 border-[#C9A461]/50 text-[#F2D399] font-semibold'
                            : 'bg-[#131722] border-white/[0.06] text-zinc-500'
                      }`}
                    >
                      {s.label}
                    </div>
                  );
                })}
              </div>

              {activeDirective.ceoBrief && (
                <p className="text-xs text-zinc-300 leading-relaxed border-t border-white/[0.06] pt-2.5">
                  {activeDirective.ceoBrief}
                </p>
              )}

              {/* Execution Controls (Cancel / Retry) */}
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/[0.06]">
                {onCancelDirective &&
                  (activeDirective.status === 'running' ||
                    activeDirective.status === 'awaiting_approval') && (
                    <button
                      type="button"
                      disabled={actionBusyId === activeDirective.id}
                      onClick={async () => {
                        setActionBusyId(activeDirective.id);
                        try {
                          await onCancelDirective(activeDirective.id);
                        } finally {
                          setActionBusyId(null);
                        }
                      }}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] font-medium text-rose-200 inline-flex items-center gap-1.5"
                    >
                      <Square className="w-3 h-3" />
                      <span>Cancel Run</span>
                    </button>
                  )}

                {onRetryDirective &&
                  (activeDirective.status === 'failed' || activeDirective.status === 'rejected') && (
                    <button
                      type="button"
                      disabled={actionBusyId === activeDirective.id}
                      onClick={async () => {
                        setActionBusyId(activeDirective.id);
                        try {
                          await onRetryDirective(activeDirective.id);
                          setSelectedDirectiveId(null);
                        } finally {
                          setActionBusyId(null);
                        }
                      }}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#C9A461]/15 hover:bg-[#C9A461]/25 border border-[#C9A461]/40 text-[11px] font-medium text-[#F2D399] inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Retry Directive</span>
                    </button>
                  )}

                <button
                  type="button"
                  onClick={() => handleExportDirectiveMarkdown(activeDirective)}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-zinc-200 inline-flex items-center gap-1.5 ml-auto"
                >
                  <Download className="w-3 h-3 text-[#C9A461]" />
                  <span>Export .md</span>
                </button>
              </div>
            </div>

            {/* Visual Execution Graph / Timeline */}
            {activeDirective.subtasks.length > 0 && (
              <div className="p-3 rounded-xl bg-[#0A0C10] border border-white/[0.07] space-y-2">
                <p className="text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5 text-[#C9A461]" />
                  <span>Execution Flow ({completedCount}/{totalCount} nodes)</span>
                </p>
                <div className="space-y-1.5 pl-2 border-l border-[#C9A461]/30">
                  {activeDirective.subtasks.map((sub) => {
                    const who = employeeMap.get(sub.assigneeId)?.name ?? sub.assigneeId;
                    return (
                      <div key={sub.id} className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              sub.status === 'completed'
                                ? 'bg-emerald-400'
                                : sub.status === 'in_progress'
                                  ? 'bg-[#6B93E8] animate-pulse'
                                  : sub.status === 'failed'
                                    ? 'bg-rose-400'
                                    : 'bg-zinc-600'
                            }`}
                          />
                          <span className="text-zinc-300 truncate">
                            {sub.departmentId.toUpperCase()} · {who}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-zinc-500 shrink-0 tabular-nums">
                          {sub.status}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* PROMINENT FINAL EXECUTIVE OUTPUT (Placed RIGHT AT TOP when completed!) */}
            {activeDirective.finalSynthesis && (
              <div className="rounded-xl bg-[#0D1614] border border-emerald-500/40 overflow-hidden">
                <div className="px-3.5 py-2.5 bg-emerald-500/12 border-b border-emerald-500/20 flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-xs font-semibold text-emerald-200 truncate">
                      Final CEO Executive Output
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleExportDirectiveMarkdown(activeDirective)}
                      className="min-h-[32px] px-2 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-emerald-100 inline-flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" />
                      <span>.md</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="min-h-[32px] px-2 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-emerald-100 inline-flex items-center gap-1"
                    >
                      <Printer className="w-3 h-3" />
                      <span>Print</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(activeDirective.id, activeDirective.finalSynthesis)
                      }
                      className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-emerald-100 inline-flex items-center gap-1"
                    >
                      {copiedId === activeDirective.id ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-300" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy Report</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <div className="p-3.5">
                  <RichOutputRenderer text={activeDirective.finalSynthesis} />
                </div>
              </div>
            )}

            {/* Department Specialist Deliverables */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#7CA2F0]" />
                <span>Department Deliverables ({activeDirective.subtasks.length})</span>
              </h3>

              {activeDirective.subtasks.length === 0 ? (
                <div className="p-3 rounded-xl bg-[#0A0C10] border border-white/[0.06] flex items-center gap-2 text-xs text-zinc-400">
                  <Clock className="w-4 h-4 text-[#C9A461] shrink-0" />
                  <span>
                    {activeDirective.status === 'awaiting_approval'
                      ? 'Waiting for your executive approval before managers delegate tasks.'
                      : 'Department heads are decomposing subtasks for specialists...'}
                  </span>
                </div>
              ) : (
                <div className="space-y-2">
                  {activeDirective.subtasks.map((sub) => {
                    const assignee = employeeMap.get(sub.assigneeId);
                    const isOpen = expandedSubtaskId === sub.id;
                    return (
                      <div
                        key={sub.id}
                        className="rounded-xl bg-[#0A0C10] border border-white/[0.08] overflow-hidden"
                      >
                        <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedSubtaskId(isOpen ? null : sub.id)}
                            className="flex-1 min-w-0 text-left"
                          >
                            <p className="text-xs font-medium text-zinc-100 truncate">
                              {sub.title}
                            </p>
                            <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                              {assignee?.name ?? sub.assigneeId} · {sub.departmentId.toUpperCase()}
                              {sub.qaVerified ? ' · Verified ✓' : ''}
                            </p>
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {sub.status === 'completed' ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                            ) : sub.status === 'in_progress' ? (
                              <Loader2 className="w-4 h-4 animate-spin text-[#7CA2F0]" />
                            ) : (
                              <Clock className="w-4 h-4 text-zinc-500" />
                            )}
                            <button
                              type="button"
                              onClick={() => setExpandedSubtaskId(isOpen ? null : sub.id)}
                              aria-label="Toggle deliverable details"
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                            >
                              {isOpen ? (
                                <ChevronUp className="w-4 h-4" />
                              ) : (
                                <ChevronDown className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="px-3 pb-3 pt-2 border-t border-white/[0.06] bg-[#0D1017] space-y-2.5">
                            {sub.deliverable ? (
                              <>
                                <RichOutputRenderer text={sub.deliverable} />
                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleCopy(sub.id, sub.deliverable)}
                                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#171C26] hover:bg-[#222938] text-[11px] text-zinc-200 inline-flex items-center gap-1.5"
                                  >
                                    {copiedId === sub.id ? (
                                      <>
                                        <Check className="w-3 h-3 text-emerald-400" />
                                        <span>Copied</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3" />
                                        <span>Copy Output</span>
                                      </>
                                    )}
                                  </button>
                                  {assignee && (
                                    <button
                                      type="button"
                                      onClick={() => onSelectEmployee(assignee.id)}
                                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#171C26] hover:bg-[#222938] text-[11px] text-[#E8D2A3] inline-flex items-center gap-1.5"
                                    >
                                      <FileText className="w-3 h-3" />
                                      <span>Open {assignee.name.split(' ')[0]}</span>
                                    </button>
                                  )}
                                </div>
                              </>
                            ) : (
                              <p className="text-xs text-zinc-400">{sub.brief}</p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
