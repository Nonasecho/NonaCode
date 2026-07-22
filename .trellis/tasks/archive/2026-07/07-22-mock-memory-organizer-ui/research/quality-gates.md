# Quality Gates

## Focused Verification

- New AppShell Organizer cases: `2 passed`.
- Complete AppShell regression: `93 passed`.
- Final Memory/Y03 focused group: `18 files passed`, `134 tests passed`.
- The focused group covers domain/presentation, fixtures, shared store, all three
  Memory services, controllers, hooks, views, and application service composition.

## Full Verification

| Gate | Result |
|---|---|
| `pnpm check:hardcoding` | Passed: 1 existing baseline, 0 new, 0 stale |
| `pnpm exec tsc --noEmit --pretty false` | Passed |
| `pnpm exec tsc -p tsconfig.node.json --noEmit --pretty false` | Passed |
| `pnpm test --run --reporter=dot` | Passed: 162 files, 1070 tests |
| `pnpm build` | Passed: hardcoding + both TS projects + 4350-module Vite build |
| `pnpm tauri build --debug --no-bundle` | Passed; debug executable built |
| `python ./.trellis/scripts/task.py validate 07-22-mock-memory-organizer-ui` | Passed |
| `git diff --check` | Passed; only Git LF-to-CRLF notices |

Vite reports the repository's existing large-chunk advisory during production
build; it is not a build failure and this task adds no dependency or bundling
configuration change.

## Post-Merge Verification

| Gate | Result |
|---|---|
| `pnpm test --run --reporter=dot` | Passed: 162 files, 1070 tests |
| `pnpm build` | Passed: hardcoding + both TS projects + 4350-module Vite build |
| `git diff --check HEAD^ HEAD` | Passed for the fast-forwarded Y03 feature commit |

## Browser Verification

- Fresh Chrome `151.0.7922.34` at exact `1440x900` and `1024x768`.
- Complete settings/quota/run/history/apply/navigation/Memory-clear/history-clear
  workflow passed in both fresh contexts.
- Document/body/root overflow, visible-control overlap, unnamed controls,
  overflowing buttons, and application error channels all passed.
- Details and hashes are recorded in `browser-verification.md` and
  `browser-verification.json`.
