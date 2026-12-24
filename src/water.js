import * as THREE from 'three';
import { WAVES, WAVE_COUNT } from './waves.js';
import { SUN_DIR, SUN_COLOR } from './config.js';

const vertexShader = `
  uniform float uTime;
  uniform vec4 uWaveA[NumWaves];
  uniform vec4 uWaveB[NumWaves];
  varying vec3 vWorldPos;
  varying vec2 vWavePos;
  #include <fog_pars_vertex>
  void main() {
    vec4 worldBase = modelMatrix * vec4(position, 1.0);
    vec2 wp = worldBase.xz;
    vec3 disp = vec3(0.0);
    for (int i = 0; i < NumWaves; i++) {
      vec4 A = uWaveA[i];
      vec4 B = uWaveB[i];
      float f = A.w * dot(A.xy, wp) - B.y * uTime + B.z;
      float c = cos(f);
      disp.x += B.x * A.z * A.x * c;
      disp.z += B.x * A.z * A.y * c;
      disp.y += A.z * sin(f);
    }
    vec4 worldPos = modelMatrix * vec4(position + disp, 1.0);
    vWorldPos = worldPos.xyz;
    vWavePos = wp;
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const fragmentShader = `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uSkyColor;
  uniform vec4 uWaveA[NumWaves];
  uniform vec4 uWaveB[NumWaves];
  varying vec3 vWorldPos;
  varying vec2 vWavePos;
  #include <fog_pars_fragment>

  float hash21(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
  }

  void main() {
    vec3 tangent = vec3(1.0, 0.0, 0.0);
    vec3 binormal = vec3(0.0, 0.0, 1.0);
    for (int i = 0; i < NumWaves; i++) {
      vec4 A = uWaveA[i];
      vec4 B = uWaveB[i];
      float f = A.w * dot(A.xy, vWavePos) - B.y * uTime + B.z;
      float s = sin(f);
      float c = cos(f);
      float qa = B.x * A.z * A.w;
      float ak = A.z * A.w;
      vec2 d = A.xy;
      tangent += vec3(-qa * d.x * d.x * s, ak * d.x * c, -qa * d.x * d.y * s);
      binormal += vec3(-qa * d.x * d.y * s, ak * d.y * c, -qa * d.y * d.y * s);
    }
    vec3 N = normalize(cross(binormal, tangent));
    vec3 V = normalize(cameraPosition - vWorldPos);
    float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    float hf = clamp(vWorldPos.y * 0.4 + 0.5, 0.0, 1.0);
    vec3 waterColor = mix(uDeepColor, uShallowColor, hf);
    vec3 color = mix(waterColor, uSkyColor, fresnel * 0.8);
    vec3 H = normalize(uSunDir + V);
    float spec = pow(max(dot(N, H), 0.0), 350.0);
    color += uSunColor * spec * 1.4;
    color += uSunColor * max(dot(N, uSunDir), 0.0) * 0.06;
    float crest = smoothstep(0.7, 1.3, vWorldPos.y);
    float fn = vnoise(vWavePos * 0.9 + uTime * 0.35) * 0.65 + vnoise(vWavePos * 2.4 - uTime * 0.25) * 0.35;
    float foam = crest * smoothstep(0.45, 0.8, fn);
    color = mix(color, vec3(0.92, 0.95, 1.0), foam * 0.55);
    gl_FragColor = vec4(color, 1.0);
    #include <fog_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Water {
  constructor() {
    const a = [];
    const b = [];
    for (const w of WAVES) {
      a.push(new THREE.Vector4(w.dx, w.dz, w.amplitude, w.k));
      b.push(new THREE.Vector4(w.q, w.omega, w.phase, 0));
    }
    const geometry = new THREE.PlaneGeometry(1400, 1400, 256, 256);
    geometry.rotateX(-Math.PI / 2);
    this.material = new THREE.ShaderMaterial({
      defines: { NumWaves: WAVE_COUNT },
      fog: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime: { value: 0 },
          uSunDir: { value: SUN_DIR.clone() },
          uSunColor: { value: new THREE.Color(SUN_COLOR) },
          uDeepColor: { value: new THREE.Color(0x062a3a) },
          uShallowColor: { value: new THREE.Color(0x0e5a6e) },
          uSkyColor: { value: new THREE.Color(0x9fc3dd) },
          uWaveA: { value: a },
          uWaveB: { value: b },
        },
      ]),
      vertexShader,
      fragmentShader,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  update(time, focus) {
    this.material.uniforms.uTime.value = time;
    this.mesh.position.x = focus.x;
    this.mesh.position.z = focus.z;
  }
}
