# Implement: Mock Tool Dock Interactions

## Branch and Dependencies

- Branch: `feat/mock-tool-dock-ui`
- Base: clean latest `master` containing F03, F06, and A07
- Roadmap ID: T01
- Dependencies: F03 and F06 are complete and ff-only merged
- Final feature commit:

  ```text
  feat(frontend): add mock tool dock interactions

  Task-Id: T01
  ```

- Codex inline flow: load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Confirm clean master, dependency commits, task-only planning diff, and baseline hash; set task branch/scope and create the feature branch.
- [x] Capture focused AppShell/RightSidebar/capability/hardcoding tests plus full test/build baselines.
- [x] Add validated Tool Dock surface/catalog/snapshot types, bounds, cloning, reconciliation, and exhaustive immutable transitions with domain tests.
- [x] Extend the replaceable capability contract/Mock service/fixtures with the approved T01 surface catalog and stable Files/Git launcher actions; remove future/canceled legacy actions.
- [x] Add the session-local Dock hook that initializes/reconciles catalog state and remains owned by AppShell across view/workspace changes.
- [x] Build the accessible ToolDockView with tabs, close/reopen/empty state, roving focus, drag and command reorder, collapsed rail, opener menu, and bounded pointer/keyboard resizer.
- [x] Adapt RightSidebar so Pipeline behavior remains intact and the Tools surface navigates to existing Files/Git views; integrate AppShell without changing other views or workspace/domain state.
- [x] Add domain/service/component/AppShell tests for every transition, catalog boundary, interaction, navigation, persistence, responsive bound, and non-interference requirement.
- [x] Add `.trellis/spec/frontend/tool-dock-contract.md` and synchronize only directly affected index/directory/component/state/type-safety/capability guidance.
- [x] Run focused tests and `pnpm check:hardcoding`; keep zero new and zero stale findings.
- [x] Run full Vitest, production build, `git diff --check`, task validation, and Mock-backed Tauri debug build; fix every failure.
- [x] Run real Chromium at 1440x900 and 1024x768 for switch, close/reopen, reorder, resize, collapse/restore, empty state, Files/Git navigation, focus, overflow, and overlap.
- [x] Run independent acceptance, atomicity, UI/accessibility, scope, and spec/test reviews; resolve every finding and rerun affected/full gates.
- [x] Squash to exactly one T01 feature commit, rerun the full gate, ff-only merge to `master`, run post-merge regression, archive with the feature hash, record the journal separately, and delete the local feature branch.

## Focused Test Gate

```powershell
pnpm vitest run src/domain/toolDock.test.ts src/services/MockCapabilityService.test.ts src/features/tool-dock src/components/RightSidebar.test.tsx src/app/createAppServices.test.ts src/app/AppShell.test.tsx src/services/MockServices.contract.test.ts
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate .trellis/tasks/07-20-mock-tool-dock-ui
pnpm tauri build --debug --no-bundle
```

## Validation Record

- 2026-07-20 base: `master@58f1e1870ea50e5023f1d96de0b7f1345f38b23c`; only the new T01 task directory and parent child registration were dirty before branch creation.
- Focused baseline: AppShell, service composition, and Mock service contract tests passed (3 files, 91 tests).
- Hardcoding baseline: 4 existing baselined findings, 0 new, 0 stale.
- Full baseline inherited from the immediately preceding clean master regression on the same product tree: 96 files / 638 tests and `pnpm build` passed.
- Final focused gate: 7 files / 120 tests passed, including Tool Dock domain/service/view, RightSidebar, AppShell composition, AppShell integration, and Mock contract regression.
- Final full gate: 100 files / 667 tests passed with both the default runner and a single-worker confirmation. `pnpm build` passed after the hardcoding guard reported 4 existing baselined findings, 0 new, and 0 stale.
- `git diff --check` and task validation passed. Mock-backed `pnpm tauri build --debug --no-bundle` produced `src-tauri/target/debug/nonacode.exe`.
- Current-worktree Chromium checks passed at 1440x900 and 1024x768; see `research/final-validation.md` for interaction coverage, layout metrics, and screenshot hashes.
- Final review caught a lower-revision capability-adapter replacement race. AppShell now keeps the accepted catalog revision monotonic, and an integration regression proves the rendered catalog cannot diverge from the newer reducer snapshot.
- Feature commit `9eb50fa9513af6faab774d592209dc1298bc8fe9` is the sole commit over the recorded base and was ff-only merged to `master`. Post-merge `pnpm test --run` passed 100 files / 667 tests and `pnpm build` passed.

## Risk and Rollback Points

- RightSidebar currently owns mature Pipeline behavior. Keep Pipeline props/data flow unchanged and move only its structural container.
- AppShell is a shared integration surface. Dock state must be isolated from view/workspace/domain state and tested across replacements.
- Native drag behavior is pointer-only convenience; explicit move buttons are the accessible authoritative path and share one transition.
- Viewport clamping must not access `window` in domain code and must remain deterministic in jsdom.
- Do not expose future or canceled tool fixtures to make the Dock appear fuller.
- Rollback is the one T01 feature commit; no persisted or external state exists.

## Commit and Merge Plan

1. Keep T01 implementation, tests, task artifacts, parent registration, and directly required frontend specs on `feat/mock-tool-dock-ui`.
2. Leave exactly one feature commit relative to the recorded master base with the roadmap subject and `Task-Id: T01` trailer.
3. Use `git merge --ff-only feat/mock-tool-dock-ui` from clean `master`; do not push.
4. Run master regression, archive T01 separately with the feature hash, record the journal separately, and delete the local feature branch.
