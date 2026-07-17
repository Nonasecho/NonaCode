# Frontend Quality Guidelines

## Required Commands

Run from the repository root:

```powershell
pnpm install
pnpm build
```

`pnpm build` runs `tsc --noEmit && vite build`.

## Package Manager Policy

- `pnpm-workspace.yaml` is part of the project configuration.
- `allowBuilds.esbuild: true` is required so Vite's esbuild dependency can run its install script under pnpm 11 supply-chain policy.
- `pnpm-lock.yaml` should be committed with frontend dependency changes.

## Review Checklist

- TypeScript build passes.
- Long paths and dynamic text wrap without overlapping adjacent content.
- Loading and error states are visible for IPC calls.
- UI remains an app surface rather than a landing page.
- The first viewport resembles the Agent workspace shell, not a debug dashboard.
- Browser-only previews may show Tauri IPC as unavailable; validate IPC-backed status inside the Tauri window.

## Anti-Patterns

- Do not ignore pnpm build-script policy errors by switching package managers ad hoc.
- Do not leave generated `dist/` artifacts tracked.
- Do not add test/lint claims until the tools are installed and wired into scripts.
