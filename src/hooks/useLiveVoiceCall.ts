import { useCallback, useEffect, useRef, useState } from 'react';
import { auth } from '../lib/firebase.ts';
import type { EmployeeChatMessage, ModelProviderId } from '../shared/types.ts';

export type LiveVoiceCallStatus = 'idle' | 'connecting' | 'live' | 'error';
export type VoiceCallEngine = 'gemini_live' | 'universal_voice';
export type VoiceMicMode = 'handsfree' | 'ptt';
export type UniversalSpeechLang = 'bn-BD' | 'en-US';

export interface LiveTranscriptTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

export interface LiveVoiceDispatchNotice {
  id: string;
  kind: 'direct_task' | 'company_directive';
  status: 'running' | 'completed';
  employeeId: string;
  employeeName: string;
  summary: string;
  output?: string;
}

export interface LiveVoiceEmployeeContext {
  id: string;
  name: string;
  provider: ModelProviderId;
  model: string;
}

export interface UseLiveVoiceCallOptions {
  geminiConfigured: boolean;
  defaultProvider: ModelProviderId;
  getEmployeeContext: (employeeId: string) => LiveVoiceEmployeeContext | null;
  sendAgentChat: (input: {
    employeeId: string;
    message: string;
    provider: ModelProviderId;
    model: string;
  }) => Promise<EmployeeChatMessage | null>;
  speakAgentText: (
    employeeId: string,
    text: string
  ) => Promise<{
    audioBase64: string;
    mimeType: string;
    voiceName: string;
  }>;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function resampleFloat32To16k(input: Float32Array, sourceRate: number): Float32Array {
  if (sourceRate === 16000) return input;
  const ratio = sourceRate / 16000;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = srcPos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

function float32ToBase64Pcm16(samples: Float32Array): string {
  const buf = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLen = binary.length;
  const sampleCount = Math.floor(byteLen / 2);
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

const CAPTURE_WORKLET_CODE = `
class OrbitPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Float32Array(2048);
    this._offset = 0;
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    let i = 0;
    while (i < input.length) {
      const space = this._buf.length - this._offset;
      const take = Math.min(space, input.length - i);
      this._buf.set(input.subarray(i, i + take), this._offset);
      this._offset += take;
      i += take;
      if (this._offset >= this._buf.length) {
        const copy = this._buf.slice();
        this.port.postMessage(copy, [copy.buffer]);
        this._offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('orbit-pcm-capture', OrbitPcmCaptureProcessor);
`;

async function attachAudioCaptureNode(
  ctx: AudioContext,
  sourceNode: MediaStreamAudioSourceNode,
  silentGain: GainNode,
  onSamples: (samples: Float32Array) => void
): Promise<AudioNode> {
  if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    const blob = new Blob([CAPTURE_WORKLET_CODE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    try {
      await ctx.audioWorklet.addModule(url);
      const workletNode = new AudioWorkletNode(ctx, 'orbit-pcm-capture');
      workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        if (ev.data) onSamples(ev.data);
      };
      sourceNode.connect(workletNode);
      workletNode.connect(silentGain);
      silentGain.connect(ctx.destination);
      return workletNode;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // Fallback for older browsers without AudioWorklet
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  proc.onaudioprocess = (ev) => {
    onSamples(ev.inputBuffer.getChannelData(0));
  };
  sourceNode.connect(proc);
  proc.connect(silentGain);
  silentGain.connect(ctx.destination);
  return proc;
}

function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*#`_~>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Unlocks mobile Chrome / iOS Safari speechSynthesis autoplay synchronously inside a user tap gesture.
 */
export function unlockBrowserSpeechSynthesis(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const primer = new SpeechSynthesisUtterance(' ');
    primer.volume = 0;
    primer.rate = 10;
    window.speechSynthesis.speak(primer);
  } catch {
    // Ignore unlock errors on unsupported browsers
  }
}

/**
 * Picks a safe browser speechSynthesis voice & language so missing locale packs don't silence audio.
 */
export function speakTextWithBrowserTts(
  rawText: string,
  callbacks: { onStart?: () => void; onEnd?: () => void } = {}
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    callbacks.onEnd?.();
    return false;
  }
  const cleanText = stripMarkdownForSpeech(rawText).slice(0, 720);
  if (!cleanText) {
    callbacks.onEnd?.();
    return false;
  }

  let finished = false;
  let safetyTimer = 0;
  const done = () => {
    if (finished) return;
    finished = true;
    if (safetyTimer) window.clearTimeout(safetyTimer);
    callbacks.onEnd?.();
  };

  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(cleanText);
    const hasBengali = /[\u0980-\u09FF]/.test(cleanText);
    const voices = window.speechSynthesis.getVoices();
    const bnVoice = voices.find((v) => v.lang.toLowerCase().startsWith('bn'));
    const enVoice = voices.find((v) => v.lang.toLowerCase().startsWith('en'));

    if (hasBengali && bnVoice) {
      utter.lang = bnVoice.lang || 'bn-BD';
      utter.voice = bnVoice;
    } else if (!hasBengali && enVoice) {
      utter.lang = enVoice.lang || 'en-US';
      utter.voice = enVoice;
    } else {
      utter.lang = hasBengali ? 'bn-BD' : 'en-US';
    }
    utter.rate = 1.02;

    callbacks.onStart?.();
    utter.onend = done;
    utter.onerror = done;
    // Guard against Chrome mobile occasionally dropping speechSynthesis onend events
    const approxMs = Math.max(4_000, Math.min(28_000, cleanText.length * 85));
    safetyTimer = window.setTimeout(done, approxMs);

    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    done();
    return false;
  }
}

export function speakTextWithBrowserTtsAsync(rawText: string): Promise<void> {
  return new Promise((resolve) => {
    const started = speakTextWithBrowserTts(rawText, {
      onEnd: () => resolve(),
    });
    if (!started) resolve();
  });
}

export function useLiveVoiceCall(options: UseLiveVoiceCallOptions) {
  const [status, setStatus] = useState<LiveVoiceCallStatus>('idle');
  const [activeEmployeeId, setActiveEmployeeId] = useState<string | null>(null);
  const [callEngine, setCallEngine] = useState<VoiceCallEngine>('gemini_live');
  const [micMode, setMicModeState] = useState<VoiceMicMode>('handsfree');
  const [isPttPressed, setIsPttPressedState] = useState(false);
  const [speechLang, setSpeechLangState] = useState<UniversalSpeechLang>('bn-BD');
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [isAgentSpeaking, setIsAgentSpeaking] = useState(false);
  const [isProcessingTurn, setIsProcessingTurn] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [inputLevel, setInputLevel] = useState(0);
  const [outputLevel, setOutputLevel] = useState(0);
  const [callSeconds, setCallSeconds] = useState(0);
  const [transcript, setTranscript] = useState<LiveTranscriptTurn[]>([]);
  const [dispatchNotice, setDispatchNotice] = useState<LiveVoiceDispatchNotice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [engineNotice, setEngineNotice] = useState<string | null>(null);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  // Gemini Live WebSocket & WebAudio refs
  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const outputGainRef = useRef<GainNode | null>(null);
  const processorRef = useRef<AudioNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  // Universal Voice (Web Speech STT + Active Custom/LLM Provider + TTS/SpeechSynthesis) refs
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const universalAudioRef = useRef<HTMLAudioElement | null>(null);
  const synthLevelTimerRef = useRef<number | null>(null);
  const recognitionRestartTimerRef = useRef<number | null>(null);
  const universalActiveRef = useRef(false);
  const universalBusyRef = useRef(false);
  const pttCapturedTextRef = useRef('');

  // Shared mutable state refs for low-latency audio callbacks
  const statusRef = useRef<LiveVoiceCallStatus>('idle');
  const callEngineRef = useRef<VoiceCallEngine>('gemini_live');
  const activeEmployeeIdRef = useRef<string | null>(null);
  const isMutedRef = useRef(false);
  const isSpeakerOnRef = useRef(true);
  const micModeRef = useRef<VoiceMicMode>('handsfree');
  const isPttPressedRef = useRef(false);
  const speechLangRef = useRef<UniversalSpeechLang>('bn-BD');
  const isConnectedRef = useRef(false);
  const lastLevelUpdateRef = useRef(0);
  const callSessionTokenRef = useRef(0);

  statusRef.current = status;
  callEngineRef.current = callEngine;
  activeEmployeeIdRef.current = activeEmployeeId;

  const stopSynthLevelAnim = useCallback(() => {
    if (synthLevelTimerRef.current !== null) {
      window.clearInterval(synthLevelTimerRef.current);
      synthLevelTimerRef.current = null;
    }
  }, []);

  const stopQueuedOutputAudio = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Already stopped
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;

    if (universalAudioRef.current) {
      try {
        universalAudioRef.current.pause();
        universalAudioRef.current.src = '';
      } catch {
        // Ignore
      }
      universalAudioRef.current = null;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }

    stopSynthLevelAnim();
    setIsAgentSpeaking(false);
    setOutputLevel(0);
  }, [stopSynthLevelAnim]);

  const stopUniversalRecognition = useCallback(() => {
    if (recognitionRestartTimerRef.current !== null) {
      window.clearTimeout(recognitionRestartTimerRef.current);
      recognitionRestartTimerRef.current = null;
    }
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // Ignore
      }
    }
  }, []);

  const teardownAll = useCallback(() => {
    callSessionTokenRef.current += 1;
    isConnectedRef.current = false;
    universalActiveRef.current = false;
    universalBusyRef.current = false;
    pttCapturedTextRef.current = '';
    setIsProcessingTurn(false);
    setInterimText('');
    setIsPttPressedState(false);
    isPttPressedRef.current = false;

    stopUniversalRecognition();
    stopQueuedOutputAudio();

    if (processorRef.current) {
      if ('onaudioprocess' in processorRef.current) {
        (processorRef.current as ScriptProcessorNode).onaudioprocess = null;
      }
      if ('port' in processorRef.current) {
        (processorRef.current as AudioWorkletNode).port.onmessage = null;
      }
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // Ignore
      }
      sourceNodeRef.current = null;
    }
    if (silentGainRef.current) {
      try {
        silentGainRef.current.disconnect();
      } catch {
        // Ignore
      }
      silentGainRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputGainRef.current) {
      try {
        outputGainRef.current.disconnect();
      } catch {
        // Ignore
      }
      outputGainRef.current = null;
    }
    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }
    setInputLevel(0);
    setOutputLevel(0);
  }, [stopQueuedOutputAudio, stopUniversalRecognition]);

  const appendTranscriptDelta = useCallback(
    (role: 'user' | 'assistant', delta: string, forceNewTurn = false) => {
      if (!delta) return;
      setTranscript((prev) => {
        const last = prev[prev.length - 1];
        if (!forceNewTurn && last && last.role === role) {
          const updated = [...prev];
          updated[updated.length - 1] = { ...last, text: `${last.text}${delta}` };
          return updated;
        }
        return [
          ...prev.slice(-24),
          {
            id: `${role}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            role,
            text: delta.trimStart(),
          },
        ];
      });
    },
    []
  );

  const playPcm24kChunk = useCallback((base64Audio: string) => {
    if (!isSpeakerOnRef.current) return;
    const ctx = outputCtxRef.current;
    const gainNode = outputGainRef.current;
    if (!ctx || !gainNode) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const samples = base64Pcm16ToFloat32(base64Audio);
    if (samples.length === 0) return;

    let sumSq = 0;
    for (let i = 0; i < samples.length; i += 4) {
      sumSq += samples[i] * samples[i];
    }
    const rms = Math.min(1, Math.sqrt(sumSq / Math.max(1, samples.length / 4)) * 3.8);
    setOutputLevel(rms);
    setIsAgentSpeaking(true);

    const audioBuffer = ctx.createBuffer(1, samples.length, 24000);
    audioBuffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(gainNode);

    const startTime = Math.max(ctx.currentTime + 0.02, nextStartTimeRef.current);
    source.start(startTime);
    nextStartTimeRef.current = startTime + audioBuffer.duration;
    activeSourcesRef.current.add(source);

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setIsAgentSpeaking(false);
        setOutputLevel(0);
      }
    };
  }, []);

  // Speak reply in Universal Voice Mode (tries Gemini TTS if configured, gracefully falls back to browser speechSynthesis)
  const speakUniversalReply = useCallback(
    async (employeeId: string, rawText: string, sessionToken: number): Promise<void> => {
      if (!isSpeakerOnRef.current) return;
      const cleanText = stripMarkdownForSpeech(rawText).slice(0, 720);
      if (!cleanText) return;

      const startFakeLevelMeter = () => {
        stopSynthLevelAnim();
        setIsAgentSpeaking(true);
        synthLevelTimerRef.current = window.setInterval(() => {
          setOutputLevel(0.26 + Math.random() * 0.56);
        }, 90);
      };

      const finishSpeaking = () => {
        stopSynthLevelAnim();
        setIsAgentSpeaking(false);
        setOutputLevel(0);
      };

      // Try server Gemini TTS first only if Gemini is configured
      if (optionsRef.current.geminiConfigured) {
        try {
          const res = await optionsRef.current.speakAgentText(employeeId, cleanText);
          if (callSessionTokenRef.current !== sessionToken || !isSpeakerOnRef.current) return;

          await new Promise<void>((resolve) => {
            const audio = new Audio(`data:${res.mimeType};base64,${res.audioBase64}`);
            universalAudioRef.current = audio;
            startFakeLevelMeter();
            audio.onended = () => {
              if (universalAudioRef.current === audio) universalAudioRef.current = null;
              finishSpeaking();
              resolve();
            };
            audio.onerror = () => {
              if (universalAudioRef.current === audio) universalAudioRef.current = null;
              finishSpeaking();
              resolve();
            };
            audio.play().catch(() => {
              if (universalAudioRef.current === audio) universalAudioRef.current = null;
              finishSpeaking();
              resolve();
            });
          });
          return;
        } catch {
          // Fall through seamlessly to browser SpeechSynthesis
        }
      }

      if (callSessionTokenRef.current !== sessionToken || !isSpeakerOnRef.current) return;

      await new Promise<void>((resolve) => {
        const started = speakTextWithBrowserTts(cleanText, {
          onStart: () => startFakeLevelMeter(),
          onEnd: () => {
            finishSpeaking();
            resolve();
          },
        });
        if (!started) {
          finishSpeaking();
          resolve();
        }
      });
    },
    [stopSynthLevelAnim]
  );

  // Forward ref to allow mutual recursion between universal recognition & turn submission
  const startUniversalRecognitionRef = useRef<() => void>(() => {});

  const submitUniversalUtterance = useCallback(
    async (spokenText: string) => {
      const cleaned = spokenText.trim();
      const empId = activeEmployeeIdRef.current;
      if (!cleaned || !empId || !universalActiveRef.current) return;
      if (universalBusyRef.current) return;

      const token = callSessionTokenRef.current;
      universalBusyRef.current = true;
      setIsProcessingTurn(true);
      setInterimText('');
      stopUniversalRecognition();
      stopQueuedOutputAudio();

      appendTranscriptDelta('user', cleaned, true);

      try {
        const empCtx = optionsRef.current.getEmployeeContext(empId);
        const provider = empCtx?.provider ?? optionsRef.current.defaultProvider;
        const model = empCtx?.model ?? '';
        const replyMsg = await optionsRef.current.sendAgentChat({
          employeeId: empId,
          message: cleaned,
          provider,
          model,
        });

        if (callSessionTokenRef.current !== token || !universalActiveRef.current) return;

        const replyText = replyMsg?.text?.trim();
        if (replyText) {
          appendTranscriptDelta('assistant', replyText, true);
          setIsProcessingTurn(false);
          await speakUniversalReply(empId, replyText, token);
        } else {
          setIsProcessingTurn(false);
        }
      } catch (err: unknown) {
        if (callSessionTokenRef.current !== token) return;
        setIsProcessingTurn(false);
        setError(
          err instanceof Error
            ? err.message
            : 'Active AI provider could not reply to this voice turn.'
        );
      } finally {
        if (callSessionTokenRef.current === token) {
          universalBusyRef.current = false;
          setIsProcessingTurn(false);
          if (
            universalActiveRef.current &&
            micModeRef.current === 'handsfree' &&
            !isMutedRef.current
          ) {
            recognitionRestartTimerRef.current = window.setTimeout(() => {
              startUniversalRecognitionRef.current();
            }, 260);
          }
        }
      }
    },
    [appendTranscriptDelta, speakUniversalReply, stopQueuedOutputAudio, stopUniversalRecognition]
  );

  const startUniversalRecognition = useCallback(() => {
    if (!universalActiveRef.current || universalBusyRef.current) return;
    if (micModeRef.current === 'handsfree' && isMutedRef.current) return;
    if (micModeRef.current === 'ptt' && !isPttPressedRef.current) return;

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    stopUniversalRecognition();

    try {
      const rec = new Ctor();
      rec.continuous = micModeRef.current === 'handsfree';
      rec.interimResults = true;
      rec.lang = speechLangRef.current;

      rec.onresult = (event) => {
        if (!universalActiveRef.current) return;
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript ?? '';
          if (res.isFinal) {
            finalChunk += `${text} `;
          } else {
            interimChunk += text;
          }
        }

        if (interimChunk) {
          setInterimText(interimChunk.trim());
          setInputLevel(0.42 + Math.random() * 0.35);
        }

        if (finalChunk.trim()) {
          if (micModeRef.current === 'ptt') {
            pttCapturedTextRef.current = `${pttCapturedTextRef.current} ${finalChunk.trim()}`.trim();
            setInterimText(pttCapturedTextRef.current);
          } else {
            setInputLevel(0);
            void submitUniversalUtterance(finalChunk.trim());
          }
        }
      };

      rec.onerror = (ev) => {
        if (!universalActiveRef.current) return;
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          setError('Microphone permission was blocked. Please allow mic access in your browser.');
          return;
        }
        if (ev.error === 'language-not-supported' && speechLangRef.current !== 'en-US') {
          speechLangRef.current = 'en-US';
          setSpeechLangState('en-US');
          setEngineNotice('Switched voice recognition to English (browser lacks Bengali STT).');
          return;
        }
        if (ev.error === 'audio-capture') {
          setError('No microphone detected or mic is in use by another app.');
          return;
        }
        if (ev.error === 'network') {
          setEngineNotice('Speech recognition network hiccup — retrying microphone...');
          return;
        }
        // 'no-speech' and 'aborted' are normal during pauses
      };

      rec.onend = () => {
        if (recognitionRef.current === rec) {
          recognitionRef.current = null;
        }
        setInputLevel(0);

        if (!universalActiveRef.current) return;

        if (micModeRef.current === 'ptt') {
          if (!isPttPressedRef.current && pttCapturedTextRef.current.trim()) {
            const toSend = pttCapturedTextRef.current.trim();
            pttCapturedTextRef.current = '';
            void submitUniversalUtterance(toSend);
          }
          return;
        }

        if (!universalBusyRef.current && !isMutedRef.current) {
          recognitionRestartTimerRef.current = window.setTimeout(() => {
            startUniversalRecognitionRef.current();
          }, 320);
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      // Browser may reject overlapping start calls; retry cleanly in handsfree
      if (universalActiveRef.current && micModeRef.current === 'handsfree' && !isMutedRef.current) {
        recognitionRestartTimerRef.current = window.setTimeout(() => {
          startUniversalRecognitionRef.current();
        }, 650);
      }
    }
  }, [stopUniversalRecognition, submitUniversalUtterance]);

  startUniversalRecognitionRef.current = startUniversalRecognition;

  // Start Universal Voice Call (works with OpenRouter, OpenAI, Anthropic, Custom APIs, or Gemini)
  const startUniversalCall = useCallback(
    async (employeeId: string, noticeText?: string) => {
      teardownAll();
      const token = callSessionTokenRef.current;
      // Unlock mobile speechSynthesis synchronously inside the tap gesture before any async work
      unlockBrowserSpeechSynthesis();

      const empCtx = optionsRef.current.getEmployeeContext(employeeId);
      const firstName = empCtx?.name?.replace(/^Dr\.\s+/i, '').split(' ')[0] ?? 'your AI partner';

      setError(null);
      setEngineNotice(noticeText ?? null);
      setTranscript([
        {
          id: `greet_${Date.now()}`,
          role: 'assistant',
          text: `Hi, I'm ${firstName}. Go ahead — I'm listening!`,
        },
      ]);
      setDispatchNotice(null);
      setCallSeconds(0);
      setActiveEmployeeId(employeeId);
      setCallEngine('universal_voice');
      callEngineRef.current = 'universal_voice';
      setStatus('live');
      universalActiveRef.current = true;
      isConnectedRef.current = true;

      const hasSpeechStt = Boolean(getSpeechRecognitionCtor());
      const startListeningAfterGreeting = () => {
        if (
          hasSpeechStt &&
          callSessionTokenRef.current === token &&
          universalActiveRef.current &&
          micModeRef.current === 'handsfree' &&
          !isMutedRef.current
        ) {
          startUniversalRecognition();
        }
      };

      if (!hasSpeechStt) {
        setEngineNotice(
          'Browser voice recognition is unavailable in this browser — type below and hear spoken replies.'
        );
      }

      // Speak pickup greeting first inside the user gesture, then start STT so speaker output doesn't echo into the mic
      if (isSpeakerOnRef.current) {
        void speakUniversalReply(
          employeeId,
          `Hi, I'm ${firstName}. Go ahead, I'm listening!`,
          token
        ).finally(startListeningAfterGreeting);
      } else {
        startListeningAfterGreeting();
      }
    },
    [speakUniversalReply, startUniversalRecognition, teardownAll]
  );

  // Send a typed utterance into an active voice call (works in both Gemini Live and Universal mode!)
  const sendVoiceTextTurn = useCallback(
    async (text: string) => {
      const cleaned = text.trim();
      if (!cleaned || statusRef.current !== 'live') return;

      if (callEngineRef.current === 'universal_voice') {
        await submitUniversalUtterance(cleaned);
        return;
      }

      const sock = wsRef.current;
      if (sock && sock.readyState === WebSocket.OPEN) {
        appendTranscriptDelta('user', cleaned, true);
        sock.send(JSON.stringify({ text: cleaned, endTurn: true }));
      }
    },
    [appendTranscriptDelta, submitUniversalUtterance]
  );

  const startCall = useCallback(
    async (
      employeeId: string,
      callOpts?: {
        engine?: VoiceCallEngine;
      }
    ) => {
      const empCtx = optionsRef.current.getEmployeeContext(employeeId);
      const preferredEngine: VoiceCallEngine =
        callOpts?.engine ??
        (!optionsRef.current.geminiConfigured ||
        (empCtx != null && empCtx.provider !== 'gemini')
          ? 'universal_voice'
          : 'gemini_live');

      if (preferredEngine === 'universal_voice') {
        const providerNote =
          empCtx && empCtx.provider !== 'gemini'
            ? `Universal AI Voice (${empCtx.model || empCtx.provider})`
            : 'Universal AI Voice mode';
        await startUniversalCall(employeeId, providerNote);
        return;
      }

      teardownAll();
      const sessionToken = callSessionTokenRef.current;

      setError(null);
      setEngineNotice(null);
      setTranscript([]);
      setDispatchNotice(null);
      setCallSeconds(0);
      setIsMuted(false);
      isMutedRef.current = false;
      setActiveEmployeeId(employeeId);
      setCallEngine('gemini_live');
      callEngineRef.current = 'gemini_live';
      setStatus('connecting');

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

      if (!AudioCtx || !navigator.mediaDevices?.getUserMedia) {
        // Gracefully fall back to Universal Voice mode if Web Audio / mic capture isn't supported
        await startUniversalCall(
          employeeId,
          'Switched to Universal Voice mode for this browser context.'
        );
        return;
      }

      // Unlock output playback AudioContext synchronously inside click/tap gesture (critical on mobile Safari)
      let outCtx: AudioContext;
      try {
        outCtx = new AudioCtx({ sampleRate: 24000 });
      } catch {
        outCtx = new AudioCtx();
      }
      const outGain = outCtx.createGain();
      outGain.gain.value = isSpeakerOnRef.current ? 1 : 0;
      outGain.connect(outCtx.destination);
      outputCtxRef.current = outCtx;
      outputGainRef.current = outGain;
      void outCtx.resume().catch(() => {});

      let fellBackToUniversal = false;
      const fallbackToUniversal = (reason: string) => {
        if (fellBackToUniversal || callSessionTokenRef.current !== sessionToken) return;
        fellBackToUniversal = true;
        void startUniversalCall(employeeId, reason);
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        if (callSessionTokenRef.current !== sessionToken) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        mediaStreamRef.current = stream;

        let inCtx: AudioContext;
        try {
          inCtx = new AudioCtx({ sampleRate: 16000 });
        } catch {
          inCtx = new AudioCtx();
        }
        inputCtxRef.current = inCtx;
        if (inCtx.state === 'suspended') {
          await inCtx.resume();
        }

        const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '';
        const tokenParam = idToken ? `&token=${encodeURIComponent(idToken)}` : '';
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(
          `${protocol}//${window.location.host}/ws/live?employeeId=${encodeURIComponent(employeeId)}${tokenParam}`
        );
        wsRef.current = ws;

        const sourceNode = inCtx.createMediaStreamSource(stream);
        const silentGain = inCtx.createGain();
        silentGain.gain.value = 0;

        sourceNodeRef.current = sourceNode;
        silentGainRef.current = silentGain;

        const processor = await attachAudioCaptureNode(inCtx, sourceNode, silentGain, (rawInput) => {
          if (!isConnectedRef.current) return;
          const canSendMic =
            micModeRef.current === 'ptt' ? isPttPressedRef.current : !isMutedRef.current;
          if (!canSendMic) return;

          const sock = wsRef.current;
          if (!sock || sock.readyState !== WebSocket.OPEN) return;

          const now = performance.now();
          if (now - lastLevelUpdateRef.current > 65) {
            lastLevelUpdateRef.current = now;
            let sum = 0;
            for (let i = 0; i < rawInput.length; i += 8) {
              sum += rawInput[i] * rawInput[i];
            }
            const rms = Math.min(1, Math.sqrt(sum / Math.max(1, rawInput.length / 8)) * 5.2);
            setInputLevel(rms);
          }

          const pcm16k = resampleFloat32To16k(rawInput, inCtx.sampleRate);
          const base64Audio = float32ToBase64Pcm16(pcm16k);
          sock.send(JSON.stringify({ audio: base64Audio }));
        });
        processorRef.current = processor;

        ws.onmessage = (event) => {
          if (callSessionTokenRef.current !== sessionToken) return;
          try {
            const msg = JSON.parse(String(event.data)) as {
              type: string;
              data?: string;
              text?: string;
              message?: string;
              kind?: 'direct_task' | 'company_directive';
              employeeId?: string;
              employeeName?: string;
              summary?: string;
              output?: string;
            };

            if (msg.type === 'ready') {
              isConnectedRef.current = true;
              setStatus('live');
            } else if (msg.type === 'audio' && msg.data) {
              playPcm24kChunk(msg.data);
            } else if (msg.type === 'interrupted') {
              stopQueuedOutputAudio();
            } else if (msg.type === 'input_transcript' && msg.text) {
              appendTranscriptDelta('user', msg.text);
            } else if (msg.type === 'output_transcript' && msg.text) {
              appendTranscriptDelta('assistant', msg.text);
            } else if (msg.type === 'task_dispatched' && msg.summary) {
              setDispatchNotice({
                id: `disp_${Date.now()}`,
                kind: msg.kind ?? 'direct_task',
                status: 'running',
                employeeId: msg.employeeId ?? employeeId,
                employeeName: msg.employeeName ?? 'AI Worker',
                summary: msg.summary,
              });
            } else if (msg.type === 'task_completed' && msg.summary) {
              setDispatchNotice({
                id: `done_${Date.now()}`,
                kind: msg.kind ?? 'direct_task',
                status: 'completed',
                employeeId: msg.employeeId ?? employeeId,
                employeeName: msg.employeeName ?? 'AI Worker',
                summary: msg.summary,
                output: msg.output,
              });
            } else if (msg.type === 'error') {
              if (!isConnectedRef.current) {
                fallbackToUniversal(
                  'Live Gemini Audio unavailable — seamlessly switched to Universal AI Voice.'
                );
              } else {
                setError(msg.message ?? 'Live voice connection failed.');
                setStatus('error');
                teardownAll();
              }
            } else if (msg.type === 'closed') {
              if (!fellBackToUniversal) {
                teardownAll();
                setStatus('idle');
                setActiveEmployeeId(null);
              }
            }
          } catch {
            // Ignore malformed socket message
          }
        };

        ws.onerror = () => {
          if (callSessionTokenRef.current !== sessionToken) return;
          if (!isConnectedRef.current) {
            fallbackToUniversal(
              'Live voice socket unavailable — switched to Universal AI Voice.'
            );
          } else {
            setError('Could not connect to live voice server. Please try again.');
            setStatus('error');
            teardownAll();
          }
        };

        ws.onclose = () => {
          if (callSessionTokenRef.current !== sessionToken || fellBackToUniversal) return;
          if (isConnectedRef.current) {
            teardownAll();
            setStatus('idle');
            setActiveEmployeeId(null);
          }
        };
      } catch (err: unknown) {
        if (callSessionTokenRef.current !== sessionToken) return;
        teardownAll();
        setStatus('error');
        const msg =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Microphone permission was blocked. Please allow mic access in your browser and try again.'
            : err instanceof Error
              ? err.message
              : 'Unable to access microphone.';
        setError(msg);
      }
    },
    [
      appendTranscriptDelta,
      playPcm24kChunk,
      startUniversalCall,
      stopQueuedOutputAudio,
      teardownAll,
    ]
  );

  const endCall = useCallback(() => {
    teardownAll();
    setStatus('idle');
    setActiveEmployeeId(null);
    setIsMuted(false);
    isMutedRef.current = false;
    setEngineNotice(null);
  }, [teardownAll]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      if (next) {
        setInputLevel(0);
        if (callEngineRef.current === 'universal_voice') {
          stopUniversalRecognition();
        }
      } else if (
        callEngineRef.current === 'universal_voice' &&
        universalActiveRef.current &&
        micModeRef.current === 'handsfree'
      ) {
        startUniversalRecognition();
      }
      return next;
    });
  }, [startUniversalRecognition, stopUniversalRecognition]);

  const toggleSpeaker = useCallback(() => {
    setIsSpeakerOn((prev) => {
      const next = !prev;
      isSpeakerOnRef.current = next;
      if (outputGainRef.current) {
        outputGainRef.current.gain.value = next ? 1 : 0;
      }
      if (!next) {
        stopQueuedOutputAudio();
      }
      return next;
    });
  }, [stopQueuedOutputAudio]);

  const setMicMode = useCallback(
    (mode: VoiceMicMode) => {
      setMicModeState(mode);
      micModeRef.current = mode;
      setIsPttPressedState(false);
      isPttPressedRef.current = false;
      setInputLevel(0);

      if (callEngineRef.current === 'universal_voice' && universalActiveRef.current) {
        if (mode === 'ptt') {
          stopUniversalRecognition();
        } else if (!isMutedRef.current && !universalBusyRef.current) {
          startUniversalRecognition();
        }
      }
    },
    [startUniversalRecognition, stopUniversalRecognition]
  );

  const setPttPressed = useCallback(
    (pressed: boolean) => {
      if (micModeRef.current !== 'ptt' || statusRef.current !== 'live') return;
      if (isPttPressedRef.current === pressed) return;

      isPttPressedRef.current = pressed;
      setIsPttPressedState(pressed);

      if (pressed) {
        // Barge-in: stop agent speaking immediately when user holds PTT
        stopQueuedOutputAudio();
        pttCapturedTextRef.current = '';
        if (callEngineRef.current === 'universal_voice') {
          startUniversalRecognition();
        }
      } else {
        setInputLevel(0);
        if (callEngineRef.current === 'universal_voice') {
          const rec = recognitionRef.current;
          if (rec) {
            try {
              rec.stop();
            } catch {
              stopUniversalRecognition();
            }
          }
          // Fallback submit if recognition already finalized or captured interim text
          window.setTimeout(() => {
            if (!isPttPressedRef.current && pttCapturedTextRef.current.trim()) {
              const toSend = pttCapturedTextRef.current.trim();
              pttCapturedTextRef.current = '';
              void submitUniversalUtterance(toSend);
            }
          }, 220);
        }
      }
    },
    [startUniversalRecognition, stopQueuedOutputAudio, stopUniversalRecognition, submitUniversalUtterance]
  );

  const setSpeechLang = useCallback(
    (lang: UniversalSpeechLang) => {
      speechLangRef.current = lang;
      setSpeechLangState(lang);
      if (
        callEngineRef.current === 'universal_voice' &&
        universalActiveRef.current &&
        micModeRef.current === 'handsfree' &&
        !isMutedRef.current
      ) {
        stopUniversalRecognition();
        recognitionRestartTimerRef.current = window.setTimeout(() => {
          startUniversalRecognition();
        }, 120);
      }
    },
    [startUniversalRecognition, stopUniversalRecognition]
  );

  const switchCallEngine = useCallback(
    (targetEngine: VoiceCallEngine) => {
      const empId = activeEmployeeIdRef.current;
      if (!empId) return;
      void startCall(empId, { engine: targetEngine });
    },
    [startCall]
  );

  // Desktop Spacebar Push-to-Talk shortcut when PTT mode is active on a live call
  useEffect(() => {
    if (status !== 'live' || micMode !== 'ptt') return;

    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target.isContentEditable
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isEditableTarget(e.target)) return;
      e.preventDefault();
      setPttPressed(true);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isEditableTarget(e.target)) return;
      e.preventDefault();
      setPttPressed(false);
    };

    const onBlur = () => setPttPressed(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [status, micMode, setPttPressed]);

  // Live call timer
  useEffect(() => {
    if (status !== 'live') return;
    const timer = window.setInterval(() => {
      setCallSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      teardownAll();
    };
  }, [teardownAll]);

  const latestTurn = transcript.length > 0 ? transcript[transcript.length - 1] : null;
  const liveSubtitle = interimText
    ? { role: 'user' as const, text: interimText }
    : latestTurn
      ? { role: latestTurn.role, text: latestTurn.text }
      : null;

  return {
    status,
    activeEmployeeId,
    callEngine,
    micMode,
    isPttPressed,
    speechLang,
    isMuted,
    isSpeakerOn,
    isAgentSpeaking,
    isProcessingTurn,
    interimText,
    liveSubtitle,
    inputLevel,
    outputLevel,
    callSeconds,
    transcript,
    dispatchNotice,
    error,
    engineNotice,
    hasSpeechRecognition: Boolean(getSpeechRecognitionCtor()),
    startCall,
    endCall,
    toggleMute,
    toggleSpeaker,
    setMicMode,
    setPttPressed,
    setSpeechLang,
    switchCallEngine,
    sendVoiceTextTurn,
    clearDispatchNotice: () => setDispatchNotice(null),
  };
}

export type LiveVoiceCallController = ReturnType<typeof useLiveVoiceCall>;
