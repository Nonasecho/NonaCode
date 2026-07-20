# Implement: Mock Terminal Sessions and Background Jobs

## Branch and Dependencies

- Branch: `feat/mock-terminal-jobs-ui`
- Base: clean latest `master@427fead`
- Roadmap ID: T02
- Dependencies: T01 `9eb50fa9513af6faab774d592209dc1298bc8fe9` and W01 `3a9d7f0` are merged into `master`
- Final feature commit:

  ```text
  feat(frontend): add mock terminal and background jobs

  Task-Id: T02
  ```

- Codex inline flow: `trellis-before-dev` -> implementation -> `trellis-check` -> validation -> `trellis-update-spec` -> commit review.

## Steps

- [x] Confirm task artifacts, parent registration, clean base hash, dependency ancestry, focused baseline, full baseline, branch metadata, and create `feat/mock-terminal-jobs-ui` from latest master.
- [x] Add `terminalJobs` domain contracts with exhaustive status/output catalogs, input/snapshot validation, normalization, cloning, bounds, running-count projection, and domain tests.
- [x] Add separate `TerminalService` and `BackgroundJobService` ports.
- [x] Add deterministic Terminal command recipes and rich/default-empty workspace fixtures.
- [x] Implement `MockTerminalJobsStore` with separate revisions, workspace isolation, optimistic atomic mutations, status rules, runtime IDs/time, capacity bounds, generation reset, detached reads, and store tests.
- [x] Implement `MockTerminalJobsService` with operation-only runtime events, injected error/delay boundaries, reset protection, capability projection, and service contract tests.
- [x] Implement `TerminalJobsController` with four independent epochs, active-scope validation, result validation, stale suppression, and controller tests.
- [x] Implement `useTerminalJobsState` with workspace replacement, independent reads/pending/errors, selection reconciliation, retry/resubmit commands, and running-job projection.
- [x] Extend Tool Dock catalog/types/icons to revision 2 with default-closed `terminal` and `jobs` surfaces while preserving T01 reconciliation and interactions.
- [x] Build the accessible Terminal and Background Jobs Dock surfaces with complete loading/empty/error/retry/mutation/status/long-content states and component tests.
- [x] Wire the shared Mock store/service into `createAppServices`, mount the hook in AppShell, adapt RightSidebar, and add composition/AppShell non-interference and race tests.
- [x] Add `.trellis/spec/frontend/terminal-jobs-contract.md` and synchronize the Tool Dock, index, directory, component, hook/state, and type-safety specs only where the new contract changes them.
- [x] Run focused tests and `pnpm check:hardcoding`; keep zero new and zero stale findings.
- [x] Run full Vitest, production build, `git diff --check`, task validation, and Mock-backed Tauri debug build; fix every failure.
- [x] Run current-worktree browser checks at 1440x900 and 1024x768 for both surfaces, interactions, focus, long content, root overflow, and overlap.
- [x] Perform full-scope acceptance, atomicity, UI/accessibility, scope, and spec/test reviews; resolve every finding and rerun affected/full gates.
- [x] Produce exactly one T02 feature commit, ff-only merge to master, run post-merge regression, archive with the feature hash, record the journal separately, and delete the local feature branch.

## Focused Test Gate

```powershell
pnpm vitest run src/domain/terminalJobs.test.ts src/mocks/MockTerminalJobsStore.test.ts src/services/MockTerminalJobsService.test.ts src/features/terminal-jobs src/domain/toolDock.test.ts src/services/MockCapabilityService.test.ts src/features/tool-dock/ToolDockView.test.tsx src/components/RightSidebar.test.tsx src/app/createAppServices.test.ts src/app/AppShell.test.tsx src/services/MockServices.contract.test.ts
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate .trellis/tasks/07-20-mock-terminal-jobs-ui
pnpm tauri build --debug --no-bundle
```

## Risk and Rollback Points

- Tool Dock IDs/icons are exhaustive unions. Search every switch/test when adding T02 variants; preserve T01 defaults and conservative reconciliation.
- `AppShell` is shared integration. Keep T02 state inside the feature hook and change only service injection/hook/RightSidebar wiring.
- Terminal and Job authored text must not enter runtime event/error/notification strings. UI retains drafts for explicit resubmission.
- Separate revisions prevent cross-domain invalidation; tests must prove Terminal mutations do not change Jobs and vice versa.
- No code may import Node child-process/process execution APIs or Tauri invoke. The hardcoding/scope review must search for those boundaries.
- Rollback is the one T02 feature commit; no host process, persisted data, or external state exists.

## Validation Record

- `pnpm vitest run src/domain/terminalJobs.test.ts src/mocks/MockTerminalJobsStore.test.ts src/services/MockTerminalJobsService.test.ts src/features/terminal-jobs src/domain/toolDock.test.ts src/services/MockCapabilityService.test.ts src/features/tool-dock/ToolDockView.test.tsx src/components/RightSidebar.test.tsx src/app/createAppServices.test.ts src/app/AppShell.test.tsx src/services/MockServices.contract.test.ts` -> 14 files, 160 tests passed.
- `pnpm check:hardcoding` -> 4 baselined findings, 0 new, 0 stale.
- `pnpm test --run --maxWorkers=1` -> 107 files, 707 tests passed.
- `pnpm build` -> passed.
- `git diff --check` -> passed (only Git LF/CRLF normalization warnings).
- `python ./.trellis/scripts/task.py validate .trellis/tasks/07-20-mock-terminal-jobs-ui` -> all validations passed.
- `pnpm tauri build --debug --no-bundle` -> passed; debug application built successfully.
- Browser evidence from the current Vite worktree (`data-tool-dock-version="t02"`): Chrome outer `1440x900` (inner `1424x749`) and `1024x768` (inner `1008x617`) both had root/body scroll width equal to client width, a 420 px Dock, and no Header/Sidebar/Dock overlap. The Dock opener exposed Terminal and Background Jobs while preserving the default Pipeline/Tools state. Terminal input, resize, stop, close fallback, Job start/stop, running badge, status/log selection, and local detail scrolling were exercised.
- Final feature commit: `8f51e574afba13759db40b737aebd0de63c928f0`; ff-only merged to `master`; post-merge T02 regression: 7 files, 35 tests passed.
