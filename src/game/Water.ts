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

const ISLAND_COUNT = 7;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform vec3 uIslands[${ISLAND_COUNT}];
  uniform vec2 uBoatPos;
  uniform vec2 uBoatForward;
  uniform float uBoatHeight;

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

    // Linear-space ocean palette calibrated for ACES Filmic exposure 1.08
    vec3 deepColor = vec3(0.004, 0.036, 0.095);
    vec3 shallowColor = vec3(0.012, 0.165, 0.265);
    vec3 skyReflect = mix(vec3(0.22, 0.52, 0.84), uFogColor, 0.42);

    float sss = pow(max(dot(V, -L + N * 0.45), 0.0), 3.0) * 0.35 + vCrest * 0.32;
    vec3 waterBase = mix(deepColor, shallowColor, clamp(sss, 0.0, 1.0));
    vec3 color = mix(waterBase, skyReflect, fresnel * 0.72);

    // Diffuse sunlight wrap (linear)
    float diff = max(dot(N, L), 0.0);
    color += vec3(0.012, 0.052, 0.082) * diff;

    // Crisp HDR sun specular glints + broad sheen (rolled off smoothly by ACES Filmic)
    vec3 H = normalize(L + V);
    float specTight = pow(max(dot(N, H), 0.0), 220.0);
    float specBroad = pow(max(dot(N, H), 0.0), 28.0);
    color += vec3(1.0, 0.92, 0.76) * specTight * 2.2;
    color += vec3(0.95, 0.86, 0.68) * specBroad * 0.16;

    // Subtle animated foam on highest wave crests
    float foamNoise =
      sin(vWorldPos.x * 0.42 + uTime * 1.3) * cos(vWorldPos.z * 0.46 - uTime * 1.1) * 0.5 + 0.5;
    float foamMask = smoothstep(0.74, 0.98, vCrest + foamNoise * 0.16) * (0.45 + 0.55 * rippleFade);

    // Analytical animated shoreline foam around the 7 coastal islands
    float shoreFoam = 0.0;
    float shoreShallow = 0.0;
    for (int i = 0; i < ${ISLAND_COUNT}; i++) {
      float radius = uIslands[i].z;
      if (radius > 0.0) {
        vec2 delta = vWorldPos.xz - uIslands[i].xy;
        float maxRange = radius + 16.0;
        float distSq = dot(delta, delta);
        if (distSq < maxRange * maxRange) {
          float waterlineR = radius * 0.88;
          float shoreDist = sqrt(distSq) - waterlineR;
          if (shoreDist > -4.0 && shoreDist < 14.0) {
            // Subtle turquoise shallow band near beach rim
            shoreShallow = max(shoreShallow, 1.0 - smoothstep(0.0, 12.0, max(shoreDist, 0.0)));

            // Organic perimeter undulation + inward-to-outward animated surf ripples
            float angle = atan(delta.y, delta.x);
            float warp =
              sin(angle * 7.0 + uTime * 1.15) * 0.65 +
              cos(angle * 13.0 - uTime * 1.65) * 0.35;
            float d = shoreDist + warp;

            // Primary frothy edge hugging the sand waterline
            float edgeBand = (1.0 - smoothstep(0.2, 3.6, abs(d - 0.6))) * 0.92;
            // Secondary pulsing wash rings
            float waveRing =
              (sin(d * 1.45 - uTime * 2.35 + foamNoise * 1.8) * 0.5 + 0.5) *
              (1.0 - smoothstep(1.0, 9.5, max(d, 0.0))) *
              smoothstep(-1.5, 0.4, d) * 0.68;

            shoreFoam = max(shoreFoam, clamp(edgeBand + waveRing, 0.0, 1.0));
          }
        }
      }
    }

    if (shoreShallow > 0.001) {
      color = mix(color, shallowColor * 1.35, shoreShallow * 0.35);
    }

    vec3 foamColor = vec3(0.84, 0.92, 0.98);
    float totalFoam = clamp(foamMask * 0.52 + shoreFoam * 0.88, 0.0, 0.95);
    color = mix(color, foamColor, totalFoam);

    // Analytical oriented contact shadow ellipse under the player speedboat
    vec2 shadowOffset = -L.xz / max(L.y, 0.35) * min(uBoatHeight * 0.42, 2.2);
    vec2 relBoat = vWorldPos.xz - (uBoatPos + shadowOffset);
    if (dot(relBoat, relBoat) < 64.0) {
      vec2 fwd = uBoatForward;
      vec2 right = vec2(-fwd.y, fwd.x);
      float localFwd = dot(relBoat, fwd);
      float localRight = dot(relBoat, right);

      float heightClamped = max(uBoatHeight, 0.0);
      float spread = 1.0 + heightClamped * 0.22;
      float halfLen = 4.2 * spread;
      float halfWid = 1.85 * spread;

      float eDist = length(vec2(localFwd / halfLen, localRight / halfWid));
      float innerEdge = mix(0.45, 0.08, clamp(heightClamped / 3.0, 0.0, 1.0));
      float shadowMask = 1.0 - smoothstep(innerEdge, 1.0, eDist);
      float shadowStrength = 0.58 * exp(-heightClamped * 0.55);
      color *= 1.0 - shadowMask * shadowStrength;
    }

    // Exponential squared atmospheric fog matching scene horizon with seamless outer-edge blend
    float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    float horizonBlend = smoothstep(520.0, 695.0, dist);
    color = mix(color, uFogColor, clamp(max(fogFactor, horizonBlend), 0.0, 1.0));

    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface WaterIsland {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export class OceanWater {
  public readonly mesh: THREE.Mesh;
  public readonly gridSnap: number;
  private readonly material: THREE.ShaderMaterial;

  constructor(
    sunDirection: THREE.Vector3,
    fogColor: THREE.Color,
    fogDensity: number,
    islands: readonly WaterIsland[] = []
  ) {
    // High-resolution local ocean sheet that snaps with the boat for an infinite sea
    const size = 1400;
    const segments = 160;
    this.gridSnap = size / segments;
    const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
    geometry.rotateX(-Math.PI / 2);

    const islandUniforms: THREE.Vector3[] = [];
    for (let i = 0; i < ISLAND_COUNT; i++) {
      const island = islands[i];
      if (island) {
        islandUniforms.push(new THREE.Vector3(island.x, island.z, island.radius));
      } else {
        islandUniforms.push(new THREE.Vector3(1e6, 1e6, 0));
      }
    }

    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      toneMapped: true,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sunDirection.clone().normalize() },
        uFogColor: { value: fogColor.clone() },
        uFogDensity: { value: fogDensity },
        uIslands: { value: islandUniforms },
        uBoatPos: { value: new THREE.Vector2(0, 0) },
        uBoatForward: { value: new THREE.Vector2(0, -1) },
        uBoatHeight: { value: 0 },
      },
    });

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  public update(
    time: number,
    focusX: number,
    focusZ: number,
    boatHeading = 0,
    boatHeightAboveWater = 0
  ): void {
    this.material.uniforms.uTime.value = time;
    (this.material.uniforms.uBoatPos.value as THREE.Vector2).set(focusX, focusZ);
    (this.material.uniforms.uBoatForward.value as THREE.Vector2).set(
      -Math.sin(boatHeading),
      -Math.cos(boatHeading)
    );
    this.material.uniforms.uBoatHeight.value = Math.max(0, boatHeightAboveWater);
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
