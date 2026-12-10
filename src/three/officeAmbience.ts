/**
 * 100% procedural Web Audio API penthouse office ambience generator.
 * Zero external audio assets. Starts OFF by default and fades smoothly on toggle.
 */
export class OfficeAmbienceSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseSource: AudioBufferSourceNode | null = null;
  private keystrokeTimer: number | null = null;
  private enabled = false;
  private disposed = false;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    if (this.disposed) return;
    if (next === this.enabled) return;
    this.enabled = next;

    if (next) {
      this.startAudio();
    } else {
      this.fadeOutAndPause();
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx) return this.ctx;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    masterGain.connect(ctx.destination);

    // 1. Soft penthouse room-tone / gentle HVAC air bed (pink-filtered noise loop)
    const bufferSize = ctx.sampleRate * 4;
    const buffer = ctx.createBuffer(2, bufferSize, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const output = buffer.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        output[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
        b6 = white * 0.115926;
      }
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.setValueAtTime(240, ctx.currentTime);
    lowpass.Q.setValueAtTime(0.7, ctx.currentTime);

    const roomBedGain = ctx.createGain();
    roomBedGain.gain.setValueAtTime(0.52, ctx.currentTime);

    noise.connect(lowpass);
    lowpass.connect(roomBedGain);
    roomBedGain.connect(masterGain);
    noise.start();

    this.ctx = ctx;
    this.masterGain = masterGain;
    this.noiseSource = noise;
    return ctx;
  }

  private startAudio(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const now = ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(Math.max(this.masterGain.gain.value, 0.0001), now);
    this.masterGain.gain.linearRampToValueAtTime(0.22, now + 0.65);

    this.scheduleSoftOfficeTexture();
  }

  private scheduleSoftOfficeTexture(): void {
    if (this.keystrokeTimer !== null) {
      window.clearTimeout(this.keystrokeTimer);
      this.keystrokeTimer = null;
    }
    if (!this.enabled || this.disposed) return;

    const delayMs = 280 + Math.random() * 920;
    this.keystrokeTimer = window.setTimeout(() => {
      if (!this.enabled || this.disposed) return;
      this.triggerSubtleKeyTapBurst();
      this.scheduleSoftOfficeTexture();
    }, delayMs);
  }

  private triggerSubtleKeyTapBurst(): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') return;

    // Gentle distant soft mechanical tap cluster (1 to 4 soft ticks)
    const count = 1 + Math.floor(Math.random() * 4);
    const baseTime = ctx.currentTime + 0.02;

    for (let i = 0; i < count; i++) {
      const t = baseTime + i * (0.065 + Math.random() * 0.075);
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();

      osc.type = 'triangle';
      const freq = 520 + Math.random() * 680;
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(160, t + 0.024);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(950 + Math.random() * 700, t);
      filter.Q.setValueAtTime(2.2, t);

      const peak = 0.012 + Math.random() * 0.014;
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(peak, t + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);

      osc.connect(filter);
      filter.connect(env);
      env.connect(master);

      osc.start(t);
      osc.stop(t + 0.032);
    }
  }

  private fadeOutAndPause(): void {
    if (this.keystrokeTimer !== null) {
      window.clearTimeout(this.keystrokeTimer);
      this.keystrokeTimer = null;
    }
    if (!this.ctx || !this.masterGain) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(Math.max(this.masterGain.gain.value, 0.0001), now);
    this.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.4);

    window.setTimeout(() => {
      if (!this.enabled && !this.disposed && this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend();
      }
    }, 440);
  }

  public dispose(): void {
    this.disposed = true;
    this.enabled = false;
    if (this.keystrokeTimer !== null) {
      window.clearTimeout(this.keystrokeTimer);
      this.keystrokeTimer = null;
    }
    try {
      this.noiseSource?.stop();
    } catch {
      // ignore if already stopped
    }
    this.noiseSource?.disconnect();
    this.masterGain?.disconnect();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.masterGain = null;
    this.noiseSource = null;
  }
}
