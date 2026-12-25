import * as THREE from 'three';

interface WaveComponent {
  dx: number;
  dz: number;
  amp: number;
  freq: number;
  speed: number;
}

// 4 directional wave octaves shared identically between CPU buoyancy and GPU shader
const WAVES: WaveComponent[] = [
  { dx: 0.85, dz: 0.52, amp: 0.42, freq: 0.048, speed: 1.45 },
  { dx: -0.42, dz: 0.91, amp: 0.28, freq: 0.075, speed: 1.85 },
  { dx: 0.28, dz: -0.96, amp: 0.16, freq: 0.125, speed: 2.35 },
  { dx: -0.92, dz: -0.39, amp: 0.09, freq: 0.21, speed: 2.95 },
];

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

function buildWaveGlslBlocks(waves: readonly WaveComponent[]): string {
  return waves
    .map((wave, index) => {
      const dx = formatGlslFloat(wave.dx);
      const dz = formatGlslFloat(wave.dz);
      const dzTerm =
        wave.dz < 0
          ? `- ${formatGlslFloat(Math.abs(wave.dz))} * z`
          : `+ ${dz} * z`;
      const amp = formatGlslFloat(wave.amp);
      const freq = formatGlslFloat(wave.freq);
      const speed = formatGlslFloat(wave.speed);

      return [
        `    // Wave ${index + 1}`,
        `    {`,
        `      float p = (${dx} * x ${dzTerm}) * ${freq} + uTime * ${speed};`,
        `      float s = sin(p);`,
        `      float c = cos(p);`,
        `      y += s * ${amp};`,
        `      dHx += c * ${amp} * ${freq} * ${dx};`,
        `      dHz += c * ${amp} * ${freq} * ${dz};`,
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

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    float x = worldPosition.x;
    float z = worldPosition.z;

    float y = 0.0;
    float dHx = 0.0;
    float dHz = 0.0;

${buildWaveGlslBlocks(WAVES)}

    worldPosition.y += y;
    vWorldPos = worldPosition.xyz;
    vNormal = normalize(vec3(-dHx, 1.0, -dHz));
    vCrest = clamp((y + 0.2) / 0.95, 0.0, 1.0);

    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vCrest;

  void main() {
    vec3 viewVec = cameraPosition - vWorldPos;
    float dist = length(viewVec);
    vec3 V = viewVec / max(dist, 0.0001);

    // High-frequency surface ripples that fade cleanly with distance
    float rippleFade = 1.0 - smoothstep(45.0, 280.0, dist);
    float rx =
      sin(vWorldPos.x * 0.55 + uTime * 2.4 + vWorldPos.z * 0.32) * 0.045 +
      cos(vWorldPos.x * 1.18 - uTime * 3.1 - vWorldPos.z * 0.77) * 0.025;
    float rz =
      cos(vWorldPos.z * 0.62 - uTime * 2.1 + vWorldPos.x * 0.28) * 0.045 +
      sin(vWorldPos.z * 1.31 + uTime * 2.8 - vWorldPos.x * 0.64) * 0.025;

    vec3 N = normalize(vNormal + vec3(rx, 0.0, rz) * rippleFade);
    vec3 L = normalize(uSunDir);

    // Fresnel sky reflection
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);
    fresnel = clamp(0.06 + fresnel * 0.88, 0.0, 1.0);

    // Deep ocean to turquoise subsurface scatter near wave crests
    vec3 deepColor = vec3(0.018, 0.145, 0.275);
    vec3 shallowColor = vec3(0.045, 0.365, 0.495);
    vec3 skyReflect = vec3(0.56, 0.82, 0.98);

    float sss = pow(max(dot(V, -L + N * 0.45), 0.0), 3.0) * 0.35 + vCrest * 0.32;
    vec3 waterBase = mix(deepColor, shallowColor, clamp(sss, 0.0, 1.0));
    vec3 color = mix(waterBase, skyReflect, fresnel * 0.72);

    // Diffuse sunlight wrap
    float diff = max(dot(N, L), 0.0);
    color += vec3(0.04, 0.14, 0.19) * diff;

    // Crisp sun specular glints + broad sheen
    vec3 H = normalize(L + V);
    float specTight = pow(max(dot(N, H), 0.0), 220.0);
    float specBroad = pow(max(dot(N, H), 0.0), 28.0);
    color += vec3(1.0, 0.96, 0.86) * specTight * 1.45;
    color += vec3(0.95, 0.92, 0.82) * specBroad * 0.22;

    // Subtle animated foam on highest wave crests
    float foamNoise =
      sin(vWorldPos.x * 0.42 + uTime * 1.3) * cos(vWorldPos.z * 0.46 - uTime * 1.1) * 0.5 + 0.5;
    float foamMask = smoothstep(0.74, 0.98, vCrest + foamNoise * 0.16) * (0.45 + 0.55 * rippleFade);
    color = mix(color, vec3(0.92, 0.97, 1.0), foamMask * 0.52);

    // Exponential squared atmospheric fog matching scene horizon
    float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(color, 1.0);
  }
`;

export class OceanWater {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly gridSnap = 12;
  private readonly size = 1400;
  private currentSegments = 160;

  constructor(sunDirection: THREE.Vector3, fogColor: THREE.Color, fogDensity: number) {
    // High-resolution local ocean sheet that snaps with the boat for an infinite sea
    const geometry = new THREE.PlaneGeometry(
      this.size,
      this.size,
      this.currentSegments,
      this.currentSegments
    );
    geometry.rotateX(-Math.PI / 2);

    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sunDirection.clone().normalize() },
        uFogColor: { value: fogColor.clone() },
        uFogDensity: { value: fogDensity },
      },
    });

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  public setSegments(segments: number): void {
    const nextSegments = Math.max(16, Math.floor(segments));
    if (nextSegments === this.currentSegments) return;

    const oldGeometry = this.mesh.geometry;
    const geometry = new THREE.PlaneGeometry(this.size, this.size, nextSegments, nextSegments);
    geometry.rotateX(-Math.PI / 2);
    this.mesh.geometry = geometry;
    oldGeometry.dispose();
    this.currentSegments = nextSegments;
  }

  public update(time: number, focusX: number, focusZ: number): void {
    this.material.uniforms.uTime.value = time;
    this.mesh.position.x = Math.round(focusX / this.gridSnap) * this.gridSnap;
    this.mesh.position.z = Math.round(focusZ / this.gridSnap) * this.gridSnap;
  }

  public getWaveHeight(x: number, z: number, time: number): number {
    let y = 0;
    for (let i = 0; i < WAVES.length; i++) {
      const w = WAVES[i];
      y += Math.sin((w.dx * x + w.dz * z) * w.freq + time * w.speed) * w.amp;
    }
    return y;
  }
}
