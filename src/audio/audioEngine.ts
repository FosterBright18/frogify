/**
 * Hardware-clock-locked Web Audio API engine.
 * All gameplay timing strictly derives from AudioContext.currentTime.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private audioBuffer: AudioBuffer | null = null;
  private sourceNode: AudioBufferSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  private playing = false;
  private startCtxTime = 0;
  private pauseOffset = 0;
  private endedCb: (() => void) | null = null;
  private volume = 0.85;
  private hitSoundsEnabled = true;

  private readonly fftSize = 512;
  private freqData = new Uint8Array(256);
  private bassEnergy = 0;
  private midEnergy = 0;

  ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = this.fftSize;
      this.analyser.smoothingTimeConstant = 0.78;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.24;

      this.analyser.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.sfxGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get duration(): number {
    return this.audioBuffer ? this.audioBuffer.duration : 0;
  }

  get buffer(): AudioBuffer | null {
    return this.audioBuffer;
  }

  get contextTime(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  setVolume(val: number): void {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  setHitSoundsEnabled(enabled: boolean): void {
    this.hitSoundsEnabled = enabled;
  }

  async loadFromUrl(url: string): Promise<AudioBuffer> {
    const ctx = this.ensureContext();
    this.stop();
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch audio (${res.status})`);
    }
    const raw = await res.arrayBuffer();
    this.audioBuffer = await ctx.decodeAudioData(raw);
    this.pauseOffset = 0;
    return this.audioBuffer;
  }

  async loadFromFile(file: File): Promise<AudioBuffer> {
    const ctx = this.ensureContext();
    this.stop();
    const raw = await file.arrayBuffer();
    this.audioBuffer = await ctx.decodeAudioData(raw);
    this.pauseOffset = 0;
    return this.audioBuffer;
  }

  play(onEnded?: () => void): void {
    if (!this.audioBuffer || this.playing) return;
    const ctx = this.ensureContext();
    this.endedCb = onEnded ?? null;

    const src = ctx.createBufferSource();
    src.buffer = this.audioBuffer;
    src.connect(this.analyser!);

    this.startCtxTime = ctx.currentTime - this.pauseOffset;
    src.start(0, Math.max(0, this.pauseOffset));
    this.sourceNode = src;
    this.playing = true;

    src.onended = () => {
      if (this.sourceNode !== src) return;
      const reachedEnd = this.getSongTime() >= this.audioBuffer!.duration - 0.12;
      this.playing = false;
      this.sourceNode = null;
      if (reachedEnd) {
        this.pauseOffset = this.audioBuffer!.duration;
        this.endedCb?.();
      }
    };
  }

  pause(): void {
    if (!this.playing || !this.sourceNode || !this.ctx) return;
    this.pauseOffset = Math.max(
      0,
      Math.min(this.duration, this.ctx.currentTime - this.startCtxTime)
    );
    const old = this.sourceNode;
    this.sourceNode = null;
    old.onended = null;
    try {
      old.stop();
    } catch {
      // Ignore already stopped source
    }
    old.disconnect();
    this.playing = false;
  }

  stop(): void {
    this.pause();
    this.pauseOffset = 0;
    this.bassEnergy = 0;
    this.midEnergy = 0;
  }

  seek(timeSec: number): void {
    const clamped = Math.max(0, Math.min(this.duration, timeSec));
    const wasPlaying = this.playing;
    if (wasPlaying) {
      this.pause();
    }
    this.pauseOffset = clamped;
    if (wasPlaying) {
      this.play(this.endedCb ?? undefined);
    }
  }

  getSongTime(): number {
    if (!this.audioBuffer) return 0;
    if (this.playing && this.ctx) {
      return Math.max(0, Math.min(this.audioBuffer.duration, this.ctx.currentTime - this.startCtxTime));
    }
    return this.pauseOffset;
  }

  sampleEnergies(): { bass: number; mid: number; freq: Uint8Array } {
    if (this.analyser && this.playing) {
      this.analyser.getByteFrequencyData(this.freqData);
      let bSum = 0;
      for (let i = 1; i <= 8; i++) bSum += this.freqData[i];
      let mSum = 0;
      for (let i = 9; i <= 40; i++) mSum += this.freqData[i];
      const targetBass = bSum / (8 * 255);
      const targetMid = mSum / (32 * 255);
      this.bassEnergy += (targetBass - this.bassEnergy) * 0.35;
      this.midEnergy += (targetMid - this.midEnergy) * 0.28;
    } else {
      this.bassEnergy *= 0.88;
      this.midEnergy *= 0.88;
      this.freqData.fill(0);
    }
    return { bass: this.bassEnergy, mid: this.midEnergy, freq: this.freqData };
  }

  /**
   * Plays a crisp, subtle organic water-plop sound on successful lilypad landing.
   */
  playWaterPlop(quality: 'perfect' | 'great' | 'good', lane: number): void {
    if (!this.hitSoundsEnabled || !this.ctx || !this.sfxGain) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const lanePitch = [195, 240, 292, 352][lane % 4];
    const mul = quality === 'perfect' ? 1.06 : quality === 'great' ? 1.0 : 0.92;

    osc.type = 'sine';
    osc.frequency.setValueAtTime(lanePitch * mul * 0.72, now);
    osc.frequency.exponentialRampToValueAtTime(lanePitch * mul * 1.9, now + 0.045);

    const amp = quality === 'perfect' ? 0.52 : quality === 'great' ? 0.42 : 0.28;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(amp, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }
}
