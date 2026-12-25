import * as THREE from 'three';
import { BOAT_HALF_LENGTH, BOAT_MASS, BOAT_RADIUS } from './Collision';
import {
  CheckpointGate,
  CollisionBody,
  Difficulty,
  MinimapRacer,
  ObstacleCollider,
  OffCourseWarning,
} from './types';
import { createSpeedboatMesh } from './Speedboat';
import { OceanWater } from './Water';

const DIFFICULTY_RIVAL_SPEEDS: Record<Difficulty, [number, number]> = {
  normal: [48, 44],
  hard: [58, 54],
};

const CURVE_SAMPLE_COUNT = 360;

interface RivalBoat {
  mesh: THREE.Group;
  propellers: THREE.Object3D[];
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  t: number; // 0..1 spline parameter
  lapsCompleted: number;
  baseSpeed: number;
  laneOffset: number;
  color: string;
  heading: number;
  collisionBody: CollisionBody;
}

interface BuoyWobble {
  leftTilt: number;
  leftTiltVel: number;
  rightTilt: number;
  rightTiltVel: number;
}

function wrapAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class RaceCourse {
  public readonly curve: THREE.CatmullRomCurve3;
  public readonly checkpoints: CheckpointGate[] = [];
  public readonly obstacleColliders: ObstacleCollider[] = [];
  public readonly totalLaps = 3;
  public readonly startPosition = new THREE.Vector3();
  public startHeading = 0;

  private readonly guideArrow: THREE.Group;
  private readonly guideChevronMat: THREE.MeshStandardMaterial;
  private readonly activeBeaconBeam: THREE.Group;
  private readonly beaconInnerMat: THREE.MeshBasicMaterial;
  private readonly beaconOuterMat: THREE.MeshBasicMaterial;
  private readonly rivals: RivalBoat[] = [];
  private readonly buoyWobbles: BuoyWobble[] = [];
  private readonly courseLength: number;
  private readonly curveSamples: THREE.Vector3[] = [];
  private difficulty: Difficulty = 'normal';

  // Pre-allocated scratch vectors for zero-allocation rival updates
  private readonly tempPoint = new THREE.Vector3();
  private readonly tempTangent = new THREE.Vector3();
  private readonly tempRight = new THREE.Vector3();
  private readonly tempTarget = new THREE.Vector3();

  // Player race progress
  public currentLap = 1;
  public nextCheckpointIndex = 1;
  public passedCountThisLap = 0;

  // Off-course warning detection state
  private wrongWayTimer = 0;
  private wrongWayActive = false;
  private missedGateActive = false;
  private hasCrossedGatePlane = false;
  private prevAlongTangent: number | null = null;
  private offCourseWarning: OffCourseWarning = null;

  constructor(scene: THREE.Scene) {
    // Scenic closed-loop offshore racing circuit around the central lighthouse island
    const waypoints = [
      new THREE.Vector3(165, 0, 120),
      new THREE.Vector3(185, 0, -45),
      new THREE.Vector3(130, 0, -185),
      new THREE.Vector3(-10, 0, -215),
      new THREE.Vector3(-155, 0, -150),
      new THREE.Vector3(-200, 0, -10),
      new THREE.Vector3(-145, 0, 145),
      new THREE.Vector3(-15, 0, 210),
      new THREE.Vector3(110, 0, 195),
    ];

    this.curve = new THREE.CatmullRomCurve3(waypoints, true, 'catmullrom', 0.5);
    this.courseLength = this.curve.getLength();

    // Precompute uniform arc-length samples along the closed loop for accurate curve projection
    for (let i = 0; i < CURVE_SAMPLE_COUNT; i++) {
      this.curveSamples.push(this.curve.getPointAt(i / CURVE_SAMPLE_COUNT));
    }

    // Build 12 checkpoint gates evenly spaced along the loop (gate 0 is Start/Finish)
    const numGates = 12;
    const gateWidth = 34;

    for (let i = 0; i < numGates; i++) {
      const t = i / numGates;
      const center = this.curve.getPointAt(t);
      const tangent = this.curve.getTangentAt(t).normalize();
      const right = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();

      const leftBasePos = center.clone().addScaledVector(right, -gateWidth * 0.5);
      const rightBasePos = center.clone().addScaledVector(right, gateWidth * 0.5);

      const leftBuoy = this.createBuoy(0xef4444, i === 0);
      const rightBuoy = this.createBuoy(0x22c55e, i === 0);
      leftBuoy.position.copy(leftBasePos);
      rightBuoy.position.copy(rightBasePos);
      scene.add(leftBuoy);
      scene.add(rightBuoy);

      // Translucent floating beacon ring above the active checkpoint
      const beaconGeo = new THREE.TorusGeometry(4.2, 0.32, 10, 28);
      const beaconMat = new THREE.MeshBasicMaterial({
        color: i === 0 ? 0xfacc15 : 0x38bdf8,
        transparent: true,
        opacity: 0.25,
      });
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.set(center.x, 9.5, center.z);
      beacon.lookAt(center.x + tangent.x, 9.5, center.z + tangent.z);
      scene.add(beacon);

      this.checkpoints.push({
        center,
        tangent,
        right,
        width: gateWidth,
        leftBuoy,
        rightBuoy,
        beacon,
        leftBasePos,
        rightBasePos,
      });

      this.buoyWobbles.push({
        leftTilt: 0,
        leftTiltVel: 0,
        rightTilt: 0,
        rightTiltVel: 0,
      });

      // Solid buoy colliders matching the 1.45m float cylinder while keeping the 34m gate corridor wide open
      this.obstacleColliders.push({
        x: leftBasePos.x,
        z: leftBasePos.z,
        radius: 1.45,
        kind: 'buoy',
        restitution: 0.52,
        friction: 0.12,
        gateIndex: i,
        buoySide: 'left',
      });
      this.obstacleColliders.push({
        x: rightBasePos.x,
        z: rightBasePos.z,
        radius: 1.45,
        kind: 'buoy',
        restitution: 0.52,
        friction: 0.12,
        gateIndex: i,
        buoySide: 'right',
      });
    }

    // Build floating Start/Finish Gantry Arch at gate 0
    this.buildStartArch(scene, this.checkpoints[0]);

    // Position player just behind the start line facing gate 1
    const startGate = this.checkpoints[0];
    this.startPosition.copy(startGate.center).addScaledVector(startGate.tangent, -14);
    this.startHeading = Math.atan2(-startGate.tangent.x, -startGate.tangent.z);

    // 3D Floating Next-Checkpoint Chevron indicator above the boat
    const guideAssets = this.createGuideArrow();
    this.guideArrow = guideAssets.group;
    this.guideChevronMat = guideAssets.chevronMat;
    scene.add(this.guideArrow);

    // Tall vertical amber light beacon above the active checkpoint gate (>= 24 m tall)
    const beamAssets = this.createActiveBeaconBeam();
    this.activeBeaconBeam = beamAssets.group;
    this.beaconInnerMat = beamAssets.innerMat;
    this.beaconOuterMat = beamAssets.outerMat;
    scene.add(this.activeBeaconBeam);

    // Spawn 2 AI rival speedboats on the starting grid
    const defaultSpeeds = DIFFICULTY_RIVAL_SPEEDS[this.difficulty];
    const rivalConfigs = [
      { primary: 0x0ea5e9, accent: 0x38bdf8, speed: defaultSpeeds[0], laneOffset: -7.5, color: '#38bdf8' },
      { primary: 0x10b981, accent: 0xfde047, speed: defaultSpeeds[1], laneOffset: 7.5, color: '#34d399' },
    ];

    for (const cfg of rivalConfigs) {
      const visuals = createSpeedboatMesh(cfg.primary, cfg.accent);
      scene.add(visuals.root);
      this.rivals.push({
        mesh: visuals.root,
        propellers: visuals.propellers,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        t: 0.992,
        lapsCompleted: -1,
        baseSpeed: cfg.speed,
        laneOffset: cfg.laneOffset,
        color: cfg.color,
        heading: this.startHeading,
        collisionBody: {
          x: 0,
          z: 0,
          vx: 0,
          vz: 0,
          heading: this.startHeading,
          halfLength: BOAT_HALF_LENGTH,
          radius: BOAT_RADIUS,
          mass: BOAT_MASS,
          impactYawRate: 0,
          impactRoll: 0,
          impactPitch: 0,
        },
      });
    }

    this.reset();
  }

  public setDifficulty(difficulty: Difficulty): void {
    this.difficulty = difficulty;
    const speeds = DIFFICULTY_RIVAL_SPEEDS[difficulty];
    this.rivals.forEach((rival, idx) => {
      rival.baseSpeed = speeds[idx] ?? speeds[speeds.length - 1];
    });
  }

  public getDifficulty(): Difficulty {
    return this.difficulty;
  }

  private createBuoy(colorHex: number, isStart: boolean): THREE.Group {
    const group = new THREE.Group();
    const baseMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.35, metalness: 0.1 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });

    const floatBody = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.45, 2.2, 12), baseMat);
    floatBody.position.y = 0.6;
    group.add(floatBody);

    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.15, 0.7, 12), whiteMat);
    stripe.position.y = 1.95;
    group.add(stripe);

    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.05, 2.1, 12), baseMat);
    cone.position.y = 3.35;
    group.add(cone);

    const beaconTop = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 8, 8),
      new THREE.MeshBasicMaterial({ color: isStart ? 0xfacc15 : colorHex })
    );
    beaconTop.position.y = 4.65;
    group.add(beaconTop);

    return group;
  }

  private buildStartArch(scene: THREE.Scene, gate: CheckpointGate): void {
    const arch = new THREE.Group();
    arch.position.copy(gate.center);
    const angle = Math.atan2(-gate.tangent.x, -gate.tangent.z);
    arch.rotation.y = angle;

    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.5 });
    const bannerMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xd97706,
      emissiveIntensity: 0.35,
      roughness: 0.35,
    });

    const halfW = gate.width * 0.5 + 2.5;
    for (const side of [-1, 1]) {
      const pontoon = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.4, 7.0), pillarMat);
      pontoon.position.set(side * halfW, 0.4, 0);
      arch.add(pontoon);

      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.85, 14, 10), pillarMat);
      tower.position.set(side * halfW, 7.4, 0);
      arch.add(tower);

      // Two circle colliders along each 3.4m x 7.0m pontoon/pillar footprint (outside the buoy corridor)
      for (const zOffset of [-1.8, 1.8]) {
        const px = gate.center.x + gate.right.x * (side * halfW) + gate.tangent.x * zOffset;
        const pz = gate.center.z + gate.right.z * (side * halfW) + gate.tangent.z * zOffset;
        this.obstacleColliders.push({
          x: px,
          z: pz,
          radius: 1.75,
          kind: 'pillar',
          restitution: 0.35,
          friction: 0.25,
        });
      }
    }

    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 1.4, 2.2, 1.2), bannerMat);
    crossbar.position.set(0, 14.2, 0);
    arch.add(crossbar);

    scene.add(arch);
  }

  private createGuideArrow(): { group: THREE.Group; chevronMat: THREE.MeshStandardMaterial } {
    const group = new THREE.Group();

    // Flat, wide V-shaped blue chevron pointing along -Z
    const chevronShape = new THREE.Shape();
    chevronShape.moveTo(0, 1.05);       // sharp forward tip
    chevronShape.lineTo(1.38, -0.58);   // right outer wing
    chevronShape.lineTo(0.95, -0.88);   // right inner notch
    chevronShape.lineTo(0, 0.22);       // inner V apex
    chevronShape.lineTo(-0.95, -0.88);  // left inner notch
    chevronShape.lineTo(-1.38, -0.58);  // left outer wing
    chevronShape.closePath();

    const chevronGeo = new THREE.ExtrudeGeometry(chevronShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.03,
      bevelSegments: 1,
    });
    chevronGeo.rotateX(-Math.PI / 2);
    chevronGeo.translate(0, -0.07, 0);

    const chevronMat = new THREE.MeshStandardMaterial({
      color: 0x00e5ff,
      emissive: 0x0284c7,
      emissiveIntensity: 0.72,
      roughness: 0.22,
      metalness: 0.12,
    });
    const chevronMesh = new THREE.Mesh(chevronGeo, chevronMat);

    // High-contrast dark backing plate slightly below for crisp edge readability over sky/foam
    const backingMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.75,
    });
    const backingMesh = new THREE.Mesh(chevronGeo, backingMat);
    backingMesh.scale.set(1.07, 0.85, 1.07);
    backingMesh.position.set(0, -0.09, 0.03);

    // Tilt slightly toward the chase camera so the flat V-chevron reads unmistakably from behind
    const tiltPivot = new THREE.Group();
    tiltPivot.rotation.x = 0.34;
    tiltPivot.add(backingMesh);
    tiltPivot.add(chevronMesh);
    group.add(tiltPivot);

    return { group, chevronMat };
  }

  private createActiveBeaconBeam(): {
    group: THREE.Group;
    innerMat: THREE.MeshBasicMaterial;
    outerMat: THREE.MeshBasicMaterial;
  } {
    const group = new THREE.Group();

    // Vertical fade alpha texture (bright at base, fading smoothly to transparent at top)
    const gradCanvas = document.createElement('canvas');
    gradCanvas.width = 1;
    gradCanvas.height = 64;
    const gCtx = gradCanvas.getContext('2d');
    if (gCtx) {
      const grad = gCtx.createLinearGradient(0, 0, 0, 64);
      grad.addColorStop(0.0, 'rgb(0, 0, 0)');
      grad.addColorStop(0.28, 'rgb(90, 90, 90)');
      grad.addColorStop(0.7, 'rgb(215, 215, 215)');
      grad.addColorStop(0.92, 'rgb(255, 255, 255)');
      grad.addColorStop(1.0, 'rgb(180, 180, 180)');
      gCtx.fillStyle = grad;
      gCtx.fillRect(0, 0, 1, 64);
    }
    const alphaTex = new THREE.CanvasTexture(gradCanvas);
    alphaTex.wrapS = THREE.ClampToEdgeWrapping;
    alphaTex.wrapT = THREE.ClampToEdgeWrapping;

    const innerGeo = new THREE.CylinderGeometry(0.45, 1.25, 24, 16, 1, true);
    innerGeo.translate(0, 12, 0);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0.56,
      alphaMap: alphaTex,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const innerBeam = new THREE.Mesh(innerGeo, innerMat);
    innerBeam.renderOrder = 2;
    group.add(innerBeam);

    const outerGeo = new THREE.CylinderGeometry(1.35, 2.75, 26, 16, 1, true);
    outerGeo.translate(0, 13, 0);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xffb800,
      transparent: true,
      opacity: 0.28,
      alphaMap: alphaTex,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const outerBeam = new THREE.Mesh(outerGeo, outerMat);
    outerBeam.renderOrder = 1;
    group.add(outerBeam);

    return { group, innerMat, outerMat };
  }

  public reset(): void {
    this.currentLap = 1;
    this.nextCheckpointIndex = 1;
    this.passedCountThisLap = 0;
    this.clearOffCourseState();

    // Reset buoy wobble state
    for (let i = 0; i < this.buoyWobbles.length; i++) {
      const w = this.buoyWobbles[i];
      w.leftTilt = 0;
      w.leftTiltVel = 0;
      w.rightTilt = 0;
      w.rightTiltVel = 0;
    }

    // Reset AI rivals onto starting grid (just behind start line so first crossing wraps to lap 0)
    this.rivals.forEach((rival, idx) => {
      rival.t = 0.992 - idx * 0.004;
      rival.lapsCompleted = -1;
      this.curve.getPointAt(rival.t, this.tempPoint);
      this.curve.getTangentAt(rival.t, this.tempTangent).normalize();
      this.tempRight.set(-this.tempTangent.z, 0, this.tempTangent.x).normalize();

      rival.position.set(
        this.tempPoint.x + this.tempRight.x * rival.laneOffset,
        0.25,
        this.tempPoint.z + this.tempRight.z * rival.laneOffset
      );
      rival.velocity.set(0, 0, 0);
      rival.heading = Math.atan2(-this.tempTangent.x, -this.tempTangent.z);

      const b = rival.collisionBody;
      b.x = rival.position.x;
      b.z = rival.position.z;
      b.vx = 0;
      b.vz = 0;
      b.heading = rival.heading;
      b.impactYawRate = 0;
      b.impactRoll = 0;
      b.impactPitch = 0;

      rival.mesh.position.copy(rival.position);
      rival.mesh.rotation.set(0, rival.heading, 0);
    });
    this.updateBeaconHighlights();
  }

  public clearOffCourseState(): void {
    this.wrongWayTimer = 0;
    this.wrongWayActive = false;
    this.missedGateActive = false;
    this.hasCrossedGatePlane = false;
    this.prevAlongTangent = null;
    this.offCourseWarning = null;
    this.updateGuideChevronStyle(false);
  }

  private updateGuideChevronStyle(isOffCourse: boolean): void {
    if (isOffCourse) {
      this.guideChevronMat.color.setHex(0xffb800);
      this.guideChevronMat.emissive.setHex(0xd97706);
      this.guideChevronMat.emissiveIntensity = 0.85;
    } else {
      this.guideChevronMat.color.setHex(0x00e5ff);
      this.guideChevronMat.emissive.setHex(0x0284c7);
      this.guideChevronMat.emissiveIntensity = 0.72;
    }
  }

  public getLastPassedGateTransform(): { position: THREE.Vector3; heading: number } {
    const count = this.checkpoints.length;
    const lastIndex = (this.nextCheckpointIndex - 1 + count) % count;
    const lastGate = this.checkpoints[lastIndex];
    const nextGate = this.checkpoints[this.nextCheckpointIndex];
    const dx = nextGate.center.x - lastGate.center.x;
    const dz = nextGate.center.z - lastGate.center.z;
    const heading = Math.atan2(-dx, -dz);
    return {
      position: lastGate.center.clone(),
      heading,
    };
  }

  public triggerBuoyImpact(gateIndex: number, side: 'left' | 'right', intensity: number): void {
    const wobble = this.buoyWobbles[gateIndex];
    if (!wobble) return;
    const kick = THREE.MathUtils.clamp(intensity, 0.2, 1.0) * 5.2;
    if (side === 'left') {
      wobble.leftTiltVel = THREE.MathUtils.clamp(wobble.leftTiltVel + kick, -6.5, 6.5);
    } else {
      wobble.rightTiltVel = THREE.MathUtils.clamp(wobble.rightTiltVel - kick, -6.5, 6.5);
    }
  }

  public getRivalCount(): number {
    return this.rivals.length;
  }

  public getRivalBody(index: number): CollisionBody {
    return this.rivals[index].collisionBody;
  }

  public updateRivals(dt: number, time: number, isRacing: boolean): void {
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      const b = r.collisionBody;

      // Smoothly decay impact rotational kicks on rivals
      b.impactYawRate *= Math.exp(-6.0 * dt);
      b.impactRoll *= Math.exp(-5.0 * dt);
      b.impactPitch *= Math.exp(-5.5 * dt);
      if (Math.abs(b.impactYawRate) < 1e-4) b.impactYawRate = 0;
      if (Math.abs(b.impactRoll) < 1e-4) b.impactRoll = 0;
      if (Math.abs(b.impactPitch) < 1e-4) b.impactPitch = 0;

      if (isRacing) {
        const speedWave = 1 + Math.sin(time * 0.7 + i * 2.4) * 0.08;
        const targetSpeed = r.baseSpeed * speedWave;

        // Steer toward a point ~36m ahead along the rival's lane so collision impulses
        // visibly deflect the boat before it smoothly recovers onto its racing line
        const lookAheadT = (r.t + 36 / this.courseLength) % 1;
        this.curve.getPointAt(lookAheadT, this.tempPoint);
        this.curve.getTangentAt(lookAheadT, this.tempTangent).normalize();
        this.tempRight.set(-this.tempTangent.z, 0, this.tempTangent.x).normalize();

        this.tempTarget.set(
          this.tempPoint.x + this.tempRight.x * r.laneOffset,
          0,
          this.tempPoint.z + this.tempRight.z * r.laneOffset
        );

        const toX = this.tempTarget.x - r.position.x;
        const toZ = this.tempTarget.z - r.position.z;
        const toLen = Math.hypot(toX, toZ);
        const dirX = toLen > 0.01 ? toX / toLen : this.tempTangent.x;
        const dirZ = toLen > 0.01 ? toZ / toLen : this.tempTangent.z;

        const desiredVx = dirX * targetSpeed;
        const desiredVz = dirZ * targetSpeed;
        const accelBlend = 1 - Math.exp(-3.4 * dt);
        r.velocity.x += (desiredVx - r.velocity.x) * accelBlend;
        r.velocity.z += (desiredVz - r.velocity.z) * accelBlend;

        r.position.x += r.velocity.x * dt;
        r.position.z += r.velocity.z * dt;

        const speed = Math.hypot(r.velocity.x, r.velocity.z);
        if (speed > 0.5) {
          const desiredHeading = Math.atan2(-r.velocity.x, -r.velocity.z);
          const diff = wrapAngleDelta(desiredHeading - r.heading);
          r.heading += diff * Math.min(1, dt * 6.5);
        }
        r.heading += b.impactYawRate * dt;
      }

      b.x = r.position.x;
      b.z = r.position.z;
      b.vx = r.velocity.x;
      b.vz = r.velocity.z;
      b.heading = r.heading;
    }
  }

  public syncRivalsAfterCollision(dt: number, time: number, water: OceanWater, isRacing: boolean): void {
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      const b = r.collisionBody;

      r.position.x = b.x;
      r.position.z = b.z;
      r.velocity.x = b.vx;
      r.velocity.z = b.vz;

      if (isRacing) {
        const prevT = r.t;
        const newT = this.projectPositionToCurveT(r.position, prevT);
        if (prevT > 0.85 && newT < 0.15) {
          r.lapsCompleted++;
        } else if (prevT < 0.15 && newT > 0.85) {
          r.lapsCompleted--;
        }
        r.t = newT;
      }

      const y = water.getWaveHeight(r.position.x, r.position.z, time) + 0.25;
      r.position.y = y;

      r.mesh.position.set(r.position.x, y, r.position.z);
      r.mesh.rotation.set(
        (isRacing ? 0.11 + Math.sin(time * 3 + i) * 0.04 : 0) + b.impactPitch,
        r.heading,
        Math.sin(time * 2.2 + i) * 0.06 + b.impactRoll
      );

      for (const prop of r.propellers) {
        prop.rotation.z += (isRacing ? 28 : 4) * dt;
      }
    }
  }

  public update(
    dt: number,
    time: number,
    water: OceanWater,
    playerPos: THREE.Vector3,
    isRacing: boolean,
    playerHeading = 0,
    playerVelocity?: THREE.Vector3
  ): {
    checkpointPassed: boolean;
    cleanGatePass: boolean;
    lapCompleted: boolean;
    raceFinished: boolean;
    offCourseWarning: OffCourseWarning;
  } {
    // Animate bobbing buoys (plus spring-damped impact wobble) and active checkpoint beacon
    for (let i = 0; i < this.checkpoints.length; i++) {
      const gate = this.checkpoints[i];
      const wobble = this.buoyWobbles[i];

      // Spring-damper for buoy impact wobble
      wobble.leftTiltVel += (-32 * wobble.leftTilt - 4.2 * wobble.leftTiltVel) * dt;
      wobble.leftTilt += wobble.leftTiltVel * dt;
      wobble.rightTiltVel += (-32 * wobble.rightTilt - 4.2 * wobble.rightTiltVel) * dt;
      wobble.rightTilt += wobble.rightTiltVel * dt;

      const ly = water.getWaveHeight(gate.leftBasePos.x, gate.leftBasePos.z, time);
      const ry = water.getWaveHeight(gate.rightBasePos.x, gate.rightBasePos.z, time);
      gate.leftBuoy.position.y = ly - 0.1;
      gate.rightBuoy.position.y = ry - 0.1;
      gate.leftBuoy.rotation.z = Math.sin(time * 2.1 + i) * 0.12 + wobble.leftTilt;
      gate.rightBuoy.rotation.z = Math.cos(time * 2.0 + i) * 0.12 + wobble.rightTilt;

      if (i === this.nextCheckpointIndex) {
        gate.beacon.position.y = 9.8 + Math.sin(time * 3.8) * 1.1;
        gate.beacon.rotation.z = time * 1.5;
      }
    }

    // Animate tall vertical amber light beacon at the active checkpoint gate
    const activeGate = this.checkpoints[this.nextCheckpointIndex];
    const activeWaterY = water.getWaveHeight(activeGate.center.x, activeGate.center.z, time);
    this.activeBeaconBeam.position.set(activeGate.center.x, activeWaterY - 0.2, activeGate.center.z);
    const pulse = 0.5 + 0.5 * Math.sin(time * 3.2);
    this.beaconInnerMat.opacity = 0.48 + pulse * 0.16;
    this.beaconOuterMat.opacity = 0.22 + pulse * 0.1;
    const beamScale = 1 + pulse * 0.08;
    this.activeBeaconBeam.scale.set(beamScale, 1, beamScale);

    // Update 3D guidance chevron above player boat pointing to the next gate
    const targetGate = this.checkpoints[this.nextCheckpointIndex];
    this.guideArrow.visible = isRacing;
    if (isRacing) {
      this.guideArrow.position.set(playerPos.x, playerPos.y + 4.35 + Math.sin(time * 4.0) * 0.1, playerPos.z);
      const dx = targetGate.center.x - playerPos.x;
      const dz = targetGate.center.z - playerPos.z;
      this.guideArrow.rotation.y = Math.atan2(-dx, -dz);
    }

    // Check player checkpoint gate crossing
    let checkpointPassed = false;
    let cleanGatePass = false;
    let lapCompleted = false;
    let raceFinished = false;

    if (isRacing) {
      const dx = playerPos.x - targetGate.center.x;
      const dz = playerPos.z - targetGate.center.z;
      const distToGate = Math.hypot(dx, dz);
      const captureRadius = targetGate.width * 0.65;

      if (distToGate < captureRadius) {
        checkpointPassed = true;
        // Clean pass if passing inside the red/green buoy corridor
        const lateralOffset = Math.abs(dx * targetGate.right.x + dz * targetGate.right.z);
        cleanGatePass = lateralOffset <= targetGate.width * 0.48;
        this.passedCountThisLap++;

        if (this.nextCheckpointIndex === 0) {
          // Crossed Start/Finish line completing a lap
          lapCompleted = true;
          if (this.currentLap >= this.totalLaps) {
            raceFinished = true;
          } else {
            this.currentLap++;
            this.passedCountThisLap = 0;
          }
        }

        this.nextCheckpointIndex = (this.nextCheckpointIndex + 1) % this.checkpoints.length;
        this.clearOffCourseState();
        this.updateBeaconHighlights();
      } else {
        // Off-course detection: missed gate and wrong-way travel
        const fwdX = -Math.sin(playerHeading);
        const fwdZ = -Math.cos(playerHeading);
        const toGateNormX = distToGate > 1e-4 ? -dx / distToGate : targetGate.tangent.x;
        const toGateNormZ = distToGate > 1e-4 ? -dz / distToGate : targetGate.tangent.z;
        const facingGateDot = fwdX * toGateNormX + fwdZ * toGateNormZ;
        const headingTangentDot = fwdX * targetGate.tangent.x + fwdZ * targetGate.tangent.z;

        const vx = playerVelocity ? playerVelocity.x : 0;
        const vz = playerVelocity ? playerVelocity.z : 0;
        const speed = Math.hypot(vx, vz);
        const velDotTangent =
          speed > 1.5 ? (vx * targetGate.tangent.x + vz * targetGate.tangent.z) / speed : 0;
        const velDotToGate =
          speed > 1.5 ? (vx * toGateNormX + vz * toGateNormZ) / speed : 0;
        const radialVel = distToGate > 1e-4 ? (dx * vx + dz * vz) / distToGate : 0;

        // 1. Missed gate: crossed past active gate plane outside 22.1m capture radius and moving away
        const alongTangent = dx * targetGate.tangent.x + dz * targetGate.tangent.z;
        if (this.prevAlongTangent !== null && this.prevAlongTangent <= 0 && alongTangent > 0) {
          this.hasCrossedGatePlane = true;
        }
        this.prevAlongTangent = alongTangent;

        if (
          (this.hasCrossedGatePlane || (alongTangent > 6 && distToGate < 260)) &&
          alongTangent > 0 &&
          radialVel > 1.0 &&
          facingGateDot < 0.35
        ) {
          this.missedGateActive = true;
        }

        // 2. Wrong way: moving opposite the active gate tangent or turned away from the active gate for > 0.6s
        const movingOppositeTangent = speed > 1.5 && velDotTangent < -0.35 && velDotToGate < 0.25;
        const turnedAwayFromGate = headingTangentDot < -0.4 && facingGateDot < -0.25;
        if (movingOppositeTangent || turnedAwayFromGate) {
          this.wrongWayTimer += dt;
          if (this.wrongWayTimer > 0.6) {
            this.wrongWayActive = true;
          }
        } else {
          this.wrongWayTimer = 0;
        }

        // Clear immediately once the player faces the active gate again (and isn't reversing away)
        if (facingGateDot >= 0.4 && velDotToGate >= -0.2) {
          this.wrongWayTimer = 0;
          this.wrongWayActive = false;
          this.missedGateActive = false;
        }

        this.offCourseWarning = this.missedGateActive
          ? 'missed-gate'
          : this.wrongWayActive
            ? 'wrong-way'
            : null;
        this.updateGuideChevronStyle(this.offCourseWarning !== null);
      }
    } else if (this.offCourseWarning !== null) {
      this.clearOffCourseState();
    }

    return {
      checkpointPassed,
      cleanGatePass,
      lapCompleted,
      raceFinished,
      offCourseWarning: this.offCourseWarning,
    };
  }

  private updateBeaconHighlights(): void {
    for (let i = 0; i < this.checkpoints.length; i++) {
      const mat = this.checkpoints[i].beacon.material as THREE.MeshBasicMaterial;
      if (i === this.nextCheckpointIndex) {
        mat.opacity = 0.92;
        mat.color.setHex(i === 0 ? 0xfacc15 : 0xffb800);
        this.checkpoints[i].beacon.scale.setScalar(1.35);
      } else {
        mat.opacity = 0.14;
        mat.color.setHex(0x94a3b8);
        this.checkpoints[i].beacon.scale.setScalar(0.85);
      }
    }

    const activeGate = this.checkpoints[this.nextCheckpointIndex];
    if (activeGate) {
      this.activeBeaconBeam.position.set(activeGate.center.x, 0, activeGate.center.z);
    }
  }

  public getDistanceToNextGate(playerPos: THREE.Vector3): number {
    const targetGate = this.checkpoints[this.nextCheckpointIndex];
    return Math.hypot(targetGate.center.x - playerPos.x, targetGate.center.z - playerPos.z);
  }

  /**
   * Projects an XZ world position onto the closed course curve around `hintT`,
   * returning a continuous arc-length parameter u in [0, 1).
   */
  private projectPositionToCurveT(pos: THREE.Vector3, hintT: number): number {
    const n = this.curveSamples.length;
    const centerIdx = Math.floor((((hintT % 1) + 1) % 1) * n);
    // Search +/- 75 samples (~21% of track in each direction) around the current gate segment
    const halfWindow = 75;

    let bestDistSq = Infinity;
    let bestU = ((hintT % 1) + 1) % 1;

    for (let offset = -halfWindow; offset <= halfWindow; offset++) {
      const idxA = ((centerIdx + offset) % n + n) % n;
      const idxB = (idxA + 1) % n;
      const a = this.curveSamples[idxA];
      const b = this.curveSamples[idxB];

      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const abLenSq = abx * abx + abz * abz;
      const apx = pos.x - a.x;
      const apz = pos.z - a.z;
      const alpha = abLenSq > 1e-6 ? THREE.MathUtils.clamp((apx * abx + apz * abz) / abLenSq, 0, 1) : 0;

      const cx = a.x + abx * alpha;
      const cz = a.z + abz * alpha;
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      const distSq = dx * dx + dz * dz;

      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestU = ((idxA + alpha) / n) % 1;
      }
    }

    return bestU;
  }

  /**
   * Returns total race distance along the course curve in meters (0 at start line,
   * negative on the starting grid behind the start line, increasing continuously across laps).
   */
  public getPlayerCourseProgress(playerPos: THREE.Vector3): number {
    const numGates = this.checkpoints.length;
    const baseLap = this.currentLap - 1;
    const expectedU = (this.passedCountThisLap + 0.25) / numGates;
    const u = this.projectPositionToCurveT(playerPos, expectedU);
    const unwrappedLaps = Math.round(baseLap + expectedU - u) + u;
    return unwrappedLaps * this.courseLength;
  }

  /**
   * Returns a rival's total race distance along the course curve in meters,
   * measured identically to getPlayerCourseProgress.
   */
  public getRivalCourseProgress(rivalIndex: number): number {
    const r = this.rivals[rivalIndex];
    if (!r) return 0;
    return (r.lapsCompleted + r.t) * this.courseLength;
  }

  public getPlayerRank(playerPos: THREE.Vector3): number {
    const playerProgress = this.getPlayerCourseProgress(playerPos);

    let rank = 1;
    for (let i = 0; i < this.rivals.length; i++) {
      const rivalProgress = this.getRivalCourseProgress(i);
      if (rivalProgress > playerProgress) {
        rank++;
      }
    }
    return rank;
  }

  public getTotalRacers(): number {
    return this.rivals.length + 1;
  }

  public getMinimapRacers(playerPos: THREE.Vector3, playerHeading: number): MinimapRacer[] {
    const list: MinimapRacer[] = this.rivals.map((r) => ({
      x: r.mesh.position.x,
      z: r.mesh.position.z,
      heading: r.heading,
      color: r.color,
      isPlayer: false,
    }));
    list.push({
      x: playerPos.x,
      z: playerPos.z,
      heading: playerHeading,
      color: '#ff6b2b',
      isPlayer: true,
    });
    return list;
  }

  public getCourseOutlinePoints(): THREE.Vector3[] {
    return this.curve.getPoints(72);
  }
}
