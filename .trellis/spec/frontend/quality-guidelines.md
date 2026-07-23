# Frontend Quality Guidelines

## Required Commands

Run from the repository root:

```powershell
pnpm install
pnpm check:hardcoding
pnpm test --run
pnpm build
```

- `pnpm check:hardcoding` rejects new business hardcoding and stale baseline entries.
- `pnpm test --run` runs the Vitest suite once in CI-style mode.
- Vitest uses at most two workers so subprocess-backed guard tests and the large
  AppShell integration suite retain their deterministic five-second test budget
  under full-suite load.
- `pnpm build` runs the hardcoding guard, type-checks application and Vite/Vitest config files, then runs the production Vite build.

## Test Harness

- Test runner: Vitest.
- Component rendering: Testing Library for React.
- DOM environment: jsdom.
- Shared setup: `src/test/setup.ts`.
- Tests live beside the feature or component as `*.test.ts` / `*.test.tsx`.
- Tauri IPC and native plugins must be mocked at the module boundary in browser-only unit tests.
- Time-dependent tests must use fake timers with an explicit fixed system time; restore real timers after every test.
- Fixtures and asynchronous outcomes must be deterministic. Do not use random delays or wall-clock timestamps in assertions.
- Organizer tests must cover reset/provider/workspace/service replacement during delayed settings/run/apply/clear work, and must assert both canonical rollback and stale UI suppression.

### Async Interaction Tests

Finding UI produced by an async read or mutation proves only that the element rendered. Before firing the next action, wait for that specific control to leave its pending lock; otherwise a click on a still-disabled element is ignored and the test becomes order-dependent.

```typescript
const action = await screen.findByRole('button', { name: 'Delete' });
await waitFor(() => expect(action).toBeEnabled());
fireEvent.click(action);
```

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
- Final real-browser evidence must come from the current worktree. After a branch switch or long-lived HMR session, assert a task-specific current DOM/module marker; if it is absent, start a fresh Vite process on another port before recording interactions, metrics, or screenshots.
- For every required browser viewport, record and assert `window.innerWidth` and
  `window.innerHeight` against the target dimensions alongside document/body
  geometry. A screenshot filename or launcher option alone is not viewport
  evidence.
- Application Settings browser evidence must use the S01 worktree marker and
  exercise keyboard tab entry, theme/language/general mutation, update
  check/download, dark projection across another Settings section, exact viewport
  geometry, local control bounds, and application error channels.
- Memory Organizer browser evidence must exercise mounted Browse/Organizer state,
  settings, quota, Run Now, history filtering, decision apply, Memory clear, and
  history clear. Record root overflow, ancestor-clipped control overlap, accessible
  control names, application error channels, screenshots, and hashes at 1440x900
  and 1024x768.

## Anti-Patterns

- Do not ignore pnpm build-script policy errors by switching package managers ad hoc.
- Do not leave generated `dist/` artifacts tracked.
- Do not claim test coverage for behavior that only has a static fixture and no assertion.
- Do not let test-only mocks leak into production service composition.
- Do not add directory-level hardcoding allowlists. Baseline entries must identify rule, file, exact fingerprint occurrence, owner task, and removal condition.
- When removing a baselined violation, remove its stale baseline match in the same task.
- New baseline matches require an explicit owner roadmap task and PRD justification; routine feature work may only keep or reduce the baseline.
