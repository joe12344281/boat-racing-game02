import * as THREE from 'three';
import { BOAT_HALF_LENGTH, BOAT_MASS, BOAT_RADIUS } from './Collision';
import { ARENA_BOUNDARY_RADIUS, BoatInput, BoatTelemetry, CollisionBody } from './types';
import { OceanWater } from './Water';

function expLerpFactor(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

export interface SpeedboatVisuals {
  root: THREE.Group;
  propellers: THREE.Object3D[];
  boostGlow: THREE.Mesh;
}

/**
 * Builds a sleek, detailed procedural offshore racing speedboat pointing along -Z.
 */
export function createSpeedboatMesh(primaryHex: number, accentHex: number): SpeedboatVisuals {
  const root = new THREE.Group();
  root.rotation.order = 'YXZ';

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.22,
    metalness: 0.15,
  });
  const primaryMat = new THREE.MeshStandardMaterial({
    color: primaryHex,
    roughness: 0.25,
    metalness: 0.28,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    roughness: 0.3,
    metalness: 0.35,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x16202c,
    roughness: 0.55,
    metalness: 0.4,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xdbeafe,
    roughness: 0.12,
    metalness: 0.9,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.08,
    metalness: 0.85,
    transparent: true,
    opacity: 0.82,
  });

  // Main hull body (extruded racing V-profile)
  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, -0.58); // keel bottom
  hullShape.lineTo(1.22, -0.05); // starboard chine
  hullShape.lineTo(1.32, 0.42); // starboard gunwale
  hullShape.lineTo(0.95, 0.54); // deck edge
  hullShape.lineTo(-0.95, 0.54);
  hullShape.lineTo(-1.32, 0.42); // port gunwale
  hullShape.lineTo(-1.22, -0.05); // port chine
  hullShape.closePath();

  const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
    depth: 4.5,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.08,
    bevelSegments: 2,
  });
  hullGeo.translate(0, 0, -1.6);
  const hullMesh = new THREE.Mesh(hullGeo, hullMat);
  hullMesh.castShadow = true;
  hullMesh.receiveShadow = true;
  root.add(hullMesh);

  // Tapered pointed racing bow (-Z)
  const bowGeo = new THREE.ConeGeometry(1.34, 3.4, 4);
  bowGeo.rotateY(Math.PI / 4);
  bowGeo.rotateX(-Math.PI / 2);
  bowGeo.scale(1.0, 0.44, 1.0);
  const bowMesh = new THREE.Mesh(bowGeo, primaryMat);
  bowMesh.position.set(0, 0.06, -3.25);
  bowMesh.castShadow = true;
  root.add(bowMesh);

  // Colored foredeck hood + racing stripe
  const foredeckGeo = new THREE.BoxGeometry(1.95, 0.18, 2.5);
  const foredeck = new THREE.Mesh(foredeckGeo, primaryMat);
  foredeck.position.set(0, 0.56, -1.45);
  foredeck.rotation.x = 0.04;
  root.add(foredeck);

  const stripeGeo = new THREE.BoxGeometry(0.42, 0.05, 2.35);
  const stripe = new THREE.Mesh(stripeGeo, accentMat);
  stripe.position.set(0, 0.66, -1.42);
  stripe.rotation.x = 0.04;
  root.add(stripe);

  // Side livery panels
  for (const side of [-1, 1]) {
    const sideStripe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 4.2), primaryMat);
    sideStripe.position.set(side * 1.31, 0.2, 0.5);
    root.add(sideStripe);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 3.6), accentMat);
    trim.position.set(side * 1.32, 0.36, 0.35);
    root.add(trim);
  }

  // Cockpit recess
  const cockpitFloor = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.16, 2.15), darkMat);
  cockpitFloor.position.set(0, 0.32, 0.85);
  root.add(cockpitFloor);

  // Twin racing bucket seats
  for (const sx of [-0.46, 0.46]) {
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.62, 0.16), primaryMat);
    seatBack.position.set(sx, 0.68, 1.48);
    seatBack.rotation.x = -0.18;
    root.add(seatBack);

    const seatBase = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.5), darkMat);
    seatBase.position.set(sx, 0.42, 1.24);
    root.add(seatBase);
  }

  // Dashboard & steering wheel
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.3, 0.45), darkMat);
  dash.position.set(0, 0.64, -0.05);
  root.add(dash);

  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.035, 8, 16), chromeMat);
  wheel.position.set(0.42, 0.78, 0.18);
  wheel.rotation.x = -0.45;
  root.add(wheel);

  // Wraparound aerodynamic tinted windshield
  const windshieldGeo = new THREE.CylinderGeometry(0.95, 1.18, 0.56, 12, 1, true, Math.PI * 0.62, Math.PI * 0.76);
  const windshield = new THREE.Mesh(windshieldGeo, glassMat);
  windshield.position.set(0, 0.86, 0.4);
  windshield.scale.set(1.05, 1.0, 1.35);
  root.add(windshield);

  // Rear engine deck & aerodynamic spoiler arch
  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.24, 1.05), primaryMat);
  rearDeck.position.set(0, 0.54, 2.38);
  root.add(rearDeck);

  for (const side of [-1, 1]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.65, 0.26), darkMat);
    pillar.position.set(side * 0.98, 0.86, 2.15);
    pillar.rotation.z = side * 0.15;
    pillar.rotation.x = -0.25;
    root.add(pillar);
  }
  const wing = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.09, 0.36), accentMat);
  wing.position.set(0, 1.18, 2.28);
  wing.rotation.x = 0.08;
  root.add(wing);

  // Twin outboard racing engines & spinning propellers
  const propellers: THREE.Object3D[] = [];
  for (const ex of [-0.52, 0.52]) {
    const engineGroup = new THREE.Group();
    engineGroup.position.set(ex, 0.35, 3.05);

    const cowling = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.72, 0.68), darkMat);
    cowling.position.y = 0.22;
    cowling.castShadow = true;
    engineGroup.add(cowling);

    const cowlingCap = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.14, 0.64), primaryMat);
    cowlingCap.position.y = 0.58;
    engineGroup.add(cowlingCap);

    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.85, 0.34), darkMat);
    shaft.position.y = -0.45;
    engineGroup.add(shaft);

    const propHub = new THREE.Group();
    propHub.position.set(0, -0.78, 0.24);
    for (let b = 0; b < 3; b++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.03), chromeMat);
      const pivot = new THREE.Group();
      pivot.rotation.z = (b / 3) * Math.PI * 2;
      blade.position.set(0, 0.13, 0);
      blade.rotation.z = 0;
      blade.rotation.y = 0.35;
      pivot.add(blade);
      propHub.add(pivot);
    }
    engineGroup.add(propHub);
    propellers.push(propHub);
    root.add(engineGroup);
  }

  // Port (red) and Starboard (green) navigation lights
  const portLight = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff3b30 })
  );
  portLight.position.set(-1.12, 0.54, -1.85);
  root.add(portLight);

  const starboardLight = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0x34d399 })
  );
  starboardLight.position.set(1.12, 0.54, -1.85);
  root.add(starboardLight);

  // Turbo boost exhaust glow cone
  const boostGlowMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const boostGlow = new THREE.Mesh(new THREE.ConeGeometry(0.65, 2.6, 12), boostGlowMat);
  boostGlow.rotation.x = Math.PI / 2;
  boostGlow.position.set(0, 0.12, 4.35);
  root.add(boostGlow);

  return { root, propellers, boostGlow };
}

export class Speedboat {
  public readonly mesh: THREE.Group;
  private readonly propellers: THREE.Object3D[];
  private readonly boostGlow: THREE.Mesh;

  // Physics state
  public readonly position = new THREE.Vector3();
  public readonly velocity = new THREE.Vector3();
  public heading = 0;
  public angularVelocity = 0;
  public verticalVelocity = 0;
  public pitch = 0;
  public roll = 0;

  // Decaying collision rotational kick offsets
  public impactYawRate = 0;
  public impactRoll = 0;
  public impactPitch = 0;

  // Pre-allocated collision body & telemetry to avoid per-frame allocations
  public readonly collisionBody: CollisionBody = {
    x: 0,
    z: 0,
    vx: 0,
    vz: 0,
    heading: 0,
    halfLength: BOAT_HALF_LENGTH,
    radius: BOAT_RADIUS,
    mass: BOAT_MASS,
    impactYawRate: 0,
    impactRoll: 0,
    impactPitch: 0,
  };

  private readonly telemetry: BoatTelemetry = {
    speedMs: 0,
    speedKnots: 0,
    throttle: 0,
    boostEnergy: 1.0,
    isBoosting: false,
    isAirborne: false,
    turnRate: 0,
    heading: 0,
    position: this.position,
  };

  // Engine / boost & smoothed control state
  public throttle = 0;
  public boostEnergy = 1.0;
  public isBoosting = false;
  public isAirborne = false;
  public topSpeedKnots = 0;
  private steerInput = 0;
  private boostBlend = 0;
  private waterContact = 1.0;

  // Tuning constants (1 m/s ≈ 1.94384 knots)
  private readonly maxThrust = 52;
  private readonly boostThrust = 34;
  private readonly reverseThrust = 20;
  private readonly linearDrag = 0.85;
  private readonly lateralGrip = 4.6;
  private readonly turnStrength = 2.35;

  private readonly forwardVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();

  constructor(primaryHex = 0xff5a1f, accentHex = 0xfacc15) {
    const visuals = createSpeedboatMesh(primaryHex, accentHex);
    this.mesh = visuals.root;
    this.propellers = visuals.propellers;
    this.boostGlow = visuals.boostGlow;
  }

  public reset(pos: THREE.Vector3, heading: number): void {
    this.position.copy(pos);
    this.velocity.set(0, 0, 0);
    this.heading = heading;
    this.angularVelocity = 0;
    this.verticalVelocity = 0;
    this.pitch = 0;
    this.roll = 0;
    this.impactYawRate = 0;
    this.impactRoll = 0;
    this.impactPitch = 0;
    this.throttle = 0;
    this.boostEnergy = 1.0;
    this.isBoosting = false;
    this.isAirborne = false;
    this.topSpeedKnots = 0;
    this.steerInput = 0;
    this.boostBlend = 0;
    this.waterContact = 1.0;
    this.syncToCollisionBody();
    this.syncTransform();
    this.refreshTelemetry();
  }

  public update(
    dt: number,
    time: number,
    input: BoatInput,
    water: OceanWater,
    controlsEnabled: boolean
  ): BoatTelemetry {
    const activeThrottle = controlsEnabled ? input.throttle : 0;
    const activeSteer = controlsEnabled ? input.steer : 0;
    const wantsBoost = controlsEnabled && input.boost && activeThrottle >= 0;

    // Smooth throttle response (frame-rate independent)
    const throttleRate = activeThrottle < 0 || activeThrottle * this.throttle < 0 ? 7.5 : 5.5;
    this.throttle += (activeThrottle - this.throttle) * expLerpFactor(throttleRate, dt);

    // Smooth rudder/steering input to eliminate mechanical step jerks on key taps/releases
    let steerRate = 8.0;
    if (activeSteer === 0) {
      steerRate = 8.5;
    } else if (Math.sign(activeSteer) !== Math.sign(this.steerInput) && Math.abs(this.steerInput) > 0.05) {
      steerRate = 11.5;
    }
    this.steerInput += (activeSteer - this.steerInput) * expLerpFactor(steerRate, dt);

    // Boost energy management (skill-based refill only — no passive regeneration)
    if (wantsBoost && this.boostEnergy > 0.005) {
      this.isBoosting = true;
      this.boostEnergy = Math.max(0, this.boostEnergy - dt * 0.32);
    } else {
      this.isBoosting = false;
    }
    const targetBoostBlend = this.isBoosting ? 1 : 0;
    const boostRate = this.isBoosting ? 6.5 : 5.0;
    this.boostBlend += (targetBoostBlend - this.boostBlend) * expLerpFactor(boostRate, dt);

    // Forward & right basis vectors in XZ plane
    this.forwardVec.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
    this.rightVec.set(Math.cos(this.heading), 0, -Math.sin(this.heading));

    // Decompose horizontal velocity into forward and lateral components
    const forwardSpeed = this.velocity.dot(this.forwardVec);
    const lateralSpeed = this.velocity.dot(this.rightVec);

    // Steering responsiveness scales smoothly with speed (cascaded 2nd-order smoothing for fluid yaw)
    const speedFactor = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / 14 + 0.32, 0.32, 1.12);
    const reverseFlip = forwardSpeed < -1.2 ? -1 : 1;
    const targetAngVel = -this.steerInput * this.turnStrength * speedFactor * reverseFlip;
    this.angularVelocity += (targetAngVel - this.angularVelocity) * expLerpFactor(6.5, dt);

    // Smoothly decay rotational collision kicks so steering & buoyancy feel natural
    this.impactYawRate *= Math.exp(-6.5 * dt);
    this.impactRoll *= Math.exp(-5.5 * dt);
    this.impactPitch *= Math.exp(-6.0 * dt);
    if (Math.abs(this.impactYawRate) < 1e-4) this.impactYawRate = 0;
    if (Math.abs(this.impactRoll) < 1e-4) this.impactRoll = 0;
    if (Math.abs(this.impactPitch) < 1e-4) this.impactPitch = 0;

    this.heading += (this.angularVelocity + this.impactYawRate) * dt;

    // Recompute basis after heading step
    this.forwardVec.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
    this.rightVec.set(Math.cos(this.heading), 0, -Math.sin(this.heading));

    // Thrust & hydrodynamic drag (smoothly attenuated when cresting waves)
    const waterContact = this.waterContact;
    let thrust = 0;
    if (this.throttle >= 0) {
      thrust = this.throttle * this.maxThrust * waterContact;
      if (this.boostBlend > 0.001) {
        thrust += this.boostThrust * this.boostBlend * waterContact;
      }
    } else {
      thrust = this.throttle * this.reverseThrust * waterContact;
    }

    // Turning creates smooth water carving drag proportional to rudder deflection
    const turnDrag = Math.abs(this.steerInput) * Math.abs(forwardSpeed) * 0.14;
    const newForwardSpeed =
      forwardSpeed + (thrust - forwardSpeed * this.linearDrag - Math.sign(forwardSpeed) * turnDrag) * dt;

    // Lateral keel resistance (smoothly transitions with hull water contact)
    const contactRatio = THREE.MathUtils.clamp((waterContact - 0.35) / 0.65, 0, 1);
    const grip = THREE.MathUtils.lerp(0.8, this.lateralGrip, contactRatio);
    const newLateralSpeed = lateralSpeed * Math.exp(-grip * dt);

    this.velocity
      .copy(this.forwardVec)
      .multiplyScalar(newForwardSpeed)
      .addScaledVector(this.rightVec, newLateralSpeed);

    // Integrate XZ position
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    // Soft inward pushback beyond the 450 m arena boundary
    const radialDist = Math.hypot(this.position.x, this.position.z);
    if (radialDist > ARENA_BOUNDARY_RADIUS) {
      const nx = this.position.x / radialDist;
      const nz = this.position.z / radialDist;
      const excess = radialDist - ARENA_BOUNDARY_RADIUS;
      const pushback = Math.min(excess * 1.8 + 12, 48) * dt;
      this.velocity.x -= nx * pushback;
      this.velocity.z -= nz * pushback;
    }

    // 4-point wave buoyancy sampling (bow, stern, port, starboard)
    const bowX = this.position.x + this.forwardVec.x * 3.1;
    const bowZ = this.position.z + this.forwardVec.z * 3.1;
    const sternX = this.position.x - this.forwardVec.x * 2.6;
    const sternZ = this.position.z - this.forwardVec.z * 2.6;
    const portX = this.position.x - this.rightVec.x * 1.3;
    const portZ = this.position.z - this.rightVec.z * 1.3;
    const stbdX = this.position.x + this.rightVec.x * 1.3;
    const stbdZ = this.position.z + this.rightVec.z * 1.3;

    const hBow = water.getWaveHeight(bowX, bowZ, time);
    const hStern = water.getWaveHeight(sternX, sternZ, time);
    const hPort = water.getWaveHeight(portX, portZ, time);
    const hStbd = water.getWaveHeight(stbdX, stbdZ, time);
    const avgWaterY = (hBow + hStern + hPort + hStbd) * 0.25 + 0.14;

    // Vertical buoyancy spring + gravity (enables jumping off large waves at high speed!)
    const submersion = avgWaterY - this.position.y;
    const targetWaterContact = THREE.MathUtils.clamp((submersion + 0.42) / 0.45, 0.35, 1.0);
    this.waterContact += (targetWaterContact - this.waterContact) * expLerpFactor(10.0, dt);

    if (submersion > -0.18) {
      this.isAirborne = false;
      const buoyancyForce = submersion * 42.0;
      const verticalDamp = -this.verticalVelocity * 6.8;
      // Planing lift raises hull slightly out of the water at speed
      const planingLift = Math.min(Math.abs(newForwardSpeed) * 0.08, 2.8);
      this.verticalVelocity += (buoyancyForce + verticalDamp + planingLift - 9.81 * 0.25) * dt;
    } else {
      this.isAirborne = true;
      this.verticalVelocity -= 18.5 * dt;
    }
    this.position.y += this.verticalVelocity * dt;
    // Clamp so boat never sinks deep beneath waves
    if (this.position.y < avgWaterY - 0.65) {
      this.position.y = avgWaterY - 0.65;
      this.verticalVelocity = Math.max(0, this.verticalVelocity);
    }

    // Pitch: wave slope + smooth bow lift when accelerating/planing/boosting
    const wavePitch = Math.atan2(hBow - hStern, 5.7);
    const planingPitch =
      THREE.MathUtils.clamp(newForwardSpeed / 46, 0, 1) * 0.12 +
      this.boostBlend * 0.075 +
      Math.max(0, this.throttle) * 0.045;
    const targetPitch = wavePitch * 0.72 + planingPitch;
    this.pitch += (targetPitch - this.pitch) * expLerpFactor(5.8, dt);

    // Roll: wave tilt + fluid dynamic banking coupled to actual turn momentum & rudder
    const waveRoll = Math.atan2(hStbd - hPort, 2.6);
    const normalizedTurn = THREE.MathUtils.clamp(-this.angularVelocity / this.turnStrength, -1.15, 1.15);
    const bankDriver = normalizedTurn * 0.7 + this.steerInput * 0.3;
    const turnBank = -bankDriver * THREE.MathUtils.clamp(Math.abs(newForwardSpeed) / 34, 0, 1) * 0.36;
    const targetRoll = waveRoll * 0.58 + turnBank;
    this.roll += (targetRoll - this.roll) * expLerpFactor(5.5, dt);

    this.syncToCollisionBody();
    this.syncTransform();

    // Spin propellers proportional to throttle & speed
    const propSpin = (6 + Math.abs(newForwardSpeed) * 1.4 + this.boostBlend * 18) * dt;
    for (let i = 0; i < this.propellers.length; i++) {
      this.propellers[i].rotation.z += propSpin * (i === 0 ? 1 : -1);
    }

    // Boost glow animation
    const glowMat = this.boostGlow.material as THREE.MeshBasicMaterial;
    const targetOpacity = this.isBoosting ? 0.72 + Math.sin(time * 38) * 0.14 : 0;
    glowMat.opacity += (targetOpacity - glowMat.opacity) * expLerpFactor(12.0, dt);
    this.boostGlow.scale.set(1, 1, 0.4 + this.boostBlend * (0.6 + Math.sin(time * 42) * 0.18));

    return this.refreshTelemetry();
  }

  public syncToCollisionBody(): void {
    const b = this.collisionBody;
    b.x = this.position.x;
    b.z = this.position.z;
    b.vx = this.velocity.x;
    b.vz = this.velocity.z;
    b.heading = this.heading;
    b.impactYawRate = this.impactYawRate;
    b.impactRoll = this.impactRoll;
    b.impactPitch = this.impactPitch;
  }

  public applyCollisionBody(): void {
    const b = this.collisionBody;
    this.position.x = b.x;
    this.position.z = b.z;
    this.velocity.x = b.vx;
    this.velocity.z = b.vz;
    this.impactYawRate = b.impactYawRate;
    this.impactRoll = b.impactRoll;
    this.impactPitch = b.impactPitch;
    this.syncTransform();
  }

  public refreshTelemetry(): BoatTelemetry {
    const speedMs = Math.hypot(this.velocity.x, this.velocity.z);
    const speedKnots = speedMs * 1.94384;
    if (speedKnots > this.topSpeedKnots) {
      this.topSpeedKnots = speedKnots;
    }

    const t = this.telemetry;
    t.speedMs = speedMs;
    t.speedKnots = speedKnots;
    t.throttle = this.throttle;
    t.boostEnergy = this.boostEnergy;
    t.isBoosting = this.isBoosting;
    t.isAirborne = this.isAirborne;
    t.turnRate = this.angularVelocity;
    t.heading = this.heading;
    t.position = this.position;
    return t;
  }

  public addBoostEnergy(amount: number): void {
    this.boostEnergy = THREE.MathUtils.clamp(this.boostEnergy + amount, 0, 1);
  }

  public getForwardVector(target = new THREE.Vector3()): THREE.Vector3 {
    return target.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
  }

  public syncTransform(): void {
    this.mesh.position.copy(this.position);
    this.mesh.rotation.set(
      this.pitch + this.impactPitch,
      this.heading,
      this.roll + this.impactRoll
    );
  }
}
