# AGENTS.md

Guidelines for contributors and coding agents working in `boat-racing-game`.

## Project Overview

- **Stack**: TypeScript, Vite, Three.js, CSS
- **Source layout**:
  - `src/main.ts`: Application entry point and WebGL fallback handling
  - `src/game/`: Game modules (`Game.ts`, `Speedboat.ts`, `Water.ts`, `Course.ts`, `Effects.ts`, `Environment.ts`, `HUD.ts`, `Audio.ts`, `Announcer.ts`, `types.ts`)
  - `src/style.css`: Application styles
  - `index.html`: App shell markup
  - `vite.config.ts`: Vite build and dev server configuration

## Local Verification Commands (CI Parity)

Run these commands locally before committing or opening a pull request. All checks must exit with code `0`:

```bash
npm run lint
npm run format:check
npm run typecheck
npm run build
```

To automatically format supported files (TypeScript, JavaScript, JSON, CSS):

```bash
npm run format
```

## Code Style & Guardrails

- **Formatter & Linter**: [Biome](https://biomejs.dev/) (`biome.json`) enforces recommended lint rules, import sorting, and consistent formatting across TypeScript, JavaScript, CSS, and JSON files (2-space indentation, LF line endings, single quotes and semicolons in TS/JS).
- **Editor settings**: `.editorconfig` standardizes UTF-8 encoding, LF line endings, final trailing newlines, and 2-space indentation.
- **TypeScript strictness**: `tsconfig.json` enforces `strict`, `noUnusedLocals`, `noUnusedParameters`, and `noFallthroughCasesInSwitch`. Do not weaken compiler flags or suppress Biome rules globally.
- **Pre-commit hooks**: Husky (`.husky/pre-commit`) is installed automatically via `npm install` (`prepare` script). Every commit runs `npx lint-staged` (strict `biome check --no-errors-on-unmatched` on staged `.ts`, `.js`, `.json`, and `.css` files) followed by `npm run typecheck`. Always fix reported issues instead of bypassing hooks.
