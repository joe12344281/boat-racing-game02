import * as THREE from 'three';
import { GRAVITY } from './config.js';
import { waterHeight } from './waves.js';

const MAX_THRUST_ACCEL = 4.6;
const TURN_RATE = 0.85;

function hullGeometry() {
  const s = new THREE.Shape();
  s.moveTo(0, 2.6);
  s.quadraticCurveTo(0.85, 1.2, 0.85, 0.2);
  s.lineTo(0.7, -1.7);
  s.quadraticCurveTo(0, -1.95, -0.7, -1.7);
  s.lineTo(-0.85, 0.2);
  s.quadraticCurveTo(-0.85, 1.2, 0, 2.6);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.85,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.12,
    bevelSegments: 2,
    steps: 1,
    curveSegments: 12,
  });
  geo.rotateX(Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const white = new THREE.Color(0xf4f6f8);
  const red = new THREE.Color(0xa32626);
  for (let i = 0; i < pos.count; i++) {
    const c = pos.getY(i) < -0.42 ? red : white;
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

export class Boat {
  constructor() {
    this.group = new THREE.Group();
    this.group.rotation.order = 'YXZ';
    this.position = new THREE.Vector3(0, 1, -145);
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.yawRate = 0;
    this.pitch = 0;
    this.roll = 0;
    this.throttle = 0;
    this.planing = 0;
    this.speed = 0;
    this.airborne = false;
    this.landingImpact = 0;
    this.buildModel();
    this.syncGroup();
  }

  buildModel() {
    const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.15 });
    const hull = new THREE.Mesh(hullGeometry(), hullMat);
    this.group.add(hull);

    const darkMat = new THREE.MeshStandardMaterial({ color: 0x23343f, roughness: 0.7 });
    const consoleMesh = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.5, 0.6), darkMat);
    consoleMesh.position.set(0, 0.35, 0.35);
    this.group.add(consoleMesh);

    const windshield = new THREE.Mesh(
      new THREE.BoxGeometry(0.8, 0.4, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x9fc8e8, transparent: true, opacity: 0.45, roughness: 0.1, metalness: 0.4 })
    );
    windshield.position.set(0, 0.75, 0.62);
    windshield.rotation.x = -0.45;
    this.group.add(windshield);

    const seatMat = new THREE.MeshStandardMaterial({ color: 0x8a2632, roughness: 0.8 });
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.3, 0.55), seatMat);
    seat.position.set(0, 0.2, -0.55);
    this.group.add(seat);
    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.45, 0.12), seatMat);
    backrest.position.set(0, 0.45, -0.85);
    this.group.add(backrest);

    const motorMat = new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.5, metalness: 0.6 });
    const motor = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.65, 0.4), motorMat);
    motor.position.set(0, 0.05, -1.95);
    this.group.add(motor);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.8, 8), motorMat);
    shaft.position.set(0, -0.55, -1.95);
    this.group.add(shaft);
  }

  update(dt, input, time) {
    this.throttle += (input.throttle - this.throttle) * Math.min(1, dt * 3);
    const steerRight = input.steer;

    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const rx = -Math.cos(this.yaw);
    const rz = Math.sin(this.yaw);

    const hs = Math.hypot(this.velocity.x, this.velocity.z);
    const targetPlaning = THREE.MathUtils.clamp((hs - 6) / 10, 0, 1);
    this.planing += (targetPlaning - this.planing) * Math.min(1, dt * 2);

    const forwardSpeed = this.velocity.x * fx + this.velocity.z * fz;
    let thrust = this.throttle * MAX_THRUST_ACCEL;
    if (thrust < 0 && forwardSpeed < -4) thrust = 0;
    if (this.airborne) thrust *= 0.4;
    this.velocity.x += fx * thrust * dt;
    this.velocity.z += fz * thrust * dt;

    const dragK = THREE.MathUtils.lerp(0.02, 0.0044, this.planing);
    const drag = dragK * hs * dt;
    this.velocity.x -= this.velocity.x * drag;
    this.velocity.z -= this.velocity.z * drag;

    const grip = this.airborne ? 0.2 : THREE.MathUtils.lerp(5, 1.6, this.planing);
    const lat = this.velocity.x * rx + this.velocity.z * rz;
    const latDrop = lat * (1 - Math.exp(-grip * dt));
    this.velocity.x -= rx * latDrop;
    this.velocity.z -= rz * latDrop;

    const speedFactor = Math.min(1, hs / 6);
    const turnTarget = -steerRight * TURN_RATE * speedFactor * (1 - 0.35 * this.planing) * (this.airborne ? 0.3 : 1);
    this.yawRate += (turnTarget - this.yawRate) * Math.min(1, dt * 6);
    this.yaw += this.yawRate * dt;

    const h = waterHeight(this.position.x, this.position.z, time);
    const ride = THREE.MathUtils.lerp(0.55, 0.95, this.planing);
    const targetY = h + ride;
    if (!this.airborne) {
      const prevY = this.position.y;
      this.position.y += (targetY - this.position.y) * Math.min(1, dt * 10);
      this.velocity.y = (this.position.y - prevY) / dt;
      if (hs > 14 && this.position.y > targetY + 0.6) this.airborne = true;
    } else {
      this.velocity.y -= GRAVITY * dt;
      this.position.y += this.velocity.y * dt;
      if (this.position.y <= targetY && this.velocity.y < 0) {
        this.airborne = false;
        this.landingImpact = Math.max(this.landingImpact, -this.velocity.y);
        this.velocity.y = 0;
        this.position.y = targetY;
      }
    }

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    const hs2 = Math.hypot(this.velocity.x, this.velocity.z);
    if (hs2 > 45) {
      this.velocity.x *= 45 / hs2;
      this.velocity.z *= 45 / hs2;
    }

    const dist = Math.hypot(this.position.x, this.position.z);
    if (dist > 450) {
      this.velocity.x -= (this.position.x / dist) * (dist - 450) * 1.5 * dt;
      this.velocity.z -= (this.position.z / dist) * (dist - 450) * 1.5 * dt;
    }

    this.speed = Math.hypot(this.velocity.x, this.velocity.z);
    this.updateVisuals(dt, time, steerRight);
  }

  updateVisuals(dt, time, steerRight) {
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const rx = -Math.cos(this.yaw);
    const rz = Math.sin(this.yaw);
    const hBow = waterHeight(this.position.x + fx * 1.9, this.position.z + fz * 1.9, time);
    const hStern = waterHeight(this.position.x - fx * 1.6, this.position.z - fz * 1.6, time);
    const hRight = waterHeight(this.position.x + rx * 0.8, this.position.z + rz * 0.8, time);
    const hLeft = waterHeight(this.position.x - rx * 0.8, this.position.z - rz * 0.8, time);

    const targetPitch = -Math.atan2(hBow - hStern, 3.5) - this.planing * 0.09;
    const targetRoll = -Math.atan2(hRight - hLeft, 1.6) + steerRight * this.planing * 0.22;
    const k = Math.min(1, dt * 4);
    this.pitch += (targetPitch - this.pitch) * k;
    this.roll += (targetRoll - this.roll) * k;
    this.syncGroup();
  }

  syncGroup() {
    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
    this.group.rotation.x = this.pitch;
    this.group.rotation.z = this.roll;
  }

  reset() {
    this.position.set(0, 1, -145);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.yawRate = 0;
    this.pitch = 0;
    this.roll = 0;
    this.throttle = 0;
    this.planing = 0;
    this.airborne = false;
    this.landingImpact = 0;
    this.syncGroup();
  }
}
