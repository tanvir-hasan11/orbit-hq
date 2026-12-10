import { useEffect, useState } from 'react';
import { Check, CheckSquare, Copy, MapPin, Play, Users } from 'lucide-react';
import { ModelPickerField } from './ModelPickerField.tsx';
import type {
  DepartmentConfig,
  DepartmentId,
  EmployeeRecord,
  MeetingSession,
  ModelProviderId,
  ProviderCapability,
} from '../shared/types.ts';

interface MeetingsViewProps {
  meetings: MeetingSession[];
  employees: EmployeeRecord[];
  departments: DepartmentConfig[];
  providers: ProviderCapability[];
  defaultProvider: ModelProviderId;
  defaultModel: string;
  onConveneMeeting: (params: {
    title: string;
    agenda: string;
    location: 'conference_room' | DepartmentId;
    participantIds: string[];
    rounds: 1 | 2;
    provider: ModelProviderId;
    model: string;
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
  onConveneMeeting,
  onWatchInOffice,
  onFocusEmployee,
}: MeetingsViewProps) {
  const [title, setTitle] = useState(MEETING_PRESETS[0].title);
  const [agenda, setAgenda] = useState(MEETING_PRESETS[0].agenda);
  const [location, setLocation] = useState<'conference_room' | DepartmentId>('conference_room');
  const [participantIds, setParticipantIds] = useState<string[]>(MEETING_PRESETS[0].participantIds);
  const [rounds, setRounds] = useState<1 | 2>(1);
  const [provider, setProvider] = useState<ModelProviderId>(defaultProvider);
  const [model, setModel] = useState(defaultModel);
  const [searchTerm, setSearchTerm] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setProvider(defaultProvider);
    setModel(defaultModel);
  }, [defaultProvider, defaultModel]);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<'new' | 'transcripts'>(
    meetings.length > 0 ? 'transcripts' : 'new'
  );
  const [copiedMinutesId, setCopiedMinutesId] = useState<string | null>(null);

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

  const toggleParticipant = (empId: string) => {
    setParticipantIds((prev) => {
      if (prev.includes(empId)) {
        return prev.filter((id) => id !== empId);
      }
      if (prev.length >= 5) return prev;
      return [...prev, empId];
    });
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
          Autonomous Multi-Turn Meetings
        </h1>
        <p className="text-xs sm:text-sm text-zinc-400">
          Convene live agent-to-agent meetings. Selected AI employees walk to the room, run real
          organizational tool lookups, debate in sequential turns, and produce synthesized minutes.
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
          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-400">Quick Meeting Presets</p>
            <div className="flex flex-wrap gap-1.5">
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
              <span className="text-xs text-zinc-400">Discussion Rounds</span>
              <select
                value={rounds}
                onChange={(e) => setRounds(Number(e.target.value) === 2 ? 2 : 1)}
                className="w-full min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 py-2 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              >
                <option value={1}>1 Round (Fast Alignment)</option>
                <option value={2}>2 Rounds (Deep Debate)</option>
              </select>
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
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-300 font-medium">
                Participants ({participantIds.length}/5 selected)
              </span>
              <span className="text-zinc-500">Min 2 · Max 5</span>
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
            <span>{submitting ? 'Convening Meeting...' : 'Convene Autonomous Meeting'}</span>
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

                    <button
                      type="button"
                      onClick={() => onWatchInOffice(selectedMeeting.location)}
                      className="w-full sm:w-auto min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E8D2A3] hover:text-white bg-[#C9A461]/12 hover:bg-[#C9A461]/22 border border-[#C9A461]/30 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>View Room on Map</span>
                    </button>
                  </div>

                  {/* Transcript */}
                  <div className="space-y-3">
                    <h3 className="text-xs font-medium text-zinc-400">
                      Live Agent-to-Agent Transcript ({selectedMeeting.transcript.length} turns)
                    </h3>
                    {selectedMeeting.transcript.length === 0 ? (
                      <p className="text-xs text-zinc-500">
                        Participants are walking to the room and preparing opening remarks...
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {selectedMeeting.transcript.map((turn, idx) => (
                          <div
                            key={`${turn.employeeId}-${idx}`}
                            className="bg-[#0A0C10] border border-white/[0.08] rounded-lg p-3.5 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => onFocusEmployee(turn.employeeId)}
                                  className="font-medium text-[#D8BC82] hover:underline"
                                >
                                  {turn.employeeName}
                                </button>
                                <span className="text-zinc-500"> · {turn.role}</span>
                              </div>
                              <span className="font-mono tabular-nums text-[11px] text-zinc-500 shrink-0">
                                {new Date(turn.timestamp).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-200 leading-relaxed">{turn.message}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Minutes & Action Items */}
                  {selectedMeeting.minutesSummary && (
                    <div className="space-y-3 pt-3 border-t border-white/[0.08]">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-xs font-medium text-[#34B37E]">
                            Synthesized Meeting Minutes
                          </h3>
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
                          <ul className="space-y-1.5 text-xs text-zinc-300 list-disc pl-5">
                            {selectedMeeting.actionItems.map((item, idx) => (
                              <li key={idx} className="leading-relaxed">
                                {formatMeetingText(item)}
                              </li>
                            ))}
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
