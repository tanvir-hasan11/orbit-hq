import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  ExternalLink,
  Hand,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Send,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LiveVoiceCallController } from '../hooks/useLiveVoiceCall.ts';
import type { DepartmentConfig, EmployeeRecord } from '../shared/types.ts';

interface FloatingVoiceCallBarProps {
  voiceCall: LiveVoiceCallController;
  employee: EmployeeRecord | null;
  department: DepartmentConfig | null;
  geminiConfigured: boolean;
  onLocateIn3D: (employeeId: string) => void;
  onOpenInspector: (employeeId: string, tab?: 'talk' | 'work') => void;
  onOpenCommand: () => void;
  onSwitchWorker: () => void;
}

function formatDuration(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getInitials(name: string): string {
  const parts = name.replace(/^Dr\.\s+/i, '').trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function FloatingVoiceCallBar({
  voiceCall,
  employee,
  department,
  geminiConfigured,
  onLocateIn3D,
  onOpenInspector,
  onOpenCommand,
  onSwitchWorker,
}: FloatingVoiceCallBarProps) {
  const [expanded, setExpanded] = useState(false);
  const [quickText, setQuickText] = useState('');

  const isCallVisible =
    employee != null && (voiceCall.status === 'connecting' || voiceCall.status === 'live');

  if (!isCallVisible || !employee) return null;

  const firstName = employee.name.replace(/^Dr\.\s+/i, '').split(' ')[0] ?? employee.name;
  const activeLevel = Math.max(voiceCall.inputLevel, voiceCall.outputLevel);
  const isPtt = voiceCall.micMode === 'ptt';
  const isUniversal = voiceCall.callEngine === 'universal_voice';

  // Real audio-reactive 4-bar equalizer heights driven by mic/output RMS
  const barHeights = [
    Math.max(4, Math.round(5 + activeLevel * 13)),
    Math.max(5, Math.round(7 + activeLevel * 18)),
    Math.max(4, Math.round(6 + activeLevel * 15)),
    Math.max(3, Math.round(4 + activeLevel * 11)),
  ];

  const statusText =
    voiceCall.status === 'connecting'
      ? 'Connecting...'
      : voiceCall.isProcessingTurn
        ? `${firstName} is thinking...`
        : voiceCall.isAgentSpeaking
          ? `${firstName} speaking`
          : isPtt
            ? voiceCall.isPttPressed
              ? 'Listening (Release to send)'
              : 'Hold Mic / Space to talk'
            : voiceCall.isMuted
              ? 'Mic muted'
              : 'Listening';

  const borderToneClass = voiceCall.isAgentSpeaking
    ? 'border-[#C9A461]/65'
    : voiceCall.isPttPressed
      ? 'border-emerald-400/75'
      : 'border-emerald-500/45';

  const handleQuickSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = quickText.trim();
    if (!cleaned) return;
    setQuickText('');
    await voiceCall.sendVoiceTextTurn(cleaned);
  };

  return (
    <AnimatePresence>
      <motion.div
        key="floating-voice-call-bar"
        initial={{ opacity: 0, y: -18, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -16, scale: 0.96 }}
        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
        role="region"
        aria-label={`Active voice call with ${employee.name}`}
        className="fixed top-[58px] md:top-[64px] left-2.5 right-2.5 md:left-1/2 md:right-auto md:-translate-x-1/2 md:w-[560px] max-w-[calc(100vw-20px)] z-[60] pointer-events-auto"
      >
        {/* Solid deep surface — intentionally ZERO backdrop-blur over WebGL canvas */}
        <div
          className={`rounded-2xl bg-[#0E131C]/98 border ${borderToneClass} shadow-2xl shadow-black/85 overflow-hidden transition-colors`}
        >
          {/* Main Compact Call Row */}
          <div className="px-2.5 sm:px-3 py-2 flex items-center justify-between gap-2">
            {/* Left: Caller Identity + Audio-Reactive Level Bars */}
            <button
              type="button"
              onClick={() => onLocateIn3D(employee.id)}
              title="Focus 3D camera on caller"
              className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
            >
              <div className="relative shrink-0">
                <span
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-xs font-display font-bold text-white ring-1 ring-white/20"
                  style={{
                    backgroundColor: `#${employee.appearance.shirtColor.toString(16).padStart(6, '0')}`,
                  }}
                >
                  {getInitials(employee.name)}
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-display text-xs sm:text-[13px] font-semibold text-white truncate group-hover:text-[#F4D99E] transition-colors">
                    {employee.name}
                  </span>
                  <span className="font-mono text-[10px] tabular-nums text-zinc-400 shrink-0">
                    {formatDuration(voiceCall.callSeconds)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-zinc-400 min-w-0">
                  {/* Live Audio-Reactive Equalizer */}
                  <span
                    className="inline-flex items-end gap-[2px] h-3.5 shrink-0"
                    aria-hidden="true"
                  >
                    {barHeights.map((h, idx) => (
                      <span
                        key={idx}
                        className={`w-[2.5px] rounded-full transition-[height] duration-75 ${
                          voiceCall.isAgentSpeaking
                            ? 'bg-[#E8C47A]'
                            : voiceCall.isMuted && !isPtt
                              ? 'bg-zinc-600'
                              : 'bg-emerald-400'
                        }`}
                        style={{ height: `${Math.min(14, h)}px` }}
                      />
                    ))}
                  </span>
                  <span className="truncate text-zinc-300">{statusText}</span>
                  <span className="hidden sm:inline text-zinc-500 shrink-0">·</span>
                  <span className="hidden sm:inline text-[10px] text-zinc-400 truncate">
                    {isUniversal
                      ? `${employee.modelId || department?.shortName || 'AI'}`
                      : 'Live Audio'}
                  </span>
                </div>
              </div>
            </button>

            {/* Right: Instant Action Controls */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              {/* Hands-Free Mute OR Push-to-Talk Hold Button */}
              {isPtt ? (
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    voiceCall.setPttPressed(true);
                  }}
                  onPointerUp={() => voiceCall.setPttPressed(false)}
                  onPointerCancel={() => voiceCall.setPttPressed(false)}
                  onLostPointerCapture={() => voiceCall.setPttPressed(false)}
                  aria-label="Hold to talk"
                  className={`min-h-[40px] px-2.5 sm:px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border select-none touch-none transition-colors ${
                    voiceCall.isPttPressed
                      ? 'bg-emerald-500 text-[#07110D] border-emerald-300'
                      : 'bg-[#182130] hover:bg-[#222D40] text-emerald-300 border-emerald-500/40'
                  }`}
                >
                  <Hand className="w-3.5 h-3.5 shrink-0" />
                  <span className="whitespace-nowrap">
                    {voiceCall.isPttPressed ? 'Talking' : 'Hold'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={voiceCall.toggleMute}
                  aria-label={voiceCall.isMuted ? 'Unmute microphone' : 'Mute microphone'}
                  title={voiceCall.isMuted ? 'Unmute Mic' : 'Mute Mic'}
                  className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-colors ${
                    voiceCall.isMuted
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                      : 'bg-[#171D29] hover:bg-[#222A3B] border-white/[0.1] text-emerald-400'
                  }`}
                >
                  {voiceCall.isMuted ? (
                    <MicOff className="w-4 h-4" />
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </button>
              )}

              {/* Speaker ON/OFF */}
              <button
                type="button"
                onClick={voiceCall.toggleSpeaker}
                aria-label={voiceCall.isSpeakerOn ? 'Mute speaker' : 'Enable speaker'}
                title={voiceCall.isSpeakerOn ? 'Speaker ON' : 'Speaker OFF'}
                className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-colors ${
                  !voiceCall.isSpeakerOn
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                    : 'bg-[#171D29] hover:bg-[#222A3B] border-white/[0.1] text-[#E8C47A]'
                }`}
              >
                {voiceCall.isSpeakerOn ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4" />
                )}
              </button>

              {/* Expand Controls & Transcript */}
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                aria-label={expanded ? 'Collapse call controls' : 'Expand call controls'}
                title={expanded ? 'Hide details' : 'Call controls & transcript'}
                className="w-10 h-10 rounded-xl flex items-center justify-center bg-[#171D29] hover:bg-[#222A3B] border border-white/[0.1] text-zinc-300 hover:text-white transition-colors"
              >
                {expanded ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {/* Hang Up */}
              <button
                type="button"
                onClick={voiceCall.endCall}
                aria-label="End voice call"
                title="End Call"
                className="w-10 h-10 rounded-xl flex items-center justify-center bg-rose-600 hover:bg-rose-500 text-white transition-colors"
              >
                <PhoneOff className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Live Rolling Subtitle Strip (always readable while exploring 3D office or other tabs) */}
          {voiceCall.liveSubtitle && (
            <div className="px-3 py-1.5 border-t border-white/[0.06] bg-[#0A0E16] flex items-start gap-2 text-xs">
              <span
                className={`text-[10px] font-semibold shrink-0 mt-0.5 ${
                  voiceCall.liveSubtitle.role === 'user' ? 'text-emerald-400' : 'text-[#E8C47A]'
                }`}
              >
                {voiceCall.liveSubtitle.role === 'user' ? 'You' : firstName}:
              </span>
              <p className="text-zinc-200 leading-snug line-clamp-2 flex-1 min-w-0">
                {voiceCall.liveSubtitle.text}
              </p>
            </div>
          )}

          {/* Voice-Dispatched Task Output Ready Toast inside the Floating Bar */}
          {voiceCall.dispatchNotice && (
            <div className="px-3 py-2 border-t border-[#C9A461]/35 bg-[#151A24] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {voiceCall.dispatchNotice.status === 'completed' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <Loader2 className="w-4 h-4 animate-spin text-[#C9A461] shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-[#F2D399] truncate">
                    {voiceCall.dispatchNotice.kind === 'company_directive'
                      ? 'Company Directive Dispatched'
                      : voiceCall.dispatchNotice.status === 'completed'
                        ? 'Deliverable Ready'
                        : 'Working on Your Request...'}
                  </p>
                  <p className="text-[11px] text-zinc-300 truncate">
                    {voiceCall.dispatchNotice.summary}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (voiceCall.dispatchNotice?.kind === 'company_directive') {
                    onOpenCommand();
                  } else {
                    onOpenInspector(employee.id, 'work');
                  }
                }}
                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#C9A461] text-[#0A0C10] text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
              >
                <span>View Output</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Expandable Mini Controls Drawer (Hands-Free/PTT, Engine, Language, Quick Switch, Type-to-Talk) */}
          <AnimatePresence initial={false}>
            {expanded && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="overflow-hidden border-t border-white/[0.08] bg-[#0B0F17]"
              >
                <div className="p-3 space-y-2.5">
                  {/* Row 1: Mic Mode (Hands-Free vs Push-to-Talk) & Voice Engine */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-[#141925] border border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => voiceCall.setMicMode('handsfree')}
                        className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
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
                        className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                          voiceCall.micMode === 'ptt'
                            ? 'bg-emerald-500/20 text-emerald-200'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        Push-to-Talk
                      </button>
                    </div>

                    <div className="inline-flex items-center gap-1.5">
                      {geminiConfigured && (
                        <div className="inline-flex items-center p-0.5 rounded-lg bg-[#141925] border border-white/[0.08]">
                          <button
                            type="button"
                            onClick={() => voiceCall.switchCallEngine('gemini_live')}
                            className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                              !isUniversal
                                ? 'bg-[#C9A461]/25 text-[#F4D99E]'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            Live Audio
                          </button>
                          <button
                            type="button"
                            onClick={() => voiceCall.switchCallEngine('universal_voice')}
                            className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                              isUniversal
                                ? 'bg-[#C9A461]/25 text-[#F4D99E]'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            Active Model
                          </button>
                        </div>
                      )}

                      {isUniversal && (
                        <div className="inline-flex items-center p-0.5 rounded-lg bg-[#141925] border border-white/[0.08]">
                          <button
                            type="button"
                            onClick={() => voiceCall.setSpeechLang('bn-BD')}
                            className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors ${
                              voiceCall.speechLang === 'bn-BD'
                                ? 'bg-[#1F2737] text-white'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            বাংলা
                          </button>
                          <button
                            type="button"
                            onClick={() => voiceCall.setSpeechLang('en-US')}
                            className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors ${
                              voiceCall.speechLang === 'en-US'
                                ? 'bg-[#1F2737] text-white'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            EN
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {voiceCall.engineNotice && (
                    <p className="text-[11px] text-[#E8D2A3] flex items-center gap-1.5">
                      <Radio className="w-3.5 h-3.5 shrink-0 text-[#C9A461]" />
                      <span>{voiceCall.engineNotice}</span>
                    </p>
                  )}

                  {voiceCall.error && (
                    <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-1.5">
                      {voiceCall.error}
                    </p>
                  )}

                  {/* Quick Type-to-Speak Input (talk silently or if browser lacks STT) */}
                  <form onSubmit={handleQuickSend} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={quickText}
                      onChange={(e) => setQuickText(e.target.value)}
                      placeholder={`Speak or type to ${firstName}...`}
                      className="flex-1 min-w-0 min-h-[38px] px-3 rounded-xl bg-[#131823] border border-white/[0.1] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/60"
                    />
                    <button
                      type="submit"
                      disabled={!quickText.trim() || voiceCall.isProcessingTurn}
                      aria-label="Send voice prompt"
                      className="w-10 h-9 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-[#07110D] flex items-center justify-center shrink-0 transition-colors"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>

                  {/* Quick Navigation Actions */}
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onLocateIn3D(employee.id)}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#151B27] hover:bg-[#1E2636] border border-white/[0.08] text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Crosshair className="w-3.5 h-3.5 text-[#C9A461]" />
                        <span>Find in 3D</span>
                      </button>
                      <button
                        type="button"
                        onClick={onSwitchWorker}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#151B27] hover:bg-[#1E2636] border border-white/[0.08] text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Users className="w-3.5 h-3.5 text-[#7CA2F0]" />
                        <span>Switch Worker</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setExpanded(false);
                        onOpenInspector(employee.id, 'talk');
                      }}
                      className="min-h-[34px] px-2.5 rounded-lg bg-[#1D2434] hover:bg-[#273146] text-[11px] font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Maximize2 className="w-3 h-3" />
                      <span>Full Transcript</span>
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
