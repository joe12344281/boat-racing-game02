export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private waterGain: GainNode | null = null;
  private waterFilter: BiquadFilterNode | null = null;
  private muted = false;
  private initialized = false;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.28;
      this.masterGain.connect(this.ctx.destination);

      // Engine twin-oscillator rumble
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0.0;
      const engineFilter = this.ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 420;
      this.engineGain.connect(engineFilter);
      engineFilter.connect(this.masterGain);

      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc.frequency.value = 58;
      this.engineOsc.connect(this.engineGain);
      this.engineOsc.start();

      this.engineSubOsc = this.ctx.createOscillator();
      this.engineSubOsc.type = 'triangle';
      this.engineSubOsc.frequency.value = 29;
      this.engineSubOsc.connect(this.engineGain);
      this.engineSubOsc.start();

      // Filtered noise for water rush & spray
      const bufferSize = this.ctx.sampleRate * 2;
      const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      noise.loop = true;

      this.waterFilter = this.ctx.createBiquadFilter();
      this.waterFilter.type = 'bandpass';
      this.waterFilter.frequency.value = 650;
      this.waterFilter.Q.value = 0.7;

      this.waterGain = this.ctx.createGain();
      this.waterGain.gain.value = 0.0;

      noise.connect(this.waterFilter);
      this.waterFilter.connect(this.waterGain);
      this.waterGain.connect(this.masterGain);
      noise.start();

      this.initialized = true;
    } catch {
      // Audio unavailable (e.g., headless browser); fail silently
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.28, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  public updateEngine(speedRatio: number, throttle: number, boosting: boolean, active: boolean): void {
    if (!this.initialized || !this.ctx || !this.engineOsc || !this.engineSubOsc || !this.engineGain || !this.waterGain || !this.waterFilter) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!active) {
      this.engineGain.gain.setTargetAtTime(0.03, now, 0.1);
      this.engineOsc.frequency.setTargetAtTime(48, now, 0.1);
      this.engineSubOsc.frequency.setTargetAtTime(24, now, 0.1);
      this.waterGain.gain.setTargetAtTime(0.01, now, 0.1);
      return;
    }

    const rpm = Math.max(0, speedRatio * 0.75 + Math.abs(throttle) * 0.35 + (boosting ? 0.35 : 0));
    const baseFreq = 52 + rpm * 125;
    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.06);
    this.engineSubOsc.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.06);
    this.engineGain.gain.setTargetAtTime(0.08 + Math.min(rpm, 1.3) * 0.14, now, 0.06);

    const waterVol = Math.min(speedRatio * 0.22 + (boosting ? 0.08 : 0), 0.32);
    this.waterGain.gain.setTargetAtTime(waterVol, now, 0.08);
    this.waterFilter.frequency.setTargetAtTime(420 + speedRatio * 1400, now, 0.08);
  }

  public stopEngine(): void {
    if (!this.initialized || !this.ctx || !this.engineGain || !this.waterGain) {
      return;
    }
    const now = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, now, 0.05);
    this.waterGain.gain.setTargetAtTime(0, now, 0.05);
  }

  public playBeep(high = false): void {
    this.playTone(high ? 880 : 520, high ? 0.24 : 0.14, 'sine', 0.22);
  }

  public playCheckpoint(): void {
    this.playTone(660, 0.11, 'triangle', 0.18);
    setTimeout(() => this.playTone(990, 0.16, 'triangle', 0.18), 75);
  }

  public playFinish(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      setTimeout(() => this.playTone(freq, 0.26, 'triangle', 0.22), idx * 110);
    });
  }

  private playTone(freq: number, duration: number, type: OscillatorType, volume: number): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    try {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(volume, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start();
      osc.stop(this.ctx.currentTime + duration);
    } catch {
      // Ignore audio errors
    }
  }
}
