import * as THREE from 'three';
import { ObstacleCollider } from './types';

export interface IslandInfo {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uHorizonColor;
  uniform vec3 uZenithColor;

  varying vec3 vWorldDir;

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, 0.0, 1.0);

    vec3 sky = mix(uHorizonColor, uZenithColor, pow(h, 0.55));

    // Warm atmospheric glow and HDR sun disc calibrated for ACES Filmic exposure 1.08
    vec3 sunD = normalize(uSunDir);
    float sunAmt = max(dot(dir, sunD), 0.0);
    sky += vec3(1.0, 0.58, 0.22) * pow(sunAmt, 10.0) * 0.32;
    sky += vec3(1.0, 0.93, 0.76) * smoothstep(0.9985, 0.9996, sunAmt) * 2.6;

    // Horizon haze band aligned directly with scene fogColor (uHorizonColor)
    float haze = exp(-abs(dir.y) * 11.0);
    sky = mix(sky, uHorizonColor, haze);

    gl_FragColor = vec4(sky, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Environment {
  public readonly sunDirection = new THREE.Vector3(0.55, 0.42, -0.72).normalize();
  public readonly fogColor = new THREE.Color(0x9fd6f4);
  public readonly fogDensity = 0.00145;
  public readonly colliders: ObstacleCollider[] = [];
  public readonly islands: IslandInfo[] = [];

  private readonly scene: THREE.Scene;
  private readonly skyMesh: THREE.Mesh;
  private readonly clouds: THREE.Group[] = [];
  private readonly sunLight: THREE.DirectionalLight;
  private readonly zenithColor = new THREE.Color(0x1e6eb8);
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    scene.fog = new THREE.FogExp2(this.fogColor.getHex(), this.fogDensity);

    // Sky dome
    const skyGeo = new THREE.SphereGeometry(950, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: true,
      uniforms: {
        uSunDir: { value: this.sunDirection },
        uHorizonColor: { value: this.fogColor.clone() },
        uZenithColor: { value: this.zenithColor.clone() },
      },
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    scene.add(this.skyMesh);

    // Procedural sky IBL for metallic and glossy PBR surfaces
    this.rebuildEnvironmentMap(renderer);

    // Lighting
    const hemiLight = new THREE.HemisphereLight(0xbbe6ff, 0x0b3954, 1.05);
    scene.add(hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff6e5, 2.1);
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(180);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 420;
    const d = 90;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // Build coastal islands around and inside the race loop
    this.buildIslands(scene);
    this.buildClouds(scene);
  }

  public rebuildEnvironmentMap(renderer: THREE.WebGLRenderer): void {
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
      this.scene.environment = null;
    }

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileCubemapShader();

    const envScene = new THREE.Scene();
    const envSkyGeo = new THREE.SphereGeometry(50, 24, 16);
    const envSkyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: true,
      uniforms: {
        uSunDir: { value: this.sunDirection },
        uHorizonColor: { value: this.fogColor.clone() },
        uZenithColor: { value: this.zenithColor.clone() },
      },
    });
    const envSkyMesh = new THREE.Mesh(envSkyGeo, envSkyMat);
    envScene.add(envSkyMesh);

    // Lower hemisphere ocean bounce so metallic undersides reflect deep sea rather than horizon haze
    const envOceanGeo = new THREE.SphereGeometry(
      48,
      24,
      12,
      0,
      Math.PI * 2,
      Math.PI * 0.5,
      Math.PI * 0.5
    );
    const envOceanMat = new THREE.MeshBasicMaterial({
      color: 0x0c3d59,
      side: THREE.BackSide,
    });
    const envOceanMesh = new THREE.Mesh(envOceanGeo, envOceanMat);
    envScene.add(envOceanMesh);

    this.envRenderTarget = pmremGenerator.fromScene(envScene, 0.02);
    this.scene.environment = this.envRenderTarget.texture;

    envSkyGeo.dispose();
    envSkyMat.dispose();
    envOceanGeo.dispose();
    envOceanMat.dispose();
    pmremGenerator.dispose();
  }

  private buildIslands(scene: THREE.Scene): void {
    // Carefully placed outside the racing corridor so they frame the course dramatically
    const islandSpecs = [
      // Central sanctuary island inside the race loop (with lighthouse!)
      { x: 0, z: 0, radius: 52, height: 28, hasLighthouse: true },
      // Outer scenic islands framing the horizon
      { x: 340, z: -260, radius: 85, height: 55, hasLighthouse: false },
      { x: -350, z: -220, radius: 95, height: 62, hasLighthouse: false },
      { x: -330, z: 290, radius: 80, height: 48, hasLighthouse: false },
      { x: 350, z: 270, radius: 90, height: 58, hasLighthouse: false },
      { x: 30, z: -390, radius: 70, height: 40, hasLighthouse: false },
      { x: -40, z: 410, radius: 78, height: 44, hasLighthouse: false },
    ];

    const sandMat = new THREE.MeshStandardMaterial({
      color: 0xe6d3a7,
      roughness: 0.92,
      metalness: 0.02,
    });
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x5f6b70,
      roughness: 0.95,
      metalness: 0.05,
    });
    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0x2f7d4b,
      roughness: 0.85,
    });
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x6b4c35,
      roughness: 0.9,
    });

    for (const spec of islandSpecs) {
      const group = new THREE.Group();
      group.position.set(spec.x, -1.2, spec.z);

      // Sandy beach base
      const beachGeo = new THREE.CylinderGeometry(spec.radius * 0.72, spec.radius, 4.5, 18);
      const beach = new THREE.Mesh(beachGeo, sandMat);
      beach.position.y = 1.6;
      beach.receiveShadow = true;
      group.add(beach);

      // Rocky peak
      const peakGeo = new THREE.ConeGeometry(spec.radius * 0.64, spec.height, 9);
      const peak = new THREE.Mesh(peakGeo, rockMat);
      peak.position.y = spec.height * 0.5 + 2.2;
      peak.rotation.y = spec.x * 0.03;
      group.add(peak);

      // Lush green cap
      const greenGeo = new THREE.ConeGeometry(spec.radius * 0.56, spec.height * 0.78, 9);
      const green = new THREE.Mesh(greenGeo, foliageMat);
      green.position.set(spec.radius * 0.14, spec.height * 0.4 + 2.0, -spec.radius * 0.1);
      group.add(green);

      // Stylized palm / coastal trees along the beach rim
      const treeCount = spec.hasLighthouse ? 10 : 7;
      for (let i = 0; i < treeCount; i++) {
        const ang = (i / treeCount) * Math.PI * 2 + spec.x * 0.01;
        const r = spec.radius * 0.74;
        const tree = new THREE.Group();
        tree.position.set(Math.cos(ang) * r, 3.4, Math.sin(ang) * r);

        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.55, 6.5, 6), trunkMat);
        trunk.position.y = 3.2;
        trunk.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.12;
        tree.add(trunk);

        const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6, 0), foliageMat);
        crown.position.y = 6.8;
        crown.scale.set(1.2, 0.75, 1.2);
        tree.add(crown);

        group.add(tree);
      }

      if (spec.hasLighthouse) {
        this.addLighthouse(group, spec.height + 1.5);
      }

      scene.add(group);
      this.islands.push({
        x: spec.x,
        z: spec.z,
        radius: spec.radius,
      });
      this.colliders.push({
        x: spec.x,
        z: spec.z,
        radius: spec.radius + 1.5,
        kind: 'island',
        restitution: 0.28,
        friction: 0.34,
      });
    }
  }

  private addLighthouse(parent: THREE.Group, baseHeight: number): void {
    const lh = new THREE.Group();
    lh.position.set(0, baseHeight * 0.72, 0);

    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfacc15,
      emissiveIntensity: 1.5,
    });

    const lower = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 4.2, 10, 12), whiteMat);
    lower.position.y = 5;
    lh.add(lower);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 3.1, 5.5, 12), redMat);
    band.position.y = 12.7;
    lh.add(band);

    const upper = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.7, 5.5, 12), whiteMat);
    upper.position.y = 18.2;
    lh.add(upper);

    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 3.2, 12), glassMat);
    lantern.position.y = 22.5;
    lh.add(lantern);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(2.8, 3.6, 12), redMat);
    roof.position.y = 25.8;
    lh.add(roof);

    parent.add(lh);
  }

  private buildClouds(scene: THREE.Scene): void {
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 1.0,
      metalness: 0.0,
      transparent: true,
      opacity: 0.88,
    });

    for (let i = 0; i < 18; i++) {
      const cloud = new THREE.Group();
      const angle = (i / 18) * Math.PI * 2;
      const dist = 260 + (i % 3) * 140;
      cloud.position.set(
        Math.cos(angle) * dist,
        95 + (i % 4) * 18,
        Math.sin(angle) * dist
      );

      const puffs = 3 + (i % 3);
      for (let p = 0; p < puffs; p++) {
        const radius = 14 + ((i + p) % 4) * 5;
        const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(radius, 1), cloudMat);
        puff.position.set((p - 1) * 14, (p % 2) * 4, (p % 3 - 1) * 7);
        puff.scale.set(1.5, 0.55, 1.0);
        cloud.add(puff);
      }

      scene.add(cloud);
      this.clouds.push(cloud);
    }
  }

  public update(dt: number, focusPos: THREE.Vector3): void {
    this.skyMesh.position.copy(focusPos);

    // Keep shadow frustum centered around the player boat
    this.sunLight.position.copy(focusPos).addScaledVector(this.sunDirection, 160);
    this.sunLight.target.position.copy(focusPos);
    this.sunLight.target.updateMatrixWorld();

    // Gentle cloud drift
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.position.x += dt * (1.8 + (i % 3) * 0.5);
      if (c.position.x > 620) {
        c.position.x = -620;
      }
    }
  }
}
