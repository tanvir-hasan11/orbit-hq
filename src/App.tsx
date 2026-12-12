import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  BarChart3,
  Briefcase,
  Building2,
  CalendarClock,
  Camera,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Command,
  Eye,
  KeyRound,
  LogIn,
  LogOut,
  Maximize2,
  MessageSquare,
  Moon,
  Orbit,
  Phone,
  Radio,
  Search,
  ShieldAlert,
  Sparkles,
  Sun,
  Sunrise,
  Users,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { CampusRadarMinimap } from './components/CampusRadarMinimap.tsx';
import { CeoCommandDrawer } from './components/CeoCommandDrawer.tsx';
import {
  EmployeeInspector,
  type InspectorTab,
} from './components/EmployeeInspector.tsx';
import { EmployeePortrait } from './components/EmployeePortrait.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { FloatingVoiceCallBar } from './components/FloatingVoiceCallBar.tsx';
import { MobileBottomSheet } from './components/MobileBottomSheet.tsx';
import type { Office3DHandle } from './components/Office3DCanvas.tsx';
import { QuickSearchModal } from './components/QuickSearchModal.tsx';
import { useLiveVoiceCall } from './hooks/useLiveVoiceCall.ts';
import { useOrbitOffice } from './hooks/useOrbitOffice.ts';
import type { CameraPresetId, LightingMoodId } from './three/officeMath.ts';
import type { DepartmentId, EmployeeRecord } from './shared/types.ts';

const Office3DCanvas = lazy(() =>
  import('./components/Office3DCanvas.tsx').then((m) => ({ default: m.Office3DCanvas }))
);
const MeetingsView = lazy(() =>
  import('./components/MeetingsView.tsx').then((m) => ({ default: m.MeetingsView }))
);
const WorkflowsGovernanceView = lazy(() =>
  import('./components/WorkflowsGovernanceView.tsx').then((m) => ({
    default: m.WorkflowsGovernanceView,
  }))
);
const ApprovalsView = lazy(() =>
  import('./components/ApprovalsView.tsx').then((m) => ({ default: m.ApprovalsView }))
);
const AnalyticsView = lazy(() =>
  import('./components/AnalyticsView.tsx').then((m) => ({ default: m.AnalyticsView }))
);
const WorkHubView = lazy(() =>
  import('./components/WorkHubView.tsx').then((m) => ({ default: m.WorkHubView }))
);

function ViewChunkFallback({ label }: { label: string }) {
  return (
    <div className="w-full h-full min-h-[240px] flex flex-col items-center justify-center gap-3 text-xs text-zinc-400">
      <div className="w-7 h-7 rounded-full border-2 border-[#C9A461]/30 border-t-[#C9A461] animate-spin" />
      <span>{label}</span>
    </div>
  );
}

type WorkspaceTab = 'office' | 'tasks' | 'meetings' | 'approvals' | 'workflows' | 'analytics';
type RightDrawerMode = 'ceo' | 'employee' | 'activity';
type MobileSheetMode = 'closed' | 'directory' | 'ceo' | 'employee' | 'activity';
type RosterQuickFilter = 'all' | 'active' | 'chats';

interface LiveToast {
  id: string;
  title: string;
  detail: string;
  tone: 'gold' | 'emerald' | 'blue';
  actionLabel?: string;
  onAction?: () => void;
}

function EmployeeAvatar({
  employee,
  size = 'md',
}: {
  employee: EmployeeRecord;
  size?: 'sm' | 'md' | 'lg';
}) {
  return <EmployeePortrait employee={employee} size={size} />;
}

function OrbitHqShell() {
  const {
    snapshot,
    speechBubbles,
    streamingChatMap,
    connectionState,
    errorBanner,
    clearError,
    user,
    cloudHistory,
    signInWithGoogle,
    signOutUser,
    issueDirective,
    cancelDirective,
    retryDirective,
    retryDirectiveSubtask,
    conveneMeeting,
    sendMeetingMessage,
    concludeMeeting,
    submitApprovalDecision,
    assignDirectTask,
    sendAgentChat,
    clearAgentChat,
    speakAgentText,
    updateEmployeeConfig,
    saveEmployeeMemory,
    deleteEmployeeMemory,
    createWorkflow,
    toggleWorkflow,
    runWorkflowNow,
    deleteWorkflow,
    createKnowledgeArtifact,
    deleteKnowledgeArtifact,
    updateGovernance,
    addExecutiveMember,
    removeExecutiveMember,
    saveCustomProvider,
    deleteCustomProvider,
    testCustomProvider,
    applyProviderToWorkspace,
    addProviderModels,
    removeProviderModel,
    fetchProviderModels,
    saveSecretSlot,
    deleteSecretSlot,
  } = useOrbitOffice();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('office');
  const [drawerMode, setDrawerMode] = useState<RightDrawerMode>('ceo');
  const [mobileSheet, setMobileSheet] = useState<MobileSheetMode>('closed');
  const [mobilePeekEmployeeId, setMobilePeekEmployeeId] = useState<string | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('talk');
  const [quickTalkMode, setQuickTalkMode] = useState(false);
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<DepartmentId | 'all'>('all');
  const [rosterFilter, setRosterFilter] = useState<RosterQuickFilter>('all');
  const [directorySearch, setDirectorySearch] = useState('');
  const [followActive, setFollowActive] = useState(false);
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('overview');
  const [lightingMood, setLightingMood] = useState<LightingMoodId>('studio');
  const [autoRotate, setAutoRotate] = useState(false);
  const [ambienceEnabled, setAmbienceEnabled] = useState(false);
  const [dockExpanded, setDockExpanded] = useState(true);
  const [focusedRoomLoc, setFocusedRoomLoc] = useState<DepartmentId | 'conference' | null>(null);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [toast, setToast] = useState<LiveToast | null>(null);

  const officeRef = useRef<Office3DHandle | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const seenApprovalIdsRef = useRef<Set<string>>(new Set());
  const seenCompletedDirectiveIdsRef = useRef<Set<string>>(new Set());
  const lastFollowedRef = useRef<string | null>(null);
  const initializedToastsRef = useRef(false);

  const employees = snapshot?.employees ?? [];
  const departments = snapshot?.departments ?? [];
  const directives = snapshot?.directives ?? [];
  const approvals = snapshot?.approvals ?? [];
  const meetings = snapshot?.meetings ?? [];
  const usageLedger = snapshot?.usageLedger ?? [];
  const toolExecutions = snapshot?.toolExecutions ?? [];
  const workflows = snapshot?.workflows ?? [];
  const knowledgeArtifacts = snapshot?.knowledgeArtifacts ?? [];
  const governance = snapshot?.governance ?? {
    budgetCapUsd: 2.0,
    autoGateOverBudget: true,
    autoGateHighRisk: true,
    maxSpecialistsPerDepartment: 2 as const,
    defaultProvider: 'gemini' as const,
    defaultExecutiveModel: 'gemini-4-hydrogen',
  };
  const executiveMembers = snapshot?.executiveMembers ?? [];
  const connectedViewers = snapshot?.connectedViewers ?? 1;
  const activityFeed = snapshot?.activityFeed ?? [];
  const delegationLinks = snapshot?.delegationLinks ?? [];
  const agentChats = snapshot?.agentChats ?? {};
  const providers = snapshot?.providers ?? [];
  const secretSlots = snapshot?.secretSlots ?? [];

  const pendingApprovalsCount = approvals.filter((a) => a.status === 'pending').length;
  const activeMeetingsCount = meetings.filter((m) => m.active).length;
  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status !== 'idle'),
    [employees]
  );
  const activeAgentsCount = activeEmployees.length;
  const conferenceActive = meetings.some((m) => m.active && m.location === 'conference_room');
  const totalSessionCost = usageLedger.reduce((acc, u) => acc + u.estimatedCostUsd, 0);

  const selectedEmployee = useMemo(
    () => employees.find((e) => e.id === selectedEmployeeId) ?? null,
    [employees, selectedEmployeeId]
  );

  const peekEmployee = useMemo(
    () => employees.find((e) => e.id === mobilePeekEmployeeId) ?? null,
    [employees, mobilePeekEmployeeId]
  );

  const geminiConfigured = useMemo(
    () => providers.find((p) => p.id === 'gemini')?.configured ?? false,
    [providers]
  );

  const getVoiceEmployeeContext = useCallback(
    (empId: string) => {
      const emp = employees.find((e) => e.id === empId);
      if (!emp) return null;
      return {
        id: emp.id,
        name: emp.name,
        provider: emp.modelProvider,
        model: emp.modelId,
      };
    },
    [employees]
  );

  // Global Persistent Voice Call Controller (never unmounts while exploring 3D office or switching tabs)
  const voiceCall = useLiveVoiceCall({
    geminiConfigured,
    defaultProvider: governance.defaultProvider,
    getEmployeeContext: getVoiceEmployeeContext,
    sendAgentChat,
    speakAgentText: speakAgentText,
  });

  const activeCallEmployee = useMemo(
    () =>
      voiceCall.activeEmployeeId
        ? (employees.find((e) => e.id === voiceCall.activeEmployeeId) ?? null)
        : null,
    [employees, voiceCall.activeEmployeeId]
  );

  const activeCallDepartment = useMemo(
    () =>
      activeCallEmployee
        ? (departments.find((d) => d.id === activeCallEmployee.departmentId) ?? null)
        : null,
    [departments, activeCallEmployee]
  );

  const isGlobalCallActive = voiceCall.status === 'connecting' || voiceCall.status === 'live';

  const showToast = useCallback((next: Omit<LiveToast, 'id'>) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ ...next, id: `toast_${Date.now()}` });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 5200);
  }, []);

  // Global Cmd+K / Ctrl+K quick search & Escape dismissal shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape' && !quickSearchOpen) {
        setMobilePeekEmployeeId(null);
        setMobileSheet('closed');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickSearchOpen]);

  // Real WebSocket-driven toast alerts for new pending approvals or completed directives
  useEffect(() => {
    if (!snapshot) return;
    if (!initializedToastsRef.current) {
      for (const a of approvals) seenApprovalIdsRef.current.add(a.id);
      for (const d of directives) {
        if (d.status === 'completed') seenCompletedDirectiveIdsRef.current.add(d.id);
      }
      initializedToastsRef.current = true;
      return;
    }

    for (const a of approvals) {
      if (a.status === 'pending' && !seenApprovalIdsRef.current.has(a.id)) {
        seenApprovalIdsRef.current.add(a.id);
        showToast({
          title: 'Approval Required',
          detail: a.actionTitle,
          tone: 'gold',
          actionLabel: 'Review',
          onAction: () => {
            setMobileSheet('closed');
            setActiveTab('approvals');
          },
        });
      }
    }

    for (const d of directives) {
      if (d.status === 'completed' && !seenCompletedDirectiveIdsRef.current.has(d.id)) {
        seenCompletedDirectiveIdsRef.current.add(d.id);
        showToast({
          title: 'Directive Completed',
          detail: d.title,
          tone: 'emerald',
          actionLabel: 'Read Report',
          onAction: () => {
            setActiveTab('office');
            setDrawerMode('ceo');
            setMobileSheet('ceo');
          },
        });
      }
    }
  }, [snapshot, approvals, directives, showToast]);

  // Auto-follow live action camera when toggled on
  useEffect(() => {
    if (!followActive || activeTab !== 'office') return;
    const latestBubble = speechBubbles[speechBubbles.length - 1];
    const priorityTarget =
      latestBubble?.employeeId ??
      activeEmployees.find((e) => e.status === 'walking')?.id ??
      activeEmployees.find((e) => e.status === 'working')?.id ??
      activeEmployees[0]?.id ??
      null;

    if (priorityTarget && priorityTarget !== lastFollowedRef.current) {
      lastFollowedRef.current = priorityTarget;
      officeRef.current?.focusEmployee(priorityTarget, true);
    }
  }, [followActive, activeTab, activeEmployees, speechBubbles]);

  const filteredDirectory = useMemo(() => {
    const q = directorySearch.trim().toLowerCase();
    return employees.filter((emp) => {
      if (selectedDeptFilter !== 'all' && emp.departmentId !== selectedDeptFilter) return false;
      if (rosterFilter === 'active' && emp.status === 'idle') return false;
      if (rosterFilter === 'chats' && (agentChats[emp.id]?.length ?? 0) === 0) return false;
      if (!q) return true;
      return (
        emp.name.toLowerCase().includes(q) ||
        emp.role.toLowerCase().includes(q) ||
        emp.departmentId.toLowerCase().includes(q)
      );
    });
  }, [employees, selectedDeptFilter, rosterFilter, agentChats, directorySearch]);

  const handleSelectEmployee = (
    employeeId: string,
    focusCamera = false,
    openMobileDrawer = true
  ) => {
    setFocusedRoomLoc(null);
    setSelectedEmployeeId(employeeId);
    setDrawerMode('employee');
    setActiveTab('office');
    if (openMobileDrawer) {
      setMobilePeekEmployeeId(null);
      setMobileSheet('employee');
    } else {
      setMobilePeekEmployeeId(employeeId);
    }
    if (focusCamera) {
      window.setTimeout(() => officeRef.current?.focusEmployee(employeeId), 60);
    }
  };

  const startFloatingVoiceCall = useCallback(
    (employeeId: string, focusCamera = true) => {
      setSelectedEmployeeId(employeeId);
      setMobilePeekEmployeeId(null);
      setMobileSheet('closed');
      if (focusCamera && activeTab === 'office') {
        window.setTimeout(() => officeRef.current?.focusEmployee(employeeId), 60);
      }
      void voiceCall.startCall(employeeId);
    },
    [activeTab, voiceCall]
  );

  const handleCanvasSelectEmployee = (employeeId: string) => {
    // Direct 3D Tap-to-Talk Mode: tapping any worker immediately focuses & connects/switches call in floating bar!
    if (quickTalkMode) {
      setSelectedEmployeeId(employeeId);
      setMobilePeekEmployeeId(null);
      setMobileSheet('closed');
      officeRef.current?.focusEmployee(employeeId);
      void voiceCall.startCall(employeeId);
      return;
    }

    const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 1024;
    if (isMobileViewport) {
      // On mobile/tablet, show a floating Peek Card with 1-tap Call Now, Chat, and Work
      setSelectedEmployeeId(employeeId);
      setDrawerMode('employee');
      setMobilePeekEmployeeId(employeeId);
    } else {
      handleSelectEmployee(employeeId, false, true);
    }
  };

  const handleFocusDepartment = (dept: DepartmentId | 'conference' | 'overview') => {
    setActiveTab('office');
    setFollowActive(false);
    setAutoRotate(false);
    officeRef.current?.setAutoRotate(false);
    setMobilePeekEmployeeId(null);
    if (dept === 'overview') {
      setCameraPreset('overview');
      setFocusedRoomLoc(null);
    } else {
      setFocusedRoomLoc(dept);
    }
    window.setTimeout(() => officeRef.current?.focusDepartment(dept), 60);
    if (dept !== 'conference' && dept !== 'overview') {
      setSelectedDeptFilter(dept);
    } else {
      setSelectedDeptFilter('all');
    }
  };

  const handleSelectCameraPreset = (preset: CameraPresetId) => {
    setCameraPreset(preset);
    setFollowActive(false);
    officeRef.current?.setCameraPreset(preset);
  };

  const handleCycleCameraPreset = () => {
    const order: CameraPresetId[] = ['overview', 'isometric', 'executive', 'eyelevel', 'birdseye'];
    const next = order[(order.indexOf(cameraPreset) + 1) % order.length];
    handleSelectCameraPreset(next);
  };

  const handleSelectLightingMood = (mood: LightingMoodId) => {
    setLightingMood(mood);
    officeRef.current?.setLightingMood(mood);
  };

  const handleCycleLightingMood = () => {
    const order: LightingMoodId[] = ['studio', 'daylight', 'golden', 'midnight'];
    const next = order[(order.indexOf(lightingMood) + 1) % order.length];
    handleSelectLightingMood(next);
  };

  const handleToggleAutoRotate = () => {
    setAutoRotate((prev) => {
      const next = !prev;
      if (next) setFollowActive(false);
      officeRef.current?.setAutoRotate(next);
      return next;
    });
  };

  const handleToggleAmbience = () => {
    setAmbienceEnabled((prev) => {
      const next = !prev;
      officeRef.current?.setAmbienceEnabled(next);
      return next;
    });
  };

  const openCeoCommand = () => {
    setActiveTab('office');
    setDrawerMode('ceo');
    setMobilePeekEmployeeId(null);
    setMobileSheet('ceo');
  };

  const openDirectTalk = (employeeIdOverride?: string, targetTab: InspectorTab = 'talk') => {
    const targetId = employeeIdOverride ?? selectedEmployeeId ?? employees[0]?.id ?? null;
    if (targetId) {
      setSelectedEmployeeId(targetId);
    }
    setInspectorTab(targetTab);
    setActiveTab('office');
    setDrawerMode('employee');
    setMobilePeekEmployeeId(null);
    setMobileSheet('employee');
  };

  const locateCallerIn3D = (employeeId: string) => {
    setActiveTab('office');
    setSelectedEmployeeId(employeeId);
    setMobileSheet('closed');
    setMobilePeekEmployeeId(null);
    window.setTimeout(() => officeRef.current?.focusEmployee(employeeId), 80);
  };

  const renderDirectoryContent = (isMobileSheet = false) => {
    const deptNameMap = new Map(departments.map((d) => [d.id, d.shortName]));

    return (
      <div className="flex flex-col h-full overflow-hidden">
        {/* Top Search & Quick Status Filter */}
        <div
          className={`${
            isMobileSheet ? 'px-3.5 pt-3 pb-2.5 space-y-2' : 'p-3.5 space-y-2.5'
          } border-b border-white/[0.07] shrink-0`}
        >
          <div className="flex items-center justify-between text-xs gap-2">
            <span className="font-display font-semibold text-zinc-100 truncate">
              {selectedDeptFilter === 'all'
                ? `All Staff (${filteredDirectory.length})`
                : `${deptNameMap.get(selectedDeptFilter) ?? selectedDeptFilter} (${filteredDirectory.length})`}
            </span>
            <span className="font-mono tabular-nums text-[11px] text-zinc-400 shrink-0">
              {activeAgentsCount}/{employees.length} active
            </span>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={directorySearch}
              onChange={(e) => setDirectorySearch(e.target.value)}
              placeholder="Search name, role, or team..."
              className="w-full min-h-[42px] sm:min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-xl pl-9 pr-9 py-2 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75 transition-colors"
            />
            {directorySearch && (
              <button
                type="button"
                onClick={() => setDirectorySearch('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Quick Status Filter Segmented Bar */}
          <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#0A0C10] border border-white/[0.07] rounded-lg">
            {(
              [
                { id: 'all', label: `All (${employees.length})` },
                { id: 'active', label: `Active (${activeAgentsCount})` },
                {
                  id: 'chats',
                  label: `Chats (${Object.values(agentChats).filter((m) => m.length > 0).length})`,
                },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setRosterFilter(f.id)}
                className={`min-h-[34px] text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  rosterFilter === f.id
                    ? 'bg-[#1D222E] text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Department Wing Filters: Sleek Single-Row Horizontal Strip on Mobile, 2-Col Grid on Desktop */}
        {isMobileSheet ? (
          <div className="px-3 py-2 border-b border-white/[0.07] bg-[#101319]/75 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
            <button
              type="button"
              onClick={() => setSelectedDeptFilter('all')}
              className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                selectedDeptFilter === 'all'
                  ? 'bg-[#C9A461]/20 text-[#F2D399] border-[#C9A461]/50'
                  : 'bg-[#0A0C10] text-zinc-300 border-white/[0.08]'
              }`}
            >
              All ({employees.length})
            </button>
            {departments.map((dept) => {
              const count = employees.filter((e) => e.departmentId === dept.id).length;
              const isSelected = selectedDeptFilter === dept.id;
              return (
                <button
                  key={dept.id}
                  type="button"
                  onClick={() => {
                    setSelectedDeptFilter(dept.id);
                    officeRef.current?.focusDepartment(dept.id);
                  }}
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border inline-flex items-center gap-1.5 transition-colors ${
                    isSelected
                      ? 'bg-[#F3F4F6] text-[#0A0C10] border-white font-semibold'
                      : 'bg-[#0A0C10] text-zinc-300 border-white/[0.08]'
                  }`}
                >
                  <span>{dept.shortName}</span>
                  <span
                    className={`font-mono text-[10px] tabular-nums ${
                      isSelected ? 'text-[#0A0C10]/70' : 'text-zinc-500'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="p-2.5 border-b border-white/[0.07] grid grid-cols-2 gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => handleFocusDepartment('overview')}
              className={`min-h-[36px] px-2.5 py-1.5 text-left text-xs sm:text-[11px] rounded-md transition-colors truncate ${
                selectedDeptFilter === 'all'
                  ? 'bg-[#C9A461]/15 text-[#E8D2A3] font-medium border border-[#C9A461]/30'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04] border border-transparent'
              }`}
            >
              All Wings (104)
            </button>
            <button
              type="button"
              onClick={() => handleFocusDepartment('conference')}
              className="min-h-[36px] px-2.5 py-1.5 text-left text-xs sm:text-[11px] rounded-md text-[#D8BC82] hover:bg-[#C9A461]/10 border border-transparent hover:border-[#C9A461]/25 transition-colors truncate"
            >
              Conference Rm
            </button>
            {departments.map((dept) => {
              const count = employees.filter((e) => e.departmentId === dept.id).length;
              const active = employees.filter(
                (e) => e.departmentId === dept.id && e.status !== 'idle'
              ).length;
              const isSelected = selectedDeptFilter === dept.id;
              return (
                <button
                  key={dept.id}
                  type="button"
                  onClick={() => handleFocusDepartment(dept.id)}
                  className={`min-h-[34px] px-2.5 py-1.5 text-left text-xs sm:text-[11px] rounded-md transition-colors flex items-center justify-between gap-1.5 border ${
                    isSelected
                      ? 'bg-white/[0.08] text-white font-medium border-white/15'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04] border-transparent'
                  }`}
                >
                  <span className="truncate">{dept.shortName}</span>
                  <span className="font-mono tabular-nums text-[10px] text-zinc-500 shrink-0">
                    {active > 0 ? `${active}/${count}` : count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Scrollable Roster (Gets maximum screen space on mobile!) */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-white/[0.05]">
          {filteredDirectory.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <p className="text-xs font-medium text-zinc-300">No matching AI employees</p>
              <p className="text-[11px] text-zinc-500">
                Try clearing your search or switching back to All Wings.
              </p>
              {(directorySearch || selectedDeptFilter !== 'all' || rosterFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setDirectorySearch('');
                    setSelectedDeptFilter('all');
                    setRosterFilter('all');
                  }}
                  className="mt-1 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#1D222E] text-xs font-medium text-zinc-100"
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            filteredDirectory.map((emp) => {
              const isSel = emp.id === selectedEmployeeId;
              const deptShort = deptNameMap.get(emp.departmentId) ?? emp.departmentId;
              const hasChat = (agentChats[emp.id]?.length ?? 0) > 0;
              return (
                <div
                  key={emp.id}
                  className={`px-3.5 py-2.5 min-h-[60px] flex items-center justify-between gap-2 transition-colors ${
                    isSel ? 'bg-[#C9A461]/12' : 'hover:bg-white/[0.035]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectEmployee(emp.id, true, true)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    <EmployeeAvatar employee={emp} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-semibold text-zinc-100 truncate">
                          {emp.name}
                        </span>
                        {emp.status !== 'idle' && (
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0 animate-pulse" />
                        )}
                        {!isMobileSheet && hasChat && emp.status === 'idle' && (
                          <MessageSquare className="w-3 h-3 text-[#C9A461]/85 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                        {emp.role}
                        {selectedDeptFilter === 'all' ? ` · ${deptShort}` : ''}
                      </p>
                    </div>
                  </button>

                  {isMobileSheet ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => startFloatingVoiceCall(emp.id, true)}
                        aria-label={`Call ${emp.name}`}
                        className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 ${
                          isGlobalCallActive && voiceCall.activeEmployeeId === emp.id
                            ? 'bg-emerald-500 text-[#07110D] border-emerald-300'
                            : 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400/40 text-emerald-200'
                        }`}
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>
                          {isGlobalCallActive && voiceCall.activeEmployeeId === emp.id
                            ? 'Live'
                            : 'Call'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openDirectTalk(emp.id, 'work')}
                        aria-label={`Assign work to ${emp.name}`}
                        className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#1F1C16] hover:bg-[#2B261C] border border-[#C9A461]/35 text-[#F2D399] text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        <Briefcase className="w-3.5 h-3.5" />
                        <span>Work</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startFloatingVoiceCall(emp.id, true)}
                      aria-label={`Call ${emp.name}`}
                      title={
                        isGlobalCallActive && voiceCall.activeEmployeeId === emp.id
                          ? `On live call with ${emp.name}`
                          : `Quick voice call ${emp.name}`
                      }
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                        isGlobalCallActive && voiceCall.activeEmployeeId === emp.id
                          ? 'bg-emerald-500/25 border-emerald-400/55 text-emerald-300'
                          : 'bg-transparent hover:bg-emerald-500/20 border-transparent hover:border-emerald-400/40 text-zinc-500 hover:text-emerald-300'
                      }`}
                    >
                      <Phone className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer: Single Ultra-Compact Row on Mobile, Full Footer on Desktop */}
        {isMobileSheet ? (
          <div className="px-3.5 py-2 border-t border-white/[0.07] bg-[#0A0C10]/90 flex items-center justify-between gap-2 text-[11px] shrink-0">
            <div className="flex items-center gap-2 text-zinc-400 min-w-0 truncate">
              <span className="font-mono tabular-nums text-[#34B37E] shrink-0">
                ${totalSessionCost.toFixed(4)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{user ? user.email : 'Workspace Ready · Sync Optional'}</span>
            </div>
            {user ? (
              <button
                type="button"
                onClick={signOutUser}
                className="min-h-[34px] px-2 inline-flex items-center gap-1 text-zinc-400 hover:text-white shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={signInWithGoogle}
                className="min-h-[34px] px-2.5 rounded-lg bg-[#1B202B] text-zinc-100 font-medium inline-flex items-center gap-1 shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In</span>
              </button>
            )}
          </div>
        ) : (
          <div className="p-3.5 border-t border-white/[0.07] bg-[#0A0C10]/85 space-y-2.5 shrink-0">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>
                {connectionState === 'connected'
                  ? `Live · ${connectedViewers} online`
                  : connectionState === 'reconnecting'
                    ? 'Reconnecting...'
                    : 'Connecting...'}
              </span>
              <span className="font-mono tabular-nums text-[#34B37E]">
                ${totalSessionCost.toFixed(4)}
              </span>
            </div>
            {user ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-zinc-300 truncate">{user.email}</span>
                <button
                  type="button"
                  onClick={signOutUser}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white shrink-0 min-h-[36px] px-2"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={signInWithGoogle}
                className="w-full min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-zinc-200 bg-[#1B202B] hover:bg-[#232938] border border-white/[0.09] rounded-lg transition-colors"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Google Sync (Optional)</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderActivityStream = () => (
    <div className="h-full overflow-y-auto p-4 space-y-2.5">
      <div className="flex items-center justify-between text-xs pb-1">
        <span className="font-display font-semibold text-zinc-100">Real-Time Agent Events</span>
        <span className="text-zinc-500">WebSocket Stream</span>
      </div>
      {activityFeed.length === 0 ? (
        <div className="py-10 text-center space-y-1.5">
          <p className="text-xs font-medium text-zinc-300">No agent events yet</p>
          <p className="text-xs text-zinc-500 max-w-xs mx-auto leading-relaxed">
            Animations and event logs appear strictly when real AI tasks, tool lookups, or meetings
            execute.
          </p>
        </div>
      ) : (
        activityFeed.map((evt) => (
          <motion.div
            key={evt.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16 }}
            className="bg-[#0A0C10] border border-white/[0.07] rounded-xl p-3 space-y-1 text-xs"
          >
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span className="capitalize text-[#D8BC82] font-medium">
                {evt.type.replace(/_/g, ' ')}
              </span>
              <span className="font-mono tabular-nums">
                {new Date(evt.timestamp).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
            </div>
            <p className="text-zinc-200 leading-relaxed">{evt.message}</p>
          </motion.div>
        ))
      )}
    </div>
  );

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    mobileLabel: string;
    badge?: number;
    icon: typeof Building2;
    showOnMobile?: boolean;
  }> = [
    { id: 'office', label: 'Virtual Office', mobileLabel: 'Office', icon: Building2, showOnMobile: true },
    {
      id: 'tasks',
      label: 'Tasks & Outputs',
      mobileLabel: 'Tasks',
      badge: directives.filter((d) => d.status === 'running').length || undefined,
      icon: Briefcase,
      showOnMobile: true,
    },
    {
      id: 'meetings',
      label: 'Meetings',
      mobileLabel: 'Meetings',
      badge: activeMeetingsCount > 0 ? activeMeetingsCount : undefined,
      icon: Users,
      showOnMobile: true,
    },
    {
      id: 'approvals',
      label: 'Approvals',
      mobileLabel: 'Approvals',
      badge: pendingApprovalsCount > 0 ? pendingApprovalsCount : undefined,
      icon: CheckSquare,
      showOnMobile: true,
    },
    { id: 'workflows', label: 'AI & Settings', mobileLabel: 'Settings', icon: CalendarClock, showOnMobile: true },
    { id: 'analytics', label: 'Analytics', mobileLabel: 'Analytics', icon: BarChart3, showOnMobile: false },
  ];
  const mobileNavItems = navItems.filter((item) => item.showOnMobile);

  const peekDepartment = peekEmployee
    ? departments.find((d) => d.id === peekEmployee.departmentId)
    : undefined;

  return (
    <div className="h-[100dvh] flex flex-col bg-[#0A0C10] text-zinc-100 overflow-hidden">
      {/* Strict 3-Zone Top Bar Contract (52px mobile / 56px desktop) */}
      <header className="h-[52px] md:h-14 shrink-0 border-b border-white/[0.08] bg-[#101319]/95 backdrop-blur-md px-4 md:px-6 flex items-center justify-between gap-4 md:gap-8 z-30">
        {/* Zone 1: Clean single-line brand wordmark */}
        <button
          type="button"
          onClick={() => {
            setActiveTab('office');
            setMobileSheet('closed');
            setMobilePeekEmployeeId(null);
          }}
          className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0 min-h-[44px] flex items-center"
        >
          ORBIT HQ
        </button>

        {/* Zone 2: Desktop concise single-line navigation links with spring underline */}
        <nav className="hidden md:flex items-center gap-4 lg:gap-5 text-sm font-medium h-full">
          {mobileNavItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative h-full flex items-center transition-colors whitespace-nowrap shrink-0 ${
                  isActive ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>
                  {item.label}
                  {item.badge ? ` (${item.badge})` : ''}
                </span>
                {isActive && (
                  <motion.span
                    layoutId="desktop-nav-underline"
                    transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                    className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#C9A461]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Quick API Keys Settings + New Directive CTA */}
        <div className="shrink-0 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab('workflows');
              window.setTimeout(() => {
                document.getElementById('orbit-api-keys-settings')?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'start',
                });
              }, 80);
            }}
            title="Open API Keys & AI Engine Settings"
            className="px-2.5 md:px-3 min-h-[40px] md:min-h-[36px] text-xs font-medium text-zinc-200 bg-[#1B202B] hover:bg-[#242B3A] border border-white/[0.1] rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#C9A461]" />
            <span className="hidden sm:inline">API Keys</span>
          </button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={openCeoCommand}
            className="px-3.5 md:px-4 min-h-[40px] md:min-h-[36px] text-xs font-semibold text-[#0A0C10] bg-[#F3F4F6] hover:bg-white rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            New Directive
          </motion.button>
        </div>
      </header>

      {/* Live Error Notice Banner if an API call fails */}
      <AnimatePresence>
        {errorBanner && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.16 }}
            className="bg-[#D9535F]/15 border-b border-[#D9535F]/30 px-4 md:px-6 py-2.5 flex items-center justify-between gap-4 text-xs text-rose-200 shrink-0 z-20"
          >
            <span className="leading-snug">{errorBanner}</span>
            <button
              type="button"
              onClick={clearError}
              className="text-rose-200 hover:text-white font-medium shrink-0 min-h-[36px] px-2.5"
            >
              Dismiss
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Persistent Global Floating Voice Call Bar (Works across 3D Office & all tabs) */}
      <FloatingVoiceCallBar
        voiceCall={voiceCall}
        employee={activeCallEmployee}
        department={activeCallDepartment}
        geminiConfigured={geminiConfigured}
        onLocateIn3D={locateCallerIn3D}
        onOpenInspector={(empId, tab) => openDirectTalk(empId, tab ?? 'talk')}
        onOpenCommand={openCeoCommand}
        onSwitchWorker={() => setQuickSearchOpen(true)}
      />

      {/* Live WebSocket Event Toast Notification */}
      <div aria-live="polite" className="contents">
        <AnimatePresence>
          {toast && (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: -14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 440, damping: 32 }}
              className="fixed top-[60px] md:top-[68px] left-3 right-3 sm:left-auto sm:right-5 sm:w-[360px] z-[65] pointer-events-auto"
            >
            <div
              className={`rounded-2xl px-4 py-3 bg-[#141820]/96 backdrop-blur-md border shadow-2xl shadow-black/75 flex items-center justify-between gap-3 ${
                toast.tone === 'gold'
                  ? 'border-[#C9A461]/45'
                  : toast.tone === 'emerald'
                    ? 'border-[#34B37E]/45'
                    : 'border-[#7CA2F0]/45'
              }`}
            >
              <div className="min-w-0">
                <p
                  className={`text-xs font-semibold ${
                    toast.tone === 'gold'
                      ? 'text-[#E8D2A3]'
                      : toast.tone === 'emerald'
                        ? 'text-[#34B37E]'
                        : 'text-[#7CA2F0]'
                  }`}
                >
                  {toast.title}
                </p>
                <p className="text-xs text-zinc-300 truncate mt-0.5">{toast.detail}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {toast.actionLabel && toast.onAction && (
                  <button
                    type="button"
                    onClick={() => {
                      toast.onAction?.();
                      setToast(null);
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F3F4F6] text-[#0A0C10] text-xs font-semibold whitespace-nowrap"
                  >
                    {toast.actionLabel}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setToast(null)}
                  aria-label="Dismiss notification"
                  className="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Main Content Area (Leaves bottom room on mobile for thumb nav bar + safe area) */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative pb-[calc(56px+env(safe-area-inset-bottom))] md:pb-0">
        {activeTab === 'office' && (
          <>
            {/* Desktop Left Sidebar: 8 Departments & 104-Employee Directory */}
            <aside className="hidden lg:flex w-[278px] shrink-0 border-r border-white/[0.08] bg-[#101319] flex-col overflow-hidden">
              {renderDirectoryContent(false)}
            </aside>

            {/* Center Viewport: Interactive Three.js 3D Virtual Office */}
            <main className="flex-1 min-w-0 flex flex-col relative bg-[#090C12]">
              {/* Desktop Top 3D Floorplan Strip (Hidden on mobile so 3D viewport gets maximum screen space) */}
              <div className="hidden lg:flex h-11 shrink-0 border-b border-white/[0.07] bg-[#101319] px-4 items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-zinc-400 min-w-0 truncate">
                  <span className="text-zinc-100 font-medium whitespace-nowrap">
                    3D Virtual HQ
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="whitespace-nowrap">8 Wings</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums whitespace-nowrap">
                    {activeAgentsCount > 0
                      ? `${activeAgentsCount}/${employees.length} Active`
                      : `${employees.length} AI Employees`}
                  </span>
                  {activeMeetingsCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => setActiveTab('meetings')}
                        className="text-[#D8BC82] hover:text-[#E8D2A3] font-medium whitespace-nowrap"
                      >
                        {activeMeetingsCount} Live Meeting
                      </button>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setQuickSearchOpen(true)}
                    className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs text-zinc-300 hover:text-white bg-[#181C25] hover:bg-[#222836] border border-white/[0.08] rounded-md transition-colors mr-1"
                  >
                    <Search className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Quick Find</span>
                    <span className="font-mono text-[10px] text-zinc-500">⌘K</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickTalkMode((prev) => !prev)}
                    title="Tap any 3D worker to call immediately"
                    className={`h-8 px-2.5 inline-flex items-center gap-1.5 text-xs rounded-md border transition-colors mr-1 whitespace-nowrap ${
                      quickTalkMode
                        ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50 font-medium'
                        : 'text-zinc-400 hover:text-white border-transparent hover:bg-white/[0.06]'
                    }`}
                  >
                    <Radio className="w-3.5 h-3.5" />
                    <span>Tap-to-Talk</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectCameraPreset(cameraPreset === 'eyelevel' ? 'overview' : 'eyelevel')}
                    title="Walk-in Eye Level Camera inside the 3D office"
                    className={`h-8 px-2.5 inline-flex items-center gap-1.5 text-xs rounded-md border transition-colors mr-1 whitespace-nowrap ${
                      cameraPreset === 'eyelevel'
                        ? 'bg-[#C9A461]/22 text-[#F0D59B] border-[#C9A461]/50 font-medium'
                        : 'text-zinc-400 hover:text-white border-transparent hover:bg-white/[0.06]'
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Eye Level</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCycleLightingMood}
                    title={`Lighting: ${lightingMood} (click to switch)`}
                    className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs text-zinc-300 hover:text-white border border-white/[0.08] bg-[#181C25] hover:bg-[#222836] rounded-md transition-colors mr-1 whitespace-nowrap"
                  >
                    {lightingMood === 'daylight' ? (
                      <Sun className="w-3.5 h-3.5 text-[#F3D79A]" />
                    ) : lightingMood === 'golden' ? (
                      <Sunrise className="w-3.5 h-3.5 text-[#F59E56]" />
                    ) : lightingMood === 'midnight' ? (
                      <Moon className="w-3.5 h-3.5 text-[#7CA2F0]" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-[#C9A461]" />
                    )}
                    <span className="capitalize">{lightingMood === 'golden' ? 'Sunset' : lightingMood}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFollowActive((prev) => !prev)}
                    title="Auto-follow active AI employees"
                    className={`h-8 px-2.5 inline-flex items-center gap-1.5 text-xs rounded-md border transition-colors mr-1 ${
                      followActive
                        ? 'bg-[#C9A461]/18 text-[#E8D2A3] border-[#C9A461]/40'
                        : 'text-zinc-400 hover:text-white border-transparent hover:bg-white/[0.06]'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Follow Live</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => officeRef.current?.zoomOut()}
                    title="Zoom out"
                    aria-label="Zoom out"
                    className="w-8 h-8 flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => officeRef.current?.zoomIn()}
                    title="Zoom in"
                    aria-label="Zoom in"
                    className="w-8 h-8 flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFocusDepartment('overview')}
                    title="Reset 3D camera overview"
                    aria-label="Reset 3D camera overview"
                    className="w-8 h-8 flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Mobile & Tablet Single-Row Compact Wing Quick-Jump & Search Bar */}
              <div className="lg:hidden shrink-0 border-b border-white/[0.07] bg-[#0D1016] px-2.5 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setQuickSearchOpen(true)}
                  aria-label="Quick search 104 AI employees"
                  className="min-h-[38px] min-w-[38px] px-2.5 rounded-lg bg-[#181C25] border border-white/[0.09] text-[#E8D2A3] inline-flex items-center justify-center gap-1.5 shrink-0 active:scale-95 transition-transform"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span className="text-xs font-medium">Find</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFocusDepartment('overview')}
                  className={`min-h-[38px] px-3 text-xs rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    selectedDeptFilter === 'all'
                      ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
                      : 'bg-[#181C25] text-zinc-300'
                  }`}
                >
                  All Wings
                </button>
                <button
                  type="button"
                  onClick={() => handleFocusDepartment('conference')}
                  className="min-h-[38px] px-3 text-xs rounded-lg bg-[#181C25] text-[#D8BC82] transition-colors whitespace-nowrap shrink-0"
                >
                  Boardroom
                </button>
                {departments.map((dept) => (
                  <button
                    key={dept.id}
                    type="button"
                    onClick={() => handleFocusDepartment(dept.id)}
                    className={`min-h-[38px] px-3 text-xs rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      selectedDeptFilter === dept.id
                        ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
                        : 'bg-[#181C25] text-zinc-300'
                    }`}
                  >
                    {dept.shortName}
                  </button>
                ))}
              </div>

              {/* Three.js WebGL 3D Virtual Office Stage */}
              <div className="flex-1 min-h-0 relative">
                {snapshot ? (
                  <Suspense fallback={<ViewChunkFallback label="Loading ORBIT HQ 3D Virtual Office..." />}>
                    <Office3DCanvas
                      ref={officeRef}
                      employees={employees}
                      selectedEmployeeId={selectedEmployeeId}
                      activeCallEmployeeId={isGlobalCallActive ? voiceCall.activeEmployeeId : null}
                      isCallAgentSpeaking={voiceCall.isAgentSpeaking}
                      callSubtitle={
                        isGlobalCallActive && voiceCall.liveSubtitle?.role === 'assistant'
                          ? voiceCall.liveSubtitle.text
                          : null
                      }
                      delegationLinks={delegationLinks}
                      speechBubbles={speechBubbles}
                      conferenceActive={conferenceActive}
                      onSelectEmployee={handleCanvasSelectEmployee}
                      onSelectLocation={(loc) => handleFocusDepartment(loc)}
                    />
                  </Suspense>
                ) : (
                  <ViewChunkFallback label="Loading ORBIT HQ 3D Virtual Office..." />
                )}

                {snapshot && (
                  <CampusRadarMinimap
                    departments={departments}
                    employees={employees}
                    selectedDepartment={selectedDeptFilter}
                    selectedEmployeeId={selectedEmployeeId}
                    conferenceActive={conferenceActive}
                    onFocusDepartment={handleFocusDepartment}
                  />
                )}

                {/* Real Live Action & Tap-to-Talk Mode Banner (Zero backdrop-blur over WebGL) */}
                <AnimatePresence>
                  {(quickTalkMode || activeAgentsCount > 0 || pendingApprovalsCount > 0) && (
                    <motion.div
                      initial={{ opacity: 0, y: -10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      transition={{ duration: 0.2 }}
                      className={`absolute left-3 right-14 lg:right-auto z-10 pointer-events-none flex flex-wrap gap-2 ${
                        isGlobalCallActive ? 'top-[86px] md:top-[76px]' : 'top-3'
                      }`}
                    >
                      {quickTalkMode && (
                        <div className="pointer-events-auto min-h-[36px] px-3 py-1.5 rounded-xl bg-[#0F241D]/96 border border-emerald-400/55 text-xs text-emerald-100 inline-flex items-center gap-2 shadow-lg shadow-black/60">
                          <Radio className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                          <span>Tap any worker in 3D to call immediately</span>
                          <button
                            type="button"
                            onClick={() => setQuickTalkMode(false)}
                            className="ml-1 px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-semibold text-white"
                          >
                            Off
                          </button>
                        </div>
                      )}
                      {activeAgentsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const firstActive = activeEmployees[0];
                            if (firstActive) officeRef.current?.focusEmployee(firstActive.id);
                          }}
                          className="pointer-events-auto min-h-[36px] px-3 py-1.5 rounded-xl bg-[#101319]/95 border border-[#7CA2F0]/40 text-xs text-zinc-100 inline-flex items-center gap-2 shadow-lg shadow-black/60 max-w-full"
                        >
                          <span className="truncate">
                            <span className="font-mono tabular-nums font-semibold text-[#7CA2F0]">
                              {activeAgentsCount}
                            </span>{' '}
                            active · {activeEmployees[0]?.name.split(' ')[0]}:{' '}
                            <span className="text-zinc-300">
                              {activeEmployees[0]?.statusNote.slice(0, 38)}
                            </span>
                          </span>
                        </button>
                      )}
                      {pendingApprovalsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('approvals')}
                          className="pointer-events-auto min-h-[36px] px-3 py-1.5 rounded-xl bg-[#101319]/95 border border-[#D49A3A]/55 text-xs text-[#E8D2A3] font-medium inline-flex items-center gap-1.5 shadow-lg shadow-black/60"
                        >
                          <ShieldAlert className="w-3.5 h-3.5 text-[#D49A3A] shrink-0" />
                          <span>{pendingApprovalsCount} Approval Pending</span>
                        </button>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Mobile & Tablet Compact Floating 3D Controls (Top-Right, 44x44px hitboxes, zero backdrop-blur over WebGL) */}
                <div
                  className={`lg:hidden absolute right-2.5 z-10 flex flex-col gap-1.5 transition-[top] duration-200 ${
                    isGlobalCallActive ? 'top-[86px]' : 'top-3'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setQuickTalkMode((prev) => !prev)}
                    aria-label="Toggle 3D Tap-to-Talk mode"
                    title="Tap any 3D worker to call immediately"
                    className={`w-11 h-11 rounded-xl border flex items-center justify-center active:scale-95 transition-all shadow-lg shadow-black/60 ${
                      quickTalkMode
                        ? 'bg-emerald-500 border-emerald-300 text-[#07110D]'
                        : 'bg-[#101319]/95 border-white/[0.14] text-emerald-300'
                    }`}
                  >
                    <Radio className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleCycleCameraPreset}
                    aria-label="Switch 3D camera angle"
                    title="Switch 3D camera angle"
                    className="w-11 h-11 rounded-xl bg-[#101319]/95 border border-white/[0.14] flex items-center justify-center text-[#E8D2A3] active:scale-95 transition-transform shadow-lg shadow-black/60"
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleCycleLightingMood}
                    aria-label="Switch 3D lighting mood"
                    title="Switch 3D lighting mood"
                    className="w-11 h-11 rounded-xl bg-[#101319]/95 border border-white/[0.14] flex items-center justify-center text-zinc-200 active:scale-95 transition-transform shadow-lg shadow-black/60"
                  >
                    {lightingMood === 'daylight' ? (
                      <Sun className="w-4 h-4 text-[#F3D79A]" />
                    ) : lightingMood === 'golden' ? (
                      <Sunrise className="w-4 h-4 text-[#F59E56]" />
                    ) : lightingMood === 'midnight' ? (
                      <Moon className="w-4 h-4 text-[#7CA2F0]" />
                    ) : (
                      <Sparkles className="w-4 h-4 text-[#C9A461]" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleAmbience}
                    aria-label="Toggle office ambient audio"
                    title="Toggle office ambient audio"
                    className={`w-11 h-11 rounded-xl border flex items-center justify-center active:scale-95 transition-all shadow-lg shadow-black/60 ${
                      ambienceEnabled
                        ? 'bg-[#172824]/95 border-emerald-400/55 text-emerald-300'
                        : 'bg-[#101319]/95 border-white/[0.14] text-zinc-300'
                    }`}
                  >
                    {ambienceEnabled ? (
                      <Volume2 className="w-4 h-4" />
                    ) : (
                      <VolumeX className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => officeRef.current?.zoomIn()}
                    aria-label="Zoom in"
                    className="w-11 h-11 rounded-xl bg-[#101319]/95 border border-white/[0.14] flex items-center justify-center text-zinc-200 active:scale-95 transition-transform shadow-lg shadow-black/60"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => officeRef.current?.zoomOut()}
                    aria-label="Zoom out"
                    className="w-11 h-11 rounded-xl bg-[#101319]/95 border border-white/[0.14] flex items-center justify-center text-zinc-200 active:scale-95 transition-transform shadow-lg shadow-black/60"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectCameraPreset(cameraPreset === 'eyelevel' ? 'overview' : 'eyelevel')}
                    title="Walk-in Eye Level Camera inside the 3D office"
                    className={`h-8 px-2.5 inline-flex items-center gap-1.5 text-xs rounded-md border transition-colors mr-1 whitespace-nowrap ${
                      cameraPreset === 'eyelevel'
                        ? 'bg-[#C9A461]/22 text-[#F0D59B] border-[#C9A461]/50 font-medium'
                        : 'text-zinc-400 hover:text-white border-transparent hover:bg-white/[0.06]'
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Eye Level</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCycleLightingMood}
                    title={`Lighting: ${lightingMood} (click to switch)`}
                    className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs text-zinc-300 hover:text-white border border-white/[0.08] bg-[#181C25] hover:bg-[#222836] rounded-md transition-colors mr-1 whitespace-nowrap"
                  >
                    {lightingMood === 'daylight' ? (
                      <Sun className="w-3.5 h-3.5 text-[#F3D79A]" />
                    ) : lightingMood === 'golden' ? (
                      <Sunrise className="w-3.5 h-3.5 text-[#F59E56]" />
                    ) : lightingMood === 'midnight' ? (
                      <Moon className="w-3.5 h-3.5 text-[#7CA2F0]" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-[#C9A461]" />
                    )}
                    <span className="capitalize">{lightingMood === 'golden' ? 'Sunset' : lightingMood}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFollowActive((prev) => !prev)}
                    aria-label="Toggle auto-follow active agent"
                    className={`w-11 h-11 rounded-xl border flex items-center justify-center active:scale-95 transition-all shadow-lg shadow-black/60 ${
                      followActive
                        ? 'bg-[#2B2418]/95 border-[#C9A461]/70 text-[#E8D2A3]'
                        : 'bg-[#101319]/95 border-white/[0.14] text-zinc-300'
                    }`}
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                </div>

                {/* Desktop Collapsible Bottom-Center 3D Studio Control Dock (Zero Viewport Occlusion) */}
                <div className="hidden lg:flex flex-col items-center absolute bottom-3 left-1/2 -translate-x-1/2 z-10 pointer-events-none max-w-[94%]">
                  <button
                    type="button"
                    onClick={() => setDockExpanded((prev) => !prev)}
                    className="pointer-events-auto mb-1 px-2.5 py-1 rounded-t-lg rounded-b-md bg-[#101319]/94 border border-white/[0.1] text-[11px] font-medium text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-1 transition-colors"
                  >
                    {dockExpanded ? (
                      <>
                        <ChevronDown className="w-3 h-3" />
                        <span>Hide 3D Controls</span>
                      </>
                    ) : (
                      <>
                        <ChevronUp className="w-3 h-3" />
                        <span>3D Camera & Lighting</span>
                      </>
                    )}
                  </button>

                  <AnimatePresence initial={false}>
                    {dockExpanded && (
                      <motion.div
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 12 }}
                        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                        className="pointer-events-auto flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-[#101319]/95 border border-white/[0.12] shadow-2xl shadow-black/75"
                      >
                        {/* Camera Angle Presets */}
                        <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#090C12] border border-white/[0.07]">
                          {(
                            [
                              { id: 'overview', label: '3D Orbit' },
                              { id: 'isometric', label: 'Isometric' },
                              { id: 'executive', label: 'Executive' },
                              { id: 'eyelevel', label: 'Eye Level' },
                              { id: 'birdseye', label: 'Top Down' },
                            ] as const
                          ).map((preset) => (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => handleSelectCameraPreset(preset.id)}
                              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                                cameraPreset === preset.id
                                  ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
                                  : 'text-zinc-400 hover:text-zinc-100'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>

                        <div className="w-px h-5 bg-white/[0.1]" aria-hidden="true" />

                        {/* 3D Lighting Moods */}
                        <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#090C12] border border-white/[0.07]">
                          {(
                            [
                              { id: 'studio', label: 'Studio' },
                              { id: 'daylight', label: 'Daylight' },
                              { id: 'golden', label: 'Sunset' },
                              { id: 'midnight', label: 'Night' },
                            ] as const
                          ).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => handleSelectLightingMood(m.id)}
                              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                                lightingMood === m.id
                                  ? 'bg-[#C9A461]/25 text-[#F0D59B] border border-[#C9A461]/40'
                                  : 'text-zinc-400 hover:text-zinc-100 border border-transparent'
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>

                        <div className="w-px h-5 bg-white/[0.1]" aria-hidden="true" />

                        {/* Auto-Orbit Showcase & Optional Office Ambience Audio */}
                        <button
                          type="button"
                          onClick={handleToggleAutoRotate}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap border ${
                            autoRotate
                              ? 'bg-[#5A84D6]/25 text-[#A9C7FF] border-[#5A84D6]/45'
                              : 'text-zinc-400 hover:text-zinc-100 border-transparent hover:bg-white/[0.05]'
                          }`}
                        >
                          <Orbit className="w-3.5 h-3.5" />
                          <span>Tour</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleAmbience}
                          aria-label="Toggle office ambient sound"
                          className={`px-2.5 py-1 text-[11px] font-medium rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap border ${
                            ambienceEnabled
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                              : 'text-zinc-400 hover:text-zinc-100 border-transparent hover:bg-white/[0.05]'
                          }`}
                        >
                          {ambienceEnabled ? (
                            <Volume2 className="w-3.5 h-3.5" />
                          ) : (
                            <VolumeX className="w-3.5 h-3.5" />
                          )}
                          <span>Sound</span>
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Interactive 3D Room Quick-Action Card (Shows on clicking Boardroom or any Department Sign) */}
                <AnimatePresence>
                  {focusedRoomLoc && !peekEmployee && (
                    <motion.div
                      key={focusedRoomLoc}
                      initial={{ opacity: 0, y: 12, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 8, scale: 0.97 }}
                      transition={{ duration: 0.16 }}
                      className="absolute bottom-[74px] lg:bottom-24 left-3 right-3 sm:left-auto sm:right-4 sm:w-[330px] z-20"
                    >
                      {(() => {
                        if (focusedRoomLoc === 'conference') {
                          return (
                            <div className="bg-[#12161F]/96 border border-[#C9A461]/40 rounded-2xl p-3.5 shadow-2xl shadow-black/80 space-y-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <p className="text-[11px] font-mono uppercase tracking-wider text-[#E8D2A3]">
                                    Central Glass Chamber
                                  </p>
                                  <p className="font-display text-sm font-semibold text-white">
                                    Executive Boardroom
                                  </p>
                                  <p className="text-xs text-zinc-400">
                                    {conferenceActive
                                      ? 'Meeting currently in progress'
                                      : '10 seats ready · Call up to all 8 Dept Leads'}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setFocusedRoomLoc(null)}
                                  aria-label="Close room card"
                                  className="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-white"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFocusedRoomLoc(null);
                                    setActiveTab('meetings');
                                  }}
                                  className="min-h-[38px] px-2.5 rounded-xl bg-[#C9A461] hover:bg-[#DFBD7A] text-[#0A0C10] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                                >
                                  <Users className="w-3.5 h-3.5" />
                                  <span>Live Boardroom</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSelectCameraPreset('eyelevel')}
                                  className="min-h-[38px] px-2.5 rounded-xl bg-[#1C2333] hover:bg-[#252E42] border border-white/[0.1] text-zinc-100 text-xs font-medium inline-flex items-center justify-center gap-1.5"
                                >
                                  <Camera className="w-3.5 h-3.5 text-[#E8D2A3]" />
                                  <span>Eye-Level View</span>
                                </button>
                              </div>
                            </div>
                          );
                        }

                        const dept = departments.find((d) => d.id === focusedRoomLoc);
                        if (!dept) return null;
                        const deptEmps = employees.filter((e) => e.departmentId === dept.id);
                        const activeInDept = deptEmps.filter((e) => e.status !== 'idle').length;
                        const mgr = employees.find((e) => e.id === dept.managerId);

                        return (
                          <div className="bg-[#12161F]/96 border border-white/[0.15] rounded-2xl p-3.5 shadow-2xl shadow-black/80 space-y-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                                  {deptEmps.length} AI Staff · {activeInDept} Active
                                </p>
                                <p className="font-display text-sm font-semibold text-white truncate">
                                  {dept.name} Wing
                                </p>
                                {mgr && (
                                  <p className="text-xs text-zinc-400 truncate">
                                    Lead: <span className="text-[#D8BC82]">{mgr.name}</span>
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => setFocusedRoomLoc(null)}
                                aria-label="Close wing card"
                                className="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-white shrink-0"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              {mgr && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFocusedRoomLoc(null);
                                    handleSelectEmployee(mgr.id, true, true);
                                  }}
                                  className="min-h-[38px] px-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                                >
                                  <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate">Talk to {mgr.name.split(' ')[0]}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setFocusedRoomLoc(null);
                                  setActiveTab('tasks');
                                }}
                                className="min-h-[38px] px-2.5 rounded-xl bg-[#C9A461] hover:bg-[#DFBD7A] text-[#0A0C10] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                              >
                                <Briefcase className="w-3.5 h-3.5 shrink-0" />
                                <span>Assign Task</span>
                              </button>
                            </div>
                          </div>
                        );
                      })()}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Mobile & Tablet Floating Employee Peek Card (Appears cleanly on 3D tap) */}
                <AnimatePresence>
                  {peekEmployee && mobileSheet === 'closed' && (
                    <motion.div
                      key={peekEmployee.id}
                      initial={{ opacity: 0, y: 18, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 14, scale: 0.96 }}
                      transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                      className="lg:hidden absolute bottom-[72px] left-3 right-3 z-20"
                    >
                      <div className="bg-[#141820]/96 border border-white/[0.14] rounded-2xl p-3.5 shadow-2xl shadow-black/80 space-y-3">
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-center gap-3 min-w-0">
                            <EmployeeAvatar employee={peekEmployee} size="lg" />
                            <div className="min-w-0">
                              <p className="font-display text-sm font-semibold text-white truncate">
                                {peekEmployee.name}
                              </p>
                              <p className="text-xs text-zinc-400 truncate">
                                {peekEmployee.role} · {peekDepartment?.shortName ?? peekEmployee.departmentId}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setMobilePeekEmployeeId(null)}
                            aria-label="Dismiss preview"
                            className="w-9 h-9 flex items-center justify-center rounded-xl text-zinc-400 hover:text-white shrink-0"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <motion.button
                            type="button"
                            whileTap={{ scale: 0.97 }}
                            onClick={() => startFloatingVoiceCall(peekEmployee.id, true)}
                            className="min-h-[44px] px-2.5 rounded-xl bg-emerald-500 text-[#07110D] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            <Phone className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {isGlobalCallActive && voiceCall.activeEmployeeId !== peekEmployee.id
                                ? 'Switch'
                                : 'Call Now'}
                            </span>
                          </motion.button>
                          <motion.button
                            type="button"
                            whileTap={{ scale: 0.97 }}
                            onClick={() => openDirectTalk(peekEmployee.id, 'talk')}
                            className="min-h-[44px] px-2.5 rounded-xl bg-[#1C2333] border border-white/[0.12] text-zinc-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                            <span>Chat</span>
                          </motion.button>
                          <motion.button
                            type="button"
                            whileTap={{ scale: 0.97 }}
                            onClick={() => openDirectTalk(peekEmployee.id, 'work')}
                            className="min-h-[44px] px-2.5 rounded-xl bg-[#C9A461] text-[#0A0C10] text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            <Briefcase className="w-3.5 h-3.5 shrink-0" />
                            <span>Work</span>
                          </motion.button>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Mobile & Tablet Floating Thumb-Zone Workspace Dock */}
                <div className="lg:hidden absolute bottom-3 left-2.5 right-2.5 flex items-center justify-center pointer-events-none z-10">
                  <div className="pointer-events-auto flex items-center gap-1 p-1 rounded-2xl bg-[#101319]/96 border border-white/[0.14] shadow-2xl shadow-black/75 max-w-full">
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.95 }}
                      onClick={() => {
                        setMobilePeekEmployeeId(null);
                        setMobileSheet('directory');
                      }}
                      className="min-h-[44px] px-3 text-xs font-medium text-zinc-200 hover:text-white rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Users className="w-4 h-4 text-zinc-400 shrink-0" />
                      <span>Staff</span>
                    </motion.button>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      onClick={() => openDirectTalk(undefined, 'talk')}
                      className="min-h-[44px] px-3.5 text-xs font-bold text-[#07110D] bg-emerald-400 hover:bg-emerald-300 rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Phone className="w-4 h-4 shrink-0" />
                      <span>Voice & Chat</span>
                    </motion.button>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.95 }}
                      onClick={() => {
                        setMobilePeekEmployeeId(null);
                        setMobileSheet('ceo');
                      }}
                      className="min-h-[44px] px-3 text-xs font-medium text-zinc-200 hover:text-white rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Command className="w-4 h-4 text-[#C9A461] shrink-0" />
                      <span>Command</span>
                    </motion.button>
                  </div>
                </div>
              </div>
            </main>

            {/* Desktop Right Docked Panel: CEO Command / Direct Agent Talk / Live Activity */}
            <aside className="hidden lg:flex w-[400px] xl:w-[430px] shrink-0 border-l border-white/[0.08] bg-[#141820] flex-col overflow-hidden shadow-[inset_1px_0_0_rgba(255,255,255,0.03)]">
              <div className="h-11 shrink-0 border-b border-white/[0.08] px-3 flex items-center gap-1 bg-[#101319]/90">
                <button
                  type="button"
                  onClick={() => setDrawerMode('ceo')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    drawerMode === 'ceo'
                      ? 'bg-[#1D222E] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  CEO Command
                </button>
                <button
                  type="button"
                  onClick={() => openDirectTalk()}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                    drawerMode === 'employee'
                      ? 'bg-[#1D222E] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5 text-[#C9A461]" />
                  <span>Talk to Agent</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerMode('activity')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                    drawerMode === 'activity'
                      ? 'bg-[#1D222E] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>Events ({activityFeed.length})</span>
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-hidden">
                {drawerMode === 'ceo' && (
                  <CeoCommandDrawer
                    directives={directives}
                    employees={employees}
                    providers={providers}
                    defaultProvider={governance.defaultProvider}
                    defaultModel={governance.defaultExecutiveModel}
                    pendingApprovalsCount={pendingApprovalsCount}
                    onIssueDirective={issueDirective}
                    onCancelDirective={cancelDirective}
                    onRetryDirective={retryDirective}
                    onSelectEmployee={(id) => handleSelectEmployee(id, true, true)}
                    onOpenApprovals={() => setActiveTab('approvals')}
                  />
                )}

                {drawerMode === 'employee' && (
                  <EmployeeInspector
                    employee={selectedEmployee}
                    department={
                      selectedEmployee
                        ? (departments.find((d) => d.id === selectedEmployee.departmentId) ?? null)
                        : null
                    }
                    providers={providers}
                    voiceCall={voiceCall}
                    activeCallEmployeeName={activeCallEmployee?.name ?? null}
                    geminiConfigured={geminiConfigured}
                    chatMessages={selectedEmployee ? (agentChats[selectedEmployee.id] ?? []) : []}
                    streamingChatText={
                      selectedEmployee ? (streamingChatMap[selectedEmployee.id]?.text ?? null) : null
                    }
                    initialTab={inspectorTab}
                    onSendChat={sendAgentChat}
                    onClearChat={clearAgentChat}
                    onSpeakText={speakAgentText}
                    onAssignDirectTask={assignDirectTask}
                    onUpdateConfig={updateEmployeeConfig}
                    onSaveMemory={saveEmployeeMemory}
                    onDeleteMemory={deleteEmployeeMemory}
                    onOpenCommand={openCeoCommand}
                    onMinimizeCall={() => {
                      setDrawerMode('ceo');
                      if (activeCallEmployee) {
                        officeRef.current?.focusEmployee(activeCallEmployee.id);
                      }
                    }}
                    onNotifyOutput={(empName, taskTitle) =>
                      showToast({
                        title: `Output Ready · ${empName}`,
                        detail: taskTitle,
                        tone: 'emerald',
                      })
                    }
                  />
                )}

                {drawerMode === 'activity' && renderActivityStream()}
              </div>
            </aside>

            {/* Mobile & Tablet Swipeable Spring Bottom Sheet Drawer (< lg) */}
            <MobileBottomSheet
              open={mobileSheet !== 'closed'}
              onClose={() => setMobileSheet('closed')}
              headerTabs={
                <div className="grid grid-cols-4 gap-1 w-full">
                  <button
                    type="button"
                    onClick={() => openDirectTalk()}
                    className={`px-2 py-1.5 min-h-[36px] text-[11px] font-medium rounded-lg whitespace-nowrap inline-flex items-center justify-center transition-colors ${
                      mobileSheet === 'employee'
                        ? 'bg-[#1D222E] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Talk
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileSheet('ceo')}
                    className={`px-2 py-1.5 min-h-[36px] text-[11px] font-medium rounded-lg whitespace-nowrap inline-flex items-center justify-center transition-colors ${
                      mobileSheet === 'ceo'
                        ? 'bg-[#1D222E] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Command
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileSheet('directory')}
                    className={`px-2 py-1.5 min-h-[36px] text-[11px] font-medium rounded-lg whitespace-nowrap inline-flex items-center justify-center transition-colors ${
                      mobileSheet === 'directory'
                        ? 'bg-[#1D222E] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Staff
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileSheet('activity')}
                    className={`px-2 py-1.5 min-h-[36px] text-[11px] font-medium rounded-lg whitespace-nowrap inline-flex items-center justify-center transition-colors ${
                      mobileSheet === 'activity'
                        ? 'bg-[#1D222E] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Events
                  </button>
                </div>
              }
            >
              {mobileSheet === 'directory' && renderDirectoryContent(true)}
              {mobileSheet === 'ceo' && (
                <CeoCommandDrawer
                  directives={directives}
                  employees={employees}
                  providers={providers}
                  defaultProvider={governance.defaultProvider}
                  defaultModel={governance.defaultExecutiveModel}
                  pendingApprovalsCount={pendingApprovalsCount}
                  onIssueDirective={issueDirective}
                  onCancelDirective={cancelDirective}
                  onRetryDirective={retryDirective}
                  onSelectEmployee={(id) => handleSelectEmployee(id, true, true)}
                  onOpenApprovals={() => {
                    setMobileSheet('closed');
                    setActiveTab('approvals');
                  }}
                />
              )}
              {mobileSheet === 'employee' && (
                <EmployeeInspector
                  employee={selectedEmployee}
                  department={
                    selectedEmployee
                      ? (departments.find((d) => d.id === selectedEmployee.departmentId) ?? null)
                      : null
                  }
                  providers={providers}
                  voiceCall={voiceCall}
                  activeCallEmployeeName={activeCallEmployee?.name ?? null}
                  geminiConfigured={geminiConfigured}
                  chatMessages={selectedEmployee ? (agentChats[selectedEmployee.id] ?? []) : []}
                  streamingChatText={
                    selectedEmployee ? (streamingChatMap[selectedEmployee.id]?.text ?? null) : null
                  }
                  initialTab={inspectorTab}
                  onSendChat={sendAgentChat}
                  onClearChat={clearAgentChat}
                  onSpeakText={speakAgentText}
                  onAssignDirectTask={assignDirectTask}
                  onUpdateConfig={updateEmployeeConfig}
                  onSaveMemory={saveEmployeeMemory}
                  onDeleteMemory={deleteEmployeeMemory}
                  onOpenCommand={openCeoCommand}
                  onMinimizeCall={() => {
                    setMobileSheet('closed');
                    if (activeCallEmployee) {
                      window.setTimeout(
                        () => officeRef.current?.focusEmployee(activeCallEmployee.id),
                        80
                      );
                    }
                  }}
                  onNotifyOutput={(empName, taskTitle) =>
                    showToast({
                      title: `Output Ready · ${empName}`,
                      detail: taskTitle,
                      tone: 'emerald',
                    })
                  }
                />
              )}
              {mobileSheet === 'activity' && renderActivityStream()}
            </MobileBottomSheet>
          </>
        )}

        <AnimatePresence mode="wait">
          {activeTab === 'tasks' && (
            <motion.div
              key="view-tasks"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="flex-1 overflow-y-auto overflow-x-hidden pb-16 md:pb-6"
            >
              <Suspense fallback={<ViewChunkFallback label="Loading Tasks & Submissions..." />}>
                <WorkHubView
                  directives={directives}
                  employees={employees}
                  departments={departments}
                  providers={providers}
                  defaultProvider={governance.defaultProvider}
                  defaultModel={governance.defaultExecutiveModel}
                  onIssueDirective={issueDirective}
                  onRetryDirective={retryDirective}
                  onRetrySubtask={retryDirectiveSubtask}
                  onAssignDirectTask={assignDirectTask}
                  onSaveToVault={createKnowledgeArtifact}
                  onOpenEmployee={(empId, openVoice) => handleSelectEmployee(empId, true, openVoice)}
                  onOpenSettings={() => {
                    setActiveTab('workflows');
                    window.setTimeout(() => {
                      document.getElementById('orbit-api-keys-settings')?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start',
                      });
                    }, 80);
                  }}
                  onOpenAnalytics={() => setActiveTab('analytics')}
                />
              </Suspense>
            </motion.div>
          )}

          {activeTab === 'meetings' && (
            <motion.div
              key="view-meetings"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="flex-1 overflow-y-auto overflow-x-hidden pb-16 md:pb-6"
            >
              <Suspense fallback={<ViewChunkFallback label="Loading Meetings..." />}>
                <MeetingsView
                  meetings={meetings}
                  employees={employees}
                  departments={departments}
                  providers={providers}
                  defaultProvider={governance.defaultProvider}
                  defaultModel={governance.defaultExecutiveModel}
                  onConveneMeeting={conveneMeeting}
                  onSendMeetingMessage={sendMeetingMessage}
                  onConcludeMeeting={concludeMeeting}
                  toolExecutions={toolExecutions}
                  directivesCount={directives.length}
                  knowledgeCount={knowledgeArtifacts.length}
                  onOpenKnowledge={() => setActiveTab('workflows')}
                  onLaunchTaskFromMeeting={async (promptText, scope = 'all') => {
                    await issueDirective({
                      prompt: promptText,
                      provider: governance.defaultProvider,
                      model: governance.defaultExecutiveModel,
                      requireApprovalGate: false,
                      scope,
                    });
                    setActiveTab('tasks');
                  }}
                  onWatchInOffice={(loc) => {
                    setMobileSheet('closed');
                    handleFocusDepartment(loc === 'conference_room' ? 'conference' : loc);
                  }}
                  onFocusEmployee={(id) => handleSelectEmployee(id, true, true)}
                />
              </Suspense>
            </motion.div>
          )}

          {activeTab === 'workflows' && (
            <motion.div
              key="view-workflows"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="flex-1 overflow-y-auto overflow-x-hidden pb-16 md:pb-6"
            >
              <Suspense fallback={<ViewChunkFallback label="Loading AI Engine & Governance..." />}>
                <WorkflowsGovernanceView
                  workflows={workflows}
                  governance={governance}
                  executiveMembers={executiveMembers}
                  connectedViewers={connectedViewers}
                  providers={providers}
                  secretSlots={secretSlots}
                  employees={employees}
                  departments={departments}
                  onCreateWorkflow={createWorkflow}
                  onToggleWorkflow={toggleWorkflow}
                  onRunWorkflowNow={async (id) => {
                    try {
                      await runWorkflowNow(id);
                      setActiveTab('office');
                      setDrawerMode('ceo');
                      setMobileSheet('ceo');
                    } catch {
                      // Error banner already shown by useOrbitOffice
                    }
                  }}
                  onDeleteWorkflow={deleteWorkflow}
                  knowledgeArtifacts={knowledgeArtifacts}
                  onCreateKnowledgeArtifact={createKnowledgeArtifact}
                  onDeleteKnowledgeArtifact={deleteKnowledgeArtifact}
                  onUpdateGovernance={updateGovernance}
                  onAddExecutiveMember={addExecutiveMember}
                  onRemoveExecutiveMember={removeExecutiveMember}
                  onSaveCustomProvider={saveCustomProvider}
                  onDeleteCustomProvider={deleteCustomProvider}
                  onTestCustomProvider={testCustomProvider}
                  onApplyProviderToWorkspace={applyProviderToWorkspace}
                  onAddProviderModels={addProviderModels}
                  onRemoveProviderModel={removeProviderModel}
                  onFetchProviderModels={fetchProviderModels}
                  onSaveSecretSlot={saveSecretSlot}
                  onDeleteSecretSlot={deleteSecretSlot}
                />
              </Suspense>
            </motion.div>
          )}

          {activeTab === 'approvals' && (
            <motion.div
              key="view-approvals"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="flex-1 overflow-y-auto overflow-x-hidden pb-16 md:pb-6"
            >
              <Suspense fallback={<ViewChunkFallback label="Loading Approvals Queue..." />}>
                <ApprovalsView approvals={approvals} onResolve={submitApprovalDecision} />
              </Suspense>
            </motion.div>
          )}

          {activeTab === 'analytics' && (
            <motion.div
              key="view-analytics"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="flex-1 overflow-y-auto overflow-x-hidden pb-16 md:pb-6"
            >
              <Suspense fallback={<ViewChunkFallback label="Loading Analytics..." />}>
                <AnalyticsView
                  departments={departments}
                  employees={employees}
                  directives={directives}
                  usageLedger={usageLedger}
                  toolExecutions={toolExecutions}
                  governance={governance}
                  providers={providers}
                  cloudHistory={cloudHistory}
                  signedInEmail={user?.email ?? null}
                  onSignIn={signInWithGoogle}
                />
              </Suspense>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Global Quick Search & Staff Switcher Modal */}
      <QuickSearchModal
        open={quickSearchOpen}
        onClose={() => setQuickSearchOpen(false)}
        employees={employees}
        departments={departments}
        pendingApprovalsCount={pendingApprovalsCount}
        activeCallEmployeeId={isGlobalCallActive ? voiceCall.activeEmployeeId : null}
        onSelectEmployee={(empId, openTalk) => {
          handleSelectEmployee(empId, true, openTalk);
        }}
        onCallEmployee={(empId) => startFloatingVoiceCall(empId, true)}
        onFocusDepartment={(dept) => handleFocusDepartment(dept)}
        onOpenCommand={openCeoCommand}
        onOpenMeetings={() => {
          setMobileSheet('closed');
          setActiveTab('meetings');
        }}
        onOpenApprovals={() => {
          setMobileSheet('closed');
          setActiveTab('approvals');
        }}
      />

      {/* Mobile Fixed Thumb-Zone Bottom Navigation Bar (< md) */}
      <nav
        aria-label="Mobile workspace navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-[#101319]/96 backdrop-blur-md border-t border-white/[0.09] grid grid-cols-5 min-h-[56px] pb-safe"
      >
        {mobileNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileSheet('closed');
                setMobilePeekEmployeeId(null);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] transition-colors relative active:scale-95 ${
                isActive ? 'text-[#E8D2A3]' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="mobile-nav-indicator"
                  transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                  className="absolute top-0 left-3 right-3 h-[2px] bg-[#C9A461] rounded-b-full"
                />
              )}
              <Icon className="w-[18px] h-[18px]" />
              <span className="text-[10px] font-medium tracking-tight whitespace-nowrap">
                {item.mobileLabel}
                {item.badge ? ` (${item.badge})` : ''}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <OrbitHqShell />
    </ErrorBoundary>
  );
}
