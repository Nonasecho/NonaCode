# Implement: Mock Stage Workflow Editor

## Branch and Dependencies

- Branch: `feat/mock-stage-workflow-editor`
- Base: latest clean `master` containing A04 and A05
- Roadmap ID: A06
- Dependencies: A04 and A05 are completed, archived, and ff-only merged.
- Final feature commit:

  ```text
  feat(frontend): add mock stage workflow editor

  Task-Id: A06
  ```

- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Inspect `git status --porcelain`, classify every pre-existing dirty path as A06 planning work or unrelated user work, and confirm the branch is based on the latest clean `master`; then capture hardcoding, focused A04/A05/Settings/AppShell tests, full tests, and build baselines.
- [x] Add Stage workflow DTOs, bounds, clone/presentation helpers, complete validation, Model projection, exhaustive mutations, restore input, and form normalization.
- [x] Add a replaceable `StageWorkflowService` contract plus fixture-owned four-Stage defaults; do not reuse Pipeline run DTOs or presentation catalogs as editable configuration.
- [x] Add a coherent versioned Provider/Model capture/assert API (detached snapshot + revision + reset generation) without changing Provider business behavior or creating a second catalog.
- [x] Implement `MockStageWorkflowStore` with canonical non-empty workspace keys, workspace isolation, dual revision checks, authored-state no-op comparison, Provider token recheck before changed commits, atomic complete-state mutation, reorder semantics, restore defaults, reset generation, detached reads, and instance isolation.
- [x] Implement `MockStageWorkflowService` over the store and injected shared `MockProviderModelStore`, capturing Stage/Provider generations before delay and rechecking both afterwards, using deterministic runtime operation keys/delays/errors/events without authored content.
- [x] Add domain/fixture/store/service tests before React integration, including empty/all-disabled/all-optional state, stale workflow/Model revisions, fallback/restore, atomic rejection, event redaction, reset during delay, and detached-instance assertions.
- [x] Inject one Stage store/service and the existing Provider/Model store through `createAppServices`; expose the typed service without runtime config or Tauri fallback.
- [x] Add `StageWorkflowController` with active-workspace ownership, independent read/mutation epochs, mutation-driven read invalidation, output validation, stale success/failure suppression, cancellation, and safe retry projection.
- [x] Extend `SettingsSectionTabs` and AppShell with ordered three-tab keyboard navigation plus the Stage section, workspace-scoped lazy loads, tab/navigation/workspace cancellation, section-isolated notifications, content-free-only retry state, and unchanged Header/Composer/Pipeline behavior.
- [x] Build the accessible bounded Stage editor for selection/create/edit/toggle/required/remove/reorder, Model fallback, authored resubmit, safe retry, and restore-defaults confirmation.
- [x] Add controller, component, AppShell, composition, and Mock service contract tests for all workflows, races, failures, accessibility, shared catalog behavior, workspace isolation, and return-state preservation.
- [x] Add `.trellis/spec/frontend/stage-workflow-contract.md` with all seven code-spec sections and synchronize frontend index, directory, component, state-management, type-safety, Provider/Model, Agent, and Pipeline contracts.
- [x] Run focused A04-A06/Settings/AppShell tests and `pnpm check:hardcoding`; keep zero new and zero stale findings.
- [x] Run full Vitest, production build, `git diff --check`, task validation, real Chrome at 1440x900 and 1024x768, and Mock-backed Tauri debug build; fix every failure.
- [x] Review the final diff for A06-only scope and confirm no package/lock/Rust/IPC/network/filesystem work, Pipeline mutation, Agent invocation, A07 execution policy/worktree/message bus/Todo, or K03 Skill binding entered the branch.
- [ ] Squash to the single A06 feature commit, rerun the full gate, ff-only merge to `master`, run post-merge regression, archive the task with its commit hash, record the journal, and delete the local feature branch.

## Risk and Rollback Points

- Editable workflow Stages and immutable Pipeline ledger Stages share vocabulary but not ownership. Never import A06 state into Pipeline fixtures/lifecycle or infer A06 state from a run history.
- Model availability is independently revisioned. Every Stage write carries both revisions; reads may project fallback without hidden workflow mutation.
- Workspace changes can race Settings operations. Keep controller epochs and AppShell request tokens scoped so a committed result cannot appear under another workspace.
- Create/update forms contain authored text. Keep it out of runtime events, error context, AppShell generic retry, and unrelated notifications.
- Three Settings sections increase cancellation paths. Each tab switch must cancel only the owner being left and preserve unrelated canonical projections.
- Empty/all-disabled/all-optional workflows are valid configuration but non-executable. UI copy must state that A06 does not evaluate execution readiness.
- Rollback is the one A06 feature commit; there is no migration, backend state, Pipeline run, or external service to unwind.

## Test Gate

```powershell
pnpm vitest run src/domain/stageWorkflow.test.ts src/domain/stageWorkflowForm.test.ts src/mocks/fixtures/stageWorkflowFixtures.test.ts src/mocks/MockStageWorkflowStore.test.ts src/services/MockStageWorkflowService.test.ts src/features/stage-workflow src/features/settings src/app/createAppServices.test.ts src/app/AppShell.test.tsx src/services/MockServices.contract.test.ts
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate .trellis/tasks/07-20-mock-stage-workflow-editor
pnpm tauri build --debug --no-bundle
```

Visual checks: real Chrome at 1440x900 and 1024x768 for initial four-Stage state, valid empty workflow, long workspace/Stage text, Model fallback, create/edit/toggle/required/remove/reorder, restore confirmation, mutation failure/retry/resubmit, and workspace-switch stale suppression. Assert document/body horizontal overflow `0`, bounded local scrolling, no Header/sidebar overlap, and no Composer/Pipeline right sidebar while any Settings tab is active.

## Validation Record

- 2026-07-20 focused A04-A06/Settings/AppShell gate: 11 test files and 120 tests passed.
- 2026-07-20 full gate: 87 test files and 575 tests passed.
- `pnpm check:hardcoding`: 4 existing baseline findings, 0 new, 0 stale.
- `pnpm build`, `git diff --check`, task validation, and `pnpm tauri build --debug --no-bundle` passed; the debug executable was produced at `src-tauri/target/debug/nonacode.exe`.
- Real Chrome covered 16 deterministic states across 1440x900 and 1024x768: initial, long-content create, authored failure/resubmit, content-free failure/retry, Model fallback/restore, workspace replacement, empty workflow, and restored defaults. Document/body horizontal overflow, Header/section overlap, sidebar/section overlap, viewport-right overflow, Composer presence, and Pipeline-sidebar presence were all zero/false.
- Chrome inspection found and fixed a 20 px 1024-wide detail-pane overflow caused by a maximum-length unbroken Stage label. The rerun kept Stage rail/detail horizontal overflow at zero and all actions reachable through local vertical scrolling.
- Independent acceptance, atomicity, UI, scope, and spec reviews found no remaining A06 defects after pending-selection locking, rail label/ID wrapping, both reorder boundaries, and async mutation-settle regressions were covered.
- A committed-tree rerun exposed the same pending-lock assumption in adjacent Files tests: a tree or node can render before `loading`/`mutation` clears. Every affected file action now waits for its own enabled state; the exact 11-file focused gate then passed twice consecutively at 120/120.
- Temporary CDP instrumentation, screenshots, Chrome processes, and isolated profiles were removed after visual review.

## Commit and Merge Plan

1. Keep A06 implementation, tests, task artifacts, parent registration, and required frontend spec updates on `feat/mock-stage-workflow-editor`.
2. After final gates, leave exactly one feature commit relative to `master` with the roadmap message and `Task-Id: A06` trailer.
3. Use `git merge --ff-only feat/mock-stage-workflow-editor` from clean `master`.
4. Run master regression, archive A06 in a separate task bookkeeping commit, record the journal separately, and delete the local feature branch.
