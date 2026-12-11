import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  CheckSquare,
  Copy,
  Database,
  Download,
  MapPin,
  Mic,
  MicOff,
  Play,
  Rocket,
  Send,
  Square,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  getSpeechRecognitionCtor,
  speakTextWithBrowserTtsAsync,
  unlockBrowserSpeechSynthesis,
  type UniversalSpeechLang,
} from '../hooks/useLiveVoiceCall.ts';
import { downloadMarkdownFile } from '../lib/exportUtils.ts';
import { ModelPickerField } from './ModelPickerField.tsx';
import type {
  DepartmentConfig,
  DepartmentId,
  EmployeeRecord,
  MeetingSession,
  ModelProviderId,
  ProviderCapability,
  ToolExecutionRecord,
} from '../shared/types.ts';

interface MeetingsViewProps {
  meetings: MeetingSession[];
  employees: EmployeeRecord[];
  departments: DepartmentConfig[];
  providers: ProviderCapability[];
  defaultProvider: ModelProviderId;
  defaultModel: string;
  toolExecutions?: ToolExecutionRecord[];
  directivesCount?: number;
  knowledgeCount?: number;
  onOpenKnowledge?: () => void;
  onLaunchTaskFromMeeting?: (prompt: string, scope?: 'all' | 'auto') => Promise<void>;
  onConveneMeeting: (params: {
    title: string;
    agenda: string;
    location: 'conference_room' | DepartmentId;
    participantIds: string[];
    rounds: 1 | 2;
    mode?: 'autonomous' | 'interactive';
    provider: ModelProviderId;
    model: string;
  }) => Promise<unknown>;
  onSendMeetingMessage: (params: {
    meetingId: string;
    message: string;
    targetEmployeeIds?: string[];
    replyMode?: 'all' | 'relevant';
    provider?: ModelProviderId;
    model?: string;
  }) => Promise<{
    meeting?: unknown;
    replies?: Array<{
      employeeId: string;
      employeeName: string;
      role: string;
      message: string;
      timestamp: string;
    }>;
  }>;
  onConcludeMeeting: (params: {
    meetingId: string;
    provider?: ModelProviderId;
    model?: string;
  }) => Promise<unknown>;
  onWatchInOffice: (location: 'conference_room' | DepartmentId) => void;
  onFocusEmployee: (employeeId: string) => void;
}

const MEETING_PRESETS = [
  {
    label: 'C-Suite & Engineering Architecture Sync',
    title: 'Q3 Architecture & Security Readiness Sync',
    agenda:
      'Align on WebSocket scalability targets, zero-trust database hardening, and release readiness criteria for Q3 enterprise rollout.',
    location: 'conference_room' as const,
    participantIds: ['emp-ceo-01', 'emp-eng-01', 'emp-eng-05', 'emp-product-01'],
  },
  {
    label: 'FinOps & AI Cost Review',
    title: 'AI Token Economics & Model Routing Review',
    agenda:
      'Review live API spend telemetry, establish Gemini 4 Hydrogen vs Flash Lite routing ratios, and confirm monthly enterprise budget ceilings.',
    location: 'finance' as const,
    participantIds: ['emp-finance-01', 'emp-finance-04', 'emp-ai-01', 'emp-ai-06'],
  },
  {
    label: 'Enterprise GTM Launch Huddle',
    title: 'Enterprise Launch Positioning & Pipeline Plan',
    agenda:
      'Coordinate launch messaging, enterprise POC playbooks, and first 30-day revenue targets across Product, Growth, and Sales.',
    location: 'growth' as const,
    participantIds: ['emp-growth-01', 'emp-sales-01', 'emp-product-01'],
  },
];

export function MeetingsView({
  meetings,
  employees,
  departments,
  providers,
  defaultProvider,
  defaultModel,
  toolExecutions = [],
  directivesCount = 0,
  knowledgeCount = 0,
  onOpenKnowledge,
  onLaunchTaskFromMeeting,
  onConveneMeeting,
  onSendMeetingMessage,
  onConcludeMeeting,
  onWatchInOffice,
  onFocusEmployee,
}: MeetingsViewProps) {
  const allManagerIds = useMemo(
    () =>
      Array.from(new Set(departments.map((d) => d.managerId))).filter((id) =>
        employees.some((e) => e.id === id)
      ),
    [departments, employees]
  );

  const [mode, setMode] = useState<'interactive' | 'autonomous'>('interactive');
  const [title, setTitle] = useState('All-Hands Leadership Boardroom Sync');
  const [agenda, setAgenda] = useState(
    'Open live discussion with department heads: status updates, blockers, and immediate next priorities.'
  );
  const [location, setLocation] = useState<'conference_room' | DepartmentId>('conference_room');
  const [participantIds, setParticipantIds] = useState<string[]>(() =>
    allManagerIds.length >= 2 ? allManagerIds.slice(0, 10) : MEETING_PRESETS[0].participantIds
  );
  const [rounds, setRounds] = useState<1 | 2>(1);
  const [provider, setProvider] = useState<ModelProviderId>(defaultProvider);
  const [model, setModel] = useState(defaultModel);
  const [searchTerm, setSearchTerm] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Live Interactive Boardroom state
  const [chatInput, setChatInput] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [concluding, setConcluding] = useState(false);
  const [replyMode, setReplyMode] = useState<'all' | 'relevant'>('all');
  const [targetEmployeeId, setTargetEmployeeId] = useState<string>('all');
  const [voiceSpeakEnabled, setVoiceSpeakEnabled] = useState(true);
  const [speechLang, setSpeechLang] = useState<UniversalSpeechLang>('bn-BD');
  const [isMicListening, setIsMicListening] = useState(false);
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null);
  const [launchingTaskKey, setLaunchingTaskKey] = useState<string | null>(null);
  const recognitionRef = useRef<ReturnType<NonNullable<ReturnType<typeof getSpeechRecognitionCtor>>['prototype']['constructor']> | null>(null);
  const activeAudioQueueRef = useRef<Promise<void>>(Promise.resolve());
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setProvider(defaultProvider);
    setModel(defaultModel);
  }, [defaultProvider, defaultModel]);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<'new' | 'transcripts'>(
    meetings.length > 0 ? 'transcripts' : 'new'
  );
  const [copiedMinutesId, setCopiedMinutesId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      try {
        (recognitionRef.current as { abort?: () => void } | null)?.abort?.();
      } catch {
        // Ignore cleanup error
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const formatMeetingText = (val: unknown): string => {
    if (typeof val === 'string') return val;
    if (typeof val === 'number' || typeof val === 'boolean') return String(val);
    if (val && typeof val === 'object') {
      const rec = val as Record<string, unknown>;
      const owner = rec.owner ?? rec.assignee ?? rec.responsible ?? rec.person ?? rec.name;
      const task = rec.task ?? rec.action ?? rec.item ?? rec.description ?? rec.title ?? rec.text;
      if (owner && task) return `${String(owner)}: ${String(task)}`;
      if (task) return String(task);
      return Object.entries(rec)
        .map(([k, v]) => `${k}: ${String(v ?? '')}`)
        .join(' · ');
    }
    return '';
  };

  const handleCopyMinutes = async (meeting: MeetingSession) => {
    const items = meeting.actionItems?.length
      ? `\n\nAction Items:\n${meeting.actionItems.map((i) => `- ${formatMeetingText(i)}`).join('\n')}`
      : '';
    const text = `${meeting.title}\n\n${formatMeetingText(meeting.minutesSummary)}${items}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMinutesId(meeting.id);
      window.setTimeout(() => setCopiedMinutesId(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const activeProviderCap = providers.find((p) => p.id === provider) ?? providers[0];
  const selectedMeeting =
    meetings.find((m) => m.id === selectedMeetingId) ?? meetings[0] ?? null;

  useEffect(() => {
    setTargetEmployeeId('all');
  }, [selectedMeeting?.id]);

  useEffect(() => {
    if (selectedMeeting?.active) {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedMeeting?.active, selectedMeeting?.transcript.length]);

  const queueSpeakText = (speakerName: string, text: string, turnIdx?: number) => {
    activeAudioQueueRef.current = activeAudioQueueRef.current.then(async () => {
      if (typeof turnIdx === 'number') setSpeakingIndex(turnIdx);
      await speakTextWithBrowserTtsAsync(`${speakerName.split(' ')[0]} says: ${text}`);
      if (typeof turnIdx === 'number') setSpeakingIndex((cur) => (cur === turnIdx ? null : cur));
    });
  };

  const toggleParticipant = (empId: string) => {
    setParticipantIds((prev) => {
      if (prev.includes(empId)) {
        return prev.filter((id) => id !== empId);
      }
      if (prev.length >= 10) return prev;
      return [...prev, empId];
    });
  };

  const applyAllDeptLeadsPreset = () => {
    setMode('interactive');
    setTitle('All 8 Department Leads Live Townhall');
    setAgenda('Open interactive boardroom: ask questions, review plans, and coordinate every department directly.');
    setLocation('conference_room');
    setParticipantIds(allManagerIds.slice(0, 10));
  };

  const applyPreset = (preset: (typeof MEETING_PRESETS)[number]) => {
    setTitle(preset.title);
    setAgenda(preset.agenda);
    setLocation(preset.location);
    setParticipantIds(preset.participantIds);
  };

  const handleConvene = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || participantIds.length < 2 || title.trim().length < 3) return;
    setSubmitting(true);
    try {
      const created = (await onConveneMeeting({
        title: title.trim(),
        agenda: agenda.trim(),
        location,
        participantIds,
        rounds,
        mode,
        provider,
        model,
      })) as MeetingSession | undefined;
      if (created?.id) {
        setSelectedMeetingId(created.id);
        setMobilePane('transcripts');
      }
    } catch {
      // Error banner is displayed by useOrbitOffice
    } finally {
      setSubmitting(false);
    }
  };

  const submitLiveMessage = async (rawText?: string) => {
    if (!selectedMeeting || !selectedMeeting.active || sendingMsg) return;
    const text = (rawText ?? chatInput).trim();
    if (!text) return;
    if (voiceSpeakEnabled) {
      unlockBrowserSpeechSynthesis();
    }
    if (!rawText) setChatInput('');
    setSendingMsg(true);
    try {
      const res = await onSendMeetingMessage({
        meetingId: selectedMeeting.id,
        message: text,
        targetEmployeeIds: targetEmployeeId !== 'all' ? [targetEmployeeId] : undefined,
        replyMode: targetEmployeeId !== 'all' ? 'all' : replyMode,
        provider,
        model,
      });
      if (voiceSpeakEnabled && Array.isArray(res?.replies)) {
        for (const r of res.replies) {
          queueSpeakText(r.employeeName, r.message);
        }
      }
    } catch {
      if (!rawText) setChatInput(text);
    } finally {
      setSendingMsg(false);
    }
  };

  const handleToggleMic = () => {
    if (isMicListening) {
      try {
        (recognitionRef.current as { stop?: () => void } | null)?.stop?.();
      } catch {
        // Ignore stop error
      }
      setIsMicListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    if (voiceSpeakEnabled) {
      unlockBrowserSpeechSynthesis();
    }

    const rec = new Ctor();
    rec.lang = speechLang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      let finalText = '';
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const piece = ev.results[i]?.[0]?.transcript ?? '';
        if (ev.results[i]?.isFinal) {
          finalText += piece;
        } else {
          interim += piece;
        }
      }
      if (finalText.trim()) {
        setChatInput(finalText.trim());
        setIsMicListening(false);
        void submitLiveMessage(finalText.trim());
      } else if (interim.trim()) {
        setChatInput(interim.trim());
      }
    };
    rec.onerror = () => setIsMicListening(false);
    rec.onend = () => setIsMicListening(false);
    recognitionRef.current = rec as never;
    try {
      rec.start();
      setIsMicListening(true);
    } catch {
      setIsMicListening(false);
    }
  };

  const handleConclude = async () => {
    if (!selectedMeeting || !selectedMeeting.active || concluding) return;
    setConcluding(true);
    try {
      await onConcludeMeeting({
        meetingId: selectedMeeting.id,
        provider,
        model,
      });
    } catch {
      // Error displayed by banner
    } finally {
      setConcluding(false);
    }
  };

  const filteredRoster = employees
    .filter((e) => {
      const q = searchTerm.trim().toLowerCase();
      if (!q) return e.tier !== 'specialist' || participantIds.includes(e.id);
      return (
        e.name.toLowerCase().includes(q) ||
        e.role.toLowerCase().includes(q) ||
        e.departmentId.toLowerCase().includes(q)
      );
    })
    .slice(0, 18);

  const locationName = (loc: 'conference_room' | DepartmentId) => {
    if (loc === 'conference_room') return 'Executive Conference Room';
    return `${departments.find((d) => d.id === loc)?.name ?? loc} Huddle`;
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6 sm:space-y-8">
      <div className="space-y-1">
        <h1 className="font-display text-xl sm:text-2xl font-semibold text-zinc-100">
          Interactive Boardroom & Group Meetings
        </h1>
        <p className="text-xs sm:text-sm text-zinc-400">
          Call up to 10 AI employees (including all 8 department leads) into the Conference Room and
          talk directly via text or microphone—or launch an autonomous agent debate.
        </p>
      </div>

      {/* Mobile Segmented Switcher: New Meeting vs Transcripts */}
      <div className="lg:hidden grid grid-cols-2 gap-1 p-1 bg-[#141820] border border-white/[0.08] rounded-xl">
        <button
          type="button"
          onClick={() => setMobilePane('new')}
          className={`min-h-[42px] text-xs font-medium rounded-lg transition-colors ${
            mobilePane === 'new' ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold' : 'text-zinc-400'
          }`}
        >
          New Meeting
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('transcripts')}
          className={`min-h-[42px] text-xs font-medium rounded-lg transition-colors ${
            mobilePane === 'transcripts'
              ? 'bg-[#F3F4F6] text-[#0A0C10] font-semibold'
              : 'text-zinc-400'
          }`}
        >
          Transcripts ({meetings.length})
        </button>
      </div>

      <div className="grid lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Left: Meeting Convene Form */}
        <form
          onSubmit={handleConvene}
          className={`${
            mobilePane === 'new' ? 'block' : 'hidden lg:block'
          } lg:col-span-5 bg-[#141820] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-4`}
        >
          {/* Meeting Mode Switcher */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#0A0C10] border border-white/[0.08] rounded-lg">
            <button
              type="button"
              onClick={() => setMode('interactive')}
              className={`min-h-[38px] px-2.5 py-1.5 text-xs rounded-md transition-colors ${
                mode === 'interactive'
                  ? 'bg-[#C9A461]/20 text-[#E8D2A3] border border-[#C9A461]/40 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Interactive (You Talk)
            </button>
            <button
              type="button"
              onClick={() => setMode('autonomous')}
              className={`min-h-[38px] px-2.5 py-1.5 text-xs rounded-md transition-colors ${
                mode === 'autonomous'
                  ? 'bg-[#1D222E] text-white border border-white/[0.12] font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Autonomous Debate
            </button>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-400">Quick Meeting Presets</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={applyAllDeptLeadsPreset}
                className="min-h-[36px] text-left text-xs text-[#E8D2A3] hover:text-white bg-[#C9A461]/15 hover:bg-[#C9A461]/25 border border-[#C9A461]/35 px-2.5 py-1.5 rounded-md font-medium transition-colors"
              >
                All 8 Dept Leads (Interactive)
              </button>
              {MEETING_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className="min-h-[36px] text-left text-xs text-zinc-300 hover:text-white bg-[#1B202B] hover:bg-[#232938] border border-white/[0.07] px-2.5 py-1.5 rounded-md transition-colors"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">Meeting Title</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={140}
              className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 py-2 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">Agenda & Decision Goal</span>
            <textarea
              value={agenda}
              onChange={(e) => setAgenda(e.target.value)}
              rows={3}
              maxLength={1200}
              className="w-full bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 py-2 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75 resize-none"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">Office Location</span>
              <select
                value={location}
                onChange={(e) => setLocation(e.target.value as 'conference_room' | DepartmentId)}
                className="w-full min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 py-2 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              >
                <option value="conference_room">Executive Conference Room</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} Huddle
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">
                {mode === 'interactive' ? 'Session Type' : 'Discussion Rounds'}
              </span>
              {mode === 'interactive' ? (
                <div className="min-h-[44px] sm:min-h-[40px] flex items-center bg-[#0A0C10] border border-[#C9A461]/30 rounded-lg px-2.5 text-xs text-[#E8D2A3]">
                  Live Open Floor · Stay until you end
                </div>
              ) : (
                <select
                  value={rounds}
                  onChange={(e) => setRounds(Number(e.target.value) === 2 ? 2 : 1)}
                  className="w-full min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 py-2 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
                >
                  <option value={1}>1 Round (Fast Alignment)</option>
                  <option value={2}>2 Rounds (Deep Debate)</option>
                </select>
              )}
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">Provider</span>
              <select
                value={provider}
                onChange={(e) => {
                  const next = e.target.value as ModelProviderId;
                  setProvider(next);
                  const firstModel = providers.find((p) => p.id === next)?.models[0]?.id;
                  if (firstModel) setModel(firstModel);
                }}
                className="w-full min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 py-2 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.configured ? '' : '(No Key)'}
                  </option>
                ))}
              </select>
            </label>

            <div className="block space-y-1">
              <span className="text-xs text-zinc-400">Chair Model</span>
              <ModelPickerField
                providerCap={activeProviderCap}
                value={model}
                onChange={setModel}
                ariaLabel="Chair Model"
                className="min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 py-2 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              />
            </div>
          </div>

          {/* Participant Picker */}
          <div className="space-y-2 pt-2 border-t border-white/[0.08]">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-zinc-300 font-medium">
                Participants ({participantIds.length}/10 selected)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setParticipantIds(allManagerIds.slice(0, 10))}
                  className="text-[11px] text-[#E8D2A3] hover:underline"
                >
                  Select All 8 Heads
                </button>
                <span className="text-zinc-500">Min 2 · Max 10</span>
              </div>
            </div>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search any of 104 AI employees..."
              className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 py-2 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
            />
            <div className="max-h-48 overflow-y-auto divide-y divide-white/[0.05] border border-white/[0.08] rounded-lg bg-[#0A0C10]">
              {filteredRoster.map((emp) => {
                const checked = participantIds.includes(emp.id);
                return (
                  <label
                    key={emp.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 min-h-[44px] text-xs cursor-pointer hover:bg-white/[0.03]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleParticipant(emp.id)}
                        className="w-4 h-4 rounded border-zinc-600 bg-[#0A0C10] accent-[#C9A461] shrink-0"
                      />
                      <span className="text-zinc-100 truncate">{emp.name}</span>
                    </div>
                    <span className="text-[11px] text-zinc-400 truncate max-w-[120px] sm:max-w-[140px]">
                      {emp.role}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || participantIds.length < 2 || title.trim().length < 3}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#0A0C10] bg-[#F3F4F6] hover:bg-white disabled:opacity-40 rounded-lg transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            <span>
              {submitting
                ? 'Convening Meeting...'
                : mode === 'interactive'
                  ? 'Call Everyone to Meeting Room'
                  : 'Convene Autonomous Meeting'}
            </span>
          </button>
        </form>

        {/* Right: Live Transcript, Minutes & Action Items */}
        <div
          className={`${
            mobilePane === 'transcripts' ? 'block' : 'hidden lg:block'
          } lg:col-span-7 space-y-4`}
        >
          {meetings.length === 0 ? (
            <div className="bg-[#141820] border border-white/[0.08] rounded-xl p-8 sm:p-10 text-center space-y-2">
              <Users className="w-6 h-6 text-zinc-500 mx-auto" />
              <p className="text-sm font-medium text-zinc-200">No meetings recorded yet</p>
              <p className="text-xs text-zinc-400 max-w-sm mx-auto leading-relaxed">
                Convene a meeting on the left or dispatch a CEO directive to watch real AI agents
                gather in the Conference Room and debate.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {meetings.slice(0, 8).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMeetingId(m.id)}
                    className={`px-3 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      selectedMeeting?.id === m.id
                        ? 'bg-[#1D222E] text-white font-medium'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {m.active ? 'Live · ' : ''}
                    {m.title.slice(0, 32)}
                  </button>
                ))}
              </div>

              {selectedMeeting && (
                <div className="bg-[#141820] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-white/[0.08]">
                    <div className="space-y-1 min-w-0">
                      <div className="text-xs flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span
                          className={
                            selectedMeeting.active
                              ? 'text-[#7CA2F0] font-medium'
                              : 'text-[#34B37E] font-medium'
                          }
                        >
                          {selectedMeeting.active ? 'In Session' : 'Concluded'}
                        </span>
                        <span className="text-zinc-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-zinc-400">
                          {locationName(selectedMeeting.location)}
                        </span>
                        <span className="text-zinc-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-zinc-400">
                          {selectedMeeting.participantIds.length} attendees
                        </span>
                      </div>
                      <h2 className="font-display text-base sm:text-lg font-semibold text-zinc-100">
                        {selectedMeeting.title}
                      </h2>
                      {selectedMeeting.agenda && (
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          {selectedMeeting.agenda}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onWatchInOffice(selectedMeeting.location)}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E8D2A3] hover:text-white bg-[#C9A461]/12 hover:bg-[#C9A461]/22 border border-[#C9A461]/30 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        <span>View Room on Map</span>
                      </button>
                      {selectedMeeting.active && (
                        <button
                          type="button"
                          onClick={() => void handleConclude()}
                          disabled={concluding}
                          className="min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-200 hover:text-white bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          <Square className="w-3 h-3 fill-current" />
                          <span>{concluding ? 'Summarizing...' : 'End & Save Minutes'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Seated Attendees Bar + Who Replies Selector */}
                  {selectedMeeting.active && (
                    <div className="space-y-2 bg-[#0A0C10] border border-white/[0.07] rounded-lg p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-zinc-400 font-medium">
                          Seated in Room ({selectedMeeting.participantIds.length}) — click someone
                          to address them directly, or keep Everyone:
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              unlockBrowserSpeechSynthesis();
                              setVoiceSpeakEnabled((v) => !v);
                            }}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded border transition-colors ${
                              voiceSpeakEnabled
                                ? 'bg-[#34B37E]/15 text-[#7AE0B5] border-[#34B37E]/35'
                                : 'bg-white/[0.04] text-zinc-400 border-white/[0.08]'
                            }`}
                          >
                            {voiceSpeakEnabled ? (
                              <Volume2 className="w-3 h-3" />
                            ) : (
                              <VolumeX className="w-3 h-3" />
                            )}
                            <span>{voiceSpeakEnabled ? 'Auto-Voice ON' : 'Voice Muted'}</span>
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setTargetEmployeeId('all')}
                          className={`px-2.5 py-1 text-[11px] rounded-full border transition-colors ${
                            targetEmployeeId === 'all'
                              ? 'bg-[#C9A461]/25 text-[#F6E6C2] border-[#C9A461]/50 font-semibold'
                              : 'bg-[#141820] text-zinc-400 border-white/[0.08] hover:text-zinc-200'
                          }`}
                        >
                          Everyone in Room
                        </button>
                        {selectedMeeting.participantIds.map((pid) => {
                          const emp = employees.find((e) => e.id === pid);
                          if (!emp) return null;
                          const selected = targetEmployeeId === emp.id;
                          return (
                            <button
                              key={emp.id}
                              type="button"
                              onClick={() => setTargetEmployeeId(emp.id)}
                              className={`px-2.5 py-1 text-[11px] rounded-full border transition-colors ${
                                selected
                                  ? 'bg-[#7CA2F0]/25 text-blue-100 border-[#7CA2F0]/50 font-semibold'
                                  : 'bg-[#141820] text-zinc-300 border-white/[0.08] hover:text-white'
                              }`}
                            >
                              {emp.name.split(' ')[0]} · {emp.departmentId.toUpperCase()}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Transcript */}
                  {(() => {
                    const workingAttendees = employees.filter(
                      (e) =>
                        selectedMeeting.participantIds.includes(e.id) &&
                        (e.status === 'working' || Boolean(e.activeToolName))
                    );
                    const meetingTools = toolExecutions
                      .filter((t) => t.directiveId === selectedMeeting.id)
                      .slice(0, 6);

                    return (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0A0C10] border border-white/[0.07] rounded-lg px-3 py-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-3 text-zinc-400">
                            <span className="inline-flex items-center gap-1">
                              <Database className="w-3.5 h-3.5 text-[#C9A461]" />
                              <span>
                                Grounded State:{' '}
                                <strong className="text-zinc-200">{directivesCount}</strong> Tasks ·{' '}
                                <strong className="text-zinc-200">{knowledgeCount}</strong> Vault Docs
                                · <strong className="text-zinc-200">{meetingTools.length}</strong>{' '}
                                Tool Lookups
                              </span>
                            </span>
                          </div>
                          {directivesCount === 0 && knowledgeCount === 0 && onOpenKnowledge && (
                            <button
                              type="button"
                              onClick={onOpenKnowledge}
                              className="text-[11px] text-[#E8D2A3] hover:underline"
                            >
                              Add Docs to Knowledge Vault →
                            </button>
                          )}
                        </div>

                        {(workingAttendees.length > 0 || meetingTools.length > 0) && (
                          <div className="bg-[#0B1018] border border-[#7CA2F0]/25 rounded-lg p-2.5 space-y-1.5">
                            {workingAttendees.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#9BB8F7]">
                                <Activity className="w-3.5 h-3.5 animate-pulse shrink-0" />
                                <span className="font-medium">Working Live:</span>
                                {workingAttendees.map((w) => (
                                  <span
                                    key={w.id}
                                    className="px-2 py-0.5 rounded bg-[#7CA2F0]/15 border border-[#7CA2F0]/30"
                                  >
                                    {w.name.split(' ')[0]}
                                    {w.activeToolName ? ` → ${w.activeToolName}` : '...'}
                                  </span>
                                ))}
                              </div>
                            )}
                            {meetingTools.length > 0 && (
                              <div className="space-y-1">
                                {meetingTools.slice(0, 3).map((t) => (
                                  <div
                                    key={t.id}
                                    className="text-[11px] text-zinc-400 truncate font-mono"
                                  >
                                    <span className="text-[#34B37E]">{t.employeeName.split(' ')[0]}</span>{' '}
                                    called <span className="text-zinc-200">{t.toolName}</span> (
                                    {t.durationMs}ms): {t.resultSummary}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-medium text-zinc-400">
                        Live Boardroom Conversation ({selectedMeeting.transcript.length} turns)
                      </h3>
                      {selectedMeeting.active && targetEmployeeId === 'all' && (
                        <div className="inline-flex items-center gap-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setReplyMode('all')}
                            className={`px-2 py-0.5 rounded ${
                              replyMode === 'all'
                                ? 'bg-white/[0.12] text-white font-medium'
                                : 'text-zinc-500 hover:text-zinc-300'
                            }`}
                          >
                            All Reply
                          </button>
                          <button
                            type="button"
                            onClick={() => setReplyMode('relevant')}
                            className={`px-2 py-0.5 rounded ${
                              replyMode === 'relevant'
                                ? 'bg-white/[0.12] text-white font-medium'
                                : 'text-zinc-500 hover:text-zinc-300'
                            }`}
                          >
                            Top 3 Relevant
                          </button>
                        </div>
                      )}
                    </div>
                    {selectedMeeting.transcript.length === 0 ? (
                      <div className="bg-[#0A0C10] border border-dashed border-white/[0.1] rounded-lg p-4 text-xs text-zinc-400 space-y-1">
                        {selectedMeeting.mode === 'interactive' ? (
                          <>
                            <p className="text-zinc-200 font-medium">
                              Everyone is seated and listening to you!
                            </p>
                            <p>
                              Type your message below or press the Microphone button to speak
                              directly in Bangla, Banglish, or English.
                            </p>
                          </>
                        ) : (
                          <p>Participants are walking to the room and preparing opening remarks...</p>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                        {selectedMeeting.transcript.map((turn, idx) => {
                          const isFounder = Boolean(turn.isUser || turn.employeeId === 'founder');
                          return (
                            <div
                              key={`${turn.employeeId}-${idx}`}
                              className={`rounded-lg p-3.5 space-y-1.5 border ${
                                isFounder
                                  ? 'bg-[#C9A461]/10 border-[#C9A461]/35 ml-4 sm:ml-8'
                                  : 'bg-[#0A0C10] border-white/[0.08]'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                                <div className="min-w-0 flex items-center gap-1.5">
                                  {isFounder ? (
                                    <span className="font-semibold text-[#F6E6C2]">
                                      {turn.employeeName}
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => onFocusEmployee(turn.employeeId)}
                                      className="font-medium text-[#D8BC82] hover:underline"
                                    >
                                      {turn.employeeName}
                                    </button>
                                  )}
                                  <span className="text-zinc-500">· {turn.role}</span>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  {!isFounder && (
                                    <button
                                      type="button"
                                      title="Speak aloud"
                                      onClick={() => {
                                        unlockBrowserSpeechSynthesis();
                                        queueSpeakText(turn.employeeName, turn.message, idx);
                                      }}
                                      className={`p-1 rounded hover:bg-white/[0.08] transition-colors ${
                                        speakingIndex === idx ? 'text-[#34B37E]' : 'text-zinc-400'
                                      }`}
                                    >
                                      <Volume2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <span className="font-mono tabular-nums text-[11px] text-zinc-500">
                                    {new Date(turn.timestamp).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </span>
                                </div>
                              </div>
                              <p className="text-xs text-zinc-200 leading-relaxed whitespace-pre-wrap">
                                {turn.message}
                              </p>
                            </div>
                          );
                        })}
                        <div ref={transcriptEndRef} />
                      </div>
                    )}
                  </div>

                  {/* Interactive Group Chat & Voice Bar */}
                  {selectedMeeting.active && (
                    <div className="pt-2 border-t border-white/[0.08] space-y-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleToggleMic}
                          disabled={sendingMsg || !getSpeechRecognitionCtor()}
                          title={
                            getSpeechRecognitionCtor()
                              ? 'Speak with microphone'
                              : 'Speech recognition unavailable in this browser'
                          }
                          className={`min-h-[42px] px-3 rounded-lg border inline-flex items-center gap-1.5 text-xs font-medium transition-colors shrink-0 disabled:opacity-40 ${
                            isMicListening
                              ? 'bg-rose-500/25 text-rose-200 border-rose-400/60 animate-pulse'
                              : 'bg-[#0A0C10] text-zinc-200 border-white/[0.12] hover:border-[#C9A461]/60'
                          }`}
                        >
                          {isMicListening ? (
                            <MicOff className="w-4 h-4" />
                          ) : (
                            <Mic className="w-4 h-4 text-[#C9A461]" />
                          )}
                          <span className="hidden sm:inline">
                            {isMicListening ? 'Listening...' : 'Speak'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSpeechLang((l) => (l === 'bn-BD' ? 'en-US' : 'bn-BD'))
                          }
                          className="min-h-[42px] px-2.5 rounded-lg bg-[#0A0C10] border border-white/[0.1] text-[11px] font-mono text-zinc-300 hover:text-white shrink-0"
                          title="Switch Voice Recognition Language"
                        >
                          {speechLang === 'bn-BD' ? 'BN' : 'EN'}
                        </button>
                        <input
                          type="text"
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              void submitLiveMessage();
                            }
                          }}
                          disabled={sendingMsg}
                          placeholder={
                            sendingMsg
                              ? 'Attendees are replying...'
                              : targetEmployeeId === 'all'
                                ? 'Speak or write to everyone in the room...'
                                : `Speak directly to ${employees.find((e) => e.id === targetEmployeeId)?.name.split(' ')[0] ?? 'attendee'}...`
                          }
                          className="flex-1 min-h-[42px] bg-[#0A0C10] border border-white/[0.12] rounded-lg px-3 py-2 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75 disabled:opacity-60"
                        />
                        <button
                          type="button"
                          onClick={() => void submitLiveMessage()}
                          disabled={sendingMsg || !chatInput.trim()}
                          className="min-h-[42px] px-3.5 rounded-lg bg-[#F3F4F6] hover:bg-white text-[#0A0C10] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 shrink-0"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">
                            {sendingMsg ? 'Sending...' : 'Send'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Minutes & Action Items */}
                  {selectedMeeting.minutesSummary && (
                    <div className="space-y-3 pt-3 border-t border-white/[0.08]">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-xs font-medium text-[#34B37E]">
                            Synthesized Meeting Minutes
                          </h3>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {onLaunchTaskFromMeeting && (
                              <button
                                type="button"
                                disabled={Boolean(launchingTaskKey)}
                                onClick={async () => {
                                  setLaunchingTaskKey('all');
                                  try {
                                    const actionsText = (selectedMeeting.actionItems ?? [])
                                      .map((a) => `- ${formatMeetingText(a)}`)
                                      .join('\n');
                                    await onLaunchTaskFromMeeting(
                                      `Execute decisions from meeting "${selectedMeeting.title}":\n${formatMeetingText(
                                        selectedMeeting.minutesSummary ?? ''
                                      )}${actionsText ? `\n\nAction Items:\n${actionsText}` : ''}`,
                                      'all'
                                    );
                                  } finally {
                                    setLaunchingTaskKey(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0A0C10] bg-[#C9A461] hover:bg-[#DFBD7A] px-2.5 py-1 rounded-md transition-colors disabled:opacity-50"
                              >
                                <Rocket className="w-3 h-3" />
                                <span>
                                  {launchingTaskKey === 'all' ? 'Launching...' : 'Execute All in Tasks'}
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                const transcriptMd = selectedMeeting.transcript
                                  .map((t) => `**${t.employeeName} (${t.role}):** ${t.message}`)
                                  .join('\n\n');
                                const actionsMd = (selectedMeeting.actionItems ?? [])
                                  .map((a) => `- ${formatMeetingText(a)}`)
                                  .join('\n');
                                downloadMarkdownFile(
                                  `orbit-meeting-${selectedMeeting.title}`,
                                  `# ${selectedMeeting.title}\n\n**Location:** ${locationName(
                                    selectedMeeting.location
                                  )}\n\n## Minutes Summary\n${formatMeetingText(
                                    selectedMeeting.minutesSummary ?? ''
                                  )}\n\n${
                                    actionsMd ? `## Action Items\n${actionsMd}\n\n` : ''
                                  }## Transcript\n${transcriptMd}`
                                );
                              }}
                              className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white px-2 py-1 rounded-md hover:bg-white/[0.06] transition-colors"
                            >
                              <Download className="w-3 h-3 text-[#C9A461]" />
                              <span>Export .md</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyMinutes(selectedMeeting)}
                              className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white px-2 py-1 rounded-md hover:bg-white/[0.06] transition-colors"
                            >
                              {copiedMinutesId === selectedMeeting.id ? (
                                <>
                                  <Check className="w-3 h-3 text-[#34B37E]" />
                                  <span className="text-[#34B37E]">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copy Minutes</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                        <p className="text-xs text-zinc-200 leading-relaxed bg-[#0A0C10] border border-[#34B37E]/25 rounded-lg p-3.5">
                          {formatMeetingText(selectedMeeting.minutesSummary)}
                        </p>
                      </div>

                      {selectedMeeting.actionItems && selectedMeeting.actionItems.length > 0 && (
                        <div className="space-y-1.5">
                          <h4 className="text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5">
                            <CheckSquare className="w-3.5 h-3.5 text-[#C9A461]" />
                            <span>Committed Action Items</span>
                          </h4>
                          <ul className="space-y-2 text-xs text-zinc-300">
                            {selectedMeeting.actionItems.map((item, idx) => {
                              const label = formatMeetingText(item);
                              const itemKey = `item_${idx}`;
                              return (
                                <li
                                  key={idx}
                                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#0A0C10] border border-white/[0.06] rounded-lg px-3 py-2"
                                >
                                  <span className="leading-relaxed">• {label}</span>
                                  {onLaunchTaskFromMeeting && (
                                    <button
                                      type="button"
                                      disabled={Boolean(launchingTaskKey)}
                                      onClick={async () => {
                                        setLaunchingTaskKey(itemKey);
                                        try {
                                          await onLaunchTaskFromMeeting(label, 'auto');
                                        } finally {
                                          setLaunchingTaskKey(null);
                                        }
                                      }}
                                      className="self-start sm:self-auto shrink-0 inline-flex items-center gap-1 text-[11px] font-medium text-[#E8D2A3] bg-[#C9A461]/15 hover:bg-[#C9A461]/25 border border-[#C9A461]/30 px-2 py-1 rounded transition-colors disabled:opacity-50"
                                    >
                                      <Rocket className="w-3 h-3" />
                                      <span>
                                        {launchingTaskKey === itemKey ? 'Launching...' : 'Run Task'}
                                      </span>
                                    </button>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
