import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FileText,
  Hand,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneForwarded,
  PhoneOff,
  Play,
  Plus,
  Radio,
  Send,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  User,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import { downloadMarkdownFile } from '../lib/exportUtils.ts';
import {
  type LiveVoiceCallController,
  speakTextWithBrowserTts,
} from '../hooks/useLiveVoiceCall.ts';
import { EmployeePortrait } from './EmployeePortrait.tsx';
import { ModelPickerField } from './ModelPickerField.tsx';
import { RichOutputRenderer } from './RichOutputRenderer.tsx';
import type {
  AgentMemoryEntry,
  DepartmentConfig,
  EmployeeChatMessage,
  EmployeeRecord,
  ModelProviderId,
  ProviderCapability,
} from '../shared/types.ts';

export type InspectorTab = 'talk' | 'work' | 'profile';

interface EmployeeInspectorProps {
  employee: EmployeeRecord | null;
  department: DepartmentConfig | null;
  chatMessages: EmployeeChatMessage[];
  streamingChatText?: string | null;
  providers: ProviderCapability[];
  voiceCall: LiveVoiceCallController;
  activeCallEmployeeName?: string | null;
  geminiConfigured?: boolean;
  initialTab?: InspectorTab;
  onAssignDirectTask: (input: {
    employeeId: string;
    prompt: string;
    provider: ModelProviderId;
    model: string;
  }) => Promise<string>;
  onSendChat: (input: {
    employeeId: string;
    message: string;
    provider: ModelProviderId;
    model: string;
  }) => Promise<EmployeeChatMessage | null>;
  onClearChat: (employeeId: string) => Promise<void>;
  onSpeakText: (employeeId: string, text: string) => Promise<{
    audioBase64: string;
    mimeType: string;
    voiceName: string;
  }>;
  onUpdateConfig: (
    employeeId: string,
    provider: ModelProviderId,
    modelId: string
  ) => Promise<void>;
  onSaveMemory: (
    employeeId: string,
    summary: string,
    category: AgentMemoryEntry['category']
  ) => Promise<void>;
  onDeleteMemory: (employeeId: string, memoryId: string) => Promise<void>;
  onOpenCommand?: () => void;
  onMinimizeCall?: () => void;
  onNotifyOutput?: (employeeName: string, title: string) => void;
}

const DEPT_TASK_TEMPLATES: Record<string, string[]> = {
  exec: [
    'Prepare a 30-day executive priority roadmap with clear KPIs',
    'Audit our biggest operational risks and propose 3 immediate actions',
  ],
  eng: [
    'Design a resilient architecture spec for a real-time analytics API',
    'Write a production incident response checklist for latency spikes',
  ],
  product: [
    'Write a crisp PRD for a mobile onboarding redesign',
    'Prioritize top 5 user retention improvements with impact vs effort',
  ],
  ai: [
    'Design an evaluation benchmark for our customer-facing AI agents',
    'Propose a prompt & routing strategy to cut token costs by 35%',
  ],
  growth: [
    'Build a 4-week viral launch campaign with channel targets',
    'Draft 3 high-converting landing page value propositions',
  ],
  sales: [
    'Write an enterprise outbound pitch and objection-handling playbook',
    'Create a 3-tier SaaS pricing & packaging comparison sheet',
  ],
  finance: [
    'Model a 6-month cloud & AI API cost optimization budget',
    'Draft a board-ready burn-rate and runway summary memo',
  ],
  ops: [
    'Create a SOC-2 readiness & vendor security audit checklist',
    'Draft an SLA escalation policy for enterprise support tickets',
  ],
};

function formatDuration(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function EmployeeInspector({
  employee,
  department,
  chatMessages,
  streamingChatText = null,
  providers,
  voiceCall,
  activeCallEmployeeName = null,
  geminiConfigured = false,
  initialTab = 'talk',
  onAssignDirectTask,
  onSendChat,
  onClearChat,
  onSpeakText,
  onUpdateConfig,
  onSaveMemory,
  onDeleteMemory,
  onOpenCommand,
  onMinimizeCall,
  onNotifyOutput,
}: EmployeeInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>(initialTab);
  const [liveQuickText, setLiveQuickText] = useState('');

  // Shared Global Voice Call state (persists across tabs, drawers, and 3D exploration)
  const isCallActive = voiceCall.status === 'connecting' || voiceCall.status === 'live';
  const isCallingThisEmployee =
    employee != null && isCallActive && voiceCall.activeEmployeeId === employee.id;
  const isCallingOtherEmployee =
    employee != null &&
    isCallActive &&
    voiceCall.activeEmployeeId != null &&
    voiceCall.activeEmployeeId !== employee.id;

  // Text Chat State
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const liveTranscriptEndRef = useRef<HTMLDivElement | null>(null);

  // Assign Work & Output State
  const [taskPrompt, setTaskPrompt] = useState('');
  const [taskRunning, setTaskRunning] = useState(false);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [latestOutput, setLatestOutput] = useState<{
    id: string;
    title: string;
    text: string;
    completedAt: string;
  } | null>(null);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);

  // Profile / Memory / Routing State
  const [selectedProvider, setSelectedProvider] = useState<ModelProviderId>(
    employee?.modelProvider ?? 'gemini'
  );
  const [selectedModel, setSelectedModel] = useState(
    employee?.modelId ?? 'gemini-3.5-flash-lite'
  );
  const [savingConfig, setSavingConfig] = useState(false);
  const [configSavedNotice, setConfigSavedNotice] = useState(false);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryCategory, setNewMemoryCategory] =
    useState<AgentMemoryEntry['category']>('instruction');
  const [savingMemory, setSavingMemory] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, employee?.id]);

  // Keep selectedProvider/selectedModel in sync if workspace-wide "Apply to All 104" updates the employee
  useEffect(() => {
    if (!employee) return;
    setSelectedProvider(employee.modelProvider);
    setSelectedModel(employee.modelId);
  }, [employee?.id, employee?.modelProvider, employee?.modelId]);

  // Reset per-employee local inspector state WITHOUT ending the global active voice call!
  useEffect(() => {
    if (!employee) return;
    setTaskPrompt('');
    setTaskError(null);
    setLatestOutput(null);
    setExpandedTaskId(employee.taskHistory[0]?.id ?? null);
    setChatError(null);
    setConfigSavedNotice(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
      setSpeakingId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id]);

  // Auto-scroll chat & live voice transcript
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages.length, chatSending, streamingChatText]);

  useEffect(() => {
    liveTranscriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [voiceCall.transcript.length]);

  // When a voice-dispatched direct task completes, hydrate latestOutput automatically
  useEffect(() => {
    if (
      voiceCall.dispatchNotice?.kind === 'direct_task' &&
      voiceCall.dispatchNotice.status === 'completed' &&
      voiceCall.dispatchNotice.output &&
      employee &&
      voiceCall.dispatchNotice.employeeId === employee.id
    ) {
      setLatestOutput({
        id: voiceCall.dispatchNotice.id,
        title: voiceCall.dispatchNotice.summary,
        text: voiceCall.dispatchNotice.output,
        completedAt: new Date().toISOString(),
      });
    }
  }, [voiceCall.dispatchNotice, employee]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const currentProviderCap = useMemo(
    () => providers.find((p) => p.id === selectedProvider) ?? providers[0],
    [providers, selectedProvider]
  );

  if (!employee) {
    return (
      <div className="h-full flex flex-col items-center justify-center px-6 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-[#191E28] border border-white/[0.08] flex items-center justify-center">
          <User className="w-5 h-5 text-zinc-400" />
        </div>
        <p className="font-display text-sm font-semibold text-zinc-200">Select an AI Worker</p>
        <p className="text-xs text-zinc-400 max-w-[260px] leading-relaxed">
          Tap any worker in the 3D office or Staff directory to start a live voice call, assign
          work, and read their completed deliverables.
        </p>
      </div>
    );
  }

  const firstName = employee.name.replace(/^Dr\.\s+/i, '').split(' ')[0] ?? employee.name;
  const templates = DEPT_TASK_TEMPLATES[employee.departmentId] ?? DEPT_TASK_TEMPLATES.exec;

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingId(null);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard blocked in some iframe contexts
    }
  };

  const handlePlayAudio = async (id: string, text: string) => {
    if (speakingId === id) {
      stopAudio();
      return;
    }
    stopAudio();
    setSpeakingId(id);

    // When Gemini TTS isn't configured (e.g. OpenRouter/OpenAI), invoke browser TTS synchronously
    // inside the user gesture so mobile browsers never block playback.
    if (!geminiConfigured) {
      const ok = speakTextWithBrowserTts(text, {
        onEnd: () => setSpeakingId(null),
      });
      if (!ok) {
        setSpeakingId(null);
        setChatError('Browser voice playback is unavailable on this device.');
      }
      return;
    }

    try {
      const res = await onSpeakText(employee.id, text);
      const audio = new Audio(`data:${res.mimeType};base64,${res.audioBase64}`);
      audioRef.current = audio;
      audio.onended = () => {
        setSpeakingId(null);
        audioRef.current = null;
      };
      audio.onerror = () => {
        setSpeakingId(null);
        audioRef.current = null;
      };
      await audio.play();
    } catch (err: unknown) {
      const ok = speakTextWithBrowserTts(text, {
        onEnd: () => setSpeakingId(null),
      });
      if (ok) return;
      setSpeakingId(null);
      setChatError(err instanceof Error ? err.message : 'Unable to generate voice audio.');
    }
  };

  const handleSendChatMessage = async (overrideText?: string) => {
    const text = (overrideText ?? chatInput).trim();
    if (!text || chatSending) return;
    setChatSending(true);
    setChatError(null);
    if (!overrideText) setChatInput('');

    try {
      await onSendChat({
        employeeId: employee.id,
        message: text,
        provider: selectedProvider,
        model: selectedModel,
      });
    } catch (err: unknown) {
      setChatError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setChatSending(false);
    }
  };

  const handleAssignTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = taskPrompt.trim();
    if (!trimmed || taskRunning) return;
    setTaskRunning(true);
    setTaskError(null);
    try {
      const responseText = await onAssignDirectTask({
        employeeId: employee.id,
        prompt: trimmed,
        provider: selectedProvider,
        model: selectedModel,
      });
      setLatestOutput({
        id: `out_${Date.now()}`,
        title: trimmed,
        text: responseText,
        completedAt: new Date().toISOString(),
      });
      setTaskPrompt('');
      onNotifyOutput?.(employee.name, trimmed);
    } catch (err: unknown) {
      setTaskError(err instanceof Error ? err.message : 'Failed to execute task.');
    } finally {
      setTaskRunning(false);
    }
  };

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    setConfigSavedNotice(false);
    try {
      await onUpdateConfig(employee.id, selectedProvider, selectedModel);
      setConfigSavedNotice(true);
      window.setTimeout(() => setConfigSavedNotice(false), 2200);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemoryText.trim() || savingMemory) return;
    setSavingMemory(true);
    try {
      await onSaveMemory(employee.id, newMemoryText.trim(), newMemoryCategory);
      setNewMemoryText('');
    } finally {
      setSavingMemory(false);
    }
  };

  const statusDot =
    isCallingThisEmployee || employee.status === 'working'
      ? 'bg-emerald-400 animate-pulse'
      : employee.status === 'walking'
        ? 'bg-[#6B93E8]'
        : employee.status === 'meeting'
          ? 'bg-[#C9A461]'
          : employee.status === 'awaiting_approval'
            ? 'bg-amber-400'
            : 'bg-zinc-500';

  const activeLevel = Math.max(voiceCall.inputLevel, voiceCall.outputLevel);
  const deliverableCount = employee.taskHistory.length;

  return (
    <div className="h-full flex flex-col bg-[#141820] overflow-hidden">
      {/* Compact Employee Header */}
      <div className="px-3.5 sm:px-4 py-3 border-b border-white/[0.08] bg-[#101319] shrink-0">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <EmployeePortrait employee={employee} size="lg" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-white truncate">
                {employee.name}
              </h2>
              <p className="text-[11px] text-zinc-400 truncate">
                {employee.role} · {department?.shortName ?? employee.departmentId}
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={isCallingThisEmployee}
            onClick={() => {
              if (isCallingThisEmployee) {
                voiceCall.endCall();
              } else {
                setActiveTab('talk');
                void voiceCall.startCall(employee.id);
              }
            }}
            className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 shrink-0 border transition-colors ${
              isCallingThisEmployee
                ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400/55 text-emerald-200'
                : 'bg-[#171C26] hover:bg-[#202736] border-white/[0.12] text-zinc-300'
            }`}
          >
            {isCallingOtherEmployee ? (
              <>
                <PhoneForwarded className="w-3.5 h-3.5 text-emerald-400" />
                <span>Switch Call</span>
              </>
            ) : (
              <>
                <Phone className={`w-3.5 h-3.5 ${isCallingThisEmployee ? 'text-emerald-300' : 'text-zinc-400'}`} />
                <span>{isCallingThisEmployee ? 'On Call' : 'Call'}</span>
              </>
            )}
          </button>
        </div>

        <div className="mt-2 flex items-center gap-2 text-[11px] text-zinc-400 min-w-0">
          <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot}`} />
          <span className="truncate">
            {isCallingThisEmployee
              ? voiceCall.status === 'connecting'
                ? 'Connecting live voice line...'
                : !voiceCall.isSpeakerOn
                  ? `Voice ON · Speaker OFF (${formatDuration(voiceCall.callSeconds)})`
                  : voiceCall.isMuted
                    ? `Voice ON · Mic OFF (${formatDuration(voiceCall.callSeconds)})`
                    : voiceCall.isAgentSpeaking
                      ? `${firstName} is speaking (${formatDuration(voiceCall.callSeconds)})`
                      : `Voice ON · Listening (${formatDuration(voiceCall.callSeconds)})`
              : employee.statusNote}
          </span>
        </div>

        {/* 3 Clear Segmented Tabs */}
        <div className="mt-3 grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0A0C10] border border-white/[0.07]">
          <button
            type="button"
            onClick={() => setActiveTab('talk')}
            className={`min-h-[38px] px-2 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
              activeTab === 'talk'
                ? 'bg-[#1D2330] text-white shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Phone className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
            <span className="truncate">Voice & Chat</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('work')}
            className={`min-h-[38px] px-2 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
              activeTab === 'work'
                ? 'bg-[#1D2330] text-white shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5 shrink-0 text-[#C9A461]" />
            <span className="truncate">Assign Work</span>
            {deliverableCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-[#C9A461]/20 text-[#F2D399] text-[10px] font-mono tabular-nums">
                {deliverableCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`min-h-[38px] px-2 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
              activeTab === 'profile'
                ? 'bg-[#1D2330] text-white shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Sliders className="w-3.5 h-3.5 shrink-0 text-[#7CA2F0]" />
            <span className="truncate">Profile</span>
          </button>
        </div>
      </div>

      {/* TAB 1: REAL-TIME FLUENT LIVE VOICE CALL + DIRECT CHAT */}
      {activeTab === 'talk' && (
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Active Voice Call Stage */}
          {isCallingThisEmployee ? (
            <div className="flex-1 min-h-0 flex flex-col justify-between p-4 bg-gradient-to-b from-[#0E1520] via-[#0B1018] to-[#0A0C10] overflow-y-auto">
              <div className="flex flex-col items-center text-center space-y-2.5">
                {/* Top Strip: Minimize to Floating Bar + Mic Mode & Engine Switch */}
                <div className="w-full flex flex-wrap items-center justify-between gap-1.5">
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-[#0A0C10] border border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => voiceCall.setMicMode('handsfree')}
                      className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                        voiceCall.micMode === 'handsfree'
                          ? 'bg-emerald-500/20 text-emerald-200'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Hands-Free
                    </button>
                    <button
                      type="button"
                      onClick={() => voiceCall.setMicMode('ptt')}
                      className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                        voiceCall.micMode === 'ptt'
                          ? 'bg-emerald-500/20 text-emerald-200'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Push-to-Talk
                    </button>
                  </div>

                  {onMinimizeCall && (
                    <button
                      type="button"
                      onClick={onMinimizeCall}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#171E2C] hover:bg-[#212B3E] border border-white/[0.1] text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Minimize2 className="w-3 h-3 text-[#C9A461]" />
                      <span>Explore 3D</span>
                    </button>
                  )}
                </div>

                {/* Engine + Language Sub-Strip */}
                <div className="w-full flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                  <span className="text-zinc-400 inline-flex items-center gap-1.5 truncate">
                    <Radio className="w-3 h-3 text-[#C9A461] shrink-0" />
                    <span className="truncate">
                      {voiceCall.callEngine === 'universal_voice'
                        ? `Universal Voice · ${employee.modelId || employee.modelProvider}`
                        : 'Gemini Live Full-Duplex'}
                    </span>
                  </span>

                  <div className="inline-flex items-center gap-1 shrink-0">
                    {geminiConfigured && (
                      <button
                        type="button"
                        onClick={() =>
                          voiceCall.switchCallEngine(
                            voiceCall.callEngine === 'gemini_live'
                              ? 'universal_voice'
                              : 'gemini_live'
                          )
                        }
                        className="px-2 py-0.5 rounded-md bg-[#161C28] hover:bg-[#20293A] border border-white/[0.08] text-[10px] text-[#E8D2A3] whitespace-nowrap"
                      >
                        {voiceCall.callEngine === 'gemini_live'
                          ? 'Use Active Model'
                          : 'Use Live Audio'}
                      </button>
                    )}

                    {voiceCall.callEngine === 'universal_voice' && (
                      <button
                        type="button"
                        onClick={() =>
                          voiceCall.setSpeechLang(
                            voiceCall.speechLang === 'bn-BD' ? 'en-US' : 'bn-BD'
                          )
                        }
                        className="px-2 py-0.5 rounded-md bg-[#161C28] hover:bg-[#20293A] border border-white/[0.08] text-[10px] text-zinc-200"
                      >
                        {voiceCall.speechLang === 'bn-BD' ? 'বাংলা STT' : 'EN STT'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Audio-Reactive Orb */}
                <div className="relative w-24 h-24 flex items-center justify-center mt-1">
                  <span
                    className={`absolute inset-0 rounded-full transition-transform duration-100 ${
                      voiceCall.isAgentSpeaking
                        ? 'bg-[#C9A461]/20 border border-[#C9A461]/45'
                        : 'bg-emerald-500/18 border border-emerald-400/45'
                    }`}
                    style={{
                      transform: `scale(${1 + activeLevel * 0.42})`,
                    }}
                  />
                  <span
                    className={`absolute inset-2.5 rounded-full transition-transform duration-100 ${
                      voiceCall.isAgentSpeaking ? 'bg-[#C9A461]/15' : 'bg-emerald-500/15'
                    }`}
                    style={{
                      transform: `scale(${1 + activeLevel * 0.24})`,
                    }}
                  />
                  <EmployeePortrait employee={employee} size="xl" className="relative z-10 shadow-xl" />
                </div>

                <div>
                  <p className="font-display text-base font-semibold text-white">
                    {employee.name}
                  </p>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {voiceCall.status === 'connecting' ? (
                      <span className="inline-flex items-center gap-1.5 text-amber-300">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Connecting live voice...
                      </span>
                    ) : voiceCall.isProcessingTurn ? (
                      <span className="inline-flex items-center gap-1.5 text-[#E8D2A3]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        {firstName} is thinking...
                      </span>
                    ) : !voiceCall.isSpeakerOn ? (
                      <span className="text-amber-300">
                        Speaker OFF · Replies appear as text below
                      </span>
                    ) : voiceCall.micMode === 'ptt' ? (
                      <span className="text-emerald-300">
                        {voiceCall.isPttPressed
                          ? 'Listening now — release when done'
                          : 'Hold the Talk button or Spacebar to speak'}
                      </span>
                    ) : voiceCall.isMuted ? (
                      <span className="text-rose-300">Mic OFF · Tap Mic ON to speak</span>
                    ) : voiceCall.isAgentSpeaking ? (
                      <span className="text-[#F2D399]">Speaking · Interrupt or mute anytime</span>
                    ) : (
                      <span className="text-emerald-300">
                        Ready · Speak in Bangla or English anytime
                      </span>
                    )}
                  </p>
                  {voiceCall.status === 'live' && (
                    <p className="text-[11px] font-mono text-zinc-500 tabular-nums mt-0.5">
                      {formatDuration(voiceCall.callSeconds)}
                    </p>
                  )}
                </div>

                {voiceCall.engineNotice && (
                  <p className="w-full text-[11px] text-[#E8D2A3] bg-[#161B26] border border-[#C9A461]/30 rounded-lg px-2.5 py-1.5 text-left">
                    {voiceCall.engineNotice}
                  </p>
                )}

                {voiceCall.error && (
                  <p className="w-full text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-1.5 text-left">
                    {voiceCall.error}
                  </p>
                )}

                {/* Voice-to-Task Live Dispatch Banner */}
                {voiceCall.dispatchNotice && (
                  <div className="w-full p-3 rounded-xl bg-[#141A26] border border-[#C9A461]/40 text-left space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold text-[#F2D399] flex items-center gap-1.5">
                          {voiceCall.dispatchNotice.status === 'completed' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C9A461] shrink-0" />
                          )}
                          <span>
                            {voiceCall.dispatchNotice.kind === 'company_directive'
                              ? 'Company Directive Dispatched'
                              : voiceCall.dispatchNotice.status === 'completed'
                                ? 'Voice Task Output Ready!'
                                : 'Executing Your Voice Task...'}
                          </span>
                        </p>
                        <p className="text-xs text-zinc-300 mt-0.5 line-clamp-2">
                          {voiceCall.dispatchNotice.summary}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (voiceCall.dispatchNotice?.kind === 'company_directive') {
                            onOpenCommand?.();
                          } else {
                            setActiveTab('work');
                          }
                        }}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#C9A461] text-[#0A0C10] text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
                      >
                        <span>View Output</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Live Rolling Voice Transcript */}
              <div className="my-2.5 flex-1 min-h-[100px] max-h-[220px] overflow-y-auto rounded-xl bg-[#0A0C10]/85 border border-white/[0.07] p-3 space-y-2">
                {voiceCall.transcript.length === 0 && !voiceCall.interimText ? (
                  <p className="text-xs text-zinc-500 text-center py-4 leading-relaxed">
                    Start speaking naturally — you can also close this panel and walk around the 3D
                    office while staying live on the call.
                  </p>
                ) : (
                  <>
                    {voiceCall.transcript.map((turn) => (
                      <div
                        key={turn.id}
                        className={`text-xs leading-relaxed ${
                          turn.role === 'user' ? 'text-right' : 'text-left'
                        }`}
                      >
                        <span className="text-[10px] text-zinc-500 block mb-0.5">
                          {turn.role === 'user' ? 'You' : firstName}
                        </span>
                        <span
                          className={`inline-block px-2.5 py-1.5 rounded-xl max-w-[92%] whitespace-pre-wrap ${
                            turn.role === 'user'
                              ? 'bg-[#1D2A42] text-zinc-100'
                              : 'bg-[#171C26] text-zinc-200 border border-white/[0.06]'
                          }`}
                        >
                          {turn.text}
                        </span>
                      </div>
                    ))}
                    {voiceCall.interimText && (
                      <div className="text-xs leading-relaxed text-right">
                        <span className="text-[10px] text-emerald-400 block mb-0.5">You (live)</span>
                        <span className="inline-block px-2.5 py-1.5 rounded-xl max-w-[92%] bg-[#142725] text-emerald-100 border border-emerald-500/30">
                          {voiceCall.interimText}
                        </span>
                      </div>
                    )}
                  </>
                )}
                <div ref={liveTranscriptEndRef} />
              </div>

              {/* Optional Silent Quick-Prompt Input during Active Call */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const cleaned = liveQuickText.trim();
                  if (!cleaned) return;
                  setLiveQuickText('');
                  void voiceCall.sendVoiceTextTurn(cleaned);
                }}
                className="flex items-center gap-1.5 mb-2 shrink-0"
              >
                <input
                  type="text"
                  value={liveQuickText}
                  onChange={(e) => setLiveQuickText(e.target.value)}
                  placeholder={`Or type a quick line to ${firstName}...`}
                  className="flex-1 min-w-0 min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-xl px-3 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/60"
                />
                <button
                  type="submit"
                  disabled={!liveQuickText.trim() || voiceCall.isProcessingTurn}
                  aria-label="Send text into live voice call"
                  className="w-10 h-9 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-[#07110D] flex items-center justify-center shrink-0 transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>

              {/* Big Thumb-Friendly Voice Controls (Hands-Free Mute OR Push-to-Talk Hold) */}
              <div className="grid grid-cols-3 gap-2 pt-0.5 shrink-0">
                {voiceCall.micMode === 'ptt' ? (
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                      voiceCall.setPttPressed(true);
                    }}
                    onPointerUp={() => voiceCall.setPttPressed(false)}
                    onPointerCancel={() => voiceCall.setPttPressed(false)}
                    onLostPointerCapture={() => voiceCall.setPttPressed(false)}
                    className={`min-h-[48px] px-2 rounded-xl font-semibold text-[11px] sm:text-xs inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 border select-none touch-none transition-colors ${
                      voiceCall.isPttPressed
                        ? 'bg-emerald-500 border-emerald-300 text-[#07110D]'
                        : 'bg-[#182230] hover:bg-[#223045] border-emerald-500/45 text-emerald-200'
                    }`}
                  >
                    <Hand className="w-4 h-4 shrink-0" />
                    <span>{voiceCall.isPttPressed ? 'Talking...' : 'Hold to Talk'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={voiceCall.toggleMute}
                    className={`min-h-[48px] px-2 rounded-xl font-medium text-[11px] sm:text-xs inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 border transition-colors ${
                      voiceCall.isMuted
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                        : 'bg-[#191E28] hover:bg-[#232A38] border-white/[0.1] text-zinc-100'
                    }`}
                  >
                    {voiceCall.isMuted ? (
                      <>
                        <MicOff className="w-4 h-4 shrink-0" />
                        <span>Mic OFF</span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span>Mic ON</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={voiceCall.toggleSpeaker}
                  className={`min-h-[48px] px-2 rounded-xl font-medium text-[11px] sm:text-xs inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 border transition-colors ${
                    !voiceCall.isSpeakerOn
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                      : 'bg-[#191E28] hover:bg-[#232A38] border-white/[0.1] text-zinc-100'
                  }`}
                >
                  {voiceCall.isSpeakerOn ? (
                    <>
                      <Volume2 className="w-4 h-4 text-[#C9A461] shrink-0" />
                      <span>Speaker ON</span>
                    </>
                  ) : (
                    <>
                      <VolumeX className="w-4 h-4 shrink-0" />
                      <span>Speaker OFF</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={voiceCall.endCall}
                  className="min-h-[48px] px-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-[11px] sm:text-xs inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 transition-colors"
                >
                  <PhoneOff className="w-4 h-4 shrink-0" />
                  <span>End Call</span>
                </button>
              </div>
            </div>
          ) : (
            /* Idle State (or On Call with Another Colleague): Clear Live Call Card + Text Chat Thread */
            <>
              <div className="px-3.5 pt-3 pb-2 shrink-0 border-b border-white/[0.06] bg-[#0F131A]">
                <div className="p-3 rounded-xl bg-gradient-to-r from-[#13221F] via-[#121926] to-[#171B26] border border-emerald-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Volume2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>
                        {isCallingOtherEmployee
                          ? `On call with ${activeCallEmployeeName ?? 'colleague'}`
                          : 'Live Voice Call'}
                      </span>
                    </p>
                    <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                      {isCallingOtherEmployee
                        ? `Your current call stays live in the floating bar. Tap below to hand off the call to ${firstName}.`
                        : `Talk with ${firstName} hands-free or Push-to-Talk — stays live even while navigating the 3D office or other tabs.`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void voiceCall.startCall(employee.id)}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#07110D] text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 transition-colors shadow-lg shadow-emerald-950/50 whitespace-nowrap"
                  >
                    {isCallingOtherEmployee ? (
                      <>
                        <PhoneForwarded className="w-4 h-4" />
                        <span>Switch Call</span>
                      </>
                    ) : (
                      <>
                        <Phone className="w-4 h-4" />
                        <span>Start Call</span>
                      </>
                    )}
                  </button>
                </div>

                {voiceCall.error && (
                  <p className="mt-2 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-1.5">
                    {voiceCall.error}
                  </p>
                )}
              </div>

              {/* Chat History */}
              <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
                {chatMessages.length === 0 ? (
                  <div className="rounded-xl bg-[#0A0C10] border border-white/[0.07] p-3.5 space-y-3">
                    <div className="flex items-start gap-2.5">
                      <MessageSquare className="w-4 h-4 text-[#C9A461] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-medium text-zinc-100">
                          Chat or Call {employee.name}
                        </p>
                        <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">
                          Tap <strong className="text-emerald-300">Start Voice Call</strong> above
                          to speak live, or send a quick message below. Need a full written report?
                          Switch to the <strong className="text-[#F2D399]">Assign Work</strong> tab.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-1.5">
                      {[
                        `Hi ${firstName}, what can you help me build or analyze today?`,
                        `আমার জন্য তোমার ডিপার্টমেন্টের কাজের একটি দ্রুত আপডেট দাও।`,
                        `What are the biggest priorities in ${department?.shortName ?? 'your'} wing right now?`,
                      ].map((starter) => (
                        <button
                          key={starter}
                          type="button"
                          onClick={() => void handleSendChatMessage(starter)}
                          className="min-h-[40px] text-left px-3 py-2 rounded-lg bg-[#141820] hover:bg-[#1B2130] border border-white/[0.06] text-xs text-zinc-300 hover:text-white transition-colors"
                        >
                          {starter}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">
                        Conversation ({chatMessages.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => void onClearChat(employee.id)}
                        className="text-[11px] text-zinc-500 hover:text-rose-400 px-2 py-1"
                      >
                        Clear
                      </button>
                    </div>

                    {chatMessages.map((msg) => {
                      const isUser = msg.role === 'user';
                      const isPlaying = speakingId === msg.id;
                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} animate-orbit-msg`}
                        >
                          <div
                            className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                              isUser
                                ? 'bg-[#1D2A42] text-zinc-100 rounded-br-sm whitespace-pre-wrap'
                                : 'bg-[#0C1017] text-zinc-200 border border-white/[0.08] rounded-bl-sm'
                            }`}
                          >
                            {isUser ? msg.text : <RichOutputRenderer text={msg.text} />}
                          </div>

                          {!isUser && (
                            <div className="mt-1 flex items-center gap-2 px-1">
                              <button
                                type="button"
                                onClick={() => void handlePlayAudio(msg.id, msg.text)}
                                className="min-h-[30px] px-2 py-1 rounded-md text-[11px] text-zinc-400 hover:text-white hover:bg-white/[0.06] inline-flex items-center gap-1"
                              >
                                {isPlaying ? (
                                  <>
                                    <Square className="w-3 h-3 text-rose-400" />
                                    <span>Stop</span>
                                  </>
                                ) : (
                                  <>
                                    <Play className="w-3 h-3 text-[#C9A461]" />
                                    <span>Listen</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCopy(msg.id, msg.text)}
                                className="min-h-[30px] px-2 py-1 rounded-md text-[11px] text-zinc-400 hover:text-white hover:bg-white/[0.06] inline-flex items-center gap-1"
                              >
                                {copiedId === msg.id ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-400" />
                                    <span>Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>
                              {msg.toolUsed && (
                                <span className="text-[10px] font-mono text-zinc-500">
                                  {msg.toolUsed}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {streamingChatText && (
                      <div className="flex flex-col items-start animate-orbit-msg">
                        <div className="max-w-[90%] rounded-2xl rounded-bl-sm px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap bg-[#0C1017] text-zinc-100 border border-[#C9A461]/40">
                          {streamingChatText}
                          <span className="inline-block w-1.5 h-3.5 ml-1 bg-[#C9A461] align-middle animate-pulse" />
                        </div>
                        <span className="mt-1 px-1 text-[10px] text-[#E8D2A3]">
                          Streaming live…
                        </span>
                      </div>
                    )}
                  </>
                )}

                {chatSending && !streamingChatText && (
                  <div className="flex items-center gap-2 text-xs text-zinc-400 px-1">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C9A461]" />
                    <span>{firstName} is replying...</span>
                  </div>
                )}

                {chatError && (
                  <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                    {chatError}
                  </p>
                )}

                <div ref={chatEndRef} />
              </div>

              {/* Sticky Text Chat Composer */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendChatMessage();
                }}
                className="p-3 border-t border-white/[0.08] bg-[#101319] flex items-center gap-2 shrink-0"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={`Message ${firstName} in Bangla or English...`}
                  className="flex-1 min-w-0 min-h-[44px] bg-[#0A0C10] border border-white/[0.1] rounded-xl px-3.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/60"
                />
                <button
                  type="submit"
                  disabled={!chatInput.trim() || chatSending}
                  aria-label="Send message"
                  className="w-11 h-11 rounded-xl bg-[#C9A461] hover:bg-[#D8B472] disabled:opacity-40 text-[#0A0C10] flex items-center justify-center shrink-0 transition-colors"
                >
                  {chatSending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </button>
              </form>
            </>
          )}
        </div>
      )}

      {/* TAB 2: CLEAR TASK ASSIGNMENT & FULL OUTPUT VIEWER */}
      {activeTab === 'work' && (
        <div className="flex-1 overflow-y-auto px-3.5 sm:px-4 py-3.5 space-y-4">
          {/* Crystal-Clear 3-Step Flow Banner */}
          <div className="p-3 rounded-xl bg-[#0C1017] border border-white/[0.08]">
            <p className="text-[11px] font-semibold text-zinc-200 mb-2">
              How to assign work & receive output
            </p>
            <div className="grid grid-cols-3 gap-1.5 text-[10px]">
              <div className="p-2 rounded-lg bg-[#141924] border border-white/[0.06]">
                <span className="font-mono text-[#C9A461] font-bold">1. Assign</span>
                <p className="text-zinc-400 mt-0.5 leading-snug">
                  Write task or pick template
                </p>
              </div>
              <div className="p-2 rounded-lg bg-[#141924] border border-white/[0.06]">
                <span className="font-mono text-[#7CA2F0] font-bold">2. Execute</span>
                <p className="text-zinc-400 mt-0.5 leading-snug">
                  Runs real role tools
                </p>
              </div>
              <div className="p-2 rounded-lg bg-[#141924] border border-white/[0.06]">
                <span className="font-mono text-emerald-400 font-bold">3. Output</span>
                <p className="text-zinc-400 mt-0.5 leading-snug">
                  Read, Copy or Listen below
                </p>
              </div>
            </div>
          </div>

          {/* Direct Task Assignment Form */}
          <form onSubmit={handleAssignTask} className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-zinc-100">
                Give a Task to {firstName}
              </label>
              <span className="text-[10px] font-mono text-zinc-500 truncate max-w-[140px]">
                {selectedModel}
              </span>
            </div>

            {/* Quick 1-Tap Department Task Templates */}
            <div className="flex flex-col gap-1.5">
              {templates.map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  onClick={() => setTaskPrompt(tpl)}
                  className="min-h-[38px] text-left px-3 py-2 rounded-lg bg-[#0A0C10] hover:bg-[#191F2C] border border-white/[0.07] text-[11px] text-zinc-300 hover:text-white inline-flex items-center gap-2 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#C9A461] shrink-0" />
                  <span className="leading-snug">{tpl}</span>
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              value={taskPrompt}
              onChange={(e) => setTaskPrompt(e.target.value)}
              placeholder={`Write any task in Bangla or English for ${employee.name}...`}
              className="w-full bg-[#0A0C10] border border-white/[0.1] rounded-xl p-3 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/70 resize-none leading-relaxed"
            />

            <button
              type="submit"
              disabled={taskRunning || !taskPrompt.trim()}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#C9A461] hover:bg-[#D8B472] disabled:opacity-45 text-[#0A0C10] font-semibold text-xs inline-flex items-center justify-center gap-2 transition-colors"
            >
              {taskRunning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{firstName} is executing tools & writing output...</span>
                </>
              ) : (
                <>
                  <Briefcase className="w-4 h-4" />
                  <span>Assign Task & Get Output</span>
                </>
              )}
            </button>

            {taskError && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                {taskError}
              </p>
            )}
          </form>

          {/* Live Running Status Indicator */}
          {taskRunning && (
            <div className="p-3.5 rounded-xl bg-[#101826] border border-[#7CA2F0]/35 space-y-2">
              <div className="flex items-center gap-2 text-xs font-medium text-[#9EC0FF]">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Working at workstation...</span>
              </div>
              <p className="text-[11px] text-zinc-400">
                {firstName} is inspecting department context tools and preparing your written
                deliverable. The completed output will appear right here automatically.
              </p>
            </div>
          )}

          {/* Newly Generated Output Highlight Box */}
          {latestOutput && (
            <div className="rounded-xl bg-[#0D1614] border border-emerald-500/35 overflow-hidden">
              <div className="px-3.5 py-2.5 bg-emerald-500/10 border-b border-emerald-500/20 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-xs font-semibold text-emerald-200 truncate">
                    New Output Ready
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handlePlayAudio(latestOutput.id, latestOutput.text)}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-200 inline-flex items-center gap-1"
                  >
                    {speakingId === latestOutput.id ? (
                      <>
                        <Square className="w-3 h-3 text-rose-400" />
                        <span>Stop</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3 h-3 text-emerald-300" />
                        <span>Listen</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopy(latestOutput.id, latestOutput.text)}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-200 inline-flex items-center gap-1"
                  >
                    {copiedId === latestOutput.id ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadMarkdownFile(
                        `${employee.name}-${latestOutput.title}`,
                        `# ${latestOutput.title}\n\n**Author:** ${employee.name} (${employee.role})\n\n${latestOutput.text}`
                      )
                    }
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-200 inline-flex items-center gap-1"
                  >
                    <Download className="w-3 h-3 text-[#C9A461]" />
                    <span>.md</span>
                  </button>
                </div>
              </div>
              <div className="p-3.5 space-y-2">
                <p className="text-[11px] font-medium text-emerald-300/90">{latestOutput.title}</p>
                <RichOutputRenderer text={latestOutput.text} />
              </div>
            </div>
          )}

          {/* Saved Deliverables & Task Outputs History */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[#C9A461]" />
                <span>Completed Outputs ({employee.taskHistory.length})</span>
              </h3>
            </div>

            {employee.taskHistory.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#0A0C10] border border-white/[0.06] text-center space-y-1">
                <p className="text-xs text-zinc-400">No deliverables completed yet.</p>
                <p className="text-[11px] text-zinc-500">
                  Assign a task above (or ask during a live voice call) — every finished output is
                  saved here permanently for you to read, copy, or listen to.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {employee.taskHistory.map((item) => {
                  const isOpen = expandedTaskId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl bg-[#0A0C10] border border-white/[0.08] overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedTaskId(isOpen ? null : item.id)}
                        className="w-full min-h-[48px] px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-white/[0.02]"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-zinc-100 truncate">{item.title}</p>
                          <p className="text-[10px] font-mono text-zinc-500 tabular-nums mt-0.5">
                            {item.completedAt
                              ? new Date(item.completedAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : 'Completed'}{' '}
                            · {item.tokensUsed.toLocaleString()} tok · ${item.costUsd.toFixed(4)}
                          </p>
                        </div>
                        {isOpen ? (
                          <ChevronUp className="w-4 h-4 text-zinc-400 shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
                        )}
                      </button>

                      {isOpen && (
                        <div className="px-3 pb-3 pt-2 border-t border-white/[0.06] space-y-2.5 bg-[#0D1017]">
                          <RichOutputRenderer text={item.outputSummary} />
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => void handleCopy(item.id, item.outputSummary)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#171C26] hover:bg-[#222938] text-[11px] text-zinc-200 inline-flex items-center gap-1.5"
                            >
                              {copiedId === item.id ? (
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
                            <button
                              type="button"
                              onClick={() =>
                                downloadMarkdownFile(
                                  `${employee.name}-${item.title}`,
                                  `# ${item.title}\n\n**Author:** ${employee.name} (${employee.role})\n\n${item.outputSummary}`
                                )
                              }
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#171C26] hover:bg-[#222938] text-[11px] text-zinc-200 inline-flex items-center gap-1.5"
                            >
                              <Download className="w-3 h-3 text-[#C9A461]" />
                              <span>.md</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handlePlayAudio(item.id, item.outputSummary)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#171C26] hover:bg-[#222938] text-[11px] text-zinc-200 inline-flex items-center gap-1.5"
                            >
                              {speakingId === item.id ? (
                                <>
                                  <Square className="w-3 h-3 text-rose-400" />
                                  <span>Stop</span>
                                </>
                              ) : (
                                <>
                                  <Volume2 className="w-3 h-3 text-[#C9A461]" />
                                  <span>Listen</span>
                                </>
                              )}
                            </button>
                          </div>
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

      {/* TAB 3: PROFILE, TOOLS, MODEL ROUTING & MEMORY */}
      {activeTab === 'profile' && (
        <div className="flex-1 overflow-y-auto px-3.5 sm:px-4 py-3.5 space-y-4">
          {/* Authorized Role Tools */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5 text-[#7CA2F0]" />
              <span>Authorized Role Tools</span>
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {employee.tools.map((tool) => (
                <span
                  key={tool}
                  className="px-2.5 py-1 rounded-lg bg-[#0A0C10] border border-white/[0.08] font-mono text-[11px] text-zinc-300"
                >
                  {tool}
                </span>
              ))}
            </div>
          </div>

          {/* Model Routing */}
          <div className="p-3.5 rounded-xl bg-[#0A0C10] border border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[#C9A461]" />
                <span>Model Routing</span>
              </h3>
              {configSavedNotice && (
                <span className="text-[11px] text-emerald-400 font-medium">Saved</span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">Provider</span>
                <select
                  value={selectedProvider}
                  onChange={(e) => {
                    const nextProv = e.target.value as ModelProviderId;
                    setSelectedProvider(nextProv);
                    const cap = providers.find((p) => p.id === nextProv);
                    const firstModel = cap?.models[0]?.id;
                    if (firstModel) setSelectedModel(firstModel);
                  }}
                  className="w-full min-h-[44px] bg-[#141820] border border-white/[0.1] rounded-lg px-3 text-base sm:text-xs text-zinc-100 focus:outline-none"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id} disabled={!p.configured}>
                      {p.name}
                      {p.configured ? '' : ' (Key Needed)'}
                    </option>
                  ))}
                </select>
              </label>

              <div className="space-y-1">
                <span className="text-[11px] text-zinc-400">Model</span>
                <ModelPickerField
                  providerCap={currentProviderCap}
                  value={selectedModel}
                  onChange={setSelectedModel}
                  ariaLabel="Worker model"
                  className="min-h-[44px] bg-[#141820] border border-white/[0.1] rounded-lg px-3 text-base sm:text-xs text-zinc-100 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleSaveConfig()}
              disabled={savingConfig}
              className="w-full min-h-[42px] rounded-xl bg-[#1D2330] hover:bg-[#273042] text-xs font-medium text-white inline-flex items-center justify-center gap-2 transition-colors"
            >
              {savingConfig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              <span>Save Model Routing</span>
            </button>
          </div>

          {/* Episodic Memory */}
          <div className="p-3.5 rounded-xl bg-[#0A0C10] border border-white/[0.08] space-y-3">
            <h3 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
              <Brain className="w-3.5 h-3.5 text-emerald-400" />
              <span>Persistent Memory ({employee.memory.length})</span>
            </h3>

            <form onSubmit={handleAddMemory} className="space-y-2">
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={newMemoryCategory}
                  onChange={(e) =>
                    setNewMemoryCategory(e.target.value as AgentMemoryEntry['category'])
                  }
                  className="min-h-[44px] bg-[#141820] border border-white/[0.1] rounded-lg px-2.5 text-base sm:text-xs text-zinc-200 focus:outline-none"
                >
                  <option value="instruction">Instruction</option>
                  <option value="decision">Decision</option>
                  <option value="deliverable">Deliverable</option>
                  <option value="handoff">Handoff</option>
                </select>
                <input
                  type="text"
                  value={newMemoryText}
                  onChange={(e) => setNewMemoryText(e.target.value)}
                  placeholder="Add permanent context for this worker..."
                  className="flex-1 min-w-0 min-h-[44px] bg-[#141820] border border-white/[0.1] rounded-lg px-3 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={!newMemoryText.trim() || savingMemory}
                className="w-full min-h-[42px] rounded-xl bg-[#1D2330] hover:bg-[#273042] disabled:opacity-45 text-xs font-medium text-zinc-100 inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Save Memory Note</span>
              </button>
            </form>

            {employee.memory.length === 0 ? (
              <p className="text-[11px] text-zinc-500">
                Memory entries automatically accumulate as {firstName} finishes work or speaks with
                you.
              </p>
            ) : (
              <div className="space-y-1.5">
                {employee.memory.map((mem) => (
                  <div
                    key={mem.id}
                    className="p-2.5 rounded-lg bg-[#141820] border border-white/[0.06] flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <span className="text-[10px] font-mono uppercase text-[#C9A461]">
                        {mem.category}
                      </span>
                      <p className="text-xs text-zinc-300 mt-0.5 leading-relaxed">{mem.summary}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onDeleteMemory(employee.id, mem.id)}
                      aria-label="Delete memory"
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-500 hover:text-rose-400 hover:bg-white/[0.05] shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
