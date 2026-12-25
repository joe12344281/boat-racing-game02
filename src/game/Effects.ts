import * as THREE from 'three';
import { BoatTelemetry } from './types';
import { OceanWater } from './Water';

interface SprayParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  baseScale: number;
  growRate: number;
}

interface WakeSample {
  x: number;
  z: number;
  rx: number;
  rz: number;
  width: number;
  alpha: number;
}

function createSoftSprayTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  grad.addColorStop(0.5, 'rgba(235, 248, 255, 0.45)');
  grad.addColorStop(1, 'rgba(210, 240, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a realistic V-wake foam ribbon texture (bright edges + turbulent center wash).
 */
function createWakeRibbonTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Horizontal cross-section: soft outer edge -> bright V crest -> softer inner foam -> center prop wash
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  grad.addColorStop(0.14, 'rgba(240, 250, 255, 0.85)');
  grad.addColorStop(0.26, 'rgba(220, 244, 255, 0.35)');
  grad.addColorStop(0.5, 'rgba(245, 252, 255, 0.55)');
  grad.addColorStop(0.74, 'rgba(220, 244, 255, 0.35)');
  grad.addColorStop(0.86, 'rgba(240, 250, 255, 0.85)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export class WaterEffects {
  // Continuous water-hugging V-wake ribbon
  private readonly maxWakeSamples = 46;
  private readonly wakeSamples: WakeSample[] = [];
  private readonly wakeGeo: THREE.BufferGeometry;
  private readonly wakePositions: Float32Array;
  private readonly wakeColors: Float32Array;
  private readonly wakeUVs: Float32Array;
  private readonly wakeMesh: THREE.Mesh;
  private wakeSampleTimer = 0;

  // Airborne spray & rooster-tail droplets
  private readonly particles: SprayParticle[] = [];
  private readonly maxParticles = 320;
  private particleBudget = this.maxParticles;
  private sprayRateScale = 1;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly sizes: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly sprayGeo: THREE.BufferGeometry;
  public readonly points: THREE.Points;
  private activeCount = 0;
  private overwriteCursor = 0;
  private sprayAccumulator = 0;

  constructor(scene: THREE.Scene) {
    // 1. Build wake ribbon mesh
    const vertCount = this.maxWakeSamples * 2;
    this.wakePositions = new Float32Array(vertCount * 3);
    this.wakeColors = new Float32Array(vertCount * 4);
    this.wakeUVs = new Float32Array(vertCount * 2);

    const indices: number[] = [];
    for (let i = 0; i < this.maxWakeSamples - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }

    this.wakeGeo = new THREE.BufferGeometry();
    this.wakeGeo.setAttribute('position', new THREE.BufferAttribute(this.wakePositions, 3));
    this.wakeGeo.setAttribute('color', new THREE.BufferAttribute(this.wakeColors, 4));
    this.wakeGeo.setAttribute('uv', new THREE.BufferAttribute(this.wakeUVs, 2));
    this.wakeGeo.setIndex(indices);

    const wakeMat = new THREE.MeshBasicMaterial({
      map: createWakeRibbonTexture(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.wakeMesh = new THREE.Mesh(this.wakeGeo, wakeMat);
    this.wakeMesh.frustumCulled = false;
    this.wakeMesh.renderOrder = 2;
    scene.add(this.wakeMesh);

    // 2. Build airborne spray particle system
    this.positions = new Float32Array(this.maxParticles * 3);
    this.colors = new Float32Array(this.maxParticles * 3);
    this.sizes = new Float32Array(this.maxParticles);

    for (let i = 0; i < this.maxParticles; i++) {
      this.particles.push({
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 1,
        baseScale: 1,
        growRate: 1,
      });
      // Uniform spray tint initialized once so the color buffer never needs per-frame uploads
      this.colors[i * 3] = 0.94;
      this.colors[i * 3 + 1] = 0.98;
      this.colors[i * 3 + 2] = 1.0;
    }

    this.posAttr = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage);

    this.sprayGeo = new THREE.BufferGeometry();
    this.sprayGeo.setAttribute('position', this.posAttr);
    this.sprayGeo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.sprayGeo.setAttribute('aSize', this.sizeAttr);
    this.sprayGeo.setDrawRange(0, 0);

    const sprayMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: createSoftSprayTexture() },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        varying vec3 vColor;
        void main() {
          vColor = color;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (240.0 / max(-mvPos.z, 1.0));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec3 vColor;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          if (tex.a < 0.02) discard;
          gl_FragColor = vec4(vColor, tex.a * 0.72);
        }
      `,
      transparent: true,
      depthWrite: false,
      vertexColors: true,
    });

    this.points = new THREE.Points(this.sprayGeo, sprayMat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    this.points.visible = false;
    scene.add(this.points);
  }

  public setSprayBudget(maxParticles: number, rateScale: number): void {
    this.particleBudget = THREE.MathUtils.clamp(Math.floor(maxParticles), 1, this.maxParticles);
    this.sprayRateScale = Math.max(0, rateScale);

    if (this.activeCount > this.particleBudget) {
      this.activeCount = this.particleBudget;
      this.sprayGeo.setDrawRange(0, this.activeCount);
      this.points.visible = this.activeCount > 0;
    }

    if (this.overwriteCursor >= this.particleBudget) {
      this.overwriteCursor = 0;
    }
  }

  private spawnSpray(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxAge: number,
    baseScale: number,
    growRate: number
  ): void {
    let slot: number;
    if (this.activeCount < this.particleBudget) {
      slot = this.activeCount++;
    } else {
      slot = this.overwriteCursor;
      this.overwriteCursor = (this.overwriteCursor + 1) % this.particleBudget;
    }

    const p = this.particles[slot];
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.maxAge = maxAge;
    p.baseScale = baseScale;
    p.growRate = growRate;
  }

  public update(dt: number, time: number, telemetry: BoatTelemetry, water: OceanWater): void {
    const speed = telemetry.speedMs;
    const fx = -Math.sin(telemetry.heading);
    const fz = -Math.cos(telemetry.heading);
    const rx = Math.cos(telemetry.heading);
    const rz = -Math.sin(telemetry.heading);

    // 1. Update continuous V-wake ribbon samples
    this.wakeSampleTimer += dt;
    if (this.wakeSampleTimer >= 0.04) {
      this.wakeSampleTimer = 0;
      const sternX = telemetry.position.x - fx * 2.9;
      const sternZ = telemetry.position.z - fz * 2.9;
      const speedAlpha = telemetry.isAirborne ? 0 : THREE.MathUtils.clamp((speed - 1.5) / 14, 0, 1);

      this.wakeSamples.unshift({
        x: sternX,
        z: sternZ,
        rx,
        rz,
        width: 1.55,
        alpha: speedAlpha,
      });

      if (this.wakeSamples.length > this.maxWakeSamples) {
        this.wakeSamples.pop();
      }
    }

    // Expand existing wake samples so the trail fans out naturally in a V
    for (let i = 0; i < this.wakeSamples.length; i++) {
      const s = this.wakeSamples[i];
      s.width += dt * (4.2 + Math.min(speed * 0.06, 2.2));
    }

    this.rebuildWakeGeometry(time, water);

    // 2. Emit airborne rooster tail & carving side spray droplets
    if (speed > 6.5 && !telemetry.isAirborne) {
      const sprayRate =
        (18 + speed * 1.1 + (telemetry.isBoosting ? 32 : 0) + Math.abs(telemetry.turnRate) * 20) *
        this.sprayRateScale;
      this.sprayAccumulator += dt * sprayRate;
      while (this.sprayAccumulator >= 1) {
        this.sprayAccumulator -= 1;

        // Rooster tail from twin propellers
        const propX = telemetry.position.x - fx * 3.4 + (Math.random() - 0.5) * 0.7;
        const propZ = telemetry.position.z - fz * 3.4 + (Math.random() - 0.5) * 0.7;
        const propY = telemetry.position.y + 0.35;
        const boostFactor = telemetry.isBoosting ? 1.6 : 1.0;

        this.spawnSpray(
          propX,
          propY,
          propZ,
          -fx * (3.5 + speed * 0.22) * boostFactor + (Math.random() - 0.5) * 2.2,
          (3.4 + speed * 0.13) * boostFactor + Math.random() * 1.8,
          -fz * (3.5 + speed * 0.22) * boostFactor + (Math.random() - 0.5) * 2.2,
          0.48 + Math.random() * 0.3,
          0.85 * boostFactor,
          1.2
        );

        // Side hull spray when carving or planing fast
        if (Math.abs(telemetry.turnRate) > 0.3 || speed > 16) {
          const side = telemetry.turnRate !== 0 ? (telemetry.turnRate > 0 ? 1 : -1) : Math.random() > 0.5 ? 1 : -1;
          const bowX = telemetry.position.x + fx * 0.8 + rx * side * 1.35;
          const bowZ = telemetry.position.z + fz * 0.8 + rz * side * 1.35;
          this.spawnSpray(
            bowX,
            telemetry.position.y + 0.28,
            bowZ,
            rx * side * (4.2 + Math.random() * 2.8) + fx * speed * 0.22,
            2.4 + Math.random() * 2.0,
            rz * side * (4.2 + Math.random() * 2.8) + fz * speed * 0.22,
            0.42 + Math.random() * 0.24,
            0.72,
            0.95
          );
        }
      }
    }

    // 3. Update airborne spray particles (compact live prefix [0, activeCount))
    if (this.activeCount === 0) return;

    let i = 0;
    while (i < this.activeCount) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.activeCount--;
        if (i < this.activeCount) {
          const last = this.particles[this.activeCount];
          this.particles[this.activeCount] = p;
          this.particles[i] = last;
        }
        continue;
      }

      const lifeRatio = p.age / p.maxAge;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.vy -= 14.0 * dt;
      p.y += p.vy * dt;

      const fade = 1.0 - lifeRatio;
      const i3 = i * 3;
      this.positions[i3] = p.x;
      this.positions[i3 + 1] = p.y;
      this.positions[i3 + 2] = p.z;
      this.sizes[i] = Math.max(0, (p.baseScale + lifeRatio * p.growRate) * fade);
      i++;
    }

    this.sprayGeo.setDrawRange(0, this.activeCount);
    this.points.visible = this.activeCount > 0;

    if (this.activeCount > 0) {
      this.posAttr.clearUpdateRanges();
      this.posAttr.addUpdateRange(0, this.activeCount * 3);
      this.posAttr.needsUpdate = true;

      this.sizeAttr.clearUpdateRanges();
      this.sizeAttr.addUpdateRange(0, this.activeCount);
      this.sizeAttr.needsUpdate = true;
    }
  }

  private rebuildWakeGeometry(time: number, water: OceanWater): void {
    const count = this.wakeSamples.length;
    if (count < 2) {
      this.wakeGeo.setDrawRange(0, 0);
      return;
    }

    for (let i = 0; i < count; i++) {
      const s = this.wakeSamples[i];
      const t = i / (this.maxWakeSamples - 1);
      const fade = Math.pow(1 - t, 1.45) * s.alpha * 0.85;

      const lx = s.x - s.rx * s.width;
      const lz = s.z - s.rz * s.width;
      const ly = water.getWaveHeight(lx, lz, time) + 0.12;

      const rxPos = s.x + s.rx * s.width;
      const rzPos = s.z + s.rz * s.width;
      const ry = water.getWaveHeight(rxPos, rzPos, time) + 0.12;

      const vLeft = i * 2;
      const vRight = vLeft + 1;

      this.wakePositions[vLeft * 3] = lx;
      this.wakePositions[vLeft * 3 + 1] = ly;
      this.wakePositions[vLeft * 3 + 2] = lz;

      this.wakePositions[vRight * 3] = rxPos;
      this.wakePositions[vRight * 3 + 1] = ry;
      this.wakePositions[vRight * 3 + 2] = rzPos;

      this.wakeUVs[vLeft * 2] = 0;
      this.wakeUVs[vLeft * 2 + 1] = t * 4;
      this.wakeUVs[vRight * 2] = 1;
      this.wakeUVs[vRight * 2 + 1] = t * 4;

      for (const idx of [vLeft, vRight]) {
        this.wakeColors[idx * 4] = 0.94;
        this.wakeColors[idx * 4 + 1] = 0.98;
        this.wakeColors[idx * 4 + 2] = 1.0;
        this.wakeColors[idx * 4 + 3] = fade;
      }
    }

    this.wakeGeo.setDrawRange(0, (count - 1) * 6);
    (this.wakeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.wakeGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    (this.wakeGeo.attributes.uv as THREE.BufferAttribute).needsUpdate = true;
  }

  /**
   * Emits a bounded water splash/spray burst at a collision contact point using the
   * pre-allocated spray particle pool (zero per-call heap allocations).
   */
  public emitImpactSplash(
    x: number,
    y: number,
    z: number,
    intensity: number,
    nx: number,
    nz: number
  ): void {
    const clamped = THREE.MathUtils.clamp(intensity, 0.15, 1.0);
    const count = Math.max(4, Math.round((10 + clamped * 18) * this.sprayRateScale));
    const tx = -nz;
    const tz = nx;

    for (let i = 0; i < count; i++) {
      const fan = (Math.random() - 0.5) * 2.0;
      const outSpeed = (3.5 + Math.random() * 8.5) * (0.55 + clamped * 0.75);
      const sideSpeed = fan * (2.5 + Math.random() * 5.0) * (0.5 + clamped * 0.7);
      const upSpeed = (4.2 + Math.random() * 6.5) * (0.5 + clamped * 0.8);

      this.spawnSpray(
        x + (Math.random() - 0.5) * 1.1,
        y + 0.2 + Math.random() * 0.45,
        z + (Math.random() - 0.5) * 1.1,
        nx * outSpeed + tx * sideSpeed,
        upSpeed,
        nz * outSpeed + tz * sideSpeed,
        0.38 + Math.random() * 0.34,
        0.75 + clamped * 0.65,
        1.15 + clamped * 0.5
      );
    }
  }

  public clear(): void {
    this.wakeSamples.length = 0;
    this.wakeGeo.setDrawRange(0, 0);
    this.activeCount = 0;
    this.overwriteCursor = 0;
    this.sprayAccumulator = 0;
    this.sprayGeo.setDrawRange(0, 0);
    this.points.visible = false;
  }
}
