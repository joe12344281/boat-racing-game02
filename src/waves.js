import { GRAVITY } from './config.js';

const DEFINITIONS = [
  { dir: [1.0, 0.25], amplitude: 0.85, wavelength: 32.0, speed: 1.0, steepness: 0.55 },
  { dir: [0.75, -0.65], amplitude: 0.55, wavelength: 19.0, speed: 1.05, steepness: 0.5 },
  { dir: [-0.45, 0.9], amplitude: 0.32, wavelength: 12.0, speed: 1.1, steepness: 0.45 },
  { dir: [0.35, 0.95], amplitude: 0.2, wavelength: 7.5, speed: 1.15, steepness: 0.4 },
  { dir: [-0.9, -0.35], amplitude: 0.12, wavelength: 4.8, speed: 1.2, steepness: 0.35 },
];

export const WAVES = DEFINITIONS.map((w, i) => {
  const len = Math.hypot(w.dir[0], w.dir[1]);
  const k = (2 * Math.PI) / w.wavelength;
  return {
    dx: w.dir[0] / len,
    dz: w.dir[1] / len,
    amplitude: w.amplitude,
    k,
    omega: Math.sqrt(GRAVITY * k) * w.speed,
    q: w.steepness,
    phase: i * 1.7,
  };
});

export const WAVE_COUNT = WAVES.length;

export function waterHeight(x, z, t) {
  let px = x;
  let pz = z;
  for (let iter = 0; iter < 3; iter++) {
    let dx = 0;
    let dz = 0;
    for (let i = 0; i < WAVES.length; i++) {
      const w = WAVES[i];
      const c = Math.cos(w.k * (w.dx * px + w.dz * pz) - w.omega * t + w.phase);
      dx += w.q * w.amplitude * w.dx * c;
      dz += w.q * w.amplitude * w.dz * c;
    }
    px = x - dx;
    pz = z - dz;
  }
  let height = 0;
  for (let i = 0; i < WAVES.length; i++) {
    const w = WAVES[i];
    height += w.amplitude * Math.sin(w.k * (w.dx * px + w.dz * pz) - w.omega * t + w.phase);
  }
  return height;
}
