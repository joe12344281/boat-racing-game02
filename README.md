# Boat Racing Game

A 3D realistic speedboat racing game built with Three.js, featuring water physics and dynamic visual effects.

## Features

- **Dynamic Ocean & Water Physics**: Multi-directional GLSL ocean waves with Fresnel sky reflections, sun specular highlights, wave-crest foam, and matching 4-point buoyancy physics (pitch, roll, planing lift, lateral drift carving, and wave jumping).
- **Visual & Audio Effects**: Expanding V-shaped water wakes, bow/hull spray particles, turbo rooster-tail water jets, procedural sky & coastal islands with a central lighthouse, and optional procedural Web Audio engine/water sound effects.
- **Complete Race Experience**: 3-lap offshore buoy circuit with 12 checkpoint gates, floating Start/Finish gantry, 3D next-gate guidance beacon, 2 AI rival speedboats, live speedometer (knots), nitro boost gauge, lap/race timers, 2D minimap, and full Start / Finish / Restart flow.

## Getting Started

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`) in your browser.

To build for production:

```bash
npm run build
npm run preview
```

## Linting, Formatting & Type Checking

Run the full local verification suite before opening a pull request (also documented in [`AGENTS.md`](AGENTS.md)):

```bash
npm run lint
npm run format:check
npm run typecheck
npm run build
```

To auto-format TypeScript, JavaScript, JSON, and CSS files with Biome:

```bash
npm run format
```

Running `npm install` activates Husky git hooks automatically. On each commit, `.husky/pre-commit` runs `lint-staged` (Biome checks on staged `.ts`, `.js`, `.json`, and `.css` files) and `npm run typecheck`.

## Controls

| Key                    | Action                                  |
| ---------------------- | --------------------------------------- |
| `W` / `↑`              | Throttle                                |
| `S` / `↓`              | Reverse / Brake                         |
| `A` / `D` or `←` / `→` | Steer & Carve                           |
| `Shift` / `Space`      | Turbo Nitro Boost                       |
| `C`                    | Cycle Camera (Chase / Close / Overhead) |
| `R`                    | Restart Race                            |
| `M`                    | Toggle Sound Effects                    |
