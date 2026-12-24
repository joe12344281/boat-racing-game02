import * as THREE from 'three';
import { BoatTelemetry, CheckpointGate, Difficulty, MinimapRacer, RaceSnapshot } from './types';

const SPEED_ARC_LENGTH = Math.PI * 72; // Semi-circle path M 18 90 A 72 72 0 0 1 162 90
const MINIMAP_LOGICAL_SIZE = 124;

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const hundredths = Math.floor((seconds * 100) % 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function ordinalLower(rank: number): string {
  if (rank === 1) return '1st';
  if (rank === 2) return '2nd';
  if (rank === 3) return '3rd';
  return `${rank}th`;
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
  onRequestRestart: () => void;
  onTogglePause: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => boolean;
  onToggleLetterShortcuts: () => boolean;
  onSelectDifficulty: (difficulty: Difficulty) => void;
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

  private readonly posEl: HTMLElement;
  private readonly totalRacersEl: HTMLElement;
  private readonly lapEl: HTMLElement;
  private readonly gatesEl: HTMLElement;
  private readonly nextGateDistEl: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly splitDeltaEl: HTMLElement;
  private readonly bestLapEl: HTMLElement;

  private readonly diffNormalBtn: HTMLButtonElement;
  private readonly diffHardBtn: HTMLButtonElement;

  private readonly speedEl: HTMLElement;
  private readonly speedArcEl: SVGPathElement;
  private readonly boostPctEl: HTMLElement;
  private readonly boostSegments: HTMLElement[];

  private readonly pauseBtn: HTMLButtonElement;
  private readonly pauseIconEl: Element;
  private readonly playIconEl: Element;
  private readonly pauseLapEl: HTMLElement;
  private readonly pauseTimeEl: HTMLElement;
  private readonly pauseCameraBtn: HTMLButtonElement;
  private readonly pauseMuteBtn: HTMLButtonElement;

  private readonly finishPositionEl: HTMLElement;
  private readonly finishTimeEl: HTMLElement;
  private readonly finishBestLapEl: HTMLElement;
  private readonly finishTopSpeedEl: HTMLElement;

  private readonly cameraBtn: HTMLButtonElement;
  private readonly cameraKeyEl: HTMLElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly muteKeyEl: HTMLElement;
  private readonly soundOnIcon: Element;
  private readonly soundOffIcon: Element;
  private readonly letterShortcutsBtn: HTMLButtonElement;
  private readonly letterShortcutsLabelEl: HTMLElement;
  private readonly restartBtn: HTMLButtonElement;
  private readonly restartBtnLabelEl: HTMLElement;
  private readonly kbdThrottleEl: HTMLElement;
  private readonly kbdSteerEl: HTMLElement;

  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private minimapBounds: MinimapBounds | null = null;

  private bannerTimeout: number | null = null;
  private nitroToastTimeout: number | null = null;
  private lastCountdownShown = '';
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

    this.posEl = document.getElementById('hud-position')!;
    this.totalRacersEl = document.getElementById('hud-total-racers')!;
    this.lapEl = document.getElementById('hud-lap')!;
    this.gatesEl = document.getElementById('hud-gates')!;
    this.nextGateDistEl = document.getElementById('hud-next-gate-dist')!;
    this.timeEl = document.getElementById('hud-time')!;
    this.splitDeltaEl = document.getElementById('hud-split-delta')!;
    this.bestLapEl = document.getElementById('hud-best-lap')!;

    this.diffNormalBtn = document.getElementById('btn-diff-normal') as HTMLButtonElement;
    this.diffHardBtn = document.getElementById('btn-diff-hard') as HTMLButtonElement;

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
    this.pauseIconEl = document.getElementById('icon-pause')!;
    this.playIconEl = document.getElementById('icon-play')!;
    this.pauseLapEl = document.getElementById('pause-lap')!;
    this.pauseTimeEl = document.getElementById('pause-time')!;
    this.pauseCameraBtn = document.getElementById('btn-pause-camera') as HTMLButtonElement;
    this.pauseMuteBtn = document.getElementById('btn-pause-mute') as HTMLButtonElement;

    this.finishPositionEl = document.getElementById('finish-position')!;
    this.finishTimeEl = document.getElementById('finish-time')!;
    this.finishBestLapEl = document.getElementById('finish-best-lap')!;
    this.finishTopSpeedEl = document.getElementById('finish-top-speed')!;

    this.cameraBtn = document.getElementById('btn-camera') as HTMLButtonElement;
    this.cameraKeyEl = document.getElementById('key-camera')!;
    this.muteBtn = document.getElementById('btn-mute') as HTMLButtonElement;
    this.muteKeyEl = document.getElementById('key-mute')!;
    this.soundOnIcon = document.getElementById('icon-sound-on')!;
    this.soundOffIcon = document.getElementById('icon-sound-off')!;
    this.letterShortcutsBtn = document.getElementById('btn-letter-shortcuts') as HTMLButtonElement;
    this.letterShortcutsLabelEl = document.getElementById('letter-shortcuts-label')!;
    this.restartBtn = document.getElementById('btn-restart') as HTMLButtonElement;
    this.restartBtnLabelEl = document.getElementById('restart-btn-label')!;
    this.kbdThrottleEl = document.getElementById('kbd-throttle')!;
    this.kbdSteerEl = document.getElementById('kbd-steer')!;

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
    this.pauseBtn.addEventListener('click', callbacks.onTogglePause);

    this.cameraBtn.addEventListener('click', callbacks.onToggleCamera);
    this.pauseCameraBtn.addEventListener('click', callbacks.onToggleCamera);

    const handleMuteToggle = () => {
      const muted = callbacks.onToggleMute();
      this.setMuteState(muted);
    };
    this.muteBtn.addEventListener('click', handleMuteToggle);
    this.pauseMuteBtn.addEventListener('click', handleMuteToggle);

    this.letterShortcutsBtn.addEventListener('click', () => {
      const enabled = callbacks.onToggleLetterShortcuts();
      this.setLetterShortcutsEnabled(enabled);
    });

    this.restartBtn.addEventListener('click', callbacks.onRequestRestart);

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
  }

  public setMuteState(muted: boolean): void {
    this.muteBtn.classList.toggle('is-muted', muted);
    this.soundOnIcon.classList.toggle('hidden', muted);
    this.soundOffIcon.classList.toggle('hidden', !muted);
    this.pauseMuteBtn.textContent = muted ? 'AUDIO: MUTED' : 'AUDIO: ON';
  }

  public setLetterShortcutsEnabled(enabled: boolean): void {
    this.letterShortcutsBtn.setAttribute('aria-pressed', String(enabled));
    this.letterShortcutsBtn.classList.toggle('is-off', !enabled);
    this.letterShortcutsLabelEl.textContent = enabled ? 'Letters: ON' : 'Letters: OFF';

    this.kbdThrottleEl.textContent = enabled ? 'W/S' : '↑/↓';
    this.kbdSteerEl.textContent = enabled ? 'A/D' : '←/→';

    this.cameraKeyEl.classList.toggle('hidden', !enabled);
    this.muteKeyEl.classList.toggle('hidden', !enabled);

    this.cameraBtn.title = enabled ? 'Switch Camera (C)' : 'Switch Camera';
    this.muteBtn.title = enabled ? 'Toggle Audio (M)' : 'Toggle Audio';
    this.pauseBtn.title = enabled ? 'Pause / Resume (Esc or P)' : 'Pause / Resume (Esc)';
  }

  public setRestartConfirmState(confirming: boolean): void {
    this.restartBtn.classList.toggle('is-confirming', confirming);
    this.restartBtnLabelEl.textContent = confirming ? 'Confirm?' : 'Restart';
    this.restartBtn.setAttribute(
      'aria-label',
      confirming ? 'Confirm Restart Race' : 'Restart Race'
    );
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

    // Pause/Play icon toggle
    this.pauseIconEl.classList.toggle('hidden', isPaused);
    this.playIconEl.classList.toggle('hidden', !isPaused);
    this.pauseBtn.setAttribute('aria-label', isPaused ? 'Resume Race' : 'Pause Race');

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

    // Top-left Telemetry Card
    this.posEl.textContent = ordinalLower(race.positionRank);
    this.totalRacersEl.textContent = `/ ${race.totalRacers}`;
    this.lapEl.innerHTML = `${race.lap}<span class="lap-total"> / ${race.totalLaps}</span>`;
    this.gatesEl.textContent = `${race.checkpoint} / ${race.totalCheckpoints}`;
    this.nextGateDistEl.textContent = `${Math.round(race.nextGateDistance)}m`;
    this.timeEl.textContent = formatTime(race.raceTime);
    this.bestLapEl.textContent = race.bestLapTime !== null ? formatTime(race.bestLapTime) : '--:--.--';

    // Split delta pill
    this.splitDeltaEl.textContent = formatSplitDelta(race.splitDelta);
    const deltaVal = race.splitDelta ?? 0;
    this.splitDeltaEl.classList.toggle('split-ahead', deltaVal <= 0.005);
    this.splitDeltaEl.classList.toggle('split-behind', deltaVal > 0.005 && deltaVal < 2.0);
    this.splitDeltaEl.classList.toggle('split-behind-heavy', deltaVal >= 2.0);

    // Bottom-right Speedometer Cluster
    this.speedEl.textContent = String(Math.round(telemetry.speedKnots));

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

    this.drawMinimap(courseOutline, checkpoints, nextCheckpointIndex, racers);
  }

  private ensureMinimapBounds(courseOutline: THREE.Vector3[]): MinimapBounds {
    if (this.minimapBounds) return this.minimapBounds;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const pt of courseOutline) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.z < minZ) minZ = pt.z;
      if (pt.z > maxZ) maxZ = pt.z;
    }

    const span = Math.max(maxX - minX, maxZ - minZ, 1);
    const pad = 16;
    const scale = (MINIMAP_LOGICAL_SIZE - pad * 2) / span;
    this.minimapBounds = {
      cx: (minX + maxX) * 0.5,
      cz: (minZ + maxZ) * 0.5,
      scale,
    };
    return this.minimapBounds;
  }

  private drawMinimap(
    courseOutline: THREE.Vector3[],
    checkpoints: CheckpointGate[],
    nextCheckpointIndex: number,
    racers: MinimapRacer[]
  ): void {
    const ctx = this.minimapCtx;
    const size = MINIMAP_LOGICAL_SIZE;
    const half = size * 0.5;
    const bounds = this.ensureMinimapBounds(courseOutline);

    const mapX = (wx: number) => half + (wx - bounds.cx) * bounds.scale;
    const mapY = (wz: number) => half + (wz - bounds.cz) * bounds.scale;

    ctx.clearRect(0, 0, size, size);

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
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 6.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();

      // Dashed centerline
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1.75;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Subtle checkpoint markers + Start/Finish bar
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
        ctx.roundRect(-1.75, -5, 3.5, 10, 1);
        ctx.fill();
        ctx.restore();
      } else if (i === nextCheckpointIndex) {
        // Subtle active next-gate highlight
        ctx.beginPath();
        ctx.arc(gx, gy, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 184, 0, 0.85)';
        ctx.fill();
      } else if (i % 3 === 0) {
        // Cardinal subtle checkpoint dots matching Stitch aesthetic
        ctx.beginPath();
        ctx.arc(gx, gy, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
        ctx.fill();
      }
    }

    // 3. Rival dots (slate-400)
    for (const r of racers) {
      if (r.isPlayer) continue;
      const rx = mapX(r.x);
      const ry = mapY(r.z);
      ctx.beginPath();
      ctx.arc(rx, ry, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = '#94A3B8';
      ctx.fill();
    }

    // 4. Player dot (glowing electric cyan with white stroke & translucent halo)
    const player = racers.find((r) => r.isPlayer);
    if (player) {
      const px = mapX(player.x);
      const py = mapY(player.z);

      // Outer translucent cyan halo
      ctx.beginPath();
      ctx.arc(px, py, 7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 229, 255, 0.25)';
      ctx.fill();

      // Core cyan marker with crisp white stroke
      ctx.beginPath();
      ctx.arc(px, py, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#00E5FF';
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}
