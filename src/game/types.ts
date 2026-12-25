import * as THREE from 'three';

export const ARENA_BOUNDARY_RADIUS = 450;
export const BOUNDARY_WARNING_ENTER_RADIUS = 390;
export const BOUNDARY_WARNING_EXIT_RADIUS = 380;

export type GamePhase = 'menu' | 'countdown' | 'racing' | 'paused' | 'finished';

export type CameraMode = 'chase' | 'close' | 'overhead';

export type Difficulty = 'normal' | 'hard';

export interface BoatInput {
  throttle: number; // -1 to 1
  steer: number; // -1 (left) to 1 (right)
  boost: boolean;
}

export interface BoatTelemetry {
  speedMs: number;
  speedKnots: number;
  throttle: number;
  boostEnergy: number; // 0 to 1
  isBoosting: boolean;
  isAirborne: boolean;
  turnRate: number;
  roll: number;
  heading: number;
  position: THREE.Vector3;
}

export interface RivalAudioState {
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  speed: number;
}

export type ObstacleKind = 'island' | 'buoy' | 'pillar';

export interface ObstacleCollider {
  x: number;
  z: number;
  radius: number;
  kind: ObstacleKind;
  restitution: number;
  friction: number;
  gateIndex?: number;
  buoySide?: 'left' | 'right';
}

export type IslandCollider = ObstacleCollider;

export interface CollisionBody {
  x: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  halfLength: number;
  radius: number;
  mass: number;
  impactYawRate: number;
  impactRoll: number;
  impactPitch: number;
}

export interface CheckpointGate {
  center: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  width: number;
  leftBuoy: THREE.Group;
  rightBuoy: THREE.Group;
  beacon: THREE.Mesh;
  leftBasePos: THREE.Vector3;
  rightBasePos: THREE.Vector3;
}

export interface RaceSnapshot {
  phase: GamePhase;
  lap: number;
  totalLaps: number;
  checkpoint: number;
  totalCheckpoints: number;
  nextGateDistance: number;
  positionRank: number;
  totalRacers: number;
  raceTime: number;
  bestLapTime: number | null;
  splitDelta: number | null;
  topSpeedKnots: number;
  countdownValue: string;
  cameraMode: CameraMode;
  showBoundaryWarning: boolean;
  elapsedTime: number;
}

export interface MinimapRacer {
  x: number;
  z: number;
  heading: number;
  color: string;
  isPlayer: boolean;
}
