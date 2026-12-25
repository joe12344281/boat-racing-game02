import type { CollisionBody, ObstacleCollider } from './types';

// Hull capsule dimensions matching the procedural speedboat mesh (~2.9m wide x ~6.6m long)
export const BOAT_HALF_LENGTH = 1.85;
export const BOAT_RADIUS = 1.45;
export const BOAT_MASS = 1.0;

// Rotational impact kick limits (radians / rad-per-sec) so hits feel punchy yet controllable
export const MAX_IMPACT_YAW_RATE = 2.4;
export const MAX_IMPACT_ROLL = 0.42;
export const MAX_IMPACT_PITCH = 0.22;

const POSITION_SLOP = 0.004;
const EPSILON = 1e-8;

export interface CollisionContact {
  hit: boolean;
  nx: number;
  nz: number;
  penetration: number;
  contactX: number;
  contactZ: number;
  impactSpeed: number;
  headOnRatio: number;
}

export function createCollisionContact(): CollisionContact {
  return {
    hit: false,
    nx: 0,
    nz: 0,
    penetration: 0,
    contactX: 0,
    contactZ: 0,
    impactSpeed: 0,
    headOnRatio: 0,
  };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Exact 2D XZ capsule-vs-circle detection (zero allocations).
 * Normal (nx, nz) points from the circle obstacle toward the boat capsule.
 */
export function detectCapsuleCircle(
  boat: CollisionBody,
  obsX: number,
  obsZ: number,
  obsRadius: number,
  out: CollisionContact,
): boolean {
  const maxReach = boat.halfLength + boat.radius + obsRadius;
  const centerDx = boat.x - obsX;
  const centerDz = boat.z - obsZ;
  if (centerDx * centerDx + centerDz * centerDz >= maxReach * maxReach) {
    out.hit = false;
    return false;
  }

  // Forward unit vector in XZ plane (boat points along -Z at heading = 0)
  const fx = -Math.sin(boat.heading);
  const fz = -Math.cos(boat.heading);

  // Project obstacle center onto boat's centerline segment [-halfLength, +halfLength]
  const s = clamp(
    (obsX - boat.x) * fx + (obsZ - boat.z) * fz,
    -boat.halfLength,
    boat.halfLength,
  );
  const segX = boat.x + fx * s;
  const segZ = boat.z + fz * s;

  const dx = segX - obsX;
  const dz = segZ - obsZ;
  const distSq = dx * dx + dz * dz;
  const minDist = boat.radius + obsRadius;

  if (distSq >= minDist * minDist) {
    out.hit = false;
    return false;
  }

  let nx: number;
  let nz: number;
  let dist: number;
  if (distSq > EPSILON) {
    dist = Math.sqrt(distSq);
    nx = dx / dist;
    nz = dz / dist;
  } else {
    // Fallback if segment point lies directly on obstacle center
    const cLenSq = centerDx * centerDx + centerDz * centerDz;
    if (cLenSq > EPSILON) {
      const cLen = Math.sqrt(cLenSq);
      nx = centerDx / cLen;
      nz = centerDz / cLen;
    } else {
      nx = -fx;
      nz = -fz;
    }
    dist = 0;
  }

  out.hit = true;
  out.nx = nx;
  out.nz = nz;
  out.penetration = minDist - dist;
  out.contactX = obsX + nx * obsRadius;
  out.contactZ = obsZ + nz * obsRadius;
  out.impactSpeed = 0;
  out.headOnRatio = 0;
  return true;
}

/**
 * Exact 2D XZ capsule-vs-capsule detection using closest points between two line segments
 * (Christer Ericson, Real-Time Collision Detection, zero allocations).
 * Normal (nx, nz) points from boatB toward boatA.
 */
export function detectCapsuleCapsule(
  boatA: CollisionBody,
  boatB: CollisionBody,
  out: CollisionContact,
): boolean {
  const maxReach =
    boatA.halfLength + boatA.radius + boatB.halfLength + boatB.radius;
  const cdx = boatA.x - boatB.x;
  const cdz = boatA.z - boatB.z;
  if (cdx * cdx + cdz * cdz >= maxReach * maxReach) {
    out.hit = false;
    return false;
  }

  const afx = -Math.sin(boatA.heading);
  const afz = -Math.cos(boatA.heading);
  const bfx = -Math.sin(boatB.heading);
  const bfz = -Math.cos(boatB.heading);

  // Segment A: p1 -> q1, Segment B: p2 -> q2
  const p1x = boatA.x - afx * boatA.halfLength;
  const p1z = boatA.z - afz * boatA.halfLength;
  const d1x = afx * boatA.halfLength * 2;
  const d1z = afz * boatA.halfLength * 2;

  const p2x = boatB.x - bfx * boatB.halfLength;
  const p2z = boatB.z - bfz * boatB.halfLength;
  const d2x = bfx * boatB.halfLength * 2;
  const d2z = bfz * boatB.halfLength * 2;

  const rx = p1x - p2x;
  const rz = p1z - p2z;

  const a = d1x * d1x + d1z * d1z;
  const e = d2x * d2x + d2z * d2z;
  const f = d2x * rx + d2z * rz;

  let s: number;
  let t: number;

  if (a <= EPSILON && e <= EPSILON) {
    s = 0;
    t = 0;
  } else if (a <= EPSILON) {
    s = 0;
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1z * rz;
    if (e <= EPSILON) {
      t = 0;
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1z * d2z;
      const denom = a * e - b * b;

      if (denom > EPSILON) {
        s = clamp((b * f - c * e) / denom, 0, 1);
      } else {
        s = 0.5;
      }

      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }

  const c1x = p1x + d1x * s;
  const c1z = p1z + d1z * s;
  const c2x = p2x + d2x * t;
  const c2z = p2z + d2z * t;

  const dx = c1x - c2x;
  const dz = c1z - c2z;
  const distSq = dx * dx + dz * dz;
  const minDist = boatA.radius + boatB.radius;

  if (distSq >= minDist * minDist) {
    out.hit = false;
    return false;
  }

  let nx: number;
  let nz: number;
  let dist: number;
  if (distSq > EPSILON) {
    dist = Math.sqrt(distSq);
    nx = dx / dist;
    nz = dz / dist;
  } else {
    const cLenSq = cdx * cdx + cdz * cdz;
    if (cLenSq > EPSILON) {
      const cLen = Math.sqrt(cLenSq);
      nx = cdx / cLen;
      nz = cdz / cLen;
    } else {
      // Fallback: push along A's starboard axis
      nx = Math.cos(boatA.heading);
      nz = -Math.sin(boatA.heading);
    }
    dist = 0;
  }

  out.hit = true;
  out.nx = nx;
  out.nz = nz;
  out.penetration = minDist - dist;
  out.contactX = 0.5 * (c1x + c2x);
  out.contactZ = 0.5 * (c1z + c2z);
  out.impactSpeed = 0;
  out.headOnRatio = 0;
  return true;
}

/**
 * Applies bounded rotational hull kick (yaw rate, roll, pitch) from a collision impulse.
 * Normal (nx, nz) points INTO the boat (direction of the push).
 */
function applyRotationalKick(
  boat: CollisionBody,
  contactX: number,
  contactZ: number,
  nx: number,
  nz: number,
  impulseMag: number,
  strengthScale: number,
): void {
  if (impulseMag <= 0.4) return;

  const fx = -Math.sin(boat.heading);
  const fz = -Math.cos(boat.heading);
  const rx = Math.cos(boat.heading);
  const rz = -Math.sin(boat.heading);

  // Lever arm from boat center to contact point
  const armX = contactX - boat.x;
  const armZ = contactZ - boat.z;

  // 2D torque about +Y axis (consistent with +heading turning left / CCW from above)
  const torqueArm = armZ * nx - armX * nz;
  const intensity = clamp(impulseMag / 26, 0, 1.35) * strengthScale;

  const yawDelta = clamp(torqueArm * 0.48 * intensity, -1.6, 1.6);
  boat.impactYawRate = clamp(
    boat.impactYawRate + yawDelta,
    -MAX_IMPACT_YAW_RATE,
    MAX_IMPACT_YAW_RATE,
  );

  // Side impact leans hull away from obstacle/rival
  const normalDotRight = nx * rx + nz * rz;
  const rollDelta = -normalDotRight * 0.34 * intensity;
  boat.impactRoll = clamp(
    boat.impactRoll + rollDelta,
    -MAX_IMPACT_ROLL,
    MAX_IMPACT_ROLL,
  );

  // Bow/stern impact creates a subtle pitch jolt
  const normalDotFwd = nx * fx + nz * fz;
  const pitchDelta = -normalDotFwd * 0.16 * intensity;
  boat.impactPitch = clamp(
    boat.impactPitch + pitchDelta,
    -MAX_IMPACT_PITCH,
    MAX_IMPACT_PITCH,
  );
}

/**
 * Resolves a collision between a boat and a static circular obstacle (island, buoy, gantry pillar).
 * Handles positional depenetration, glancing deflection vs head-on bounce + speed scrub,
 * and bounded hull rotational kicks.
 */
export function resolveBoatObstacleCollision(
  boat: CollisionBody,
  obstacle: ObstacleCollider,
  out: CollisionContact,
): boolean {
  if (
    !detectCapsuleCircle(boat, obstacle.x, obstacle.z, obstacle.radius, out)
  ) {
    return false;
  }

  const nx = out.nx;
  const nz = out.nz;

  // 1. Clean positional separation so the hull never clips into or gets trapped in obstacles
  const sep = out.penetration + POSITION_SLOP;
  boat.x += nx * sep;
  boat.z += nz * sep;

  // 2. Velocity impulse & deflection
  const vn = boat.vx * nx + boat.vz * nz;
  if (vn < 0) {
    const impactSpeed = -vn;
    const totalSpeed = Math.hypot(boat.vx, boat.vz);
    const headOnRatio =
      totalSpeed > 0.1 ? clamp(impactSpeed / totalSpeed, 0, 1) : 1;

    out.impactSpeed = impactSpeed;
    out.headOnRatio = headOnRatio;

    // Glancing hits deflect smoothly with minimal bounce; head-on hits bounce cleanly & scrub speed
    const effRestitution = obstacle.restitution * (0.4 + 0.6 * headOnRatio);
    const j = -(1 + effRestitution) * vn;
    boat.vx += j * nx;
    boat.vz += j * nz;

    // Tangential friction / speed scrub proportional to head-on severity
    const tx = -nz;
    const tz = nx;
    const vt = boat.vx * tx + boat.vz * tz;
    const scrub = clamp(
      obstacle.friction * (0.22 + 0.78 * headOnRatio),
      0,
      0.65,
    );
    boat.vx -= vt * scrub * tx;
    boat.vz -= vt * scrub * tz;

    // Additional energy absorption on very direct impacts against solid terrain/pillars
    if (headOnRatio > 0.65 && obstacle.kind !== 'buoy') {
      const directDamp = 1 - (headOnRatio - 0.65) * 0.42;
      boat.vx *= directDamp;
      boat.vz *= directDamp;
    }

    // 3. Hull rotational kick (buoys impart lighter kick than heavy pillars/islands)
    const kickScale = obstacle.kind === 'buoy' ? 0.72 : 1.0;
    applyRotationalKick(boat, out.contactX, out.contactZ, nx, nz, j, kickScale);
  }

  return true;
}

/**
 * Resolves a collision between two boats with mass-weighted positional separation,
 * momentum exchange, glancing hull-rub friction, and symmetric rotational kicks.
 */
export function resolveBoatBoatCollision(
  boatA: CollisionBody,
  boatB: CollisionBody,
  out: CollisionContact,
): boolean {
  if (!detectCapsuleCapsule(boatA, boatB, out)) {
    return false;
  }

  const nx = out.nx;
  const nz = out.nz;

  const invMassA = boatA.mass > EPSILON ? 1 / boatA.mass : 0;
  const invMassB = boatB.mass > EPSILON ? 1 / boatB.mass : 0;
  const invMassSum = invMassA + invMassB;
  if (invMassSum <= EPSILON) {
    return false;
  }

  // 1. Mass-weighted positional separation
  const sep = out.penetration + POSITION_SLOP;
  const shareA = invMassA / invMassSum;
  const shareB = invMassB / invMassSum;

  boatA.x += nx * sep * shareA;
  boatA.z += nz * sep * shareA;
  boatB.x -= nx * sep * shareB;
  boatB.z -= nz * sep * shareB;

  // 2. Relative velocity & momentum-conserving impulse
  const rvx = boatA.vx - boatB.vx;
  const rvz = boatA.vz - boatB.vz;
  const vn = rvx * nx + rvz * nz;

  if (vn < 0) {
    const impactSpeed = -vn;
    const relSpeed = Math.hypot(rvx, rvz);
    const headOnRatio =
      relSpeed > 0.1 ? clamp(impactSpeed / relSpeed, 0, 1) : 1;

    out.impactSpeed = impactSpeed;
    out.headOnRatio = headOnRatio;

    const restitution = 0.34 + 0.24 * headOnRatio;
    const j = (-(1 + restitution) * vn) / invMassSum;

    boatA.vx += j * invMassA * nx;
    boatA.vz += j * invMassA * nz;
    boatB.vx -= j * invMassB * nx;
    boatB.vz -= j * invMassB * nz;

    // Tangential hull-on-hull rub friction (Coulomb-clamped)
    const tx = -nz;
    const tz = nx;
    const vt = rvx * tx + rvz * tz;
    const rawJt = (-vt * (0.1 + 0.12 * headOnRatio)) / invMassSum;
    const maxFriction = Math.abs(j) * 0.32;
    const jt = clamp(rawJt, -maxFriction, maxFriction);

    boatA.vx += jt * invMassA * tx;
    boatA.vz += jt * invMassA * tz;
    boatB.vx -= jt * invMassB * tx;
    boatB.vz -= jt * invMassB * tz;

    // 3. Symmetric rotational kicks scaled by each boat's inverse mass
    applyRotationalKick(
      boatA,
      out.contactX,
      out.contactZ,
      nx,
      nz,
      j * invMassA,
      0.95,
    );
    applyRotationalKick(
      boatB,
      out.contactX,
      out.contactZ,
      -nx,
      -nz,
      j * invMassB,
      0.95,
    );
  }

  return true;
}
