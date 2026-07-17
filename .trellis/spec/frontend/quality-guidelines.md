# Frontend Quality Guidelines

## Required Commands

Run from the repository root:

```powershell
pnpm install
pnpm test --run
pnpm build
```

- `pnpm test --run` runs the Vitest suite once in CI-style mode.
- `pnpm build` type-checks application and Vite/Vitest config files before running the production Vite build.

## Test Harness

- Test runner: Vitest.
- Component rendering: Testing Library for React.
- DOM environment: jsdom.
- Shared setup: `src/test/setup.ts`.
- Tests live beside the feature or component as `*.test.ts` / `*.test.tsx`.
- Tauri IPC and native plugins must be mocked at the module boundary in browser-only unit tests.
- Time-dependent tests must use fake timers with an explicit fixed system time; restore real timers after every test.
- Fixtures and asynchronous outcomes must be deterministic. Do not use random delays or wall-clock timestamps in assertions.

## Package Manager Policy

- `pnpm-workspace.yaml` is part of the project configuration.
- `allowBuilds.esbuild: true` is required so Vite's esbuild dependency can run its install script under pnpm 11 supply-chain policy.
- `pnpm-lock.yaml` must be committed with frontend dependency changes.

## Review Checklist

- Vitest suite passes without a running Tauri backend.
- TypeScript build passes.
- Long paths and dynamic text wrap without overlapping adjacent content.
- Loading and error states are visible for IPC calls.
- UI remains an app surface rather than a landing page.
- The first viewport resembles the Agent workspace shell, not a debug dashboard.
- Browser-only previews may show Tauri IPC as unavailable; validate IPC-backed status inside the Tauri window.

## Anti-Patterns

- Do not ignore pnpm build-script policy errors by switching package managers ad hoc.
- Do not leave generated `dist/` artifacts tracked.
- Do not claim test coverage for behavior that only has a static fixture and no assertion.
- Do not let test-only mocks leak into production service composition.
