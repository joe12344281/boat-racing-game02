import * as THREE from 'three';
import { CheckpointGate, MinimapRacer } from './types';
import { createSpeedboatMesh } from './Speedboat';
import { OceanWater } from './Water';

interface RivalBoat {
  mesh: THREE.Group;
  propellers: THREE.Object3D[];
  t: number; // 0..1 spline parameter
  lapsCompleted: number;
  baseSpeed: number;
  laneOffset: number;
  color: string;
  heading: number;
}

export class RaceCourse {
  public readonly curve: THREE.CatmullRomCurve3;
  public readonly checkpoints: CheckpointGate[] = [];
  public readonly totalLaps = 3;
  public readonly startPosition = new THREE.Vector3();
  public startHeading = 0;

  private readonly guideArrow: THREE.Group;
  private readonly rivals: RivalBoat[] = [];
  private readonly courseLength: number;

  // Player race progress
  public currentLap = 1;
  public nextCheckpointIndex = 1;
  public passedCountThisLap = 0;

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
        index: i,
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
    }

    // Build floating Start/Finish Gantry Arch at gate 0
    this.buildStartArch(scene, this.checkpoints[0]);

    // Position player just behind the start line facing gate 1
    const startGate = this.checkpoints[0];
    this.startPosition.copy(startGate.center).addScaledVector(startGate.tangent, -14);
    this.startHeading = Math.atan2(-startGate.tangent.x, -startGate.tangent.z);

    // 3D Floating Next-Checkpoint Arrow indicator above the boat
    this.guideArrow = this.createGuideArrow();
    scene.add(this.guideArrow);

    // Spawn 2 AI rival speedboats on the starting grid
    const rivalConfigs = [
      { primary: 0x0ea5e9, accent: 0x38bdf8, speed: 34.5, laneOffset: -7.5, color: '#38bdf8' },
      { primary: 0x10b981, accent: 0xfde047, speed: 31.8, laneOffset: 7.5, color: '#34d399' },
    ];

    for (const cfg of rivalConfigs) {
      const visuals = createSpeedboatMesh(cfg.primary, cfg.accent);
      scene.add(visuals.root);
      this.rivals.push({
        mesh: visuals.root,
        propellers: visuals.propellers,
        t: 0.992,
        lapsCompleted: -1,
        baseSpeed: cfg.speed,
        laneOffset: cfg.laneOffset,
        color: cfg.color,
        heading: this.startHeading,
      });
    }

    this.reset();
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
    }

    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 1.4, 2.2, 1.2), bannerMat);
    crossbar.position.set(0, 14.2, 0);
    arch.add(crossbar);

    scene.add(arch);
  }

  private createGuideArrow(): THREE.Group {
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.65,
      roughness: 0.25,
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.65, 1.6, 8), mat);
    cone.rotation.x = -Math.PI / 2;
    cone.position.z = -0.8;
    group.add(cone);

    const stem = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.22, 1.2), mat);
    stem.position.z = 0.4;
    group.add(stem);

    return group;
  }

  public reset(): void {
    this.currentLap = 1;
    this.nextCheckpointIndex = 1;
    this.passedCountThisLap = 0;

    // Reset AI rivals onto starting grid (just behind start line so first crossing wraps to lap 0)
    this.rivals.forEach((rival, idx) => {
      rival.t = 0.992 - idx * 0.004;
      rival.lapsCompleted = -1;
    });
    this.updateBeaconHighlights();
  }

  public update(
    dt: number,
    time: number,
    water: OceanWater,
    playerPos: THREE.Vector3,
    isRacing: boolean
  ): { checkpointPassed: boolean; lapCompleted: boolean; raceFinished: boolean } {
    // Animate bobbing buoys and active checkpoint beacon
    for (let i = 0; i < this.checkpoints.length; i++) {
      const gate = this.checkpoints[i];
      const ly = water.getWaveHeight(gate.leftBasePos.x, gate.leftBasePos.z, time);
      const ry = water.getWaveHeight(gate.rightBasePos.x, gate.rightBasePos.z, time);
      gate.leftBuoy.position.y = ly - 0.1;
      gate.rightBuoy.position.y = ry - 0.1;
      gate.leftBuoy.rotation.z = Math.sin(time * 2.1 + i) * 0.12;
      gate.rightBuoy.rotation.z = Math.cos(time * 2.0 + i) * 0.12;

      if (i === this.nextCheckpointIndex) {
        gate.beacon.position.y = 9.8 + Math.sin(time * 3.8) * 1.1;
        gate.beacon.rotation.z = time * 1.5;
      }
    }

    // Update 3D guidance arrow above player boat pointing to the next gate
    const targetGate = this.checkpoints[this.nextCheckpointIndex];
    this.guideArrow.visible = isRacing;
    if (isRacing) {
      this.guideArrow.position.set(playerPos.x, playerPos.y + 4.4, playerPos.z);
      const dx = targetGate.center.x - playerPos.x;
      const dz = targetGate.center.z - playerPos.z;
      this.guideArrow.rotation.y = Math.atan2(-dx, -dz);
    }

    // Update AI rivals
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      if (isRacing) {
        const speedWave = 1 + Math.sin(time * 0.7 + i * 2.4) * 0.08;
        const deltaT = (r.baseSpeed * speedWave * dt) / this.courseLength;
        const prevT = r.t;
        r.t = (r.t + deltaT) % 1;
        if (prevT > 0.9 && r.t < 0.1) {
          r.lapsCompleted++;
        }
      }

      const pt = this.curve.getPointAt(r.t);
      const tan = this.curve.getTangentAt(r.t).normalize();
      const right = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

      const x = pt.x + right.x * r.laneOffset;
      const z = pt.z + right.z * r.laneOffset;
      const y = water.getWaveHeight(x, z, time) + 0.25;
      r.heading = Math.atan2(-tan.x, -tan.z);

      r.mesh.position.set(x, y, z);
      r.mesh.rotation.set(
        isRacing ? 0.11 + Math.sin(time * 3 + i) * 0.04 : 0,
        r.heading,
        Math.sin(time * 2.2 + i) * 0.06
      );

      for (const prop of r.propellers) {
        prop.rotation.z += (isRacing ? 28 : 4) * dt;
      }
    }

    // Check player checkpoint gate crossing
    let checkpointPassed = false;
    let lapCompleted = false;
    let raceFinished = false;

    if (isRacing) {
      const distToGate = Math.hypot(
        playerPos.x - targetGate.center.x,
        playerPos.z - targetGate.center.z
      );

      if (distToGate < targetGate.width * 0.65) {
        checkpointPassed = true;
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
        this.updateBeaconHighlights();
      }
    }

    return { checkpointPassed, lapCompleted, raceFinished };
  }

  private updateBeaconHighlights(): void {
    for (let i = 0; i < this.checkpoints.length; i++) {
      const mat = this.checkpoints[i].beacon.material as THREE.MeshBasicMaterial;
      if (i === this.nextCheckpointIndex) {
        mat.opacity = 0.92;
        mat.color.setHex(i === 0 ? 0xfacc15 : 0x38bdf8);
        this.checkpoints[i].beacon.scale.setScalar(1.35);
      } else {
        mat.opacity = 0.14;
        mat.color.setHex(0x94a3b8);
        this.checkpoints[i].beacon.scale.setScalar(0.85);
      }
    }
  }

  public getPlayerRank(playerPos: THREE.Vector3): number {
    const nextGate = this.checkpoints[this.nextCheckpointIndex];
    const distToNext = Math.hypot(playerPos.x - nextGate.center.x, playerPos.z - nextGate.center.z);
    const gateFraction = Math.max(0, 1 - distToNext / 140);
    const playerProgress =
      (this.currentLap - 1) * this.checkpoints.length + this.passedCountThisLap + gateFraction;

    let rank = 1;
    for (const r of this.rivals) {
      const rivalProgress = r.lapsCompleted * this.checkpoints.length + r.t * this.checkpoints.length;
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
