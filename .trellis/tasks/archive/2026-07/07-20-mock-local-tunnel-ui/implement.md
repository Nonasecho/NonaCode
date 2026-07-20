# Implementation Plan: Mock Local Tunnel

## Delivery Context

- Roadmap ID: T03
- Branch: `feat/mock-local-tunnel-ui`
- Base: clean product baseline `master@4c53b50` plus planning-only Trellis files on this branch
- Dependency: T01 `9eb50fa9513af6faab774d592209dc1298bc8fe9` is an ancestor of the base
- Final feature commit:

  ```text
  feat(frontend): add mock local tunnel flows

  Task-Id: T03
  ```

## Ordered Implementation

- [x] Finalize task metadata, run PRD convergence, validate the task, and activate it with `task.py start`.
- [x] Add `src/domain/tunnel.ts` and domain tests for DTOs, bounds, status invariants, inputs, detached clones, status labels, and active-count projection.
- [x] Add `TunnelService`, deterministic fixture/public-URL factory, `MockTunnelStore`, and store tests for workspace isolation/restoration, create/stop transitions, revisions, invalid/stale/illegal operations, atomicity, and detached state.
- [x] Add `MockTunnelService` and tests for runtime IDs/time/delay/errors/events, input detachment, reset generation, event privacy, and detached results.
- [x] Add `TunnelController`, `useTunnelState`, and tests for read/mutation epochs, scope validation, service/workspace replacement, stale success/failure, current result correspondence, retries, and restoration.
- [x] Add `TunnelDockSurface` and component tests for every required state, port validation, create failure/resubmit, URL/status inspection, stop, accessibility, pending locks, and long content.
- [x] Advance Tool Dock catalog to revision 3; extend exhaustive ID/icon/kind unions, icon rendering, current marker, opener migration tests, and active Tunnel badge while preserving revision-2 state.
- [x] Compose the Tunnel service and hook in `createAppServices` / AppShell, adapt `RightSidebar`, and extend composition/AppShell tests for replacement and non-interference.
- [x] Add `local-tunnel-contract.md`; update frontend index, directory/component/hook/state/type-safety, and Tool Dock contracts only where T03 changes executable behavior.
- [x] Run focused tests and hardcoding/type/build gates, resolve findings, then run `trellis-check` and complete full-scope review.
- [x] Run current-worktree browser checks at 1440x900 and 1024x768 plus Mock-backed Tauri debug build; verify task-specific DOM marker and root overflow metrics.
- [x] Produce exactly one T03 feature commit, ff-only merge to master, rerun post-merge regression, archive with the feature hash, update the parent continuation handoff, record the journal separately, and delete the local feature branch.

## Focused Test Gate

```powershell
pnpm test --run src/domain/tunnel.test.ts src/mocks/MockTunnelStore.test.ts src/services/MockTunnelService.test.ts src/features/tunnel/TunnelController.test.ts src/features/tunnel/useTunnelState.test.tsx src/features/tunnel/TunnelDockSurface.test.tsx src/domain/toolDock.test.ts src/features/tool-dock/ToolDockView.test.tsx src/services/MockCapabilityService.test.ts src/app/createAppServices.test.ts src/components/RightSidebar.test.tsx src/app/AppShell.test.tsx
```

## Full Gates

```powershell
pnpm check:hardcoding
pnpm test --run
pnpm build
pnpm tauri build --debug --no-bundle
git diff --check
python ./.trellis/scripts/task.py validate .trellis/tasks/07-20-mock-local-tunnel-ui
```

## Verification Evidence

- Focused regression passed 12 files / 144 tests. The final supplemental race,
  migration, and non-interference selection passed 9 files / 126 tests.
- Hardcoding passed with 4 baseline findings, 0 new, and 0 stale. TypeScript and
  the Vite production build passed. `git diff --check` and task validation passed.
- The default-worker full run completed with 738 / 740 tests passing; its two
  load-only timing failures each passed alone. The authoritative single-worker
  run then passed 113 files / 740 tests with no failure.
- `pnpm tauri build --debug --no-bundle` passed after rerunning hardcoding,
  TypeScript, and Vite, producing `src-tauri/target/debug/nonacode.exe`.
- Fresh-worktree Chrome checks at 1440x900 and 1024x768 asserted both `t03` DOM
  markers and exercised URL inspection, stop, workspace replacement, create,
  return restoration, close, and reopen independently at each viewport.
- At both viewport sizes, document, body, root, main, and Tunnel horizontal
  overflow were 0; Header/left-sidebar, Header/Dock, and content/Dock overlap
  areas were 0. Screenshots were visually inspected for text fit and layout.
- Final feature commit `238fbb48c5c9c9612f033a421c447363b13b480a` was
  ff-only merged to `master`. The post-merge stable full run passed 113 files /
  740 tests, and `pnpm build` passed with 0 new and 0 stale hardcoding findings.

## Risk and Rollback Points

- Tool Dock IDs/icons/kinds are exhaustive. Search every union, switch, fixture, marker, and revision assertion when adding `tunnel`; preserve all revision-2 defaults and conservative reconciliation.
- AppShell and `RightSidebar` are shared integration points. Keep canonical Tunnel state inside the feature hook and change only service injection, hook wiring, rendering, and badge projection.
- Ports and URLs are business values. Keep them in authored input or fixture/domain output; do not introduce JSX defaults or copy them into runtime events/errors.
- Late operations may commit in their original Mock workspace. Controller/hook epochs must prevent those results or errors from entering a replacement scope.
- Rollback is the one T03 feature commit. There is no host process, socket, network exposure, persistence, filesystem, Git, database, or external state to clean up.
