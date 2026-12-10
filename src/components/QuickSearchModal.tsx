import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Building2,
  CheckSquare,
  Command,
  Compass,
  MessageSquare,
  Phone,
  Search,
  Users,
  X,
} from 'lucide-react';
import type { DepartmentConfig, DepartmentId, EmployeeRecord } from '../shared/types.ts';

interface QuickSearchModalProps {
  open: boolean;
  onClose: () => void;
  employees: EmployeeRecord[];
  departments: DepartmentConfig[];
  pendingApprovalsCount: number;
  activeCallEmployeeId?: string | null;
  onSelectEmployee: (employeeId: string, openTalk: boolean) => void;
  onCallEmployee?: (employeeId: string) => void;
  onFocusDepartment: (dept: DepartmentId | 'conference' | 'overview') => void;
  onOpenCommand: () => void;
  onOpenMeetings: () => void;
  onOpenApprovals: () => void;
}

function getInitials(name: string): string {
  const parts = name.replace(/^Dr\.\s+/i, '').trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function QuickSearchModal({
  open,
  onClose,
  employees,
  departments,
  pendingApprovalsCount,
  activeCallEmployeeId = null,
  onSelectEmployee,
  onCallEmployee,
  onFocusDepartment,
  onOpenCommand,
  onOpenMeetings,
  onOpenApprovals,
}: QuickSearchModalProps) {
  const [queryText, setQueryText] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQueryText('');
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const q = queryText.trim().toLowerCase();

  const matchedEmployees = useMemo(() => {
    if (!q) {
      // Show active employees first, then CEO and Department Managers
      const active = employees.filter((e) => e.status !== 'idle');
      const leaders = employees.filter((e) => e.status === 'idle' && e.tier !== 'specialist');
      return [...active, ...leaders].slice(0, 10);
    }
    return employees
      .filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.role.toLowerCase().includes(q) ||
          e.departmentId.toLowerCase().includes(q)
      )
      .slice(0, 14);
  }, [employees, q]);

  const matchedDepartments = useMemo(() => {
    if (!q) return departments.slice(0, 4);
    return departments.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.shortName.toLowerCase().includes(q) ||
        d.id.toLowerCase().includes(q)
    );
  }, [departments, q]);

  const deptLabel = (id: DepartmentId) => departments.find((d) => d.id === id)?.shortName ?? id;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="quick-search-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-[70] flex items-start justify-center px-3 pt-[max(1rem,6vh)] pb-4 sm:pt-[10vh]"
        >
          <button
            type="button"
            aria-label="Close search"
            onClick={onClose}
            className="absolute inset-0 bg-black/70 backdrop-blur-xs"
          />

          <motion.div
            key="quick-search-dialog"
            initial={{ opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            role="dialog"
            aria-modal="true"
            aria-label="Quick command and employee search"
            className="relative z-10 w-full max-w-xl max-h-[82dvh] bg-[#141820] border border-white/[0.13] rounded-2xl shadow-2xl shadow-black/80 flex flex-col overflow-hidden"
          >
            {/* Search Input Header */}
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-white/[0.08] bg-[#101319] shrink-0">
              <Search className="w-4 h-4 text-[#C9A461] shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Search 104 AI staff, wings, or jump to actions..."
                className="flex-1 min-w-0 bg-transparent text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
              {queryText && (
                <button
                  type="button"
                  onClick={() => setQueryText('')}
                  className="text-xs text-zinc-400 hover:text-white px-2 py-1"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close quick search"
                className="w-9 h-9 flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Results List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {/* Quick Actions when no search query */}
              {!q && (
                <div className="space-y-1.5">
                  <p className="px-2 text-[11px] font-medium text-zinc-500">Quick Actions</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenCommand();
                      }}
                      className="min-h-[44px] px-3 py-2 rounded-xl bg-[#0A0C10] hover:bg-[#1B202B] border border-white/[0.07] flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <span className="inline-flex items-center gap-2.5 text-xs font-medium text-zinc-100">
                        <Command className="w-4 h-4 text-[#C9A461]" />
                        <span>New CEO Directive</span>
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-zinc-500" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenMeetings();
                      }}
                      className="min-h-[44px] px-3 py-2 rounded-xl bg-[#0A0C10] hover:bg-[#1B202B] border border-white/[0.07] flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <span className="inline-flex items-center gap-2.5 text-xs font-medium text-zinc-100">
                        <Users className="w-4 h-4 text-[#7CA2F0]" />
                        <span>Convene AI Meeting</span>
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-zinc-500" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onFocusDepartment('conference');
                      }}
                      className="min-h-[44px] px-3 py-2 rounded-xl bg-[#0A0C10] hover:bg-[#1B202B] border border-white/[0.07] flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <span className="inline-flex items-center gap-2.5 text-xs font-medium text-zinc-100">
                        <Compass className="w-4 h-4 text-[#5DB5AA]" />
                        <span>Jump to Conference Room</span>
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-zinc-500" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenApprovals();
                      }}
                      className="min-h-[44px] px-3 py-2 rounded-xl bg-[#0A0C10] hover:bg-[#1B202B] border border-white/[0.07] flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <span className="inline-flex items-center gap-2.5 text-xs font-medium text-zinc-100">
                        <CheckSquare className="w-4 h-4 text-[#D49A3A]" />
                        <span>
                          Approval Queue
                          {pendingApprovalsCount > 0 ? ` (${pendingApprovalsCount})` : ''}
                        </span>
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-zinc-500" />
                    </button>
                  </div>
                </div>
              )}

              {/* Matched Wings */}
              {matchedDepartments.length > 0 && (
                <div className="space-y-1.5">
                  <p className="px-2 text-[11px] font-medium text-zinc-500">Department Wings</p>
                  <div className="flex flex-wrap gap-1.5 px-1">
                    {matchedDepartments.map((dept) => (
                      <button
                        key={dept.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onFocusDepartment(dept.id);
                        }}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0C10] hover:bg-[#1B202B] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-2 transition-colors"
                      >
                        <Building2 className="w-3.5 h-3.5 text-zinc-400" />
                        <span>{dept.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Matched AI Employees */}
              <div className="space-y-1.5">
                <p className="px-2 text-[11px] font-medium text-zinc-500">
                  {q ? `Matching AI Employees (${matchedEmployees.length})` : 'Leadership & Active Agents'}
                </p>
                {matchedEmployees.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-zinc-500">
                    No AI employee matched &ldquo;{queryText}&rdquo;.
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.05] border border-white/[0.07] rounded-xl bg-[#0A0C10] overflow-hidden">
                    {matchedEmployees.map((emp) => (
                      <div
                        key={emp.id}
                        className="flex items-center justify-between gap-2 px-3 py-2.5 min-h-[54px] hover:bg-white/[0.03] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onSelectEmployee(emp.id, false);
                          }}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left"
                        >
                          <span
                            className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center text-[11px] font-display font-semibold text-white ring-1 ring-white/15"
                            style={{
                              backgroundColor: `#${emp.appearance.shirtColor.toString(16).padStart(6, '0')}`,
                            }}
                          >
                            {getInitials(emp.name)}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-zinc-100 truncate">{emp.name}</p>
                            <p className="text-[11px] text-zinc-400 truncate">
                              {emp.role} · {deptLabel(emp.departmentId)}
                              {emp.status !== 'idle' ? ` · ${emp.status}` : ''}
                            </p>
                          </div>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {onCallEmployee && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onCallEmployee(emp.id);
                              }}
                              className={`min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors whitespace-nowrap ${
                                activeCallEmployeeId === emp.id
                                  ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-200'
                                  : 'bg-emerald-500 hover:bg-emerald-400 text-[#07110D]'
                              }`}
                            >
                              <Phone className="w-3.5 h-3.5" />
                              <span>
                                {activeCallEmployeeId === emp.id
                                  ? 'On Call'
                                  : activeCallEmployeeId
                                    ? 'Switch'
                                    : 'Call'}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onSelectEmployee(emp.id, true);
                            }}
                            className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#1B202B] hover:bg-[#262D3E] text-xs font-medium text-[#E8D2A3] inline-flex items-center gap-1.5 shrink-0 transition-colors"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>Chat</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
