# Boat Racing Game

A 3D speedboat racing game built with Three.js (r160, vendored in `vendor/` — no network needed at runtime).

- Gerstner-wave ocean with per-fragment normals, Fresnel reflections, sun specular, and crest foam
- Buoyancy, planing, and aerial physics with pitch/roll that follow the waves
- Dynamic FX: bow spray, stern wake and bow foam that ride the waves, landing splashes, camera shake and speed FOV
- 10-buoy checkpoint course, 3 laps, lap timing with best-lap persistence

## Run

ES modules require an HTTP server (opening `index.html` via `file://` will not work):

```bash
python3 -m http.server 8080
```

Then open http://localhost:8080

## Controls

- **W / ↑** — throttle
- **S / ↓** — brake and reverse
- **A D / ← →** — steer
- **R** — restart race

## Screenshots

![Start line](screenshots/01-start.png)
![Planing at speed](screenshots/02-planing.png)
![Hard turn](screenshots/03-turning.png)
![Cruising the course](screenshots/04-cruising.png)
