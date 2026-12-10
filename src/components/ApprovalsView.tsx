import { useState } from 'react';
import { Check, ShieldAlert, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ApprovalItem } from '../shared/types.ts';

interface ApprovalsViewProps {
  approvals: ApprovalItem[];
  onResolve: (approvalId: string, decision: 'approved' | 'rejected', note: string) => Promise<void>;
}

export function ApprovalsView({ approvals, onResolve }: ApprovalsViewProps) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const pending = approvals.filter((a) => a.status === 'pending');
  const resolved = approvals.filter((a) => a.status !== 'pending');

  const handleAction = async (id: string, decision: 'approved' | 'rejected') => {
    setBusyId(id);
    try {
      await onResolve(id, decision, notes[id] ?? '');
    } catch {
      // Error banner already displayed by useOrbitOffice
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-6 sm:space-y-8">
      <div className="space-y-1">
        <h1 className="font-display text-xl sm:text-2xl font-semibold text-zinc-100">
          Human Approval Queue
        </h1>
        <p className="text-xs sm:text-sm text-zinc-400">
          High-impact directives pause at LangGraph checkpoints until a human executive authorizes or
          halts execution.
        </p>
      </div>

      {/* Pending Approvals */}
      <section className="space-y-3">
        <h2 className="font-display text-sm font-semibold text-zinc-200">
          Pending Authorization ({pending.length})
        </h2>

        {pending.length === 0 ? (
          <div className="border border-white/[0.08] bg-[#141820] rounded-xl p-6 sm:p-8 text-center space-y-1.5">
            <p className="text-sm font-medium text-zinc-200">No actions awaiting approval</p>
            <p className="text-xs text-zinc-400">
              When you dispatch a directive with the approval gate enabled, Aria Vance will pause
              execution here for your review.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <AnimatePresence initial={false}>
              {pending.map((item) => (
                <motion.div
                  key={item.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{ duration: 0.18 }}
                  className="border border-[#D49A3A]/35 bg-[#141820] rounded-xl p-4 sm:p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 sm:gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <ShieldAlert className="w-4 h-4 text-[#D49A3A] shrink-0" />
                        <span className="text-[#E5B763] font-medium capitalize">
                          {item.riskLevel} Risk Gate
                        </span>
                        <span className="text-zinc-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-zinc-400">Requested by {item.requestedByName}</span>
                      </div>
                      <h3 className="font-display text-base font-semibold text-zinc-100">
                        {item.actionTitle}
                      </h3>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-zinc-400">
                      {new Date(item.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  </div>

                  <div className="grid md:grid-cols-2 gap-3.5 sm:gap-4 text-xs">
                    <div className="space-y-1">
                      <p className="text-zinc-400 font-medium">Executive Rationale</p>
                      <p className="text-zinc-200 leading-relaxed">{item.rationale}</p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-zinc-400 font-medium">Projected Scope & Impact</p>
                      <p className="text-zinc-200 leading-relaxed">{item.impactSummary}</p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-3 border-t border-white/[0.08]">
                    <input
                      type="text"
                      value={notes[item.id] ?? ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      maxLength={600}
                      placeholder="Optional executive note for the audit log..."
                      className="flex-1 min-h-[44px] sm:min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 py-2 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
                    />
                    <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => handleAction(item.id, 'rejected')}
                        className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F2A3AA] hover:text-white bg-[#D9535F]/15 hover:bg-[#D9535F] border border-[#D9535F]/35 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Reject & Halt</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => handleAction(item.id, 'approved')}
                        className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0A0C10] bg-[#34B37E] hover:bg-[#41C48D] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Approve & Resume</span>
                      </button>
                    </div>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </section>

      {/* Audit History */}
      <section className="space-y-3">
        <h2 className="font-display text-sm font-semibold text-zinc-200">
          Decision Audit Log ({resolved.length})
        </h2>
        {resolved.length === 0 ? (
          <p className="text-xs text-zinc-500">No executive approval decisions recorded yet.</p>
        ) : (
          <>
            {/* Mobile card list */}
            <div className="md:hidden space-y-2.5">
              {resolved.map((r) => (
                <div
                  key={r.id}
                  className="border border-white/[0.08] rounded-xl bg-[#141820] p-3.5 space-y-1.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium text-zinc-100 leading-snug">{r.actionTitle}</p>
                    <span
                      className={
                        r.status === 'approved'
                          ? 'text-[#34B37E] font-medium shrink-0'
                          : 'text-[#D9535F] font-medium shrink-0'
                      }
                    >
                      {r.status === 'approved' ? 'Approved' : 'Rejected'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <span className="truncate">{r.decisionNote || 'No executive note'}</span>
                    <span className="font-mono tabular-nums shrink-0">
                      {new Date(r.updatedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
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
                    <th className="px-4 py-2.5 font-medium">Action</th>
                    <th className="px-4 py-2.5 font-medium">Decision</th>
                    <th className="px-4 py-2.5 font-medium">Note</th>
                    <th className="px-4 py-2.5 font-medium text-right">Resolved</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {resolved.map((r) => (
                    <tr key={r.id} className="hover:bg-white/[0.025]">
                      <td className="px-4 py-2.5 text-zinc-100 font-medium">{r.actionTitle}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={
                            r.status === 'approved'
                              ? 'text-[#34B37E] font-medium'
                              : 'text-[#D9535F] font-medium'
                          }
                        >
                          {r.status === 'approved' ? 'Approved' : 'Rejected'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-zinc-400">{r.decisionNote || '—'}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-400">
                        {new Date(r.updatedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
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
