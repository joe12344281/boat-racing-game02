import * as THREE from 'three';
import { Water } from './water.js';
import { createSky } from './sky.js';
import { Boat } from './boat.js';
import { Track } from './track.js';
import { Effects } from './effects.js';
import { waterHeight } from './waves.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 2000);
camera.position.set(0, 4, -153);
camera.lookAt(0, 1, -140);

const sky = createSky(scene);
const water = new Water();
scene.add(water.mesh);
const boat = new Boat();
scene.add(boat.group);
const track = new Track(scene);
const effects = new Effects(scene);

const speedEl = document.getElementById('speed-val');
const lapEl = document.getElementById('lap');
const timeEl = document.getElementById('time');
const bestEl = document.getElementById('best');
const cpEl = document.getElementById('cp');
const arrowEl = document.getElementById('arrow');
const countdownEl = document.getElementById('countdown');
const messageEl = document.getElementById('message');

let bestLap = null;
try {
  const stored = parseFloat(localStorage.getItem('boat-best-lap') || '');
  if (Number.isFinite(stored) && stored > 0) bestLap = stored;
} catch {}

const app = {
  state: 'countdown',
  countdown: 3.0,
  elapsed: 0,
  lapStart: 0,
  raceStart: 0,
  shake: 0,
};

const keys = {};
window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyR') restartRace();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  keys[e.code] = false;
});

let messageTimer = 0;
function message(text, seconds = 2.5) {
  messageEl.textContent = text;
  clearTimeout(messageTimer);
  if (text && seconds > 0) {
    messageTimer = setTimeout(() => {
      messageEl.textContent = '';
    }, seconds * 1000);
  }
}

let countdownTimer = 0;
function restartRace() {
  clearTimeout(countdownTimer);
  countdownTimer = 0;
  setHudText('countdown', countdownEl, '');
  boat.reset();
  track.reset();
  app.state = 'countdown';
  app.countdown = 3.0;
  app.shake = 0;
  message('');
}

function formatTime(t) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const cs = Math.floor((t * 100) % 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function handleTrackEvents() {
  while (track.events.length) {
    const e = track.events.shift();
    if (e.type === 'checkpoint') {
      message(`Buoy ${e.index + 1} / ${track.points.length}`);
    } else if (e.type === 'lap') {
      const lapTime = app.elapsed - app.lapStart;
      app.lapStart = app.elapsed;
      if (!bestLap || lapTime < bestLap) {
        bestLap = lapTime;
        try {
          localStorage.setItem('boat-best-lap', String(lapTime));
        } catch {}
      }
      message(`Lap ${e.lap} complete — ${formatTime(lapTime)}`);
    } else if (e.type === 'finish') {
      app.state = 'finished';
      message(`Finished in ${formatTime(app.elapsed - app.raceStart)} — press R to race again`, 0);
    }
  }
}

const camTarget = new THREE.Vector3();
function updateCamera(dt) {
  const fx = Math.sin(boat.yaw);
  const fz = Math.cos(boat.yaw);
  const back = 7.5 + boat.speed * 0.07;
  camTarget.set(boat.position.x - fx * back, boat.position.y + 3.1, boat.position.z - fz * back);
  camera.position.lerp(camTarget, 1 - Math.exp(-dt * 4));
  const minY = waterHeight(camera.position.x, camera.position.z, app.elapsed) + 0.9;
  if (camera.position.y < minY) camera.position.y = minY;
  const shake = app.shake + Math.min(0.06, boat.speed * 0.0016);
  camera.position.x += (Math.random() - 0.5) * shake;
  camera.position.y += (Math.random() - 0.5) * shake;
  camera.lookAt(boat.position.x + fx * 5, boat.position.y + 1.2, boat.position.z + fz * 5);
  const targetFov = 60 + Math.min(1, boat.speed / 32) * 14;
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 2);
  camera.updateProjectionMatrix();
  app.shake *= Math.exp(-dt * 3);
}

const hudCache = {
  speed: null,
  lap: null,
  time: null,
  best: null,
  cp: null,
  arrowTransform: null,
  arrowDisplay: null,
  countdown: null,
};

function setHudText(key, el, value) {
  if (hudCache[key] === value) return;
  hudCache[key] = value;
  el.textContent = value;
}

function setHudStyle(key, el, prop, value) {
  if (hudCache[key] === value) return;
  hudCache[key] = value;
  el.style[prop] = value;
}

function updateHud() {
  setHudText('speed', speedEl, String(Math.round(boat.speed * 3.6)));
  setHudText('lap', lapEl, `Lap ${Math.min(track.lap, track.totalLaps)}/${track.totalLaps}`);
  const shown = app.state === 'countdown' ? 0 : app.state === 'racing' ? app.elapsed - app.lapStart : app.elapsed - app.raceStart;
  setHudText('time', timeEl, formatTime(shown));
  setHudText('best', bestEl, bestLap ? `Best ${formatTime(bestLap)}` : '');
  const cp = track.current;
  const dx = cp.x - boat.position.x;
  const dz = cp.y - boat.position.z;
  setHudText('cp', cpEl, `Buoy ${track.next + 1}/${track.points.length} · ${Math.round(Math.hypot(dx, dz))} m`);
  const rel = Math.atan2(dx, dz) - boat.yaw;
  setHudStyle('arrowTransform', arrowEl, 'transform', `rotate(${-rel}rad)`);
  setHudStyle('arrowDisplay', arrowEl, 'display', app.state === 'finished' ? 'none' : 'block');
}

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  const db = renderer.getDrawingBufferSize(new THREE.Vector2());
  effects.setScale(db.y * 0.5);
}
window.addEventListener('resize', onResize);
onResize();

const clock = new THREE.Clock();
const STEP = 1 / 120;
let accumulator = 0;

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  app.elapsed += dt;

  if (app.state === 'countdown') {
    app.countdown -= dt;
    if (app.countdown <= 0) {
      app.state = 'racing';
      app.raceStart = app.elapsed;
      app.lapStart = app.elapsed;
      setHudText('countdown', countdownEl, 'GO!');
      clearTimeout(countdownTimer);
      countdownTimer = setTimeout(() => {
        countdownTimer = 0;
        setHudText('countdown', countdownEl, '');
      }, 800);
    } else {
      setHudText('countdown', countdownEl, String(Math.ceil(app.countdown)));
    }
  }

  const input = {
    throttle:
      app.state === 'racing'
        ? (keys.KeyW || keys.ArrowUp ? 1 : 0) + (keys.KeyS || keys.ArrowDown ? -0.45 : 0)
        : 0,
    steer: (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0),
  };

  accumulator += dt;
  while (accumulator >= STEP) {
    boat.update(STEP, input, app.elapsed);
    accumulator -= STEP;
  }

  if (boat.landingImpact > 1.2) app.shake = Math.min(0.6, boat.landingImpact * 0.04);

  water.update(app.elapsed, boat.position);
  sky.update(camera);
  track.update(app.elapsed, boat.position);
  effects.update(dt, app.elapsed, boat);
  handleTrackEvents();
  updateCamera(dt);
  updateHud();
  renderer.render(scene, camera);
});
