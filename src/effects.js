import * as THREE from 'three';
import { GRAVITY, LANDING_IMPACT_THRESHOLD } from './config.js';
import { waterHeight } from './waves.js';

function makeMaterial(color) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uScale: { value: 500 },
    },
    vertexShader: `
      attribute float aSize;
      attribute float aAlpha;
      uniform float uScale;
      varying float vAlpha;
      void main() {
        vAlpha = aAlpha;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float ps = aSize * uScale * projectionMatrix[1][1] / max(1.0, -mv.z);
        gl_PointSize = min(ps, 256.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c);
        float a = (1.0 - smoothstep(0.12, 0.5, d)) * vAlpha;
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

class ParticlePool {
  constructor(scene, max, { color, gravity = 0, followWater = false, grow = 0, alpha = 0.8 }) {
    this.max = max;
    this.gravity = gravity;
    this.followWater = followWater;
    this.grow = grow;
    this.baseAlpha = alpha;
    this.positions = new Float32Array(max * 3);
    this.velocities = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.sizes = new Float32Array(max);
    this.alphas = new Float32Array(max);
    this.cursor = 0;
    for (let i = 0; i < max; i++) this.positions[i * 3 + 1] = -1000;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = makeMaterial(color);
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.geometry = geo;
  }

  emit(x, y, z, vx, vy, vz, size, life) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;
    this.sizes[i] = size;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.alphas[i] = this.baseAlpha;
  }

  update(dt, time) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const i3 = i * 3;
      this.velocities[i3 + 1] -= this.gravity * dt;
      this.positions[i3] += this.velocities[i3] * dt;
      this.positions[i3 + 1] += this.velocities[i3 + 1] * dt;
      this.positions[i3 + 2] += this.velocities[i3 + 2] * dt;
      if (this.followWater) {
        this.positions[i3 + 1] = waterHeight(this.positions[i3], this.positions[i3 + 2], time) + 0.06;
        this.velocities[i3 + 1] = 0;
      }
      if (this.grow) this.sizes[i] += this.grow * dt;
      const t = Math.max(this.life[i], 0) / this.maxLife[i];
      this.alphas[i] = this.life[i] > 0 ? this.baseAlpha * t : 0;
      if (this.life[i] <= 0) this.positions[i3 + 1] = -1000;
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
    this.geometry.attributes.aAlpha.needsUpdate = true;
  }

  setScale(s) {
    this.material.uniforms.uScale.value = s;
  }
}

export class Effects {
  constructor(scene) {
    this.spray = new ParticlePool(scene, 1400, { color: 0xeaf4ff, gravity: GRAVITY, alpha: 0.85 });
    this.foam = new ParticlePool(scene, 900, { color: 0xffffff, followWater: true, grow: 1.2, alpha: 0.38 });
    this.sprayAcc = 0;
    this.foamAcc = 0;
    this.bowFoamAcc = 0;
  }

  setScale(s) {
    this.spray.setScale(s);
    this.foam.setScale(s);
  }

  update(dt, time, boat) {
    const fx = Math.sin(boat.yaw);
    const fz = Math.cos(boat.yaw);
    const rx = -Math.cos(boat.yaw);
    const rz = Math.sin(boat.yaw);
    const speed = boat.speed;
    const p = boat.position;

    if (!boat.airborne && boat.planing > 0.12 && speed > 7) {
      this.sprayAcc += speed * 5 * boat.planing * dt;
      while (this.sprayAcc >= 1) {
        this.sprayAcc--;
        const side = Math.random() < 0.5 ? -1 : 1;
        this.spray.emit(
          p.x + fx * 2.1 + rx * side * 0.55,
          p.y - 0.55,
          p.z + fz * 2.1 + rz * side * 0.55,
          boat.velocity.x * 0.3 + rx * side * (1.5 + Math.random() * 2.5) + fx * (1 + Math.random() * 2),
          1.8 + Math.random() * 2.6,
          boat.velocity.z * 0.3 + rz * side * (1.5 + Math.random() * 2.5) + fz * (1 + Math.random() * 2),
          0.22 + Math.random() * 0.3,
          0.5 + Math.random() * 0.6
        );
      }
    }

    if (!boat.airborne && speed > 2) {
      this.foamAcc += speed * 1.6 * dt;
      while (this.foamAcc >= 1) {
        this.foamAcc--;
        const spread = (Math.random() - 0.5) * 1.4;
        this.foam.emit(
          p.x - fx * 1.9 + rx * spread,
          0,
          p.z - fz * 1.9 + rz * spread,
          -fx * 0.6 + (Math.random() - 0.5) * 0.5,
          0,
          -fz * 0.6 + (Math.random() - 0.5) * 0.5,
          0.9 + Math.random() * 0.7,
          2.5 + Math.random() * 2
        );
      }
      if (boat.planing > 0.25) {
        this.bowFoamAcc += speed * 0.8 * dt;
        while (this.bowFoamAcc >= 1) {
          this.bowFoamAcc--;
          const side = Math.random() < 0.5 ? -1 : 1;
          this.foam.emit(
            p.x + fx * 2.0 + rx * side * 0.7,
            0,
            p.z + fz * 2.0 + rz * side * 0.7,
            rx * side * 0.8,
            0,
            rz * side * 0.8,
            0.7 + Math.random() * 0.5,
            1.6 + Math.random() * 1.2
          );
        }
      }
    }

    if (boat.landingImpact > LANDING_IMPACT_THRESHOLD) {
      const n = Math.min(140, Math.floor(boat.landingImpact * 10));
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const s = 1 + Math.random() * 3;
        this.spray.emit(
          p.x + Math.cos(a) * 0.8,
          p.y - 0.4,
          p.z + Math.sin(a) * 0.8,
          Math.cos(a) * s,
          2 + Math.random() * 3.5,
          Math.sin(a) * s,
          0.25 + Math.random() * 0.35,
          0.6 + Math.random() * 0.7
        );
      }
      boat.landingImpact = 0;
    }

    this.spray.update(dt, time);
    this.foam.update(dt, time);
  }
}
