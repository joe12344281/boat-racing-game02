export interface Vector3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface SpatialRivalInput {
  readonly position: Vector3Like;
  readonly velocity: Vector3Like;
  readonly speed: number;
}

interface OutboardVoice {
  osc: OscillatorNode;
  subOsc: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  panner: StereoPannerNode | null;
  basePan: number;
  pitchScale: number;
}

interface RivalVoice {
  osc: OscillatorNode;
  subOsc: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  panner: PannerNode;
  pitchScale: number;
}

const RIVAL_VOICE_COUNT = 2;
const RIVAL_PITCH_SCALES = [0.96, 1.07] as const;
const RIVAL_REF_DISTANCE = 12;
const RIVAL_MAX_DISTANCE = 260;
const RIVAL_ROLLOFF_FACTOR = 1.15;
const DOPPLER_SPEED_OF_SOUND = 300;
const DOPPLER_MAX_CLOSING_SPEED = 95;
const DOPPLER_MIN_RATIO = 0.78;
const DOPPLER_MAX_RATIO = 1.28;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isFiniteVec3(v: Vector3Like): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private outputBus: AudioNode | null = null;

  private portOutboard: OutboardVoice | null = null;
  private stbdOutboard: OutboardVoice | null = null;
  private rivalVoices: RivalVoice[] = [];

  private waterGain: GainNode | null = null;
  private waterFilter: BiquadFilterNode | null = null;
  private waterPanner: StereoPannerNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private lastImpactMs = 0;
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
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.28;
      this.masterGain.connect(this.ctx.destination);

      // Gentle master dynamics compressor to prevent clipping during close passes & boost
      if (typeof this.ctx.createDynamicsCompressor === 'function') {
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -14;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 4;
        this.compressor.attack.value = 0.005;
        this.compressor.release.value = 0.12;
        this.compressor.connect(this.masterGain);
        this.outputBus = this.compressor;
      } else {
        this.outputBus = this.masterGain;
      }

      // Twin outboard player engine voices (port at ex = -0.52, starboard at ex = +0.52)
      this.portOutboard = this.createOutboardVoice(-0.38, 0.994);
      this.stbdOutboard = this.createOutboardVoice(0.38, 1.006);

      // Decorrelated 2-channel stereo white noise for water rush, spray & gate whoosh
      const bufferSize = this.ctx.sampleRate * 2;
      const noiseBuffer = this.ctx.createBuffer(2, bufferSize, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const data = noiseBuffer.getChannelData(ch);
        for (let i = 0; i < bufferSize; i++) {
          data[i] = Math.random() * 2 - 1;
        }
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

      this.waterPanner = this.createStereoPannerSafe(0);

      noise.connect(this.waterFilter);
      if (this.waterPanner) {
        this.waterFilter.connect(this.waterPanner);
        this.waterPanner.connect(this.waterGain);
      } else {
        this.waterFilter.connect(this.waterGain);
      }
      this.waterGain.connect(this.outputBus);
      noise.start();

      // Pre-allocate pooled 3D HRTF rival engine voices
      this.createRivalVoicePool();

      this.initialized = true;
    } catch {
      // Audio unavailable (e.g., headless browser); fail silently
    }
  }

  private createStereoPannerSafe(initialPan: number): StereoPannerNode | null {
    if (!this.ctx || typeof this.ctx.createStereoPanner !== 'function') {
      return null;
    }
    try {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = clamp(initialPan, -1, 1);
      return panner;
    } catch {
      return null;
    }
  }

  private createOutboardVoice(basePan: number, pitchScale: number): OutboardVoice {
    const ctx = this.ctx!;
    const out = this.outputBus!;

    const gain = ctx.createGain();
    gain.gain.value = 0.0;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;

    const panner = this.createStereoPannerSafe(basePan);

    gain.connect(filter);
    if (panner) {
      filter.connect(panner);
      panner.connect(out);
    } else {
      filter.connect(out);
    }

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 58 * pitchScale;
    osc.connect(gain);
    osc.start();

    const subOsc = ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.value = 29 * pitchScale;
    subOsc.connect(gain);
    subOsc.start();

    return { osc, subOsc, filter, gain, panner, basePan, pitchScale };
  }

  private createRivalVoicePool(): void {
    if (!this.ctx || !this.outputBus || typeof this.ctx.createPanner !== 'function') {
      return;
    }

    this.rivalVoices = [];
    for (let i = 0; i < RIVAL_VOICE_COUNT; i++) {
      try {
        const panner = this.ctx.createPanner();
        panner.panningModel = 'HRTF';
        panner.distanceModel = 'inverse';
        panner.refDistance = RIVAL_REF_DISTANCE;
        panner.maxDistance = RIVAL_MAX_DISTANCE;
        panner.rolloffFactor = RIVAL_ROLLOFF_FACTOR;
        panner.coneInnerAngle = 360;
        panner.coneOuterAngle = 360;
        panner.coneOuterGain = 1;

        const gain = this.ctx.createGain();
        gain.gain.value = 0.0;

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 520;

        const pitchScale = RIVAL_PITCH_SCALES[i % RIVAL_PITCH_SCALES.length];

        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = 56 * pitchScale;

        const subOsc = this.ctx.createOscillator();
        subOsc.type = 'triangle';
        subOsc.frequency.value = 28 * pitchScale;

        osc.connect(filter);
        subOsc.connect(filter);
        filter.connect(gain);
        gain.connect(panner);
        panner.connect(this.outputBus);

        osc.start();
        subOsc.start();

        this.rivalVoices.push({ osc, subOsc, filter, gain, panner, pitchScale });
      } catch {
        // PannerNode / HRTF unsupported in this environment; skip remaining rival voices
        break;
      }
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.28, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  public updateListener(position: Vector3Like, forward: Vector3Like, up: Vector3Like): void {
    if (!this.initialized || !this.ctx || !this.ctx.listener) return;
    if (!isFiniteVec3(position) || !isFiniteVec3(forward) || !isFiniteVec3(up)) return;

    const listener = this.ctx.listener;
    const now = this.ctx.currentTime;

    try {
      if ('positionX' in listener && listener.positionX && listener.positionY && listener.positionZ) {
        listener.positionX.setTargetAtTime(position.x, now, 0.02);
        listener.positionY.setTargetAtTime(position.y, now, 0.02);
        listener.positionZ.setTargetAtTime(position.z, now, 0.02);
      } else if (typeof listener.setPosition === 'function') {
        listener.setPosition(position.x, position.y, position.z);
      }

      if (
        'forwardX' in listener &&
        listener.forwardX &&
        listener.forwardY &&
        listener.forwardZ &&
        listener.upX &&
        listener.upY &&
        listener.upZ
      ) {
        listener.forwardX.setTargetAtTime(forward.x, now, 0.02);
        listener.forwardY.setTargetAtTime(forward.y, now, 0.02);
        listener.forwardZ.setTargetAtTime(forward.z, now, 0.02);
        listener.upX.setTargetAtTime(up.x, now, 0.02);
        listener.upY.setTargetAtTime(up.y, now, 0.02);
        listener.upZ.setTargetAtTime(up.z, now, 0.02);
      } else if (typeof listener.setOrientation === 'function') {
        listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
      }
    } catch {
      // Ignore browser-specific AudioListener errors
    }
  }

  public updateEngine(
    speedRatio: number,
    throttle: number,
    boosting: boolean,
    active: boolean,
    turnRate = 0,
    roll = 0,
    isAirborne = false,
    cameraDistance = 15.5
  ): void {
    if (
      !this.initialized ||
      !this.ctx ||
      !this.portOutboard ||
      !this.stbdOutboard ||
      !this.waterGain ||
      !this.waterFilter
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const safeSpeed = Number.isFinite(speedRatio) ? Math.max(0, speedRatio) : 0;
    const safeThrottle = Number.isFinite(throttle) ? throttle : 0;
    const safeTurnRate = Number.isFinite(turnRate) ? turnRate : 0;
    const safeRoll = Number.isFinite(roll) ? roll : 0;
    const safeCamDist = Number.isFinite(cameraDistance) ? Math.max(7.5, cameraDistance) : 15.5;
    const camProx = clamp(15.5 / safeCamDist, 0.52, 1.18);

    if (!active) {
      this.setOutboardTargets(this.portOutboard, 48, 420, 0.015 * camProx, this.portOutboard.basePan, now, 0.1);
      this.setOutboardTargets(this.stbdOutboard, 48, 420, 0.015 * camProx, this.stbdOutboard.basePan, now, 0.1);
      this.waterGain.gain.setTargetAtTime(0.01 * camProx, now, 0.1);
      this.waterFilter.frequency.setTargetAtTime(420, now, 0.1);
      if (this.waterPanner) {
        this.waterPanner.pan.setTargetAtTime(0, now, 0.1);
      }
      return;
    }

    const rpm = Math.max(0, safeSpeed * 0.75 + Math.abs(safeThrottle) * 0.35 + (boosting ? 0.35 : 0));
    const baseFreq = 52 + rpm * 125;
    const filterFreq = 390 + Math.min(rpm, 1.4) * 260 + (boosting ? 140 : 0);
    // Split engine power evenly across port & starboard outboards with camera proximity scaling
    const baseOutboardGain = (0.045 + Math.min(rpm, 1.3) * 0.075) * camProx;

    // Slight stereo load shift when carving hard
    const steerShift = clamp(safeTurnRate * 0.05 + safeRoll * 0.16, -0.16, 0.16);
    const portGain = baseOutboardGain * (1 - steerShift * 0.35);
    const stbdGain = baseOutboardGain * (1 + steerShift * 0.35);
    const portPan = clamp(this.portOutboard.basePan + steerShift * 0.35, -0.6, -0.16);
    const stbdPan = clamp(this.stbdOutboard.basePan + steerShift * 0.35, 0.16, 0.6);

    this.setOutboardTargets(this.portOutboard, baseFreq, filterFreq, portGain, portPan, now, 0.06);
    this.setOutboardTargets(this.stbdOutboard, baseFreq, filterFreq, stbdGain, stbdPan, now, 0.06);

    // 2-channel stereo water spray modulated by speed, carve roll/turnRate, and airborne state
    if (isAirborne) {
      this.waterGain.gain.setTargetAtTime(0.01, now, 0.06);
      this.waterFilter.frequency.setTargetAtTime(320, now, 0.08);
      if (this.waterPanner) {
        this.waterPanner.pan.setTargetAtTime(0, now, 0.08);
      }
    } else {
      const carveIntensity = Math.min(1, Math.abs(safeTurnRate) * 0.45 + Math.abs(safeRoll) * 1.4);
      const waterVol = Math.min(
        (safeSpeed * 0.2 + carveIntensity * safeSpeed * 0.09 + (boosting ? 0.07 : 0)) * camProx,
        0.34
      );
      const waterFreq = 420 + safeSpeed * 1250 + carveIntensity * safeSpeed * 680;
      const waterPan = clamp(
        (safeTurnRate * 0.24 + safeRoll * 0.85) * Math.min(1, safeSpeed + 0.25),
        -0.82,
        0.82
      );

      this.waterGain.gain.setTargetAtTime(waterVol, now, 0.07);
      this.waterFilter.frequency.setTargetAtTime(waterFreq, now, 0.07);
      if (this.waterPanner) {
        this.waterPanner.pan.setTargetAtTime(waterPan, now, 0.07);
      }
    }
  }

  private setOutboardTargets(
    voice: OutboardVoice,
    baseFreq: number,
    filterFreq: number,
    gain: number,
    pan: number,
    now: number,
    timeConstant: number
  ): void {
    const freq = baseFreq * voice.pitchScale;
    voice.osc.frequency.setTargetAtTime(freq, now, timeConstant);
    voice.subOsc.frequency.setTargetAtTime(freq * 0.5, now, timeConstant);
    voice.filter.frequency.setTargetAtTime(filterFreq, now, timeConstant);
    voice.gain.gain.setTargetAtTime(gain, now, timeConstant);
    if (voice.panner) {
      voice.panner.pan.setTargetAtTime(pan, now, timeConstant);
    }
  }

  public updateRivals(
    rivals: readonly SpatialRivalInput[],
    listenerPos: Vector3Like,
    listenerVel: Vector3Like,
    active: boolean
  ): void {
    if (!this.initialized || !this.ctx || this.rivalVoices.length === 0) return;

    const now = this.ctx.currentTime;
    const listenerValid = isFiniteVec3(listenerPos);
    const listenerVelValid = isFiniteVec3(listenerVel);

    for (let i = 0; i < this.rivalVoices.length; i++) {
      const voice = this.rivalVoices[i];
      const rival = rivals[i];

      if (!active || !rival || !listenerValid || !isFiniteVec3(rival.position)) {
        voice.gain.gain.setTargetAtTime(0, now, 0.08);
        continue;
      }

      const px = rival.position.x;
      const py = rival.position.y;
      const pz = rival.position.z;
      this.setPannerPosition(voice.panner, px, py, pz, now);

      const dx = px - listenerPos.x;
      const dy = py - listenerPos.y;
      const dz = pz - listenerPos.z;
      const dist = Math.hypot(dx, dy, dz);

      let closingVelocity = 0;
      if (dist > 0.001 && isFiniteVec3(rival.velocity)) {
        const invDist = 1 / dist;
        const ux = dx * invDist;
        const uy = dy * invDist;
        const uz = dz * invDist;
        const lvx = listenerVelValid ? listenerVel.x : 0;
        const lvy = listenerVelValid ? listenerVel.y : 0;
        const lvz = listenerVelValid ? listenerVel.z : 0;
        const rvx = rival.velocity.x - lvx;
        const rvy = rival.velocity.y - lvy;
        const rvz = rival.velocity.z - lvz;
        closingVelocity = clamp(-(rvx * ux + rvy * uy + rvz * uz), -DOPPLER_MAX_CLOSING_SPEED, DOPPLER_MAX_CLOSING_SPEED);
      }

      const dopplerRatio = clamp(
        DOPPLER_SPEED_OF_SOUND / (DOPPLER_SPEED_OF_SOUND - closingVelocity),
        DOPPLER_MIN_RATIO,
        DOPPLER_MAX_RATIO
      );

      const speedRatio = clamp((Number.isFinite(rival.speed) ? rival.speed : 0) / 48, 0, 1.4);
      const baseFreq = (50 + speedRatio * 108) * voice.pitchScale * dopplerRatio;

      const distFade =
        dist >= RIVAL_MAX_DISTANCE
          ? 0
          : dist > RIVAL_MAX_DISTANCE - 60
            ? (RIVAL_MAX_DISTANCE - dist) / 60
            : 1;
      const targetGain = (0.04 + Math.min(speedRatio, 1.3) * 0.22) * distFade;

      voice.osc.frequency.setTargetAtTime(baseFreq, now, 0.05);
      voice.subOsc.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.05);
      voice.filter.frequency.setTargetAtTime(360 + speedRatio * 520, now, 0.06);
      voice.gain.gain.setTargetAtTime(targetGain, now, 0.06);
    }
  }

  public silenceRivals(): void {
    if (!this.initialized || !this.ctx || this.rivalVoices.length === 0) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < this.rivalVoices.length; i++) {
      this.rivalVoices[i].gain.gain.setTargetAtTime(0, now, 0.06);
    }
  }

  private setPannerPosition(panner: PannerNode, x: number, y: number, z: number, now: number): void {
    try {
      if ('positionX' in panner && panner.positionX && panner.positionY && panner.positionZ) {
        panner.positionX.setTargetAtTime(x, now, 0.02);
        panner.positionY.setTargetAtTime(y, now, 0.02);
        panner.positionZ.setTargetAtTime(z, now, 0.02);
      } else if (typeof panner.setPosition === 'function') {
        panner.setPosition(x, y, z);
      }
    } catch {
      // Ignore browser-specific PannerNode errors
    }
  }

  public playBeep(high = false): void {
    this.playTone(high ? 880 : 520, high ? 0.24 : 0.14, 'sine', 0.22, 0, 0);
  }

  public playCheckpoint(lateralOffset = 0): void {
    if (!this.initialized || !this.ctx || !this.outputBus || this.muted) return;

    const clampedOffset = Number.isFinite(lateralOffset) ? clamp(lateralOffset, -1, 1) : 0;
    const pan = clamp(clampedOffset * 0.85, -0.85, 0.85);

    this.playTone(660, 0.11, 'triangle', 0.18, pan, 0);
    this.playTone(990, 0.16, 'triangle', 0.18, pan, 0.075);

    // Short directional pass-by whoosh across the buoy corridor
    if (this.noiseBuffer) {
      try {
        const now = this.ctx.currentTime;
        const whooshSrc = this.ctx.createBufferSource();
        whooshSrc.buffer = this.noiseBuffer;

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.value = 1.4;
        filter.frequency.setValueAtTime(1450, now);
        filter.frequency.exponentialRampToValueAtTime(360, now + 0.22);

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.16, now + 0.045);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

        const panner = this.createStereoPannerSafe(pan);

        whooshSrc.connect(filter);
        if (panner) {
          filter.connect(panner);
          panner.connect(gain);
        } else {
          filter.connect(gain);
        }
        gain.connect(this.outputBus);
        whooshSrc.start(now, Math.random() * 0.8, 0.25);
      } catch {
        // Ignore audio errors
      }
    }
  }

  public playFinish(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this.playTone(freq, 0.26, 'triangle', 0.22, 0, idx * 0.11);
    });
  }

  public resetCooldowns(): void {
    this.lastImpactMs = 0;
  }

  public playImpact(intensity: number, kind: 'boat' | 'buoy' | 'pillar' | 'island'): void {
    if (!this.initialized || !this.ctx || !this.outputBus || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastImpactMs < 140) return;
    this.lastImpactMs = nowMs;

    const clamped = Math.max(0.15, Math.min(1.0, intensity));
    const now = this.ctx.currentTime;

    try {
      // 1. Hull thud / buoy knock oscillator
      const osc = this.ctx.createOscillator();
      const thudGain = this.ctx.createGain();
      const startFreq =
        kind === 'buoy' ? 195 : kind === 'pillar' ? 160 : kind === 'boat' ? 135 : 115;
      const endFreq = kind === 'buoy' ? 75 : 42;
      const thudDur = 0.12 + clamped * 0.1;

      osc.type = kind === 'buoy' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + thudDur);

      thudGain.gain.setValueAtTime(0.1 + clamped * 0.22, now);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + thudDur);

      osc.connect(thudGain);
      thudGain.connect(this.outputBus);
      osc.start(now);
      osc.stop(now + thudDur);

      // 2. Short filtered water splash burst using the pre-generated noise buffer
      if (this.noiseBuffer) {
        const splashSrc = this.ctx.createBufferSource();
        splashSrc.buffer = this.noiseBuffer;

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(750 + clamped * 900, now);
        filter.Q.value = 0.9;

        const splashGain = this.ctx.createGain();
        const splashDur = 0.16 + clamped * 0.14;
        splashGain.gain.setValueAtTime(0.06 + clamped * 0.14, now);
        splashGain.gain.exponentialRampToValueAtTime(0.001, now + splashDur);

        splashSrc.connect(filter);
        filter.connect(splashGain);
        splashGain.connect(this.outputBus);
        splashSrc.start(now, Math.random() * 0.8, splashDur);
      }
    } catch {
      // Ignore audio errors
    }
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    pan = 0,
    delay = 0
  ): void {
    if (!this.initialized || !this.ctx || !this.outputBus || this.muted) return;
    try {
      const startTime = this.ctx.currentTime + Math.max(0, delay);
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);
      gain.gain.setValueAtTime(volume, startTime);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      osc.connect(gain);
      if (pan !== 0) {
        const panner = this.createStereoPannerSafe(pan);
        if (panner) {
          gain.connect(panner);
          panner.connect(this.outputBus);
        } else {
          gain.connect(this.outputBus);
        }
      } else {
        gain.connect(this.outputBus);
      }

      osc.start(startTime);
      osc.stop(startTime + duration);
    } catch {
      // Ignore audio errors
    }
  }
}
