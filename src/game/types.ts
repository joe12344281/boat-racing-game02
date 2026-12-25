import * as THREE from 'three';

export const ARENA_BOUNDARY_RADIUS = 450;
export const BOUNDARY_WARNING_ENTER_RADIUS = 390;
export const BOUNDARY_WARNING_EXIT_RADIUS = 380;

export type GamePhase = 'menu' | 'countdown' | 'racing' | 'paused' | 'finished';

export type CameraMode = 'chase' | 'close' | 'overhead';

export type Difficulty = 'normal' | 'hard';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export interface GraphicsPreset {
  label: string;
  pixelRatioCap: number;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  oceanSegments: number;
  maxSprayParticles: number;
  sprayRateScale: number;
}

export const GRAPHICS_PRESETS: Record<GraphicsQuality, GraphicsPreset> = {
  low: {
    label: 'Low',
    pixelRatioCap: 1,
    shadowsEnabled: false,
    shadowMapSize: 0,
    oceanSegments: 64,
    maxSprayParticles: 96,
    sprayRateScale: 0.45,
  },
  medium: {
    label: 'Medium',
    pixelRatioCap: 1.5,
    shadowsEnabled: true,
    shadowMapSize: 512,
    oceanSegments: 112,
    maxSprayParticles: 192,
    sprayRateScale: 0.7,
  },
  high: {
    label: 'High',
    pixelRatioCap: 2,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    oceanSegments: 160,
    maxSprayParticles: 320,
    sprayRateScale: 1,
  },
};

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
