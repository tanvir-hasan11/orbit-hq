import { useMemo, useState } from 'react';
import { Download, Search, Wrench, X } from 'lucide-react';
import { motion } from 'motion/react';
import type { SavedCloudHistory } from '../lib/firestoreSync.ts';
import type {
  DepartmentConfig,
  DirectiveRecord,
  EmployeeRecord,
  GovernancePolicy,
  ProviderCapability,
  ToolExecutionRecord,
  UsageLedgerEntry,
} from '../shared/types.ts';

interface AnalyticsViewProps {
  departments: DepartmentConfig[];
  employees: EmployeeRecord[];
  directives: DirectiveRecord[];
  usageLedger: UsageLedgerEntry[];
  toolExecutions: ToolExecutionRecord[];
  governance: GovernancePolicy;
  providers: ProviderCapability[];
  cloudHistory: SavedCloudHistory | null;
  signedInEmail: string | null;
  onSignIn: () => void;
}

type MobileAnalyticsSection = 'overview' | 'departments' | 'logs';

function escapeCsvCell(value: string | number): string {
  const s = String(value);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function AnalyticsView({
  departments,
  employees,
  directives,
  usageLedger,
  toolExecutions,
  governance,
  providers,
  cloudHistory,
  signedInEmail,
  onSignIn,
}: AnalyticsViewProps) {
  const [ledgerQuery, setLedgerQuery] = useState('');
  const [mobileSection, setMobileSection] = useState<MobileAnalyticsSection>('overview');

  const totalInvocations = usageLedger.length;
  const totalTokens = usageLedger.reduce((acc, u) => acc + u.totalTokens, 0);
  const totalSpendUsd = usageLedger.reduce((acc, u) => acc + u.estimatedCostUsd, 0);
  const avgLatencyMs =
    totalInvocations > 0
      ? Math.round(usageLedger.reduce((acc, u) => acc + u.latencyMs, 0) / totalInvocations)
      : 0;

  const budgetPct = Math.min(
    100,
    governance.budgetCapUsd > 0 ? (totalSpendUsd / governance.budgetCapUsd) * 100 : 0
  );

  const deptRows = departments.map((dept) => {
    const deptEmps = employees.filter((e) => e.departmentId === dept.id);
    const activeCount = deptEmps.filter((e) => e.status !== 'idle').length;
    const deptUsage = usageLedger.filter((u) => u.departmentId === dept.id);
    const tokens = deptUsage.reduce((a, u) => a + u.totalTokens, 0);
    const spend = deptUsage.reduce((a, u) => a + u.estimatedCostUsd, 0);
    const completedTasks = deptEmps.reduce((a, e) => a + e.taskHistory.length, 0);
    return {
      dept,
      headcount: deptEmps.length,
      activeCount,
      completedTasks,
      invocations: deptUsage.length,
      tokens,
      spend,
    };
  });

  const maxDeptTokens = Math.max(1, ...deptRows.map((r) => r.tokens));

  const providerBenchmarks = useMemo(() => {
    const grouped = new Map<
      string,
      {
        provider: string;
        model: string;
        calls: number;
        tokens: number;
        costUsd: number;
        totalLatency: number;
      }
    >();
    for (const u of usageLedger) {
      const key = `${u.provider}::${u.model}`;
      const cur = grouped.get(key) ?? {
        provider: providers.find((p) => p.id === u.provider)?.name ?? u.provider,
        model: u.model,
        calls: 0,
        tokens: 0,
        costUsd: 0,
        totalLatency: 0,
      };
      cur.calls += 1;
      cur.tokens += u.totalTokens;
      cur.costUsd += u.estimatedCostUsd;
      cur.totalLatency += u.latencyMs;
      grouped.set(key, cur);
    }
    return Array.from(grouped.values()).sort((a, b) => b.tokens - a.tokens);
  }, [usageLedger, providers]);

  const filteredLedger = useMemo(() => {
    const q = ledgerQuery.trim().toLowerCase();
    if (!q) return usageLedger;
    return usageLedger.filter(
      (entry) =>
        entry.employeeName.toLowerCase().includes(q) ||
        entry.departmentId.toLowerCase().includes(q) ||
        entry.model.toLowerCase().includes(q) ||
        entry.provider.toLowerCase().includes(q)
    );
  }, [usageLedger, ledgerQuery]);

  const exportCsv = () => {
    const header = [
      'Timestamp',
      'Employee',
      'Department',
      'Provider',
      'Model',
      'PromptTokens',
      'CompletionTokens',
      'TotalTokens',
      'LatencyMs',
      'EstimatedCostUsd',
    ];
    const lines = [
      header.join(','),
      ...usageLedger.map((u) =>
        [
          u.createdAt,
          u.employeeName,
          u.departmentId,
          u.provider,
          u.model,
          u.promptTokens,
          u.completionTokens,
          u.totalTokens,
          u.latencyMs,
          u.estimatedCostUsd.toFixed(6),
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `orbit-hq-usage-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const showOverview = mobileSection === 'overview';
  const showDepartments = mobileSection === 'departments';
  const showLogs = mobileSection === 'logs';

  return (
    <div className="w-full max-w-6xl mx-auto px-3.5 sm:px-6 py-4 sm:py-8 space-y-5 sm:space-y-8 overflow-x-hidden">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
        <div className="space-y-1 min-w-0">
          <h1 className="font-display text-lg sm:text-2xl font-semibold text-zinc-100 leading-snug">
            Operations Analytics & Cost Monitor
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
            Real-time accounting from server-side model calls and tool executions.
          </p>
        </div>

        <div className="flex flex-col xs:flex-row sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-4 shrink-0">
          <div className="text-xs text-zinc-400 flex items-center gap-2">
            <span>
              Directives:{' '}
              <span className="font-mono tabular-nums text-zinc-100">{directives.length}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Tools:{' '}
              <span className="font-mono tabular-nums text-zinc-100">{toolExecutions.length}</span>
            </span>
          </div>
          <button
            type="button"
            disabled={usageLedger.length === 0}
            onClick={exportCsv}
            className="w-full sm:w-auto min-h-[42px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-200 bg-[#1B202B] hover:bg-[#232938] border border-white/[0.08] disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Download CSV</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Strip (Always visible, 100% overflow-safe on 360px phones) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="min-w-0 bg-[#141820] border border-white/[0.08] rounded-xl p-3 sm:p-4 space-y-1">
          <p className="text-[11px] sm:text-xs text-zinc-400 truncate">Model Calls</p>
          <p className="font-mono tabular-nums text-lg sm:text-2xl font-semibold text-zinc-100 truncate">
            {totalInvocations.toLocaleString()}
          </p>
        </div>

        <div className="min-w-0 bg-[#141820] border border-white/[0.08] rounded-xl p-3 sm:p-4 space-y-1">
          <p className="text-[11px] sm:text-xs text-zinc-400 truncate">Total Tokens</p>
          <p className="font-mono tabular-nums text-lg sm:text-2xl font-semibold text-zinc-100 truncate">
            {totalTokens.toLocaleString()}
          </p>
        </div>

        <div className="min-w-0 bg-[#141820] border border-white/[0.08] rounded-xl p-3 sm:p-4 space-y-1.5 sm:space-y-2">
          <div className="flex items-center justify-between text-[11px] sm:text-xs gap-1 min-w-0">
            <span className="text-zinc-400 truncate">API Spend</span>
            <span className="font-mono tabular-nums text-zinc-500 shrink-0 text-[10px] sm:text-xs">
              /${governance.budgetCapUsd.toFixed(2)}
            </span>
          </div>
          <p className="font-mono tabular-nums text-base sm:text-2xl font-semibold text-[#34B37E] truncate">
            ${totalSpendUsd.toFixed(5)}
          </p>
          <div className="w-full h-1.5 bg-[#0A0C10] rounded-full overflow-hidden">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${Math.max(budgetPct, totalSpendUsd > 0 ? 2 : 0)}%` }}
              transition={{ duration: 0.4, ease: 'easeOut' }}
              className={`h-full ${budgetPct >= 90 ? 'bg-[#D49A3A]' : 'bg-[#34B37E]'}`}
            />
          </div>
        </div>

        <div className="min-w-0 bg-[#141820] border border-white/[0.08] rounded-xl p-3 sm:p-4 space-y-1">
          <p className="text-[11px] sm:text-xs text-zinc-400 truncate">Avg Latency</p>
          <p className="font-mono tabular-nums text-lg sm:text-2xl font-semibold text-zinc-100 truncate">
            {avgLatencyMs > 0 ? `${avgLatencyMs.toLocaleString()} ms` : '—'}
          </p>
        </div>
      </div>

      {/* FinOps Provider & Model Benchmark */}
      {providerBenchmarks.length > 0 && (
        <section className="min-w-0 bg-[#141820] border border-white/[0.08] rounded-xl p-3.5 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-zinc-200">
              Provider & Model FinOps Benchmark
            </h2>
            <span className="text-[11px] font-mono text-zinc-500">
              {providerBenchmarks.length} active routes
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-zinc-400">
                  <th className="py-2 pr-3 font-medium">Provider / Model</th>
                  <th className="py-2 px-3 font-medium text-right">Calls</th>
                  <th className="py-2 px-3 font-medium text-right">Avg Latency</th>
                  <th className="py-2 px-3 font-medium text-right">Tokens</th>
                  <th className="py-2 pl-3 font-medium text-right">Cost / 1K tok</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {providerBenchmarks.map((row) => {
                  const avgLat = Math.round(row.totalLatency / Math.max(1, row.calls));
                  const per1k = row.tokens > 0 ? (row.costUsd / row.tokens) * 1000 : 0;
                  return (
                    <tr key={`${row.provider}-${row.model}`} className="text-zinc-200">
                      <td className="py-2 pr-3 font-mono text-[11px]">
                        <span className="text-zinc-400">{row.provider}</span> · {row.model}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{row.calls}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-zinc-300">
                        {avgLat.toLocaleString()} ms
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {row.tokens.toLocaleString()}
                      </td>
                      <td className="py-2 pl-3 text-right font-mono tabular-nums text-emerald-300">
                        ${per1k.toFixed(4)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Mobile Section Switcher (< md) so narrow phones stay clean and fast to scan */}
      <div className="md:hidden grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#141820] border border-white/[0.08]">
        {(
          [
            { id: 'overview', label: 'Charts & Cloud' },
            { id: 'departments', label: 'Departments' },
            { id: 'logs', label: `Logs (${usageLedger.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMobileSection(tab.id)}
            className={`min-h-[40px] px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors truncate ${
              mobileSection === tab.id
                ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Department Token Distribution Chart */}
      <section
        className={`${
          showOverview ? 'block' : 'hidden md:block'
        } min-w-0 bg-[#141820] border border-white/[0.08] rounded-xl p-3.5 sm:p-5 space-y-4`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-zinc-200">
            Token Consumption by Department
          </h2>
          <span className="text-[11px] sm:text-xs font-mono tabular-nums text-zinc-400">
            Peak: {maxDeptTokens > 1 ? `${maxDeptTokens.toLocaleString()} tok` : '0 tok'}
          </span>
        </div>
        <div className="space-y-3 sm:space-y-2.5">
          {deptRows.map((row) => {
            const pct = row.tokens > 0 ? Math.max(3, (row.tokens / maxDeptTokens) * 100) : 0;
            return (
              <div
                key={row.dept.id}
                className="flex flex-col sm:grid sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3 text-xs min-w-0"
              >
                <div className="flex items-center justify-between gap-2 sm:contents min-w-0">
                  <span className="sm:col-span-2 text-zinc-200 sm:text-zinc-300 font-medium sm:font-normal truncate">
                    {row.dept.shortName}
                  </span>
                  <span className="sm:hidden font-mono tabular-nums text-[11px] text-zinc-400 shrink-0">
                    {row.tokens.toLocaleString()} tok · ${row.spend.toFixed(4)}
                  </span>
                </div>
                <div className="sm:col-span-7 h-2.5 bg-[#0A0C10] border border-white/[0.07] rounded overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${pct}%` }}
                    transition={{ duration: 0.45, ease: 'easeOut' }}
                    className="h-full rounded"
                    style={{ backgroundColor: row.dept.accentHex }}
                  />
                </div>
                <span className="hidden sm:block sm:col-span-3 text-right font-mono tabular-nums text-zinc-400 truncate">
                  {row.tokens.toLocaleString()} tok · ${row.spend.toFixed(4)}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Model Provider Adapters & Cloud Persistence */}
      <div
        className={`${
          showOverview ? 'grid' : 'hidden md:grid'
        } grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 min-w-0`}
      >
        <section className="space-y-3 min-w-0">
          <h2 className="font-display text-sm font-semibold text-zinc-200">
            Configured AI Model Providers
          </h2>
          <div className="border border-white/[0.08] rounded-xl divide-y divide-white/[0.06] bg-[#141820] overflow-hidden">
            {providers.map((p) => (
              <div
                key={p.id}
                className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs min-w-0"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 sm:block">
                    <p className="font-medium text-zinc-100 truncate">{p.name}</p>
                    <span
                      className={`sm:hidden text-[11px] shrink-0 ${
                        p.configured ? 'text-[#34B37E] font-medium' : 'text-zinc-500'
                      }`}
                    >
                      {p.configured ? 'Connected' : 'No Key'}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 font-mono break-all sm:truncate">
                    {p.models.map((m) => m.id).join(' · ')}
                  </p>
                </div>
                <span
                  className={`hidden sm:inline shrink-0 ${
                    p.configured ? 'text-[#34B37E] font-medium' : 'text-zinc-500'
                  }`}
                >
                  {p.configured ? 'Connected' : 'Not Configured'}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-3 min-w-0">
          <h2 className="font-display text-sm font-semibold text-zinc-200">
            Firestore Cloud Workspace History
          </h2>
          <div className="border border-white/[0.08] rounded-xl p-3.5 sm:p-4 bg-[#141820] space-y-3 text-xs min-w-0 overflow-hidden">
            {!signedInEmail ? (
              <div className="space-y-3 py-1">
                <p className="text-zinc-300 leading-relaxed">
                  Sign in with Google to persist directives, scheduled workflows, agent memories,
                  approval logs, and API spend records to your private Firestore database.
                </p>
                <button
                  type="button"
                  onClick={onSignIn}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 font-semibold text-[#0A0C10] bg-[#F3F4F6] hover:bg-white rounded-lg transition-colors"
                >
                  Sign In with Google
                </button>
              </div>
            ) : (
              <div className="space-y-3 min-w-0">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-zinc-400 min-w-0">
                  <span className="truncate">Signed in as {signedInEmail}</span>
                  <span className="font-mono tabular-nums text-zinc-200 shrink-0">
                    {cloudHistory?.directivesCount ?? 0} saved directives
                  </span>
                </div>
                {cloudHistory && cloudHistory.recentDirectives.length > 0 ? (
                  <div className="divide-y divide-white/[0.06] border-t border-white/[0.08] pt-2">
                    {cloudHistory.recentDirectives.slice(0, 5).map((d) => (
                      <div
                        key={d.id}
                        className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 min-w-0"
                      >
                        <span className="text-zinc-200 truncate">{d.title}</span>
                        <span className="font-mono tabular-nums text-[11px] text-zinc-400 shrink-0">
                          {d.totalTokens.toLocaleString()} tok · ${d.estimatedCostUsd.toFixed(5)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-zinc-500">
                    No directives archived yet. Completed directives automatically sync to
                    Firestore.
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Department Cost & Utilization Breakdown */}
      <section className={`${showDepartments ? 'block' : 'hidden md:block'} space-y-3 min-w-0`}>
        <h2 className="font-display text-sm font-semibold text-zinc-200">
          Department Workforce & Spend Breakdown
        </h2>

        {/* Mobile cards (2x2 clean stat grid so numbers never crush on 360px phones) */}
        <div className="md:hidden grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {deptRows.map((row) => (
            <div
              key={row.dept.id}
              className="min-w-0 bg-[#141820] border border-white/[0.08] rounded-xl p-3.5 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="font-medium text-zinc-100 truncate">{row.dept.name}</span>
                <span className="font-mono tabular-nums text-[#34B37E] font-medium shrink-0">
                  ${row.spend.toFixed(5)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.06] text-[11px]">
                <div className="flex items-center justify-between bg-[#0A0C10] rounded-lg px-2.5 py-1.5">
                  <span className="text-zinc-500">Staff</span>
                  <span className="font-mono tabular-nums text-zinc-200">{row.headcount}</span>
                </div>
                <div className="flex items-center justify-between bg-[#0A0C10] rounded-lg px-2.5 py-1.5">
                  <span className="text-zinc-500">Active</span>
                  <span className="font-mono tabular-nums text-[#7CA2F0]">{row.activeCount}</span>
                </div>
                <div className="flex items-center justify-between bg-[#0A0C10] rounded-lg px-2.5 py-1.5">
                  <span className="text-zinc-500">Calls</span>
                  <span className="font-mono tabular-nums text-zinc-200">{row.invocations}</span>
                </div>
                <div className="flex items-center justify-between bg-[#0A0C10] rounded-lg px-2.5 py-1.5">
                  <span className="text-zinc-500">Tokens</span>
                  <span className="font-mono tabular-nums text-zinc-200">
                    {row.tokens.toLocaleString()}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop table */}
        <div className="hidden md:block border border-white/[0.08] rounded-xl overflow-x-auto bg-[#141820]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/[0.08] text-zinc-400">
              <tr>
                <th className="px-4 py-3 font-medium">Department</th>
                <th className="px-4 py-3 font-medium text-right">Headcount</th>
                <th className="px-4 py-3 font-medium text-right">Active Now</th>
                <th className="px-4 py-3 font-medium text-right">Tasks Done</th>
                <th className="px-4 py-3 font-medium text-right">LLM Calls</th>
                <th className="px-4 py-3 font-medium text-right">Tokens</th>
                <th className="px-4 py-3 font-medium text-right">API Cost (USD)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {deptRows.map((row) => (
                <tr key={row.dept.id} className="hover:bg-white/[0.025]">
                  <td className="px-4 py-2.5 font-medium text-zinc-100">{row.dept.name}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-300">
                    {row.headcount}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#7CA2F0]">
                    {row.activeCount}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-300">
                    {row.completedTasks}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-300">
                    {row.invocations}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-300">
                    {row.tokens.toLocaleString()}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#34B37E]">
                    ${row.spend.toFixed(5)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Real Tool Execution Log */}
      <section className={`${showLogs ? 'block' : 'hidden md:block'} space-y-3 min-w-0`}>
        <h2 className="font-display text-sm font-semibold text-zinc-200 inline-flex items-center gap-2">
          <Wrench className="w-4 h-4 text-[#5DB5AA] shrink-0" />
          <span>Agent Tool Execution Log ({toolExecutions.length})</span>
        </h2>
        {toolExecutions.length === 0 ? (
          <div className="border border-white/[0.08] bg-[#141820] rounded-xl p-5 text-center text-xs text-zinc-400 leading-relaxed">
            No agent tools invoked yet. Tools fire automatically when AI employees run tasks,
            inspect rosters, or debate in meetings.
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="md:hidden space-y-2.5">
              {toolExecutions.slice(0, 25).map((t) => (
                <div
                  key={t.id}
                  className="min-w-0 bg-[#141820] border border-white/[0.08] rounded-xl p-3.5 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="font-medium text-zinc-100 truncate">{t.employeeName}</span>
                    <span className="font-mono tabular-nums text-[11px] text-zinc-400 shrink-0">
                      {t.durationMs} ms
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] min-w-0">
                    <span className="font-mono text-[#5DB5AA] truncate">{t.toolName}</span>
                    <span className="font-mono tabular-nums text-zinc-500 shrink-0">
                      {new Date(t.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-zinc-300 leading-relaxed line-clamp-2 break-words">
                    {t.resultSummary}
                  </p>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block border border-white/[0.08] rounded-xl overflow-x-auto bg-[#141820]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.08] text-zinc-400">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Time</th>
                    <th className="px-4 py-2.5 font-medium">Agent</th>
                    <th className="px-4 py-2.5 font-medium">Tool</th>
                    <th className="px-4 py-2.5 font-medium">Output Summary</th>
                    <th className="px-4 py-2.5 font-medium text-right">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {toolExecutions.slice(0, 25).map((t) => (
                    <tr key={t.id} className="hover:bg-white/[0.025]">
                      <td className="px-4 py-2 font-mono tabular-nums text-zinc-400 whitespace-nowrap">
                        {new Date(t.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>
                      <td className="px-4 py-2 text-zinc-100 whitespace-nowrap">{t.employeeName}</td>
                      <td className="px-4 py-2 font-mono text-[#5DB5AA] whitespace-nowrap">
                        {t.toolName}
                      </td>
                      <td className="px-4 py-2 text-zinc-300 max-w-md truncate">
                        {t.resultSummary}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-zinc-400 whitespace-nowrap">
                        {t.durationMs} ms
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Granular Invocation Ledger */}
      <section className={`${showLogs ? 'block' : 'hidden md:block'} space-y-3 min-w-0`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <h2 className="font-display text-sm font-semibold text-zinc-200">
            API Invocation Ledger ({filteredLedger.length}
            {ledgerQuery.trim() ? ` of ${usageLedger.length}` : ''})
          </h2>

          {usageLedger.length > 0 && (
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={ledgerQuery}
                onChange={(e) => setLedgerQuery(e.target.value)}
                placeholder="Filter by agent, wing, or model..."
                className="w-full min-h-[44px] sm:min-h-[34px] bg-[#141820] border border-white/[0.09] rounded-lg pl-8 pr-8 py-1.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/70"
              />
              {ledgerQuery && (
                <button
                  type="button"
                  onClick={() => setLedgerQuery('')}
                  aria-label="Clear filter"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        {usageLedger.length === 0 ? (
          <div className="border border-white/[0.08] bg-[#141820] rounded-xl p-5 text-center text-xs text-zinc-400 leading-relaxed">
            No API calls recorded yet. Dispatch a directive, convene a meeting, or assign a direct
            task to see live token and latency telemetry.
          </div>
        ) : filteredLedger.length === 0 ? (
          <div className="border border-white/[0.08] bg-[#141820] rounded-xl p-5 text-center text-xs text-zinc-400">
            No matching invocations for &ldquo;{ledgerQuery}&rdquo;.
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="md:hidden space-y-2.5">
              {filteredLedger.slice(0, 40).map((entry) => (
                <div
                  key={entry.id}
                  className="min-w-0 bg-[#141820] border border-white/[0.08] rounded-xl p-3.5 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="font-medium text-zinc-100 truncate">{entry.employeeName}</span>
                    <span className="font-mono tabular-nums text-[#34B37E] font-medium shrink-0">
                      ${entry.estimatedCostUsd.toFixed(5)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400 min-w-0">
                    <span className="font-mono truncate">{entry.model}</span>
                    <span className="font-mono tabular-nums shrink-0">
                      {new Date(entry.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 pt-1.5 border-t border-white/[0.06] text-[10px] font-mono tabular-nums text-zinc-400">
                    <span className="truncate">In {entry.promptTokens.toLocaleString()}</span>
                    <span className="truncate text-center">
                      Out {entry.completionTokens.toLocaleString()}
                    </span>
                    <span className="truncate text-right">
                      {entry.latencyMs.toLocaleString()} ms
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block border border-white/[0.08] rounded-xl overflow-x-auto bg-[#141820]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.08] text-zinc-400">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Time</th>
                    <th className="px-4 py-2.5 font-medium">Employee</th>
                    <th className="px-4 py-2.5 font-medium">Model</th>
                    <th className="px-4 py-2.5 font-medium text-right">Prompt</th>
                    <th className="px-4 py-2.5 font-medium text-right">Output</th>
                    <th className="px-4 py-2.5 font-medium text-right">Latency</th>
                    <th className="px-4 py-2.5 font-medium text-right">Cost (USD)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredLedger.slice(0, 40).map((entry) => (
                    <tr key={entry.id} className="hover:bg-white/[0.025]">
                      <td className="px-4 py-2 font-mono tabular-nums text-zinc-400 whitespace-nowrap">
                        {new Date(entry.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>
                      <td className="px-4 py-2 text-zinc-100 whitespace-nowrap">
                        {entry.employeeName}
                      </td>
                      <td className="px-4 py-2 font-mono text-zinc-300 whitespace-nowrap">
                        {entry.model}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-zinc-300">
                        {entry.promptTokens.toLocaleString()}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-zinc-300">
                        {entry.completionTokens.toLocaleString()}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-zinc-400">
                        {entry.latencyMs.toLocaleString()} ms
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-[#34B37E]">
                        ${entry.estimatedCostUsd.toFixed(5)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
