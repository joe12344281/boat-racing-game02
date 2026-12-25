import * as THREE from 'three';
import {
  GHOST_MAX_LAP_DURATION,
  GHOST_MAX_SAMPLES,
  GHOST_SAMPLE_INTERVAL,
} from './Records';
import { createSpeedboatMesh } from './Speedboat';
import { GamePhase, GhostRecording, GhostSampleTuple } from './types';

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function wrapAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Records lightweight player boat pose samples at a fixed rate during an active lap.
 */
export class GhostRecorder {
  private samples: GhostSampleTuple[] = [];
  private lastSampleTime = -Infinity;

  public reset(): void {
    this.samples = [];
    this.lastSampleTime = -Infinity;
  }

  public startLap(
    x: number,
    y: number,
    z: number,
    heading: number,
    pitch: number,
    roll: number
  ): void {
    this.samples = [[0, round2(x), round2(y), round2(z), round2(heading), round2(pitch), round2(roll)]];
    this.lastSampleTime = 0;
  }

  public sample(
    lapElapsed: number,
    x: number,
    y: number,
    z: number,
    heading: number,
    pitch: number,
    roll: number
  ): void {
    if (lapElapsed < 0 || lapElapsed > GHOST_MAX_LAP_DURATION) return;
    if (this.samples.length >= GHOST_MAX_SAMPLES) return;
    if (lapElapsed - this.lastSampleTime < GHOST_SAMPLE_INTERVAL) return;

    this.lastSampleTime = lapElapsed;
    this.samples.push([
      round3(lapElapsed),
      round2(x),
      round2(y),
      round2(z),
      round2(heading),
      round2(pitch),
      round2(roll),
    ]);
  }

  public finishLap(
    lapElapsed: number,
    x: number,
    y: number,
    z: number,
    heading: number,
    pitch: number,
    roll: number
  ): GhostSampleTuple[] {
    if (
      lapElapsed > this.lastSampleTime &&
      lapElapsed <= GHOST_MAX_LAP_DURATION &&
      this.samples.length < GHOST_MAX_SAMPLES
    ) {
      this.samples.push([
        round3(lapElapsed),
        round2(x),
        round2(y),
        round2(z),
        round2(heading),
        round2(pitch),
        round2(roll),
      ]);
    }
    return this.samples.slice();
  }
}

/**
 * Pure pose interpolation helper for a GhostRecording at a given lap elapsed time.
 * Loops smoothly modulo recording.lapTime so the ghost runs across every lap.
 */
export function sampleGhostPose(
  recording: GhostRecording,
  lapElapsed: number,
  cursorHint = 0
): {
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
  roll: number;
  cursor: number;
} | null {
  const samples = recording.samples;
  const count = samples.length;
  if (count === 0) return null;
  if (count === 1) {
    const s = samples[0];
    return { x: s[1], y: s[2], z: s[3], heading: s[4], pitch: s[5], roll: s[6], cursor: 0 };
  }

  const duration = recording.lapTime > 0 ? recording.lapTime : samples[count - 1][0];
  const playbackTime = duration > 0 ? ((lapElapsed % duration) + duration) % duration : 0;

  let idx = Math.max(0, Math.min(cursorHint, count - 2));
  if (samples[idx][0] > playbackTime) {
    idx = 0;
  }
  while (idx < count - 2 && samples[idx + 1][0] <= playbackTime) {
    idx++;
  }

  const s0 = samples[idx];
  const s1 = samples[idx + 1];
  const span = s1[0] - s0[0];
  const alpha = span > 1e-4 ? THREE.MathUtils.clamp((playbackTime - s0[0]) / span, 0, 1) : 0;

  const heading = s0[4] + wrapAngleDelta(s1[4] - s0[4]) * alpha;
  return {
    x: s0[1] + (s1[1] - s0[1]) * alpha,
    y: s0[2] + (s1[2] - s0[2]) * alpha,
    z: s0[3] + (s1[3] - s0[3]) * alpha,
    heading,
    pitch: s0[5] + (s1[5] - s0[5]) * alpha,
    roll: s0[6] + (s1[6] - s0[6]) * alpha,
    cursor: idx,
  };
}

/**
 * Translucent, non-colliding holographic ghost speedboat that replays the player's
 * saved best lap without wake particles or physics interactions.
 */
export class GhostBoat {
  public readonly mesh: THREE.Group;
  private readonly propellers: THREE.Object3D[];
  private recording: GhostRecording | null = null;
  private enabled = true;
  private cursor = 0;
  private lastPhase: GamePhase = 'menu';

  constructor(scene: THREE.Scene) {
    const visuals = createSpeedboatMesh(0x38bdf8, 0xe0f2fe);
    this.mesh = visuals.root;
    this.propellers = visuals.propellers;
    visuals.boostGlow.visible = false;

    const ghostHullMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x00e5ff,
      emissiveIntensity: 0.48,
      roughness: 0.16,
      metalness: 0.12,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });

    const ghostAccentMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x7dd3fc,
      emissiveIntensity: 0.55,
      roughness: 0.14,
      metalness: 0.2,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });

    let meshIndex = 0;
    this.mesh.traverse((child) => {
      if (child instanceof THREE.Mesh && child !== visuals.boostGlow) {
        child.castShadow = false;
        child.receiveShadow = false;
        child.renderOrder = 3;
        child.material = meshIndex % 3 === 1 ? ghostAccentMat : ghostHullMat;
        meshIndex++;
      }
    });

    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  public setRecording(recording: GhostRecording | null): void {
    this.recording = recording;
    this.cursor = 0;
    this.syncVisibility();
  }

  public hasRecording(): boolean {
    return this.recording !== null && this.recording.samples.length >= 2;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.syncVisibility();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public reset(): void {
    this.cursor = 0;
    if (this.recording && this.recording.samples.length >= 1) {
      const s = this.recording.samples[0];
      this.mesh.position.set(s[1], s[2], s[3]);
      this.mesh.rotation.set(s[5], s[4], s[6]);
    }
    this.syncVisibility();
  }

  private syncVisibility(): void {
    const phaseAllowsGhost =
      this.lastPhase === 'countdown' ||
      this.lastPhase === 'racing' ||
      this.lastPhase === 'paused';
    this.mesh.visible = this.enabled && this.hasRecording() && phaseAllowsGhost;
  }

  public update(lapElapsed: number, phase: GamePhase, dt: number): void {
    this.lastPhase = phase;
    this.syncVisibility();
    if (!this.mesh.visible || !this.recording || phase === 'paused') return;

    const queryTime = phase === 'racing' ? lapElapsed : 0;
    const pose = sampleGhostPose(this.recording, queryTime, this.cursor);
    if (!pose) return;

    this.cursor = pose.cursor;
    this.mesh.position.set(pose.x, pose.y, pose.z);
    this.mesh.rotation.set(pose.pitch, pose.heading, pose.roll);

    if (phase === 'racing') {
      const propSpin = 22 * dt;
      for (let i = 0; i < this.propellers.length; i++) {
        this.propellers[i].rotation.z += propSpin * (i === 0 ? 1 : -1);
      }
    }
  }
}
