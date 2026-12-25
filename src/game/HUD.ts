import * as THREE from 'three';
import {
  ARENA_BOUNDARY_RADIUS,
  BoatInput,
  BoatTelemetry,
  CheckpointGate,
  Difficulty,
  GRAPHICS_PRESETS,
  GraphicsQuality,
  MinimapRacer,
  RaceSnapshot,
} from './types';

type TouchControlAction = 'left' | 'right' | 'throttle' | 'brake' | 'boost';

const SPEED_ARC_LENGTH = Math.PI * 72; // Semi-circle path M 18 90 A 72 72 0 0 1 162 90
const MINIMAP_LOGICAL_SIZE = 124;

export function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const hundredths = Math.floor((seconds * 100) % 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export function ordinalLower(rank: number): string {
  if (rank === 1) return '1st';
  if (rank === 2) return '2nd';
  if (rank === 3) return '3rd';
  return `${rank}th`;
}

const COARSE_BEARINGS = [
  'ahead',
  'ahead right',
  'right',
  'behind right',
  'behind',
  'behind left',
  'left',
  'ahead left',
] as const;

export type CoarseBearing = (typeof COARSE_BEARINGS)[number];

/**
 * Converts a target world position relative to the boat's position and heading
 * (where forward is (-sin(heading), 0, -cos(heading)) and right is (cos(heading), 0, -sin(heading)))
 * into one of eight coarse directional labels.
 */
export function relativeBearingLabel(
  boatPos: { x: number; z: number },
  boatHeading: number,
  targetPos: { x: number; z: number }
): CoarseBearing {
  const dx = targetPos.x - boatPos.x;
  const dz = targetPos.z - boatPos.z;
  const fwdDot = dx * -Math.sin(boatHeading) + dz * -Math.cos(boatHeading);
  const rightDot = dx * Math.cos(boatHeading) + dz * -Math.sin(boatHeading);
  const rel = Math.atan2(rightDot, fwdDot);
  const sector = Math.round(rel / (Math.PI / 4));
  const idx = ((sector % 8) + 8) % 8;
  return COARSE_BEARINGS[idx];
}

function formatSplitDelta(delta: number | null): string {
  if (delta === null || Math.abs(delta) < 0.005) {
    return '+0.00s';
  }
  const sign = delta > 0 ? '+' : '-';
  return `${sign}${Math.abs(delta).toFixed(2)}s`;
}

export interface HUDCallbacks {
  onStart: () => void;
  onRestart: () => void;
  onTogglePause: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => boolean;
  onSelectDifficulty: (difficulty: Difficulty) => void;
  onSelectQuality: (quality: GraphicsQuality) => void;
  onCycleQuality: () => void;
  onToggleFullscreen: () => void;
}

interface MinimapBounds {
  cx: number;
  cz: number;
  scale: number;
}

export class HUD {
  private readonly hudEl: HTMLElement;
  private readonly menuOverlay: HTMLElement;
  private readonly pauseOverlay: HTMLElement;
  private readonly finishOverlay: HTMLElement;
  private readonly countdownOverlay: HTMLElement;
  private readonly countdownText: HTMLElement;
  private readonly checkpointBanner: HTMLElement;
  private readonly nitroToast: HTMLElement;
  private readonly contextLostBanner: HTMLElement;
  private readonly boundaryWarning: HTMLElement;

  private readonly posEl: HTMLElement;
  private readonly totalRacersEl: HTMLElement;
  private readonly lapEl: HTMLElement;
  private readonly gatesEl: HTMLElement;
  private readonly nextGateDistEl: HTMLElement;
  private readonly nextGateBearingEl: HTMLElement | null;
  private readonly timeEl: HTMLElement;
  private readonly splitDeltaEl: HTMLElement;
  private readonly bestLapEl: HTMLElement;

  private readonly diffNormalBtn: HTMLButtonElement;
  private readonly diffHardBtn: HTMLButtonElement;
  private readonly qualityLowBtn: HTMLButtonElement;
  private readonly qualityMediumBtn: HTMLButtonElement;
  private readonly qualityHighBtn: HTMLButtonElement;

  private readonly speedEl: HTMLElement;
  private readonly speedArcEl: SVGPathElement;
  private readonly boostPctEl: HTMLElement;
  private readonly boostSegments: HTMLElement[];

  private readonly pauseBtn: HTMLButtonElement;
  private readonly restartBtn: HTMLButtonElement;
  private readonly pauseIconEl: Element;
  private readonly playIconEl: Element;
  private readonly mobileRestartBtn: HTMLButtonElement;
  private readonly mobilePauseBtn: HTMLButtonElement;
  private readonly mobilePauseIconEl: Element;
  private readonly mobilePlayIconEl: Element;
  private readonly mobileSpeedEl: HTMLElement;
  private readonly mobilePosEl: HTMLElement;
  private readonly mobileLapEl: HTMLElement;
  private readonly mobileTimeEl: HTMLElement;
  private readonly mobileGatesEl: HTMLElement;
  private readonly mobileNextGateEl: HTMLElement;
  private readonly mobileBoostFillEl: HTMLElement;
  private readonly mobileBoostPctEl: HTMLElement;
  private readonly pauseLapEl: HTMLElement;
  private readonly pauseTimeEl: HTMLElement;
  private readonly pauseCameraBtn: HTMLButtonElement;
  private readonly pauseMuteBtn: HTMLButtonElement;
  private readonly pauseQualityBtn: HTMLButtonElement;
  private readonly pauseFullscreenBtn: HTMLButtonElement;

  private readonly touchControlButtons = new Map<TouchControlAction, HTMLButtonElement>();
  private readonly activeTouchPointers = new Map<number, TouchControlAction>();
  private readonly touchInput: BoatInput = { throttle: 0, steer: 0, boost: false };

  private readonly finishPositionEl: HTMLElement;
  private readonly finishTimeEl: HTMLElement;
  private readonly finishBestLapEl: HTMLElement;
  private readonly finishTopSpeedEl: HTMLElement;

  private readonly muteBtn: HTMLButtonElement;
  private readonly soundOnIcon: Element;
  private readonly soundOffIcon: Element;
  private readonly fullscreenDivider: HTMLElement;
  private readonly fullscreenBtn: HTMLButtonElement;
  private readonly fsEnterIcon: Element;
  private readonly fsExitIcon: Element;

  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private minimapBounds: MinimapBounds | null = null;

  private bannerTimeout: number | null = null;
  private nitroToastTimeout: number | null = null;
  private lastCountdownShown = '';
  private lastBearing = '';
  private displayedArcRatio = 0;

  constructor(callbacks: HUDCallbacks) {
    this.hudEl = document.getElementById('hud')!;
    this.menuOverlay = document.getElementById('menu-overlay')!;
    this.pauseOverlay = document.getElementById('pause-overlay')!;
    this.finishOverlay = document.getElementById('finish-overlay')!;
    this.countdownOverlay = document.getElementById('countdown-overlay')!;
    this.countdownText = document.getElementById('countdown-text')!;
    this.checkpointBanner = document.getElementById('checkpoint-banner')!;
    this.nitroToast = document.getElementById('nitro-toast')!;
    this.contextLostBanner = document.getElementById('context-lost-banner')!;
    this.boundaryWarning = document.getElementById('boundary-warning')!;

    this.posEl = document.getElementById('hud-position')!;
    this.totalRacersEl = document.getElementById('hud-total-racers')!;
    this.lapEl = document.getElementById('hud-lap')!;
    this.gatesEl = document.getElementById('hud-gates')!;
    this.nextGateDistEl = document.getElementById('hud-next-gate-dist')!;
    this.nextGateBearingEl = document.getElementById('hud-next-gate-bearing');
    this.timeEl = document.getElementById('hud-time')!;
    this.splitDeltaEl = document.getElementById('hud-split-delta')!;
    this.bestLapEl = document.getElementById('hud-best-lap')!;

    this.diffNormalBtn = document.getElementById('btn-diff-normal') as HTMLButtonElement;
    this.diffHardBtn = document.getElementById('btn-diff-hard') as HTMLButtonElement;
    this.qualityLowBtn = document.getElementById('btn-quality-low') as HTMLButtonElement;
    this.qualityMediumBtn = document.getElementById('btn-quality-medium') as HTMLButtonElement;
    this.qualityHighBtn = document.getElementById('btn-quality-high') as HTMLButtonElement;

    this.speedEl = document.getElementById('hud-speed')!;
    this.speedArcEl = document.getElementById('hud-speed-arc') as unknown as SVGPathElement;
    this.speedArcEl.style.strokeDasharray = `${SPEED_ARC_LENGTH.toFixed(2)} ${SPEED_ARC_LENGTH.toFixed(2)}`;
    this.speedArcEl.style.strokeDashoffset = SPEED_ARC_LENGTH.toFixed(2);
    this.speedArcEl.style.strokeOpacity = '0';

    this.boostPctEl = document.getElementById('hud-boost-pct')!;
    this.boostSegments = Array.from(
      document.querySelectorAll<HTMLElement>('#hud-boost-segments .boost-seg')
    );

    this.pauseBtn = document.getElementById('btn-pause') as HTMLButtonElement;
    this.restartBtn = document.getElementById('btn-restart') as HTMLButtonElement;
    this.pauseIconEl = document.getElementById('icon-pause')!;
    this.playIconEl = document.getElementById('icon-play')!;
    this.mobileRestartBtn = document.getElementById('btn-mobile-restart') as HTMLButtonElement;
    this.mobilePauseBtn = document.getElementById('btn-mobile-pause') as HTMLButtonElement;
    this.mobilePauseIconEl = document.getElementById('icon-mobile-pause')!;
    this.mobilePlayIconEl = document.getElementById('icon-mobile-play')!;
    this.mobileSpeedEl = document.getElementById('hud-mobile-speed')!;
    this.mobilePosEl = document.getElementById('hud-mobile-pos')!;
    this.mobileLapEl = document.getElementById('hud-mobile-lap')!;
    this.mobileTimeEl = document.getElementById('hud-mobile-time')!;
    this.mobileGatesEl = document.getElementById('hud-mobile-gates')!;
    this.mobileNextGateEl = document.getElementById('hud-mobile-next-gate')!;
    this.mobileBoostFillEl = document.getElementById('hud-mobile-boost-fill')!;
    this.mobileBoostPctEl = document.getElementById('hud-mobile-boost-pct')!;
    this.pauseLapEl = document.getElementById('pause-lap')!;
    this.pauseTimeEl = document.getElementById('pause-time')!;
    this.pauseCameraBtn = document.getElementById('btn-pause-camera') as HTMLButtonElement;
    this.pauseMuteBtn = document.getElementById('btn-pause-mute') as HTMLButtonElement;
    this.pauseQualityBtn = document.getElementById('btn-pause-quality') as HTMLButtonElement;
    this.pauseFullscreenBtn = document.getElementById('btn-pause-fullscreen') as HTMLButtonElement;

    this.finishPositionEl = document.getElementById('finish-position')!;
    this.finishTimeEl = document.getElementById('finish-time')!;
    this.finishBestLapEl = document.getElementById('finish-best-lap')!;
    this.finishTopSpeedEl = document.getElementById('finish-top-speed')!;

    this.muteBtn = document.getElementById('btn-mute') as HTMLButtonElement;
    this.soundOnIcon = document.getElementById('icon-sound-on')!;
    this.soundOffIcon = document.getElementById('icon-sound-off')!;
    this.fullscreenDivider = document.getElementById('divider-fullscreen')!;
    this.fullscreenBtn = document.getElementById('btn-fullscreen') as HTMLButtonElement;
    this.fsEnterIcon = document.getElementById('icon-fs-enter')!;
    this.fsExitIcon = document.getElementById('icon-fs-exit')!;

    // High-DPI minimap canvas setup
    this.minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.minimapCanvas.width = MINIMAP_LOGICAL_SIZE * dpr;
    this.minimapCanvas.height = MINIMAP_LOGICAL_SIZE * dpr;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.minimapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Wire interactive controls
    document.getElementById('btn-start')!.addEventListener('click', callbacks.onStart);
    document.getElementById('btn-play-again')!.addEventListener('click', callbacks.onRestart);
    document.getElementById('btn-resume')!.addEventListener('click', callbacks.onTogglePause);
    document.getElementById('btn-pause-restart')!.addEventListener('click', callbacks.onRestart);
    this.restartBtn.addEventListener('click', callbacks.onRestart);
    this.mobileRestartBtn.addEventListener('click', callbacks.onRestart);
    this.pauseBtn.addEventListener('click', callbacks.onTogglePause);
    this.mobilePauseBtn.addEventListener('click', callbacks.onTogglePause);

    document.getElementById('btn-camera')!.addEventListener('click', callbacks.onToggleCamera);
    this.pauseCameraBtn.addEventListener('click', callbacks.onToggleCamera);

    const handleMuteToggle = () => {
      const muted = callbacks.onToggleMute();
      this.setMuteState(muted);
    };
    this.muteBtn.addEventListener('click', handleMuteToggle);
    this.pauseMuteBtn.addEventListener('click', handleMuteToggle);

    const selectDifficulty = (difficulty: Difficulty) => {
      const isHard = difficulty === 'hard';
      this.diffNormalBtn.classList.toggle('is-active', !isHard);
      this.diffNormalBtn.setAttribute('aria-pressed', String(!isHard));
      this.diffHardBtn.classList.toggle('is-active', isHard);
      this.diffHardBtn.setAttribute('aria-pressed', String(isHard));
      callbacks.onSelectDifficulty(difficulty);
    };
    this.diffNormalBtn.addEventListener('click', () => selectDifficulty('normal'));
    this.diffHardBtn.addEventListener('click', () => selectDifficulty('hard'));

    this.qualityLowBtn.addEventListener('click', () => callbacks.onSelectQuality('low'));
    this.qualityMediumBtn.addEventListener('click', () => callbacks.onSelectQuality('medium'));
    this.qualityHighBtn.addEventListener('click', () => callbacks.onSelectQuality('high'));
    this.pauseQualityBtn.addEventListener('click', callbacks.onCycleQuality);

    this.fullscreenBtn.addEventListener('click', callbacks.onToggleFullscreen);
    this.pauseFullscreenBtn.addEventListener('click', callbacks.onToggleFullscreen);

    this.initTouchControls();
  }

  private initTouchControls(): void {
    const coarseMedia = window.matchMedia('(pointer: coarse)');
    const updateTouchVisibility = () => {
      const hasTouch = coarseMedia.matches || (navigator.maxTouchPoints ?? 0) > 0;
      this.hudEl.classList.toggle('touch-enabled', hasTouch);
    };
    updateTouchVisibility();
    coarseMedia.addEventListener?.('change', updateTouchVisibility);

    // Also enable touch controls immediately if the user touches the screen on hybrid devices
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch') {
          this.hudEl.classList.add('touch-enabled');
        }
      },
      { passive: true }
    );

    const touchContainer = document.getElementById('touch-controls');
    touchContainer?.addEventListener('contextmenu', (e) => e.preventDefault());

    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-touch-control]');
    buttons.forEach((btn) => {
      const action = btn.dataset.touchControl as TouchControlAction | undefined;
      if (!action) return;
      this.touchControlButtons.set(action, btn);

      const releasePointer = (pointerId: number) => {
        if (!this.activeTouchPointers.has(pointerId)) return;
        this.activeTouchPointers.delete(pointerId);
        this.syncTouchInputState();
      };

      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (e.pointerType === 'touch') {
          this.hudEl.classList.add('touch-enabled');
        }
        try {
          btn.setPointerCapture?.(e.pointerId);
        } catch {
          // Synthetic PointerEvents in automated tests may not have an active pointer to capture
        }
        this.activeTouchPointers.set(e.pointerId, action);
        this.syncTouchInputState();
      });

      btn.addEventListener('pointerup', (e) => {
        e.preventDefault();
        releasePointer(e.pointerId);
      });

      btn.addEventListener('pointercancel', (e) => {
        releasePointer(e.pointerId);
      });

      btn.addEventListener('lostpointercapture', (e) => {
        releasePointer(e.pointerId);
      });

      btn.addEventListener('pointerleave', (e) => {
        // Release if pointer capture is not held so controls never stick when a gesture leaves
        let hasCapture = false;
        try {
          hasCapture = btn.hasPointerCapture?.(e.pointerId) ?? false;
        } catch {
          hasCapture = false;
        }
        if (!hasCapture) {
          releasePointer(e.pointerId);
        }
      });
    });
  }

  private syncTouchInputState(): void {
    let left = false;
    let right = false;
    let throttle = false;
    let brake = false;
    let boost = false;

    for (const action of this.activeTouchPointers.values()) {
      if (action === 'left') left = true;
      else if (action === 'right') right = true;
      else if (action === 'throttle') throttle = true;
      else if (action === 'brake') brake = true;
      else if (action === 'boost') boost = true;
    }

    this.touchInput.steer = (right ? 1 : 0) - (left ? 1 : 0);
    this.touchInput.throttle = (throttle ? 1 : 0) - (brake ? 1 : 0);
    this.touchInput.boost = boost;

    this.touchControlButtons.get('left')?.classList.toggle('is-pressed', left);
    this.touchControlButtons.get('right')?.classList.toggle('is-pressed', right);
    this.touchControlButtons.get('throttle')?.classList.toggle('is-pressed', throttle);
    this.touchControlButtons.get('brake')?.classList.toggle('is-pressed', brake);
    this.touchControlButtons.get('boost')?.classList.toggle('is-pressed', boost);
  }

  public getTouchInput(): Readonly<BoatInput> {
    return this.touchInput;
  }

  public clearTouchInput(): void {
    if (this.activeTouchPointers.size === 0 && this.touchInput.throttle === 0 && this.touchInput.steer === 0 && !this.touchInput.boost) {
      return;
    }
    this.activeTouchPointers.clear();
    this.syncTouchInputState();
  }

  public setMuteState(muted: boolean): void {
    this.muteBtn.classList.toggle('is-muted', muted);
    this.soundOnIcon.classList.toggle('hidden', muted);
    this.soundOffIcon.classList.toggle('hidden', !muted);
    this.pauseMuteBtn.textContent = muted ? 'AUDIO: MUTED' : 'AUDIO: ON';
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    const buttons: Array<[GraphicsQuality, HTMLButtonElement]> = [
      ['low', this.qualityLowBtn],
      ['medium', this.qualityMediumBtn],
      ['high', this.qualityHighBtn],
    ];
    for (const [key, btn] of buttons) {
      const isActive = key === quality;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
    const label = GRAPHICS_PRESETS[quality].label.toUpperCase();
    this.pauseQualityBtn.textContent = `GRAPHICS: ${label}`;
  }

  public setFullscreenSupported(supported: boolean): void {
    this.fullscreenDivider.classList.toggle('hidden', !supported);
    this.fullscreenBtn.classList.toggle('hidden', !supported);
    this.fullscreenBtn.disabled = !supported;
    this.pauseFullscreenBtn.classList.toggle('hidden', !supported);
    this.pauseFullscreenBtn.disabled = !supported;
  }

  public setFullscreenState(isFullscreen: boolean): void {
    this.fullscreenBtn.classList.toggle('is-active', isFullscreen);
    this.fullscreenBtn.setAttribute('aria-pressed', String(isFullscreen));
    this.fullscreenBtn.setAttribute(
      'aria-label',
      isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'
    );
    this.fullscreenBtn.title = isFullscreen ? 'Exit Fullscreen (F)' : 'Enter Fullscreen (F)';
    this.fsEnterIcon.classList.toggle('hidden', isFullscreen);
    this.fsExitIcon.classList.toggle('hidden', !isFullscreen);
    this.pauseFullscreenBtn.textContent = isFullscreen ? 'FULLSCREEN: ON' : 'FULLSCREEN: OFF';
  }

  public setContextLost(lost: boolean): void {
    this.contextLostBanner.hidden = !lost;
    this.contextLostBanner.classList.toggle('hidden', !lost);
  }

  public showBanner(text: string): void {
    this.checkpointBanner.textContent = text;
    this.checkpointBanner.classList.remove('hidden');
    if (this.bannerTimeout !== null) {
      window.clearTimeout(this.bannerTimeout);
    }
    this.bannerTimeout = window.setTimeout(() => {
      this.checkpointBanner.classList.add('hidden');
      this.bannerTimeout = null;
    }, 1150);
  }

  public showNitroToast(text: string): void {
    this.nitroToast.textContent = text;
    this.nitroToast.classList.remove('hidden');
    this.nitroToast.style.animation = 'none';
    void this.nitroToast.offsetWidth;
    this.nitroToast.style.animation = '';
    if (this.nitroToastTimeout !== null) {
      window.clearTimeout(this.nitroToastTimeout);
    }
    this.nitroToastTimeout = window.setTimeout(() => {
      this.nitroToast.classList.add('hidden');
      this.nitroToastTimeout = null;
    }, 1400);
  }

  public update(
    race: RaceSnapshot,
    telemetry: BoatTelemetry,
    courseOutline: THREE.Vector3[],
    checkpoints: CheckpointGate[],
    nextCheckpointIndex: number,
    racers: MinimapRacer[]
  ): void {
    const isMenu = race.phase === 'menu';
    const isPaused = race.phase === 'paused';
    const isFinished = race.phase === 'finished';

    // Overlay visibility
    this.menuOverlay.classList.toggle('hidden', !isMenu);
    this.hudEl.classList.toggle('hidden', isMenu);
    this.pauseOverlay.classList.toggle('hidden', !isPaused);
    this.finishOverlay.classList.toggle('hidden', !isFinished);
    this.boundaryWarning.classList.toggle('hidden', isMenu || !race.showBoundaryWarning);

    // Pause/Play icon toggle
    this.pauseIconEl.classList.toggle('hidden', isPaused);
    this.playIconEl.classList.toggle('hidden', !isPaused);
    this.pauseBtn.setAttribute('aria-label', isPaused ? 'Resume Race' : 'Pause Race');
    this.mobilePauseIconEl.classList.toggle('hidden', isPaused);
    this.mobilePlayIconEl.classList.toggle('hidden', !isPaused);
    this.mobilePauseBtn.setAttribute('aria-label', isPaused ? 'Resume Race' : 'Pause Race');

    // Countdown banner
    const showCountdown = race.phase === 'countdown' && race.countdownValue !== '';
    this.countdownOverlay.classList.toggle('hidden', !showCountdown);
    if (showCountdown && race.countdownValue !== this.lastCountdownShown) {
      this.lastCountdownShown = race.countdownValue;
      this.countdownText.textContent = race.countdownValue;
      this.countdownText.classList.toggle('is-go', race.countdownValue === 'GO!');
      this.countdownText.style.animation = 'none';
      void this.countdownText.offsetWidth;
      this.countdownText.style.animation = '';
    } else if (!showCountdown) {
      this.lastCountdownShown = '';
    }

    if (isMenu) return;

    // Top-left Telemetry Card + Mobile Top Bar sync
    const posText = ordinalLower(race.positionRank);
    const formattedTime = formatTime(race.raceTime);
    const roundedDist = `${Math.round(race.nextGateDistance)}m`;
    this.posEl.textContent = posText;
    this.totalRacersEl.textContent = `/ ${race.totalRacers}`;
    this.lapEl.innerHTML = `${race.lap}<span class="lap-total"> / ${race.totalLaps}</span>`;
    this.gatesEl.textContent = `${race.checkpoint} / ${race.totalCheckpoints}`;
    this.nextGateDistEl.textContent = roundedDist;
    const nextGate = checkpoints[nextCheckpointIndex];
    if (this.nextGateBearingEl && nextGate) {
      const bearing = relativeBearingLabel(telemetry.position, telemetry.heading, nextGate.center);
      if (bearing !== this.lastBearing) {
        this.lastBearing = bearing;
        this.nextGateBearingEl.textContent = bearing;
      }
    }
    this.timeEl.textContent = formattedTime;
    this.bestLapEl.textContent = race.bestLapTime !== null ? formatTime(race.bestLapTime) : '--:--.--';

    this.mobilePosEl.textContent = posText;
    this.mobileLapEl.textContent = `L${race.lap}/${race.totalLaps}`;
    this.mobileTimeEl.textContent = formattedTime;
    this.mobileGatesEl.textContent = `G ${race.checkpoint}/${race.totalCheckpoints}`;
    this.mobileNextGateEl.textContent = roundedDist;

    // Split delta pill
    this.splitDeltaEl.textContent = formatSplitDelta(race.splitDelta);
    const deltaVal = race.splitDelta ?? 0;
    this.splitDeltaEl.classList.toggle('split-ahead', deltaVal <= 0.005);
    this.splitDeltaEl.classList.toggle('split-behind', deltaVal > 0.005 && deltaVal < 2.0);
    this.splitDeltaEl.classList.toggle('split-behind-heavy', deltaVal >= 2.0);

    // Bottom-right Speedometer Cluster + Mobile Top Bar speed/boost sync
    const speedRounded = String(Math.round(telemetry.speedKnots));
    this.speedEl.textContent = speedRounded;
    this.mobileSpeedEl.textContent = speedRounded;

    const speedRatio = Math.min(Math.max(telemetry.speedKnots / 98, 0), 1);
    const throttleBoost = Math.max(0, telemetry.throttle) * 0.06;
    const targetArcRatio = Math.min(Math.max(speedRatio, throttleBoost), 1);
    this.displayedArcRatio += (targetArcRatio - this.displayedArcRatio) * 0.22;

    const dashOffset = SPEED_ARC_LENGTH * (1 - this.displayedArcRatio);
    this.speedArcEl.style.strokeDashoffset = dashOffset.toFixed(2);
    this.speedArcEl.style.strokeOpacity = this.displayedArcRatio < 0.006 ? '0' : '1';

    // 10-segment Boost Bar (segments 1-7 electric cyan, segments 8-10 warm amber)
    const boostPct = Math.round(telemetry.boostEnergy * 100);
    this.boostPctEl.textContent = `${boostPct}%`;
    this.mobileBoostPctEl.textContent = `${boostPct}%`;
    this.mobileBoostFillEl.style.width = `${boostPct}%`;
    for (let i = 0; i < this.boostSegments.length; i++) {
      const seg = this.boostSegments[i];
      const segFill = Math.max(0, Math.min(1, (telemetry.boostEnergy - i * 0.1) / 0.1));
      const isAmberZone = i >= 7;

      if (segFill <= 0.05) {
        seg.style.backgroundColor = 'rgba(255, 255, 255, 0.15)';
        seg.style.boxShadow = 'none';
      } else if (segFill >= 0.85) {
        seg.style.backgroundColor = isAmberZone ? '#FFB800' : '#00E5FF';
        seg.style.boxShadow = isAmberZone
          ? '0 0 8px rgba(255, 184, 0, 0.55)'
          : '0 0 8px rgba(0, 229, 255, 0.45)';
      } else {
        seg.style.backgroundColor = isAmberZone
          ? 'rgba(255, 184, 0, 0.68)'
          : 'rgba(0, 229, 255, 0.62)';
        seg.style.boxShadow = 'none';
      }
    }

    // Pause Overlay live meta
    if (isPaused) {
      this.pauseLapEl.textContent = `${race.lap} / ${race.totalLaps}`;
      this.pauseTimeEl.textContent = formatTime(race.raceTime);
      this.pauseCameraBtn.textContent = `CAMERA: ${race.cameraMode.toUpperCase()}`;
    }

    // Finish Overlay summary
    if (isFinished) {
      this.finishPositionEl.textContent = `${ordinalLower(race.positionRank)} Place`;
      this.finishTimeEl.textContent = formatTime(race.raceTime);
      this.finishBestLapEl.textContent =
        race.bestLapTime !== null ? formatTime(race.bestLapTime) : formatTime(race.raceTime);
      this.finishTopSpeedEl.textContent = `${Math.round(race.topSpeedKnots)} KTS`;
    }

    this.drawMinimap(
      courseOutline,
      checkpoints,
      nextCheckpointIndex,
      racers,
      race.elapsedTime,
      race.showBoundaryWarning
    );
  }

  private ensureMinimapBounds(): MinimapBounds {
    if (this.minimapBounds) return this.minimapBounds;

    const span = ARENA_BOUNDARY_RADIUS * 2;
    const pad = 8;
    const scale = (MINIMAP_LOGICAL_SIZE - pad * 2) / span;
    this.minimapBounds = {
      cx: 0,
      cz: 0,
      scale,
    };
    return this.minimapBounds;
  }

  private drawMinimap(
    courseOutline: THREE.Vector3[],
    checkpoints: CheckpointGate[],
    nextCheckpointIndex: number,
    racers: MinimapRacer[],
    elapsedTime: number,
    showBoundaryWarning: boolean
  ): void {
    const ctx = this.minimapCtx;
    const size = MINIMAP_LOGICAL_SIZE;
    const half = size * 0.5;
    const bounds = this.ensureMinimapBounds();

    const mapX = (wx: number) => half + (wx - bounds.cx) * bounds.scale;
    const mapY = (wz: number) => half + (wz - bounds.cz) * bounds.scale;

    ctx.clearRect(0, 0, size, size);

    // 0. Faint dashed 450 m outer arena boundary ring
    ctx.save();
    ctx.beginPath();
    ctx.arc(mapX(0), mapY(0), ARENA_BOUNDARY_RADIUS * bounds.scale, 0, Math.PI * 2);
    ctx.strokeStyle = showBoundaryWarning
      ? 'rgba(255, 184, 0, 0.52)'
      : 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = showBoundaryWarning ? 1.5 : 1.1;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.restore();

    // 1. Track loop: wide translucent stroke + dashed centerline
    if (courseOutline.length > 1) {
      ctx.save();
      ctx.beginPath();
      courseOutline.forEach((pt, idx) => {
        const mx = mapX(pt.x);
        const my = mapY(pt.z);
        if (idx === 0) ctx.moveTo(mx, my);
        else ctx.lineTo(mx, my);
      });
      ctx.closePath();

      // Wide track stroke
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 5.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();

      // Dashed centerline
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.restore();
    }

    // 2. All checkpoint markers + Start/Finish bar + pulsing amber active checkpoint
    const pulse = 0.5 + 0.5 * Math.sin(elapsedTime * 5.2);
    for (let i = 0; i < checkpoints.length; i++) {
      const gate = checkpoints[i];
      const gx = mapX(gate.center.x);
      const gy = mapY(gate.center.z);

      if (i === 0) {
        // Start / Finish white line perpendicular to track tangent
        ctx.save();
        ctx.translate(gx, gy);
        const angle = Math.atan2(gate.tangent.z, gate.tangent.x);
        ctx.rotate(angle);
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.roundRect(-1.4, -4.2, 2.8, 8.4, 1);
        ctx.fill();
        ctx.restore();
      }

      if (i === nextCheckpointIndex) {
        // Pulsing amber halo + bright core for active target gate
        ctx.beginPath();
        ctx.arc(gx, gy, 4.4 + pulse * 2.2, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 184, 0, ${(0.22 + pulse * 0.22).toFixed(2)})`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(gx, gy, 3.0, 0, Math.PI * 2);
        ctx.fillStyle = '#FFB800';
        ctx.fill();
      } else if (i !== 0) {
        // Small muted dots for all inactive checkpoints
        ctx.beginPath();
        ctx.arc(gx, gy, 1.8, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.fill();
      }
    }

    // 3. Rival dots (slate-400)
    for (const r of racers) {
      if (r.isPlayer) continue;
      const rx = mapX(r.x);
      const ry = mapY(r.z);
      ctx.beginPath();
      ctx.arc(rx, ry, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = '#94A3B8';
      ctx.fill();
    }

    // 4. Player directional heading arrow (electric cyan with white outline & glow halo)
    const player = racers.find((r) => r.isPlayer);
    if (player) {
      const px = mapX(player.x);
      const py = mapY(player.z);

      ctx.save();
      ctx.translate(px, py);

      // Outer translucent cyan halo
      ctx.beginPath();
      ctx.arc(0, 0, 6.8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 229, 255, 0.24)';
      ctx.fill();

      // Rotate so local -Y aligns with forward (-sin(heading), -cos(heading))
      ctx.rotate(-player.heading);
      ctx.beginPath();
      ctx.moveTo(0, -5.8);
      ctx.lineTo(3.9, 4.2);
      ctx.lineTo(0, 2.1);
      ctx.lineTo(-3.9, 4.2);
      ctx.closePath();
      ctx.fillStyle = '#00E5FF';
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.25;
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.restore();
    }
  }
}
