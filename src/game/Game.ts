import * as THREE from 'three';
import { Announcer } from './Announcer';
import { SoundEngine } from './Audio';
import {
  createCollisionContact,
  resolveBoatBoatCollision,
  resolveBoatObstacleCollision,
} from './Collision';
import { RaceCourse } from './Course';
import { WaterEffects } from './Effects';
import { Environment } from './Environment';
import { GhostBoat, GhostRecorder } from './GhostBoat';
import { formatTime, HUD, ordinalLower } from './HUD';
import { MEDAL_TARGETS, RecordsStore } from './Records';
import { Speedboat } from './Speedboat';
import {
  BOUNDARY_WARNING_ENTER_RADIUS,
  BOUNDARY_WARNING_EXIT_RADIUS,
  BoatInput,
  CameraMode,
  Difficulty,
  GamePhase,
  MedalTier,
  ObstacleCollider,
  ObstacleKind,
  RaceSnapshot,
} from './types';
import { OceanWater } from './Water';

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly environment: Environment;
  private readonly water: OceanWater;
  private readonly boat: Speedboat;
  private readonly effects: WaterEffects;
  private readonly course: RaceCourse;
  private readonly audio: SoundEngine;
  private readonly hud: HUD;
  private readonly announcer: Announcer;
  private readonly records: RecordsStore;
  private readonly ghostBoat: GhostBoat;
  private readonly ghostRecorder: GhostRecorder;
  private readonly courseOutline: THREE.Vector3[];
  private readonly allObstacles: ObstacleCollider[];
  private readonly collisionContact = createCollisionContact();

  private phase: GamePhase = 'menu';
  private pausedFromPhase: 'countdown' | 'racing' = 'racing';
  private cameraMode: CameraMode = 'chase';
  private keys = new Set<string>();

  private elapsedTime = 0;
  private lastFrameMs = 0;
  private rafId: number | null = null;
  private isContextLost = false;
  private countdownTimer = 0;
  private lastCountdownStep = -1;
  private raceTime = 0;
  private lapStartTime = 0;
  private bestLapTime: number | null = null;
  private splitDelta: number | null = null;
  private currentLapSplits: number[] = [];
  private referenceLapSplits: number[] | null = null;
  private preRaceBestLap: number | null = null;
  private preRaceBestRace: number | null = null;
  private runBestLapTime: number | null = null;
  private runSetNewBestLap = false;
  private runBestLapDelta: number | null = null;
  private runEarnedMedal: MedalTier = 'none';
  private runSetNewBestRace = false;
  private runBestRaceDelta: number | null = null;
  private lastTelemetry: ReturnType<Speedboat['update']> | null = null;

  // Skill-based nitro reward trackers & cooldowns
  private carveTimer = 0;
  private carveCooldown = 0;
  private airborneTimer = 0;
  private wasAirborne = false;
  private waveJumpCooldown = 0;
  private isBoundaryWarningActive = false;

  // Collision feedback state (cleanly cleared on reset)
  private impactShakeIntensity = 0;
  private impactShakeTime = 0;
  private playerSplashCooldown = 0;
  private rivalSplashCooldown = 0;

  private readonly camCurrentPos = new THREE.Vector3();
  private readonly camCurrentLook = new THREE.Vector3();
  private readonly camDesiredLook = new THREE.Vector3();
  private readonly tempVecA = new THREE.Vector3();
  private readonly tempVecB = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.setAttribute('role', 'application');
    this.renderer.domElement.setAttribute('aria-label', 'HydroVeloce 3D speedboat racing canvas');
    this.renderer.domElement.textContent =
      'Interactive 3D speedboat racing course. Use W/S or Up/Down to throttle, A/D or Left/Right to steer, Shift or Space for nitro boost, R to reset, C to switch camera, M to mute, and Escape or P to pause.';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      62,
      container.clientWidth / Math.max(container.clientHeight, 1),
      0.5,
      1600
    );

    this.environment = new Environment(this.scene);
    this.water = new OceanWater(
      this.environment.sunDirection,
      this.environment.fogColor,
      this.environment.fogDensity
    );
    this.scene.add(this.water.mesh);

    this.boat = new Speedboat(0xff5a1f, 0xfacc15);
    this.scene.add(this.boat.mesh);

    this.effects = new WaterEffects(this.scene);
    this.course = new RaceCourse(this.scene);
    this.courseOutline = this.course.getCourseOutlinePoints();
    this.allObstacles = [...this.environment.colliders, ...this.course.obstacleColliders];
    this.audio = new SoundEngine();
    this.announcer = new Announcer();
    this.records = new RecordsStore();
    this.ghostBoat = new GhostBoat(this.scene);
    this.ghostRecorder = new GhostRecorder();

    this.hud = new HUD({
      onStart: () => this.startCountdown(),
      onRestart: () => this.startCountdown(),
      onTogglePause: () => this.togglePause(),
      onToggleCamera: () => this.cycleCamera(),
      onToggleMute: () => this.audio.toggleMute(),
      onSelectDifficulty: (difficulty: Difficulty) => this.selectDifficulty(difficulty),
      onToggleGhost: () => this.toggleGhost(),
      onClearRecords: () => this.clearRecords(),
    });

    this.resetBoatToStart();
    this.bindEvents();

    this.lastFrameMs = performance.now();
    this.startLoop();
  }

  private selectDifficulty(difficulty: Difficulty): void {
    this.course.setDifficulty(difficulty);
    this.syncRecordsToActiveDifficulty();
  }

  private toggleGhost(): boolean {
    const enabled = !this.records.isGhostEnabled();
    this.records.setGhostEnabled(enabled);
    this.ghostBoat.setEnabled(enabled);
    this.syncMenuRecords();
    return enabled;
  }

  private clearRecords(): void {
    this.records.clearAll();
    this.syncRecordsToActiveDifficulty();
    this.announcer.announceStatus('Saved records cleared', { bypassThrottle: true });
  }

  private syncRecordsToActiveDifficulty(): void {
    const difficulty = this.course.getDifficulty();
    const rec = this.records.getRecord(difficulty);
    this.bestLapTime = rec.bestLapTime;
    this.referenceLapSplits = rec.bestLapSplits ? [...rec.bestLapSplits] : null;
    this.ghostBoat.setRecording(rec.ghost);
    this.ghostBoat.setEnabled(this.records.isGhostEnabled());
    this.syncMenuRecords();
  }

  private syncMenuRecords(): void {
    const difficulty = this.course.getDifficulty();
    const rec = this.records.getRecord(difficulty);
    this.hud.updateMenuRecords({
      difficulty,
      bestLapTime: rec.bestLapTime,
      bestRaceTime: rec.bestRaceTime,
      bestMedal: rec.bestMedal,
      medalTargets: MEDAL_TARGETS[difficulty],
      ghostEnabled: this.records.isGhostEnabled(),
      hasGhost: rec.ghost !== null && rec.ghost.samples.length >= 2,
      hasAnyRecords: this.records.hasAnyRecords(),
    });
  }

  private buildSnapshot(telemetry: ReturnType<Speedboat['update']>, countdownValue: string): RaceSnapshot {
    const difficulty = this.course.getDifficulty();
    const rec = this.records.getRecord(difficulty);
    return {
      phase: this.phase,
      difficulty,
      lap: this.course.currentLap,
      totalLaps: this.course.totalLaps,
      checkpoint: this.course.passedCountThisLap,
      totalCheckpoints: this.course.checkpoints.length,
      nextGateDistance: this.course.getDistanceToNextGate(telemetry.position),
      positionRank: this.course.getPlayerRank(telemetry.position),
      totalRacers: this.course.getTotalRacers(),
      raceTime: this.raceTime,
      bestLapTime: this.bestLapTime,
      bestRaceTime: rec.bestRaceTime,
      bestMedal: rec.bestMedal,
      splitDelta: this.splitDelta,
      topSpeedKnots: this.boat.topSpeedKnots,
      countdownValue,
      cameraMode: this.cameraMode,
      showBoundaryWarning: this.phase === 'racing' && this.isBoundaryWarningActive,
      elapsedTime: this.elapsedTime,
      ghostEnabled: this.records.isGhostEnabled(),
      hasGhost: this.ghostBoat.hasRecording(),
      runBestLapTime: this.runBestLapTime,
      isNewBestLap: this.runSetNewBestLap,
      bestLapDelta: this.runBestLapDelta,
      isNewBestRace: this.runSetNewBestRace,
      bestRaceDelta: this.runBestRaceDelta,
      earnedMedal: this.runEarnedMedal,
    };
  }

  private resetBoatToStart(): void {
    this.boat.reset(this.course.startPosition, this.course.startHeading);
    this.course.reset();
    this.effects.clear();
    this.raceTime = 0;
    this.lapStartTime = 0;
    this.splitDelta = null;
    this.currentLapSplits = [];
    this.syncRecordsToActiveDifficulty();

    const difficulty = this.course.getDifficulty();
    const rec = this.records.getRecord(difficulty);
    this.preRaceBestLap = rec.bestLapTime;
    this.preRaceBestRace = rec.bestRaceTime;
    this.runBestLapTime = null;
    this.runSetNewBestLap = false;
    this.runBestLapDelta = null;
    this.runEarnedMedal = 'none';
    this.runSetNewBestRace = false;
    this.runBestRaceDelta = null;

    this.ghostRecorder.reset();
    this.ghostBoat.reset();

    this.carveTimer = 0;
    this.carveCooldown = 0;
    this.airborneTimer = 0;
    this.wasAirborne = false;
    this.waveJumpCooldown = 0;
    this.isBoundaryWarningActive = false;
    this.impactShakeIntensity = 0;
    this.impactShakeTime = 0;
    this.playerSplashCooldown = 0;
    this.rivalSplashCooldown = 0;
    this.audio.resetCooldowns();

    // Snap camera immediately behind boat so there's no sweeping jump
    const fwd = this.boat.getForwardVector(this.tempVecA);
    this.camCurrentPos.copy(this.boat.position).addScaledVector(fwd, -15);
    this.camCurrentPos.y += 6.5;
    this.camCurrentLook.copy(this.boat.position).addScaledVector(fwd, 10);
  }

  public startCountdown(): void {
    this.audio.unlock();
    this.keys.clear();
    this.hud.clearTouchInput();
    this.resetBoatToStart();
    this.announcer.resetThrottle();
    this.phase = 'countdown';
    this.countdownTimer = 3.0;
    this.lastCountdownStep = 4;
  }

  public togglePause(): void {
    if (this.phase === 'racing' || this.phase === 'countdown') {
      this.pausedFromPhase = this.phase;
      this.phase = 'paused';
      this.clearKeys();
      this.audio.updateEngine(0, 0, false, false);
      this.announcer.announceStatus('Race paused', { bypassThrottle: true });
    } else if (this.phase === 'paused') {
      this.phase = this.pausedFromPhase;
      this.announcer.announceStatus('Race resumed', { bypassThrottle: true });
    }
  }

  private clearKeys(): void {
    this.keys.clear();
    this.hud.clearTouchInput();
  }

  private startLoop(): void {
    if (this.rafId === null && !this.isContextLost) {
      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private handleResize = (): void => {
    const parent = this.renderer.domElement.parentElement;
    if (!parent) return;
    const w = parent.clientWidth;
    const h = Math.max(parent.clientHeight, 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private cycleCamera(): void {
    const order: CameraMode[] = ['chase', 'close', 'overhead'];
    const idx = order.indexOf(this.cameraMode);
    this.cameraMode = order[(idx + 1) % order.length];
    this.hud.showBanner(`CAMERA: ${this.cameraMode.toUpperCase()}`);
    this.announcer.announceStatus(`Camera: ${this.cameraMode}`);
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);

    window.addEventListener('keydown', (e) => {
      if (this.isContextLost) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      this.keys.add(e.code);

      if (e.repeat) return;
      if ((e.code === 'Escape' || e.code === 'KeyP') && (this.phase === 'racing' || this.phase === 'countdown' || this.phase === 'paused')) {
        this.togglePause();
      } else if (e.code === 'KeyC' && this.phase !== 'menu') {
        this.cycleCamera();
      } else if (e.code === 'KeyR' && this.phase !== 'menu') {
        this.startCountdown();
      } else if (e.code === 'KeyM') {
        const muted = this.audio.toggleMute();
        this.hud.setMuteState(muted);
      } else if (e.code === 'Enter' && (this.phase === 'menu' || this.phase === 'finished')) {
        this.startCountdown();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.clearKeys();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.clearKeys();
      }
    });

    this.renderer.domElement.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.isContextLost = true;
      this.stopLoop();
      this.clearKeys();
      this.audio.updateEngine(0, 0, false, false);
      this.hud.setContextLost(true);
    });

    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.isContextLost = false;
      this.hud.setContextLost(false);
      this.handleResize();
      this.lastFrameMs = performance.now();
      this.startLoop();
    });
  }

  private readInput(): BoatInput {
    const touch = this.hud.getTouchInput();

    let throttle = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp') || touch.throttle > 0) throttle += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown') || touch.throttle < 0) throttle -= 1;

    let steer = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft') || touch.steer < 0) steer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight') || touch.steer > 0) steer += 1;

    const boost =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.keys.has('Space') ||
      touch.boost;

    return { throttle, steer, boost };
  }

  private updateCamera(dt: number, speedMs: number, isBoosting: boolean): void {
    if (this.phase === 'menu') {
      // Dramatic slow orbit around the idling speedboat on the sunlit ocean
      const orbitAngle = this.elapsedTime * 0.28 + this.boat.heading + 0.65;
      const radius = 15.5;
      this.camera.position.set(
        this.boat.position.x + Math.sin(orbitAngle) * radius,
        this.boat.position.y + 5.2 + Math.sin(this.elapsedTime * 0.7) * 0.5,
        this.boat.position.z + Math.cos(orbitAngle) * radius
      );
      this.camera.lookAt(this.boat.position.x, this.boat.position.y + 1.0, this.boat.position.z);
      this.camera.fov = 56;
      this.camera.updateProjectionMatrix();
      return;
    }

    const fwd = this.boat.getForwardVector(this.tempVecA);
    let backDist = 14.5;
    let height = 5.6;
    let lookAhead = 14;
    let baseFov = 62;

    if (this.cameraMode === 'close') {
      backDist = 9.8;
      height = 3.4;
      lookAhead = 18;
      baseFov = 68;
    } else if (this.cameraMode === 'overhead') {
      backDist = 26;
      height = 24;
      lookAhead = 10;
      baseFov = 58;
    }

    // Dynamic FOV widens with speed and nitro boost
    const targetFov = baseFov + Math.min(speedMs * 0.25, 11) + (isBoosting ? 7.5 : 0);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6);
    this.camera.updateProjectionMatrix();

    const desiredPos = this.tempVecB
      .copy(this.boat.position)
      .addScaledVector(fwd, -backDist);
    desiredPos.y = Math.max(this.water.getWaveHeight(desiredPos.x, desiredPos.z, this.elapsedTime) + 1.6, this.boat.position.y + height);

    // Subtle high-speed water chop shake + bounded collision impact shake
    const chopAmp = Math.min(speedMs / 60, 1) * (isBoosting ? 0.14 : 0.05);
    const impactAmp = this.impactShakeIntensity * 0.62;
    desiredPos.x +=
      Math.sin(this.elapsedTime * 34) * chopAmp +
      Math.sin(this.impactShakeTime * 54) * impactAmp;
    desiredPos.y +=
      Math.cos(this.elapsedTime * 41) * chopAmp +
      Math.cos(this.impactShakeTime * 47) * impactAmp * 0.72;

    this.camDesiredLook
      .copy(this.boat.position)
      .addScaledVector(fwd, lookAhead);
    this.camDesiredLook.y = this.boat.position.y + 1.2;

    const followLerp = 1 - Math.exp(-7.5 * dt);
    this.camCurrentPos.lerp(desiredPos, followLerp);
    this.camCurrentLook.lerp(this.camDesiredLook, 1 - Math.exp(-10.5 * dt));

    this.camera.position.copy(this.camCurrentPos);
    this.camera.lookAt(this.camCurrentLook);
  }

  private resolveCollisions(dt: number, isRacing: boolean): void {
    this.playerSplashCooldown = Math.max(0, this.playerSplashCooldown - dt);
    this.rivalSplashCooldown = Math.max(0, this.rivalSplashCooldown - dt);

    if (this.impactShakeIntensity > 0) {
      this.impactShakeTime += dt;
      this.impactShakeIntensity *= Math.exp(-7.5 * dt);
      if (this.impactShakeIntensity < 0.005) {
        this.impactShakeIntensity = 0;
      }
    }

    const playerBody = this.boat.collisionBody;
    const rivalCount = this.course.getRivalCount();
    const obstacles = this.allObstacles;
    const contact = this.collisionContact;

    let maxPlayerImpactSpeed = 0;
    let maxPlayerKind: 'boat' | ObstacleKind = 'island';
    let playerContactX = 0;
    let playerContactZ = 0;
    let playerContactNx = 0;
    let playerContactNz = 0;

    let maxRivalImpactSpeed = 0;
    let rivalContactX = 0;
    let rivalContactZ = 0;
    let rivalContactNx = 0;
    let rivalContactNz = 0;

    // 2 solver iterations resolve multi-contact corners (e.g. boat wedged between rival & buoy) cleanly
    for (let iter = 0; iter < 2; iter++) {
      // 1. Player vs static obstacles (islands, buoys, start/finish gantry pillars)
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        if (resolveBoatObstacleCollision(playerBody, obs, contact)) {
          if (
            iter === 0 &&
            obs.kind === 'buoy' &&
            obs.gateIndex !== undefined &&
            obs.buoySide &&
            contact.impactSpeed > 1.2
          ) {
            this.course.triggerBuoyImpact(obs.gateIndex, obs.buoySide, contact.impactSpeed / 18);
          }
          if (contact.impactSpeed > maxPlayerImpactSpeed) {
            maxPlayerImpactSpeed = contact.impactSpeed;
            maxPlayerKind = obs.kind;
            playerContactX = contact.contactX;
            playerContactZ = contact.contactZ;
            playerContactNx = contact.nx;
            playerContactNz = contact.nz;
          }
        }
      }

      // 2. AI rivals vs static obstacles
      for (let r = 0; r < rivalCount; r++) {
        const rivalBody = this.course.getRivalBody(r);
        for (let i = 0; i < obstacles.length; i++) {
          const obs = obstacles[i];
          if (resolveBoatObstacleCollision(rivalBody, obs, contact)) {
            if (
              iter === 0 &&
              obs.kind === 'buoy' &&
              obs.gateIndex !== undefined &&
              obs.buoySide &&
              contact.impactSpeed > 1.2
            ) {
              this.course.triggerBuoyImpact(obs.gateIndex, obs.buoySide, contact.impactSpeed / 18);
            }
            if (contact.impactSpeed > maxRivalImpactSpeed) {
              maxRivalImpactSpeed = contact.impactSpeed;
              rivalContactX = contact.contactX;
              rivalContactZ = contact.contactZ;
              rivalContactNx = contact.nx;
              rivalContactNz = contact.nz;
            }
          }
        }
      }

      // 3. Player vs AI rivals
      for (let r = 0; r < rivalCount; r++) {
        const rivalBody = this.course.getRivalBody(r);
        if (resolveBoatBoatCollision(playerBody, rivalBody, contact)) {
          if (contact.impactSpeed > maxPlayerImpactSpeed) {
            maxPlayerImpactSpeed = contact.impactSpeed;
            maxPlayerKind = 'boat';
            playerContactX = contact.contactX;
            playerContactZ = contact.contactZ;
            playerContactNx = contact.nx;
            playerContactNz = contact.nz;
          }
        }
      }

      // 4. AI rival vs AI rival
      for (let a = 0; a < rivalCount; a++) {
        const bodyA = this.course.getRivalBody(a);
        for (let b = a + 1; b < rivalCount; b++) {
          const bodyB = this.course.getRivalBody(b);
          if (resolveBoatBoatCollision(bodyA, bodyB, contact)) {
            if (contact.impactSpeed > maxRivalImpactSpeed) {
              maxRivalImpactSpeed = contact.impactSpeed;
              rivalContactX = contact.contactX;
              rivalContactZ = contact.contactZ;
              rivalContactNx = contact.nx;
              rivalContactNz = contact.nz;
            }
          }
        }
      }
    }

    // Apply resolved positions, velocities, and rotational kicks back to scene transforms
    this.boat.applyCollisionBody();
    this.course.syncRivalsAfterCollision(dt, this.elapsedTime, this.water, isRacing);

    // Emit bounded impact feedback (water splash, camera shake, SFX)
    if (maxPlayerImpactSpeed >= 2.0) {
      const intensity = THREE.MathUtils.clamp((maxPlayerImpactSpeed - 1.5) / 24, 0.15, 1.0);
      if (isRacing) {
        this.impactShakeIntensity = Math.min(1.0, Math.max(this.impactShakeIntensity, intensity));
        this.audio.playImpact(intensity, maxPlayerKind);
      }
      if (this.playerSplashCooldown <= 0) {
        const waterY = this.water.getWaveHeight(playerContactX, playerContactZ, this.elapsedTime);
        this.effects.emitImpactSplash(
          playerContactX,
          waterY,
          playerContactZ,
          intensity,
          playerContactNx,
          playerContactNz
        );
        this.playerSplashCooldown = 0.12;
      }
    }

    if (maxRivalImpactSpeed >= 3.0 && this.rivalSplashCooldown <= 0) {
      const intensity = THREE.MathUtils.clamp((maxRivalImpactSpeed - 2.0) / 24, 0.15, 0.85);
      const waterY = this.water.getWaveHeight(rivalContactX, rivalContactZ, this.elapsedTime);
      this.effects.emitImpactSplash(
        rivalContactX,
        waterY,
        rivalContactZ,
        intensity,
        rivalContactNx,
        rivalContactNz
      );
      this.rivalSplashCooldown = 0.18;
    }
  }

  private loop = (nowMs: number): void => {
    this.rafId = null;
    if (this.isContextLost) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    // When paused, freeze simulation & timers while keeping rendering and HUD responsive
    if (this.phase === 'paused') {
      this.ghostBoat.update(this.raceTime - this.lapStartTime, this.phase, 0);
      this.renderer.render(this.scene, this.camera);
      const telemetry = this.lastTelemetry ?? {
        speedMs: 0,
        speedKnots: 0,
        throttle: 0,
        boostEnergy: this.boat.boostEnergy,
        isBoosting: false,
        isAirborne: false,
        turnRate: 0,
        heading: this.boat.heading,
        position: this.boat.position,
      };
      const snapshot = this.buildSnapshot(telemetry, '');
      const racers = this.course.getMinimapRacers(telemetry.position, telemetry.heading);
      this.hud.update(
        snapshot,
        telemetry,
        this.courseOutline,
        this.course.checkpoints,
        this.course.nextCheckpointIndex,
        racers
      );
      return;
    }

    this.elapsedTime += dt;

    // Countdown state machine
    let countdownValue = '';
    if (this.phase === 'countdown') {
      this.countdownTimer -= dt;
      const step = Math.ceil(this.countdownTimer);
      if (step >= 1 && step <= 3) {
        countdownValue = String(step);
        if (step !== this.lastCountdownStep) {
          this.lastCountdownStep = step;
          this.audio.playBeep(false);
          this.announcer.announceAssertive(String(step));
        }
      } else if (this.countdownTimer > -0.45) {
        countdownValue = 'GO!';
        if (this.lastCountdownStep !== 0) {
          this.lastCountdownStep = 0;
          this.audio.playBeep(true);
          this.announcer.announceAssertive('GO!');
          this.phase = 'racing';
          this.lapStartTime = 0;
          this.ghostRecorder.startLap(
            this.boat.position.x,
            this.boat.position.y,
            this.boat.position.z,
            this.boat.heading,
            this.boat.pitch,
            this.boat.roll
          );
          this.hud.showBanner('GO! FULL THROTTLE!');
        }
      }
    }

    if (this.phase === 'racing') {
      this.raceTime += dt;
    }

    const input = this.readInput();
    const controlsEnabled = this.phase === 'racing';

    this.boat.update(
      dt,
      this.elapsedTime,
      input,
      this.water,
      controlsEnabled
    );
    this.course.updateRivals(dt, this.elapsedTime, this.phase === 'racing');
    this.resolveCollisions(dt, this.phase === 'racing');

    const telemetry = this.boat.refreshTelemetry();
    this.lastTelemetry = telemetry;

    if (this.phase === 'racing') {
      this.ghostRecorder.sample(
        this.raceTime - this.lapStartTime,
        this.boat.position.x,
        this.boat.position.y,
        this.boat.position.z,
        this.boat.heading,
        this.boat.pitch,
        this.boat.roll
      );
    }
    this.ghostBoat.update(
      this.phase === 'racing' ? this.raceTime - this.lapStartTime : 0,
      this.phase,
      dt
    );

    // Update ocean & environment centered on the boat
    this.water.update(this.elapsedTime, telemetry.position.x, telemetry.position.z);
    this.environment.update(dt, telemetry.position);
    this.effects.update(dt, this.elapsedTime, telemetry, this.water);

    // Update race course, buoys, AI rivals, and checkpoint detection
    const progress = this.course.update(
      dt,
      this.elapsedTime,
      this.water,
      telemetry.position,
      this.phase === 'racing'
    );

    // Skill-based nitro rewards: tight high-speed turns & wave jumps
    if (this.phase === 'racing') {
      const radialDist = Math.hypot(telemetry.position.x, telemetry.position.z);
      if (!this.isBoundaryWarningActive && radialDist > BOUNDARY_WARNING_ENTER_RADIUS) {
        this.isBoundaryWarningActive = true;
      } else if (this.isBoundaryWarningActive && radialDist < BOUNDARY_WARNING_EXIT_RADIUS) {
        this.isBoundaryWarningActive = false;
      }

      this.carveCooldown = Math.max(0, this.carveCooldown - dt);
      this.waveJumpCooldown = Math.max(0, this.waveJumpCooldown - dt);

      // 1. Tight turn at high speed (carve drift)
      if (!telemetry.isAirborne && telemetry.speedMs >= 24 && Math.abs(telemetry.turnRate) >= 1.3) {
        this.carveTimer += dt;
        if (this.carveTimer >= 0.7 && this.carveCooldown <= 0) {
          this.boat.addBoostEnergy(0.1);
          this.hud.showNitroToast('CARVE DRIFT +10% NITRO');
          this.carveTimer = 0;
          this.carveCooldown = 3.5;
        }
      } else {
        this.carveTimer = Math.max(0, this.carveTimer - dt * 1.6);
      }

      // 2. Wave jump (catching air off waves and landing)
      if (telemetry.isAirborne && telemetry.speedMs >= 16) {
        this.airborneTimer += dt;
      } else if (this.wasAirborne && !telemetry.isAirborne) {
        if (this.airborneTimer >= 0.2 && this.waveJumpCooldown <= 0) {
          this.boat.addBoostEnergy(0.12);
          this.hud.showNitroToast('WAVE JUMP +12% NITRO');
          this.waveJumpCooldown = 2.5;
        }
        this.airborneTimer = 0;
      } else if (!telemetry.isAirborne) {
        this.airborneTimer = 0;
      }
      this.wasAirborne = telemetry.isAirborne;
    }

    if (progress.checkpointPassed) {
      const lapElapsed = this.raceTime - this.lapStartTime;

      // 3. Clean gate pass nitro reward
      if (progress.cleanGatePass && !progress.raceFinished) {
        this.boat.addBoostEnergy(0.15);
        this.hud.showNitroToast('CLEAN GATE +15% NITRO');
      }

      if (progress.raceFinished) {
        const lapDur = lapElapsed;
        const difficulty = this.course.getDifficulty();
        if (this.bestLapTime !== null) {
          this.splitDelta = lapDur - this.bestLapTime;
        }
        const completedSplits = [...this.currentLapSplits, lapDur];
        const ghostSamples = this.ghostRecorder.finishLap(
          lapDur,
          this.boat.position.x,
          this.boat.position.y,
          this.boat.position.z,
          this.boat.heading,
          this.boat.pitch,
          this.boat.roll
        );

        this.runBestLapTime =
          this.runBestLapTime === null ? lapDur : Math.min(this.runBestLapTime, lapDur);
        const lapResult = this.records.recordLap(difficulty, lapDur, completedSplits, ghostSamples);
        if (lapResult.isNewBestLap) {
          this.bestLapTime = lapDur;
          this.referenceLapSplits = completedSplits;
          this.ghostBoat.setRecording(this.records.getRecord(difficulty).ghost);
          this.runSetNewBestLap = true;
        }
        this.runBestLapDelta =
          this.preRaceBestLap !== null ? this.runBestLapTime - this.preRaceBestLap : null;

        const raceResult = this.records.recordRaceFinish(difficulty, this.raceTime);
        this.runEarnedMedal = raceResult.earnedMedal;
        this.runSetNewBestRace = raceResult.isNewBestRace;
        this.runBestRaceDelta =
          this.preRaceBestRace !== null ? this.raceTime - this.preRaceBestRace : null;
        this.syncMenuRecords();

        this.phase = 'finished';
        this.hud.clearTouchInput();
        this.audio.playFinish();
        const finishRank = this.course.getPlayerRank(telemetry.position);
        this.announcer.announceStatus(
          `Race finished! ${ordinalLower(finishRank)} place. Total time ${formatTime(this.raceTime)}`,
          { bypassThrottle: true }
        );
      } else if (progress.lapCompleted) {
        const lapDur = lapElapsed;
        const difficulty = this.course.getDifficulty();
        this.lapStartTime = this.raceTime;
        if (this.bestLapTime !== null) {
          this.splitDelta = lapDur - this.bestLapTime;
        } else {
          this.splitDelta = 0;
        }
        const completedSplits = [...this.currentLapSplits, lapDur];
        const ghostSamples = this.ghostRecorder.finishLap(
          lapDur,
          this.boat.position.x,
          this.boat.position.y,
          this.boat.position.z,
          this.boat.heading,
          this.boat.pitch,
          this.boat.roll
        );

        this.runBestLapTime =
          this.runBestLapTime === null ? lapDur : Math.min(this.runBestLapTime, lapDur);
        const lapResult = this.records.recordLap(difficulty, lapDur, completedSplits, ghostSamples);
        if (lapResult.isNewBestLap) {
          this.bestLapTime = lapDur;
          this.referenceLapSplits = completedSplits;
          this.ghostBoat.setRecording(this.records.getRecord(difficulty).ghost);
          this.runSetNewBestLap = true;
          this.hud.showNitroToast(`NEW BEST LAP ${formatTime(lapDur)}`);
        }
        this.runBestLapDelta =
          this.preRaceBestLap !== null ? this.runBestLapTime - this.preRaceBestLap : null;
        this.syncMenuRecords();

        this.currentLapSplits = [];
        this.ghostRecorder.startLap(
          this.boat.position.x,
          this.boat.position.y,
          this.boat.position.z,
          this.boat.heading,
          this.boat.pitch,
          this.boat.roll
        );
        this.audio.playCheckpoint();
        this.hud.showBanner(`LAP ${this.course.currentLap} / ${this.course.totalLaps}`);
        this.announcer.announceStatus(
          `Lap ${this.course.currentLap} of ${this.course.totalLaps}. Lap time ${formatTime(lapDur)}`,
          { bypassThrottle: true }
        );
      } else {
        const gateSlot = this.course.passedCountThisLap - 1;
        this.currentLapSplits[gateSlot] = lapElapsed;
        if (this.referenceLapSplits && this.referenceLapSplits[gateSlot] !== undefined) {
          this.splitDelta = lapElapsed - this.referenceLapSplits[gateSlot];
        }
        this.audio.playCheckpoint();
        this.hud.showBanner(`GATE ${this.course.passedCountThisLap} / ${this.course.checkpoints.length}`);
        this.announcer.announceStatus(
          `Gate ${this.course.passedCountThisLap} of ${this.course.checkpoints.length}`
        );
      }
    }

    // Update engine audio
    this.audio.updateEngine(
      Math.min(telemetry.speedMs / 46, 1.3),
      telemetry.throttle,
      telemetry.isBoosting,
      this.phase === 'racing'
    );

    // Update camera & render
    this.updateCamera(dt, telemetry.speedMs, telemetry.isBoosting);
    this.renderer.render(this.scene, this.camera);

    // Update HUD & minimap
    const snapshot = this.buildSnapshot(telemetry, countdownValue);

    const racers = this.course.getMinimapRacers(telemetry.position, telemetry.heading);
    this.hud.update(
      snapshot,
      telemetry,
      this.courseOutline,
      this.course.checkpoints,
      this.course.nextCheckpointIndex,
      racers
    );
  };
}
