import * as THREE from 'three';
import { SUN_DIR, SUN_COLOR, HORIZON_COLOR, ZENITH_COLOR } from './config.js';

const vertexShader = `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(uHorizon, uZenith, pow(max(h, 0.0), 0.55));
    col = mix(col, uHorizon * 0.8, smoothstep(0.0, -0.3, h));
    float s = max(dot(d, uSunDir), 0.0);
    col += uSunColor * pow(s, 900.0) * 5.0;
    col += uSunColor * pow(s, 26.0) * 0.3;
    col += uSunColor * pow(s, 5.0) * 0.07;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createSky(scene) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
      uSunColor: { value: new THREE.Color(SUN_COLOR) },
      uZenith: { value: new THREE.Color(ZENITH_COLOR) },
      uHorizon: { value: new THREE.Color(HORIZON_COLOR) },
    },
    vertexShader,
    fragmentShader,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), material);
  mesh.frustumCulled = false;
  scene.add(mesh);

  const sun = new THREE.DirectionalLight(SUN_COLOR, 2.6);
  sun.position.copy(SUN_DIR).multiplyScalar(200);
  scene.add(sun);

  const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x14303e, 0.8);
  scene.add(hemi);

  scene.fog = new THREE.Fog(HORIZON_COLOR, 180, 480);

  return {
    update(camera) {
      mesh.position.copy(camera.position);
    },
  };
}
