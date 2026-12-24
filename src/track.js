import * as THREE from 'three';
import { waterHeight } from './waves.js';

const CHECKPOINTS = [
  [0, -120], [80, -100], [130, -40], [130, 40], [80, 100],
  [0, 120], [-80, 100], [-130, 40], [-130, -40], [-80, -100],
];
const CAPTURE_RADIUS = 16;

function stripeTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d');
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#d83a2e' : '#f4f4f4';
    ctx.fillRect(0, i * 32, 64, 32);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function numberTexture(n) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.font = 'bold 84px Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#102a3a';
  ctx.lineWidth = 6;
  ctx.strokeText(String(n), 64, 64);
  ctx.fillText(String(n), 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Track {
  constructor(scene) {
    this.points = CHECKPOINTS.map(([x, z]) => new THREE.Vector2(x, z));
    this.next = 0;
    this.lap = 1;
    this.totalLaps = 3;
    this.events = [];
    this.buoys = [];
    const buoyMat = new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.6 });
    this.points.forEach((p, i) => {
      const group = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.75, 2.4, 12), buoyMat);
      body.position.y = 0.6;
      group.add(body);
      const lightMat = new THREE.MeshStandardMaterial({ color: 0x331111, emissive: 0xff2211, emissiveIntensity: 0.4 });
      const light = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), lightMat);
      light.position.y = 1.95;
      group.add(light);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: numberTexture(i + 1), depthWrite: false, transparent: true }));
      sprite.position.y = 3.4;
      sprite.scale.set(2.2, 2.2, 1);
      group.add(sprite);
      group.position.set(p.x, 0, p.y);
      scene.add(group);
      this.buoys.push({ group, lightMat });
    });
  }

  reset() {
    this.next = 0;
    this.lap = 1;
    this.events.length = 0;
  }

  update(time, boatPos) {
    for (let i = 0; i < this.buoys.length; i++) {
      const b = this.buoys[i];
      const p = this.points[i];
      b.group.position.y = waterHeight(p.x, p.y, time) - 0.4;
      const active = i === this.next;
      b.lightMat.emissive.setHex(active ? 0xffcc00 : 0xff2211);
      b.lightMat.emissiveIntensity = active ? 0.8 + 0.6 * Math.sin(time * 6) : 0.25;
    }
    const cp = this.points[this.next];
    const dx = boatPos.x - cp.x;
    const dz = boatPos.z - cp.y;
    if (dx * dx + dz * dz < CAPTURE_RADIUS * CAPTURE_RADIUS) {
      this.events.push({ type: 'checkpoint', index: this.next });
      this.next++;
      if (this.next >= this.points.length) {
        this.next = 0;
        this.lap++;
        this.events.push({ type: 'lap', lap: this.lap - 1 });
        if (this.lap > this.totalLaps) this.events.push({ type: 'finish' });
      }
    }
  }

  get current() {
    return this.points[this.next];
  }
}
