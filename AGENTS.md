# Repository Guidelines

## Node.js Version

Use the Node.js version pinned in `.nvmrc` (Node 22) to match the GitHub Actions CI environment:

```bash
nvm use
```

## Local CI Verification

Before pushing changes or opening a pull request, run the exact same checks executed by `.github/workflows/ci.yml`:

```bash
npm ci
npm run typecheck
npm run build
```

## Guardrails

- Use `npm ci` (backed by `package-lock.json`) for deterministic dependency installs. If dependencies change, keep `package-lock.json` updated.
- Do not weaken or disable strict TypeScript compiler checks in `tsconfig.json` (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`).
