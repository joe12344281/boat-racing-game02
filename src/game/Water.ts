import * as THREE from 'three';

interface WaveComponent {
  dx: number;
  dz: number;
  amp: number;
  freq: number;
  speed: number;
  steepness: number; // Horizontal-to-vertical Gerstner orbit ratio Q (H = Q * amp)
}

interface NormalizedWave extends WaveComponent {
  horizAmp: number; // Q * amp (horizontal displacement in meters)
  kAmp: number; // freq * amp (vertical slope factor)
  kHoriz: number; // freq * horizAmp (Jacobian compression factor)
}

// 6 directional Gerstner wave octaves shared identically between CPU buoyancy/normal sampling and GPU vertex shader
const RAW_WAVES: readonly WaveComponent[] = [
  { dx: 0.86, dz: 0.51, amp: 0.48, freq: 0.055, speed: 1.45, steepness: 3.2 },
  { dx: -0.44, dz: 0.90, amp: 0.34, freq: 0.092, speed: 1.90, steepness: 3.0 },
  { dx: 0.31, dz: -0.95, amp: 0.22, freq: 0.145, speed: 2.45, steepness: 2.8 },
  { dx: -0.91, dz: -0.41, amp: 0.14, freq: 0.225, speed: 3.05, steepness: 2.6 },
  { dx: 0.62, dz: -0.78, amp: 0.08, freq: 0.340, speed: 3.70, steepness: 2.4 },
  { dx: -0.18, dz: 0.98, amp: 0.045, freq: 0.480, speed: 4.35, steepness: 2.0 },
];

const WAVES: readonly NormalizedWave[] = RAW_WAVES.map((w) => {
  const len = Math.hypot(w.dx, w.dz) || 1;
  const dx = w.dx / len;
  const dz = w.dz / len;
  const horizAmp = w.steepness * w.amp;
  return {
    dx,
    dz,
    amp: w.amp,
    freq: w.freq,
    speed: w.speed,
    steepness: w.steepness,
    horizAmp,
    kAmp: w.freq * w.amp,
    kHoriz: w.freq * horizAmp,
  };
});

function formatGlslFloat(value: number): string {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Expected finite GLSL float value, received ${value}`);
  }
  const normalized = value === 0 ? 0 : value;
  const literal = String(normalized);
  return literal.includes('.') || literal.includes('e') || literal.includes('E')
    ? literal
    : `${literal}.0`;
}

function buildWaveGlslBlocks(waves: readonly NormalizedWave[]): string {
  return waves
    .map((wave, index) => {
      const dx = formatGlslFloat(wave.dx);
      const dz = formatGlslFloat(wave.dz);
      const dzTerm =
        wave.dz < 0
          ? `- ${formatGlslFloat(Math.abs(wave.dz))} * z0`
          : `+ ${dz} * z0`;
      const amp = formatGlslFloat(wave.amp);
      const freq = formatGlslFloat(wave.freq);
      const speed = formatGlslFloat(wave.speed);
      const horizAmp = formatGlslFloat(wave.horizAmp);
      const kHorizXX = formatGlslFloat(wave.kHoriz * wave.dx * wave.dx);
      const kHorizZZ = formatGlslFloat(wave.kHoriz * wave.dz * wave.dz);
      const kHorizXZ = formatGlslFloat(wave.kHoriz * wave.dx * wave.dz);
      const kAmpX = formatGlslFloat(wave.kAmp * wave.dx);
      const kAmpZ = formatGlslFloat(wave.kAmp * wave.dz);

      return [
        `    // Gerstner Wave ${index + 1}`,
        `    {`,
        `      float p = (${dx} * x0 ${dzTerm}) * ${freq} + uTime * ${speed};`,
        `      float s = sin(p);`,
        `      float c = cos(p);`,
        `      dispX += ${horizAmp} * ${dx} * c;`,
        `      dispZ += ${horizAmp} * ${dz} * c;`,
        `      dispY += ${amp} * s;`,
        `      tX.x -= ${kHorizXX} * s;`,
        `      tX.y += ${kAmpX} * c;`,
        `      tX.z -= ${kHorizXZ} * s;`,
        `      tZ.x -= ${kHorizXZ} * s;`,
        `      tZ.y += ${kAmpZ} * c;`,
        `      tZ.z -= ${kHorizZZ} * s;`,
        `    }`,
      ].join('\n');
    })
    .join('\n');
}

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vCrest;
  varying float vFoam;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    float x0 = worldPosition.x;
    float z0 = worldPosition.z;

    float dispX = 0.0;
    float dispY = 0.0;
    float dispZ = 0.0;

    // Surface tangent (dP/dx0) and bitangent (dP/dz0) for analytical Gerstner normal & Jacobian
    vec3 tX = vec3(1.0, 0.0, 0.0);
    vec3 tZ = vec3(0.0, 0.0, 1.0);

${buildWaveGlslBlocks(WAVES)}

    worldPosition.x += dispX;
    worldPosition.y += dispY;
    worldPosition.z += dispZ;

    vWorldPos = worldPosition.xyz;
    vNormal = normalize(cross(tZ, tX));

    // Normalized crest elevation (0 in troughs, 1 on high crests)
    vCrest = clamp((dispY + 0.35) / 1.35, 0.0, 1.0);

    // Horizontal Jacobian determinant: < 1.0 indicates crest pinching/compression
    float jacobian = tX.x * tZ.z - tX.z * tZ.x;
    float compression = clamp((1.0 - jacobian) * 1.65, 0.0, 1.0);
    vFoam = clamp(compression * 0.72 + smoothstep(0.48, 0.95, vCrest) * 0.45, 0.0, 1.0);

    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform vec3 uHorizonColor;
  uniform vec3 uZenithColor;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vCrest;
  varying float vFoam;

  // Precision-safe 2D hash (avoids sin() artifacts across WebGL/SwiftShader drivers)
  float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);

    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));

    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // Rotated multi-octave FBM for organic ripples & lacy foam patterns
  const mat2 FBM_ROT = mat2(0.80, -0.60, 0.60, 0.80);

  float fbm3(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 3; i++) {
      sum += amp * valueNoise(p);
      p = FBM_ROT * p * 2.04 + vec2(17.1, 31.7);
      amp *= 0.5;
    }
    return sum;
  }

  // Procedural multi-scale wave height for per-pixel normal perturbation
  float microWaveHeight(vec2 pos, float t, float detailWeight) {
    // Medium wind-driven FBM swells moving in two crossing directions
    vec2 p1 = pos * 0.18 + vec2(t * 0.42, t * 0.25);
    vec2 p2 = FBM_ROT * (pos * 0.34) + vec2(-t * 0.58, t * 0.48);
    float h = (valueNoise(p1) - 0.5) * 0.36 + (valueNoise(p2) - 0.5) * 0.22;

    // Fine capillary ripples that fade cleanly with distance to eliminate shimmering
    if (detailWeight > 0.01) {
      vec2 p3 = pos * 0.88 + vec2(t * 1.15, -t * 0.85);
      vec2 p4 = FBM_ROT * (pos * 1.72) + vec2(-t * 1.55, -t * 1.10);
      float fine = (valueNoise(p3) - 0.5) * 0.11 + (valueNoise(p4) - 0.5) * 0.055;
      // Directional wind-capillary harmonics
      fine += sin(pos.x * 1.35 + pos.y * 0.82 + t * 3.1) * 0.018;
      fine += cos(pos.x * 2.15 - pos.y * 1.65 - t * 3.8) * 0.011;
      h += fine * detailWeight;
    }
    return h;
  }

  // Procedural sky reflection matching Environment.ts sky dome
  vec3 sampleSkyReflection(vec3 reflDir, vec3 sunDir) {
    vec3 dir = normalize(vec3(reflDir.x, max(reflDir.y, 0.015), reflDir.z));
    float h = clamp(dir.y, 0.0, 1.0);
    vec3 sky = mix(uHorizonColor, uZenithColor, pow(h, 0.55));

    // Warm atmospheric halo & solar disk reflection
    float sunAmt = max(dot(dir, sunDir), 0.0);
    sky += vec3(1.0, 0.80, 0.52) * pow(sunAmt, 10.0) * 0.42;
    sky += vec3(1.0, 0.96, 0.86) * smoothstep(0.997, 0.9995, sunAmt) * 1.6;

    // Horizon atmospheric haze band
    float haze = exp(-abs(dir.y) * 10.5);
    sky = mix(sky, uHorizonColor * 1.06, haze * 0.48);
    return sky;
  }

  void main() {
    vec3 viewVec = cameraPosition - vWorldPos;
    float dist = length(viewVec);
    vec3 V = viewVec / max(dist, 0.0001);
    vec3 L = normalize(uSunDir);

    // Distance-based LOD weights for micro-ripples & fine sparkles
    float nearFade = 1.0 - smoothstep(30.0, 210.0, dist);
    float midFade = 1.0 - smoothstep(110.0, 460.0, dist);

    // Finite-difference procedural normal perturbation from FBM + capillary ripples
    vec2 wp = vWorldPos.xz;
    float eps = mix(0.28, 0.95, 1.0 - nearFade);
    float hC = microWaveHeight(wp, uTime, nearFade);
    float hX = microWaveHeight(wp + vec2(eps, 0.0), uTime, nearFade);
    float hZ = microWaveHeight(wp + vec2(0.0, eps), uTime, nearFade);

    vec2 grad = vec2(hC - hX, hC - hZ) / eps;
    float perturbStrength = 0.58 * midFade + 0.14;
    vec3 N = normalize(vNormal + vec3(grad.x, 0.0, grad.y) * perturbStrength);

    // Physically-based Schlick Fresnel for water (F0 = 0.02)
    float NdotV = max(dot(N, V), 0.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);
    fresnel = clamp(fresnel, 0.02, 0.96);

    // Sky & sun reflection via reflected ray
    vec3 R = reflect(-V, N);
    vec3 skyReflect = sampleSkyReflection(R, L);

    // Deep pelagic ocean water to sunlit turquoise/emerald subsurface scattering
    vec3 abyssColor = vec3(0.007, 0.078, 0.195);
    vec3 midWaterColor = vec3(0.015, 0.245, 0.385);
    vec3 sssTint = vec3(0.045, 0.685, 0.645);

    // Subsurface scattering strongest on thin sunlit wave crests & backlit slopes
    vec3 sssDir = normalize(L + N * 0.48);
    float backScatter = pow(clamp(dot(V, -sssDir), 0.0, 1.0), 2.8);
    float crestThinness = smoothstep(0.24, 0.92, vCrest);
    float sunWrap = max(dot(N, L) * 0.65 + 0.35, 0.0);
    float sssIntensity = clamp(
      backScatter * (0.34 + 0.92 * crestThinness) + crestThinness * sunWrap * 0.48,
      0.0,
      1.0
    );

    vec3 waterBody = mix(abyssColor, midWaterColor, clamp(vCrest * 0.72 + sunWrap * 0.28, 0.0, 1.0));
    waterBody = mix(waterBody, sssTint, sssIntensity * 0.78);

    // Subtle diffuse skylight + sun wrap inside the water volume
    float diff = max(dot(N, L), 0.0);
    waterBody += vec3(0.025, 0.125, 0.165) * diff;

    // Combine refracted water volume with Fresnel sky reflection
    vec3 color = mix(waterBody, skyReflect, clamp(fresnel * 0.84 + 0.04, 0.0, 0.93));

    // Dynamic whitecap & lacy crest foam driven by Gerstner Jacobian compression + multi-scale FBM web
    vec2 foamUV1 = wp * 0.32 + vec2(uTime * 0.34, uTime * 0.21);
    vec2 foamUV2 = FBM_ROT * (wp * 1.15) + vec2(-uTime * 0.52, uTime * 0.36);
    float foamBase = fbm3(foamUV1);
    float foamLace = fbm3(foamUV2);
    float foamWeb = smoothstep(0.36, 0.72, foamBase * 0.55 + foamLace * 0.45);

    // Crisp frothy breakup on steep breaking crests and trailing wind streaks
    float crestTrigger = smoothstep(0.46, 0.84, vFoam * 0.92 + foamBase * 0.28);
    float crestFoam = crestTrigger * (0.35 + 0.65 * foamWeb);
    float fineStreaks = smoothstep(0.64, 0.86, foamLace) * smoothstep(0.42, 0.82, vCrest) * 0.28 * nearFade;
    float foamMask = clamp((crestFoam + fineStreaks) * (0.42 + 0.58 * midFade), 0.0, 0.94);

    // Crisp sun specular glints (GGX-like sharp sparkle + warm sunlit sheen), damped by foam
    vec3 H = normalize(L + V);
    float NdotH = max(dot(N, H), 0.0);
    float specGlint = pow(NdotH, 360.0) * (1.25 + 1.15 * nearFade);
    float specSparkle = pow(NdotH, 96.0) * 0.52;
    float specSheen = pow(NdotH, 22.0) * 0.14;
    float specMask = 1.0 - foamMask * 0.85;
    color += vec3(1.0, 0.97, 0.88) * specGlint * specMask;
    color += vec3(1.0, 0.93, 0.80) * specSparkle * specMask;
    color += vec3(0.95, 0.89, 0.78) * specSheen * specMask;

    // Lit sea foam color (warm sunlit highlights, cool sky-tinted shadows)
    vec3 foamColor = mix(vec3(0.76, 0.88, 0.95), vec3(0.98, 0.99, 1.0), 0.35 + 0.65 * diff);
    color = mix(color, foamColor, foamMask * 0.86);

    // Exponential squared atmospheric fog matching scene horizon
    float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(color, 1.0);
  }
`;

export class OceanWater {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly gridSnap = 6.25;

  constructor(sunDirection: THREE.Vector3, fogColor: THREE.Color, fogDensity: number) {
    // High-resolution local ocean sheet that snaps in exact grid increments with the boat
    const size = 1400;
    const segments = 224; // 1400 / 224 = 6.25 m exact cell size
    const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
    geometry.rotateX(-Math.PI / 2);

    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sunDirection.clone().normalize() },
        uFogColor: { value: fogColor.clone() },
        uFogDensity: { value: fogDensity },
        uHorizonColor: { value: new THREE.Color(0xb7e4fb) },
        uZenithColor: { value: new THREE.Color(0x1e6eb8) },
      },
    });

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  public update(time: number, focusX: number, focusZ: number): void {
    this.material.uniforms.uTime.value = time;
    this.mesh.position.x = Math.round(focusX / this.gridSnap) * this.gridSnap;
    this.mesh.position.z = Math.round(focusZ / this.gridSnap) * this.gridSnap;
  }

  /**
   * Inverts horizontal Gerstner displacement via fixed-point iteration so CPU sampling
   * evaluates the exact displaced wave surface at world coordinates (x, z).
   */
  private solveRestCoords(x: number, z: number, time: number): [number, number] {
    let x0 = x;
    let z0 = z;
    for (let iter = 0; iter < 2; iter++) {
      let dispX = 0;
      let dispZ = 0;
      for (let i = 0; i < WAVES.length; i++) {
        const w = WAVES[i];
        const c = Math.cos((w.dx * x0 + w.dz * z0) * w.freq + time * w.speed);
        dispX += w.horizAmp * w.dx * c;
        dispZ += w.horizAmp * w.dz * c;
      }
      x0 = x - dispX;
      z0 = z - dispZ;
    }
    return [x0, z0];
  }

  public getWaveHeight(x: number, z: number, time: number): number {
    const [x0, z0] = this.solveRestCoords(x, z, time);
    let y = 0;
    for (let i = 0; i < WAVES.length; i++) {
      const w = WAVES[i];
      y += Math.sin((w.dx * x0 + w.dz * z0) * w.freq + time * w.speed) * w.amp;
    }
    return y;
  }

  public getWaveNormal(
    x: number,
    z: number,
    time: number,
    target = new THREE.Vector3()
  ): THREE.Vector3 {
    const [x0, z0] = this.solveRestCoords(x, z, time);

    let tXx = 1;
    let tXy = 0;
    let tXz = 0;
    let tZx = 0;
    let tZy = 0;
    let tZz = 1;

    for (let i = 0; i < WAVES.length; i++) {
      const w = WAVES[i];
      const p = (w.dx * x0 + w.dz * z0) * w.freq + time * w.speed;
      const s = Math.sin(p);
      const c = Math.cos(p);

      const khXZ = w.kHoriz * w.dx * w.dz * s;
      tXx -= w.kHoriz * w.dx * w.dx * s;
      tXy += w.kAmp * w.dx * c;
      tXz -= khXZ;

      tZx -= khXZ;
      tZy += w.kAmp * w.dz * c;
      tZz -= w.kHoriz * w.dz * w.dz * s;
    }

    // Cross product: tZ x tX
    const nx = tZy * tXz - tZz * tXy;
    const ny = tZz * tXx - tZx * tXz;
    const nz = tZx * tXy - tZy * tXx;

    return target.set(nx, ny, nz).normalize();
  }
}
