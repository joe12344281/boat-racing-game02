export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;

  // Multi-layer procedural engine voice
  private engineFilter: BiquadFilterNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineHarmonicOsc: OscillatorNode | null = null;
  private boostOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineSubGain: GainNode | null = null;
  private engineHarmonicGain: GainNode | null = null;
  private boostGain: GainNode | null = null;

  // Filtered noise for water rush & spray
  private waterGain: GainNode | null = null;
  private waterFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Cooldowns & lifecycle state
  private lastImpactMs = 0;
  private lastEmptyBoostMs = 0;
  private lastSplashdownMs = 0;
  private muted = false;
  private suspended = false;
  private initialized = false;

  private readonly masterVolume = 0.28;

  public unlock(): void {
    if (this.initialized) {
      if (!this.suspended && this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();

      // Master gain routed through a dynamics compressor to prevent clipping when cues stack
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted || this.suspended ? 0 : this.masterVolume;

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.14;

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);

      // Dynamic engine lowpass filter (modulated smoothly with RPM, boost, and airborne state)
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 280;
      this.engineFilter.Q.value = 1.2;
      this.engineFilter.connect(this.masterGain);

      // Layer 1: Primary outboard sawtooth roar
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0.0;
      this.engineGain.connect(this.engineFilter);

      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc.frequency.value = 58;
      this.engineOsc.connect(this.engineGain);
      this.engineOsc.start();

      // Layer 2: Deep sub-harmonic hull rumble
      this.engineSubGain = this.ctx.createGain();
      this.engineSubGain.gain.value = 0.0;
      this.engineSubGain.connect(this.engineFilter);

      this.engineSubOsc = this.ctx.createOscillator();
      this.engineSubOsc.type = 'triangle';
      this.engineSubOsc.frequency.value = 29;
      this.engineSubOsc.connect(this.engineSubGain);
      this.engineSubOsc.start();

      // Layer 3: Upper harmonic overtone for high-RPM & nitro growl
      this.engineHarmonicGain = this.ctx.createGain();
      this.engineHarmonicGain.gain.value = 0.0;
      this.engineHarmonicGain.connect(this.engineFilter);

      this.engineHarmonicOsc = this.ctx.createOscillator();
      this.engineHarmonicOsc.type = 'sawtooth';
      this.engineHarmonicOsc.frequency.value = 116;
      this.engineHarmonicOsc.detune.value = 6;
      this.engineHarmonicOsc.connect(this.engineHarmonicGain);
      this.engineHarmonicOsc.start();

      // Layer 4: Nitro turbine whine
      this.boostGain = this.ctx.createGain();
      this.boostGain.gain.value = 0.0;
      this.boostGain.connect(this.masterGain);

      this.boostOsc = this.ctx.createOscillator();
      this.boostOsc.type = 'triangle';
      this.boostOsc.frequency.value = 320;
      this.boostOsc.connect(this.boostGain);
      this.boostOsc.start();

      // Filtered noise for water rush & spray
      const bufferSize = this.ctx.sampleRate * 2;
      const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = noiseBuffer;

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

      if (this.suspended && this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    } catch {
      // Audio unavailable (e.g., headless browser); fail silently
    }
  }

  public suspend(): void {
    this.suspended = true;
    if (!this.initialized || !this.ctx) return;

    const now = this.ctx.currentTime;
    this.silenceContinuousLayers(now, 0.015);
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(0, now, 0.015);
    }
    if (this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  public resume(): void {
    this.suspended = false;
    if (!this.initialized || !this.ctx) return;

    const now = this.ctx.currentTime;
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, now, 0.03);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      const target = this.muted || this.suspended ? 0 : this.masterVolume;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  public updateEngine(
    speedRatio: number,
    throttle: number,
    boosting: boolean,
    active: boolean,
    isAirborne = false
  ): void {
    if (
      !this.initialized ||
      !this.ctx ||
      !this.engineFilter ||
      !this.engineOsc ||
      !this.engineSubOsc ||
      !this.engineHarmonicOsc ||
      !this.boostOsc ||
      !this.engineGain ||
      !this.engineSubGain ||
      !this.engineHarmonicGain ||
      !this.boostGain ||
      !this.waterGain ||
      !this.waterFilter
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (!active || this.suspended) {
      this.silenceContinuousLayers(now, 0.04);
      this.engineFilter.frequency.setTargetAtTime(240, now, 0.08);
      this.engineFilter.Q.setTargetAtTime(1.0, now, 0.08);
      return;
    }

    const clampedSpeed = Math.max(0, speedRatio);
    const rpm = Math.max(0, clampedSpeed * 0.78 + Math.abs(throttle) * 0.32 + (boosting ? 0.38 : 0));

    // Unloaded propellers spin up when airborne (cavitation pitch surge)
    const cavitation = isAirborne ? 1.26 : 1.0;
    const baseFreq = (52 + rpm * 128) * cavitation;
    const pitchTc = isAirborne ? 0.045 : 0.06;

    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, pitchTc);
    this.engineSubOsc.frequency.setTargetAtTime(baseFreq * 0.5, now, pitchTc);
    this.engineHarmonicOsc.frequency.setTargetAtTime(baseFreq * 2.0, now, pitchTc);
    this.boostOsc.frequency.setTargetAtTime((300 + rpm * 360) * cavitation, now, 0.05);

    // Dynamically open lowpass filter cutoff with RPM, boost, and airborne cavitation
    const filterCutoff = Math.min(
      3400,
      280 + rpm * 1550 + (boosting ? 950 : 0) + (isAirborne ? 320 : 0)
    );
    const filterQ = 1.2 + (boosting ? 1.0 : 0) + (isAirborne ? 0.45 : 0);
    this.engineFilter.frequency.setTargetAtTime(filterCutoff, now, 0.055);
    this.engineFilter.Q.setTargetAtTime(filterQ, now, 0.06);

    // Multi-layer gain staging
    this.engineGain.gain.setTargetAtTime(0.075 + Math.min(rpm, 1.4) * 0.13, now, 0.06);
    this.engineSubGain.gain.setTargetAtTime(0.06 + Math.min(rpm, 1.2) * 0.085, now, 0.06);
    const harmonicVol =
      Math.max(0, (rpm - 0.18) * 0.085) + (boosting ? 0.055 : 0) + (isAirborne ? 0.03 : 0);
    this.engineHarmonicGain.gain.setTargetAtTime(Math.min(harmonicVol, 0.2), now, 0.055);
    this.boostGain.gain.setTargetAtTime(boosting ? 0.065 : 0.0, now, 0.05);

    // Water rush attenuates sharply while airborne and swells back on water contact
    const surfaceWaterVol = Math.min(clampedSpeed * 0.22 + (boosting ? 0.08 : 0), 0.32);
    const waterVol = isAirborne ? surfaceWaterVol * 0.1 : surfaceWaterVol;
    const waterCutoff = isAirborne
      ? 300 + clampedSpeed * 420
      : 420 + clampedSpeed * 1450 + (boosting ? 350 : 0);
    this.waterGain.gain.setTargetAtTime(waterVol, now, isAirborne ? 0.04 : 0.07);
    this.waterFilter.frequency.setTargetAtTime(waterCutoff, now, 0.07);
  }

  public playBeep(high = false): void {
    this.playTone(high ? 880 : 520, high ? 0.24 : 0.14, 'sine', 0.22);
  }

  public playCheckpoint(): void {
    this.playTone(660, 0.11, 'triangle', 0.18, 0);
    this.playTone(990, 0.16, 'triangle', 0.18, 0.075);
  }

  public playLapComplete(): void {
    this.playTone(587.33, 0.12, 'triangle', 0.2, 0);
    this.playTone(739.99, 0.13, 'triangle', 0.2, 0.085);
    this.playTone(880.0, 0.22, 'triangle', 0.22, 0.17);
  }

  public playFinalLap(): void {
    this.playTone(659.25, 0.11, 'sawtooth', 0.14, 0);
    this.playTone(880.0, 0.11, 'triangle', 0.2, 0.075);
    this.playTone(987.77, 0.12, 'triangle', 0.22, 0.15);
    this.playTone(1318.51, 0.28, 'triangle', 0.24, 0.23);
    this.playTone(659.25, 0.28, 'sine', 0.14, 0.23);
  }

  public playFinish(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this.playTone(freq, 0.26, 'triangle', 0.22, idx * 0.11);
    });
  }

  public playCarveReward(): void {
    this.playTone(440, 0.11, 'sine', 0.16, 0, 587.33);
    this.playTone(659.25, 0.14, 'triangle', 0.18, 0.065);
    this.playTone(987.77, 0.18, 'sine', 0.15, 0.125);
  }

  public playCleanGateBonus(): void {
    this.playTone(880.0, 0.1, 'sine', 0.15, 0.04);
    this.playTone(1174.66, 0.12, 'triangle', 0.16, 0.1);
    this.playTone(1318.51, 0.17, 'sine', 0.16, 0.16);
  }

  public playEmptyBoost(): void {
    if (!this.canPlayOneShot()) return;
    const nowMs = performance.now();
    if (nowMs - this.lastEmptyBoostMs < 420) return;
    this.lastEmptyBoostMs = nowMs;

    this.playTone(210, 0.065, 'square', 0.09, 0, 145);
    this.playTone(160, 0.08, 'square', 0.08, 0.075, 110);
  }

  public playSplashdown(airTime = 0.25, withReward = false): void {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastSplashdownMs < 120) return;
    this.lastSplashdownMs = nowMs;

    const intensity = Math.max(0.25, Math.min(1.0, airTime / 0.55));
    const now = this.ctx.currentTime;

    try {
      // 1. Hull water-slap low-end thump with click-free attack
      const osc = this.ctx.createOscillator();
      const thudGain = this.ctx.createGain();
      const thudDur = 0.14 + intensity * 0.12;

      osc.type = 'sine';
      osc.frequency.setValueAtTime(145 + intensity * 30, now);
      osc.frequency.exponentialRampToValueAtTime(40, now + thudDur);

      const peakThud = 0.12 + intensity * 0.18;
      thudGain.gain.setValueAtTime(0.0001, now);
      thudGain.gain.linearRampToValueAtTime(peakThud, now + 0.006);
      thudGain.gain.exponentialRampToValueAtTime(0.0001, now + thudDur);

      osc.connect(thudGain);
      thudGain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + thudDur + 0.01);

      // 2. Crisp spray burst using the pre-generated noise buffer
      if (this.noiseBuffer) {
        const splashSrc = this.ctx.createBufferSource();
        splashSrc.buffer = this.noiseBuffer;

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1100 + intensity * 900, now);
        filter.frequency.exponentialRampToValueAtTime(420, now + 0.22 + intensity * 0.14);
        filter.Q.value = 0.75;

        const splashGain = this.ctx.createGain();
        const splashDur = 0.2 + intensity * 0.16;
        const peakSplash = 0.09 + intensity * 0.14;
        splashGain.gain.setValueAtTime(0.0001, now);
        splashGain.gain.linearRampToValueAtTime(peakSplash, now + 0.008);
        splashGain.gain.exponentialRampToValueAtTime(0.0001, now + splashDur);

        splashSrc.connect(filter);
        filter.connect(splashGain);
        splashGain.connect(this.masterGain);
        splashSrc.start(now, Math.random() * 0.8, splashDur);
      }

      // 3. Optional bright wave-jump nitro reward chime
      if (withReward) {
        this.playTone(587.33, 0.11, 'triangle', 0.16, 0.06);
        this.playTone(880.0, 0.16, 'sine', 0.17, 0.13);
      }
    } catch {
      // Ignore audio errors
    }
  }

  public resetCooldowns(): void {
    this.lastImpactMs = 0;
    this.lastEmptyBoostMs = 0;
    this.lastSplashdownMs = 0;
  }

  public playImpact(intensity: number, kind: 'boat' | 'buoy' | 'pillar' | 'island'): void {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastImpactMs < 140) return;
    this.lastImpactMs = nowMs;

    const clamped = Math.max(0.15, Math.min(1.0, intensity));
    const now = this.ctx.currentTime;

    try {
      // 1. Hull thud / buoy knock / island crunch oscillator with click-free attack
      const osc = this.ctx.createOscillator();
      const thudGain = this.ctx.createGain();
      const startFreq =
        kind === 'buoy' ? 195 : kind === 'pillar' ? 160 : kind === 'boat' ? 135 : 112;
      const endFreq = kind === 'buoy' ? 75 : 38;
      const thudDur = 0.12 + clamped * 0.12;

      osc.type = kind === 'buoy' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + thudDur);

      const peakThud = 0.1 + clamped * 0.22;
      thudGain.gain.setValueAtTime(0.0001, now);
      thudGain.gain.linearRampToValueAtTime(peakThud, now + 0.005);
      thudGain.gain.exponentialRampToValueAtTime(0.0001, now + thudDur);

      osc.connect(thudGain);
      thudGain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + thudDur + 0.01);

      // 2. Short filtered water splash / rock scrape burst using the pre-generated noise buffer
      if (this.noiseBuffer) {
        const splashSrc = this.ctx.createBufferSource();
        splashSrc.buffer = this.noiseBuffer;

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(
          (kind === 'island' ? 560 : 750) + clamped * 900,
          now
        );
        filter.Q.value = kind === 'island' ? 1.15 : 0.9;

        const splashGain = this.ctx.createGain();
        const splashDur = 0.16 + clamped * 0.14;
        const peakSplash = 0.06 + clamped * 0.14;
        splashGain.gain.setValueAtTime(0.0001, now);
        splashGain.gain.linearRampToValueAtTime(peakSplash, now + 0.006);
        splashGain.gain.exponentialRampToValueAtTime(0.0001, now + splashDur);

        splashSrc.connect(filter);
        filter.connect(splashGain);
        splashGain.connect(this.masterGain);
        splashSrc.start(now, Math.random() * 0.8, splashDur);
      }
    } catch {
      // Ignore audio errors
    }
  }

  private canPlayOneShot(): boolean {
    return this.initialized && !!this.ctx && !!this.masterGain && !this.muted && !this.suspended;
  }

  private silenceContinuousLayers(now: number, timeConstant: number): void {
    this.engineGain?.gain.setTargetAtTime(0, now, timeConstant);
    this.engineSubGain?.gain.setTargetAtTime(0, now, timeConstant);
    this.engineHarmonicGain?.gain.setTargetAtTime(0, now, timeConstant);
    this.boostGain?.gain.setTargetAtTime(0, now, timeConstant);
    this.waterGain?.gain.setTargetAtTime(0, now, timeConstant);
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    startOffset = 0,
    endFreq?: number
  ): void {
    if (!this.canPlayOneShot() || !this.ctx || !this.masterGain) return;
    try {
      const startTime = this.ctx.currentTime + Math.max(0, startOffset);
      const attack = Math.min(0.008, duration * 0.25);
      const endTime = startTime + duration;

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), endTime);
      }

      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(Math.max(0.0002, volume), startTime + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, endTime);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(startTime);
      osc.stop(endTime + 0.01);
    } catch {
      // Ignore audio errors
    }
  }
}
