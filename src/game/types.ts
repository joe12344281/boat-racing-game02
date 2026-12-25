import * as THREE from 'three';

export const ARENA_BOUNDARY_RADIUS = 450;
export const BOUNDARY_WARNING_ENTER_RADIUS = 390;
export const BOUNDARY_WARNING_EXIT_RADIUS = 380;

export type GamePhase = 'menu' | 'countdown' | 'racing' | 'paused' | 'finished';

export type CameraMode = 'chase' | 'close' | 'overhead';

export type Difficulty = 'normal' | 'hard';

export type MedalTier = 'none' | 'bronze' | 'silver' | 'gold';

export interface MedalTargets {
  gold: number;
  silver: number;
  bronze: number;
}

/**
 * Compact pose sample tuple: [lapElapsedSec, x, y, z, heading, pitch, roll]
 */
export type GhostSampleTuple = [number, number, number, number, number, number, number];

export interface GhostRecording {
  lapTime: number;
  sampleHz: number;
  samples: GhostSampleTuple[];
}

export interface DifficultyRecord {
  bestLapTime: number | null;
  bestRaceTime: number | null;
  bestLapSplits: number[] | null;
  bestMedal: MedalTier;
  ghost: GhostRecording | null;
}

export interface MenuRecordsSummary {
  difficulty: Difficulty;
  bestLapTime: number | null;
  bestRaceTime: number | null;
  bestMedal: MedalTier;
  medalTargets: MedalTargets;
  ghostEnabled: boolean;
  hasGhost: boolean;
  hasAnyRecords: boolean;
}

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
  heading: number;
  position: THREE.Vector3;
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
  difficulty: Difficulty;
  lap: number;
  totalLaps: number;
  checkpoint: number;
  totalCheckpoints: number;
  nextGateDistance: number;
  positionRank: number;
  totalRacers: number;
  raceTime: number;
  bestLapTime: number | null;
  bestRaceTime: number | null;
  bestMedal: MedalTier;
  splitDelta: number | null;
  topSpeedKnots: number;
  countdownValue: string;
  cameraMode: CameraMode;
  showBoundaryWarning: boolean;
  elapsedTime: number;
  ghostEnabled: boolean;
  hasGhost: boolean;
  runBestLapTime: number | null;
  isNewBestLap: boolean;
  bestLapDelta: number | null;
  isNewBestRace: boolean;
  bestRaceDelta: number | null;
  earnedMedal: MedalTier;
}

export interface MinimapRacer {
  x: number;
  z: number;
  heading: number;
  color: string;
  isPlayer: boolean;
}
