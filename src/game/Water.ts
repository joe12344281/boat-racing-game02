import * as THREE from 'three';
import { FOG_FAR, FOG_NEAR, OCEAN_CELL_SIZE, OCEAN_MARGIN } from './config';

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

    // Wave 1
    {
      float p = (0.85 * x + 0.52 * z) * 0.048 + uTime * 1.45;
      float s = sin(p);
      float c = cos(p);
      y += s * 0.42;
      dHx += c * 0.42 * 0.048 * 0.85;
      dHz += c * 0.42 * 0.048 * 0.52;
    }
    // Wave 2
    {
      float p = (-0.42 * x + 0.91 * z) * 0.075 + uTime * 1.85;
      float s = sin(p);
      float c = cos(p);
      y += s * 0.28;
      dHx += c * 0.28 * 0.075 * -0.42;
      dHz += c * 0.28 * 0.075 * 0.91;
    }
    // Wave 3
    {
      float p = (0.28 * x - 0.96 * z) * 0.125 + uTime * 2.35;
      float s = sin(p);
      float c = cos(p);
      y += s * 0.16;
      dHx += c * 0.16 * 0.125 * 0.28;
      dHz += c * 0.16 * 0.125 * -0.96;
    }
    // Wave 4
    {
      float p = (-0.92 * x - 0.39 * z) * 0.21 + uTime * 2.95;
      float s = sin(p);
      float c = cos(p);
      y += s * 0.09;
      dHx += c * 0.09 * 0.21 * -0.92;
      dHz += c * 0.09 * 0.21 * -0.39;
    }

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
  uniform float uFogNear;
  uniform float uFogFar;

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

    // Linear atmospheric fog matching scene horizon
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    color = mix(color, uFogColor, fogFactor);

    gl_FragColor = vec4(color, 1.0);
  }
`;

export function createCircularOceanGeometry(
  radius: number,
  cellSize: number = OCEAN_CELL_SIZE
): THREE.BufferGeometry {
  const diameter = radius * 2;
  const segments = Math.max(1, Math.round(diameter / cellSize));
  const plane = new THREE.PlaneGeometry(diameter, diameter, segments, segments);
  const srcPositions = plane.getAttribute('position');
  const srcIndex = plane.getIndex();

  if (!srcIndex) {
    plane.rotateX(-Math.PI / 2);
    return plane;
  }

  const radiusSq = radius * radius;
  const keptTriangles: number[] = [];
  const vertexRemap = new Int32Array(srcPositions.count).fill(-1);
  let compactedVertexCount = 0;

  for (let i = 0; i < srcIndex.count; i += 3) {
    const a = srcIndex.getX(i);
    const b = srcIndex.getX(i + 1);
    const c = srcIndex.getX(i + 2);

    const ax = srcPositions.getX(a);
    const ay = srcPositions.getY(a);
    const bx = srcPositions.getX(b);
    const by = srcPositions.getY(b);
    const cx = srcPositions.getX(c);
    const cy = srcPositions.getY(c);

    if (
      ax * ax + ay * ay <= radiusSq ||
      bx * bx + by * by <= radiusSq ||
      cx * cx + cy * cy <= radiusSq
    ) {
      if (vertexRemap[a] === -1) vertexRemap[a] = compactedVertexCount++;
      if (vertexRemap[b] === -1) vertexRemap[b] = compactedVertexCount++;
      if (vertexRemap[c] === -1) vertexRemap[c] = compactedVertexCount++;
      keptTriangles.push(vertexRemap[a], vertexRemap[b], vertexRemap[c]);
    }
  }

  const compactedPositions = new Float32Array(compactedVertexCount * 3);
  for (let oldIdx = 0; oldIdx < srcPositions.count; oldIdx++) {
    const newIdx = vertexRemap[oldIdx];
    if (newIdx === -1) continue;
    compactedPositions[newIdx * 3] = srcPositions.getX(oldIdx);
    compactedPositions[newIdx * 3 + 1] = srcPositions.getY(oldIdx);
    compactedPositions[newIdx * 3 + 2] = srcPositions.getZ(oldIdx);
  }

  plane.dispose();

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(compactedPositions, 3));
  const indexArray =
    compactedVertexCount <= 65535
      ? new Uint16Array(keptTriangles)
      : new Uint32Array(keptTriangles);
  geometry.setIndex(new THREE.BufferAttribute(indexArray, 1));
  geometry.rotateX(-Math.PI / 2);
  geometry.computeBoundingSphere();

  return geometry;
}

export class OceanWater {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly gridSnap = 12;

  constructor(
    sunDirection: THREE.Vector3,
    fogColor: THREE.Color,
    fogNear: number = FOG_NEAR,
    fogFar: number = FOG_FAR
  ) {
    // Circular local ocean sheet bounded by fogFar + margin, preserving wave grid spacing
    const radius = fogFar + OCEAN_MARGIN;
    const geometry = createCircularOceanGeometry(radius, OCEAN_CELL_SIZE);

    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sunDirection.clone().normalize() },
        uFogColor: { value: fogColor.clone() },
        uFogNear: { value: fogNear },
        uFogFar: { value: fogFar },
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

  public getWaveHeight(x: number, z: number, time: number): number {
    let y = 0;
    for (let i = 0; i < WAVES.length; i++) {
      const w = WAVES[i];
      y += Math.sin((w.dx * x + w.dz * z) * w.freq + time * w.speed) * w.amp;
    }
    return y;
  }

  public getWaveNormal(x: number, z: number, time: number, target = new THREE.Vector3()): THREE.Vector3 {
    let dHx = 0;
    let dHz = 0;
    for (let i = 0; i < WAVES.length; i++) {
      const w = WAVES[i];
      const c = Math.cos((w.dx * x + w.dz * z) * w.freq + time * w.speed);
      dHx += c * w.amp * w.freq * w.dx;
      dHz += c * w.amp * w.freq * w.dz;
    }
    return target.set(-dHx, 1, -dHz).normalize();
  }
}
