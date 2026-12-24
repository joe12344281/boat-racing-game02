import * as THREE from 'three';
import { BoatTelemetry, MinimapRacer, RaceSnapshot } from './types';

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const hundredths = Math.floor((seconds * 100) % 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function ordinalSuffix(rank: number): string {
  if (rank === 1) return 'ST';
  if (rank === 2) return 'ND';
  if (rank === 3) return 'RD';
  return 'TH';
}

export interface HUDCallbacks {
  onStart: () => void;
  onRestart: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => boolean;
}

export class HUD {
  private readonly hudEl: HTMLElement;
  private readonly menuOverlay: HTMLElement;
  private readonly finishOverlay: HTMLElement;
  private readonly countdownOverlay: HTMLElement;
  private readonly countdownText: HTMLElement;
  private readonly checkpointBanner: HTMLElement;

  private readonly posEl: HTMLElement;
  private readonly lapEl: HTMLElement;
  private readonly checkpointEl: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly bestLapEl: HTMLElement;
  private readonly speedEl: HTMLElement;
  private readonly throttleBar: HTMLElement;
  private readonly boostBar: HTMLElement;

  private readonly finishPositionEl: HTMLElement;
  private readonly finishTimeEl: HTMLElement;
  private readonly finishBestLapEl: HTMLElement;
  private readonly finishTopSpeedEl: HTMLElement;
  private readonly muteBtn: HTMLElement;

  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private bannerTimeout: number | null = null;
  private lastCountdownShown = '';

  constructor(callbacks: HUDCallbacks) {
    this.hudEl = document.getElementById('hud')!;
    this.menuOverlay = document.getElementById('menu-overlay')!;
    this.finishOverlay = document.getElementById('finish-overlay')!;
    this.countdownOverlay = document.getElementById('countdown-overlay')!;
    this.countdownText = document.getElementById('countdown-text')!;
    this.checkpointBanner = document.getElementById('checkpoint-banner')!;

    this.posEl = document.getElementById('hud-position')!;
    this.lapEl = document.getElementById('hud-lap')!;
    this.checkpointEl = document.getElementById('hud-checkpoint')!;
    this.timeEl = document.getElementById('hud-time')!;
    this.bestLapEl = document.getElementById('hud-best-lap')!;
    this.speedEl = document.getElementById('hud-speed')!;
    this.throttleBar = document.getElementById('hud-throttle-bar')!;
    this.boostBar = document.getElementById('hud-boost-bar')!;

    this.finishPositionEl = document.getElementById('finish-position')!;
    this.finishTimeEl = document.getElementById('finish-time')!;
    this.finishBestLapEl = document.getElementById('finish-best-lap')!;
    this.finishTopSpeedEl = document.getElementById('finish-top-speed')!;
    this.muteBtn = document.getElementById('btn-mute')!;

    this.minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;

    document.getElementById('btn-start')!.addEventListener('click', callbacks.onStart);
    document.getElementById('btn-play-again')!.addEventListener('click', callbacks.onRestart);
    document.getElementById('btn-restart')!.addEventListener('click', callbacks.onRestart);
    document.getElementById('btn-camera')!.addEventListener('click', callbacks.onToggleCamera);
    this.muteBtn.addEventListener('click', () => {
      const muted = callbacks.onToggleMute();
      this.setMuteState(muted);
    });
  }

  public setMuteState(muted: boolean): void {
    this.muteBtn.textContent = muted ? 'MUTED' : 'SFX';
    this.muteBtn.classList.toggle('muted-state', muted);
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

  public update(
    race: RaceSnapshot,
    telemetry: BoatTelemetry,
    courseOutline: THREE.Vector3[],
    nextGatePos: THREE.Vector3,
    racers: MinimapRacer[]
  ): void {
    // Phase visibility
    this.menuOverlay.classList.toggle('hidden', race.phase !== 'menu');
    this.hudEl.classList.toggle('hidden', race.phase === 'menu');
    this.finishOverlay.classList.toggle('hidden', race.phase !== 'finished');

    const showCountdown = race.phase === 'countdown' && race.countdownValue !== '';
    this.countdownOverlay.classList.toggle('hidden', !showCountdown);
    if (showCountdown && race.countdownValue !== this.lastCountdownShown) {
      this.lastCountdownShown = race.countdownValue;
      this.countdownText.textContent = race.countdownValue;
      // Retrigger pulse animation
      this.countdownText.style.animation = 'none';
      void this.countdownText.offsetWidth;
      this.countdownText.style.animation = '';
    } else if (!showCountdown) {
      this.lastCountdownShown = '';
    }

    if (race.phase === 'menu') return;

    // Telemetry
    this.posEl.innerHTML = `${race.positionRank}<small>${ordinalSuffix(race.positionRank)}</small> <span class="muted">/ ${race.totalRacers}</span>`;
    this.lapEl.innerHTML = `${race.lap} <span class="muted">/ ${race.totalLaps}</span>`;
    this.checkpointEl.innerHTML = `${race.checkpoint} <span class="muted">/ ${race.totalCheckpoints}</span>`;
    this.timeEl.textContent = formatTime(race.raceTime);
    this.bestLapEl.textContent = race.bestLapTime !== null ? formatTime(race.bestLapTime) : '--:--.--';

    this.speedEl.textContent = String(Math.round(telemetry.speedKnots));
    this.throttleBar.style.width = `${Math.round(Math.max(0, telemetry.throttle) * 100)}%`;
    this.boostBar.style.width = `${Math.round(telemetry.boostEnergy * 100)}%`;

    if (race.phase === 'finished') {
      this.finishPositionEl.textContent = `${race.positionRank}${ordinalSuffix(race.positionRank)} PLACE`;
      this.finishTimeEl.textContent = formatTime(race.raceTime);
      this.finishBestLapEl.textContent =
        race.bestLapTime !== null ? formatTime(race.bestLapTime) : formatTime(race.raceTime);
      this.finishTopSpeedEl.textContent = `${Math.round(race.topSpeedKnots)} KTS`;
    }

    this.drawMinimap(courseOutline, nextGatePos, racers);
  }

  private drawMinimap(
    courseOutline: THREE.Vector3[],
    nextGatePos: THREE.Vector3,
    racers: MinimapRacer[]
  ): void {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    const scale = 0.3;
    const cx = w * 0.5;
    const cy = h * 0.5;

    ctx.clearRect(0, 0, w, h);

    // Central island silhouette
    ctx.beginPath();
    ctx.arc(cx, cy, 52 * scale, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(71, 133, 92, 0.45)';
    ctx.fill();

    // Course loop path
    if (courseOutline.length > 1) {
      ctx.beginPath();
      courseOutline.forEach((pt, idx) => {
        const mx = cx + pt.x * scale;
        const my = cy + pt.z * scale;
        if (idx === 0) ctx.moveTo(mx, my);
        else ctx.lineTo(mx, my);
      });
      ctx.closePath();
      ctx.strokeStyle = 'rgba(148, 210, 255, 0.55)';
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    // Next gate pulse dot
    const gx = cx + nextGatePos.x * scale;
    const gy = cy + nextGatePos.z * scale;
    ctx.beginPath();
    ctx.arc(gx, gy, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#facc15';
    ctx.fill();

    // Racers
    for (const r of racers) {
      const rx = cx + r.x * scale;
      const ry = cy + r.z * scale;
      if (r.isPlayer) {
        ctx.save();
        ctx.translate(rx, ry);
        // Heading 0 points along -Z (up on minimap)
        ctx.rotate(-r.heading);
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.lineTo(5, 5);
        ctx.lineTo(-5, 5);
        ctx.closePath();
        ctx.fillStyle = r.color;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(rx, ry, 4, 0, Math.PI * 2);
        ctx.fillStyle = r.color;
        ctx.fill();
      }
    }
  }
}
