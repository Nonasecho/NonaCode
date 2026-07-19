# Implement: Mock Agent/Subagent Settings

## Branch and Dependencies

- Branch: `feat/mock-agent-settings`
- Base: latest clean `master` containing A04 and C06
- Roadmap ID: A05
- Dependencies: A04 and C06 are completed, archived, and ff-only merged.
- Final feature commit:

  ```text
  feat(frontend): add mock agent and delegation settings

  Task-Id: A05
  ```

- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Create the feature branch from the latest clean `master`; capture baseline hardcoding, focused Provider/AppShell tests, full tests, and build.
- [x] Add Agent settings domain DTOs, bounds, clone/presentation helpers, exhaustive mutations, Model projection, complete snapshot/receipt validation, and form helpers.
- [x] Add separate `AgentCatalogService` and `DelegationService` contracts plus fixture-owned built-in/custom templates and routes.
- [x] Implement `MockAgentSettingsStore` with revision checks, atomic complete-state mutations, default-orchestrator normalization, route-reference protection, Provider/Model projection, reset generation, detached reads, and instance isolation.
- [x] Implement one `MockAgentSettingsService` over the store and shared `MockProviderModelStore`, with deterministic runtime operation keys/delays/errors/events and stateless non-executing delegation receipts.
- [x] Add domain/fixture/store/service tests before React integration, including stale Agent/Model revisions, fallback/restore, atomic rejection, event redaction, reset during delay, and detached-instance assertions.
- [x] Inject one Agent store/service and the existing Provider/Model store through `createAppServices`; expose typed Agent catalog and delegation contracts without adding runtime config or Tauri fallback.
- [x] Add `AgentSettingsController` with independent read/mutation/delegation epochs, output validation, stale success/failure suppression, cancellation, and no retained delegation task-summary retry.
- [x] Add `SettingsSectionTabs`, AppShell Agent state/tokens/controller wiring, active-section lazy loads, tab/route cancellation, notification isolation, and unchanged Header/Composer/Pipeline behavior.
- [x] Build the accessible Agent settings view for template selection/create/edit/toggle/default/remove, Model preference/fallback, route CRUD/toggle, and non-executing delegation test/receipt.
- [x] Add controller, component, AppShell, `createAppServices`, and Mock service contract tests for all workflows, races, failures, accessibility, shared catalog behavior, and return-state preservation.
- [x] Add `.trellis/spec/frontend/agent-settings-contract.md` and synchronize frontend index, directory, component, state-management, type-safety, Provider/Model, Chat/tool, and other directly affected contracts.
- [x] Run focused A05/A04/AppShell tests and `pnpm check:hardcoding`; remove every new/stale finding without adding a routine feature baseline.
- [x] Run full Vitest, production build, `git diff --check`, task validation, real Chrome at 1440x900 and 1024x768, and Mock-backed Tauri debug build; fix every failure.
- [x] Review the final diff for A05-only scope and confirm no package/lock/Rust/IPC/network/filesystem work, A06 Stage workflow, A07 execution policy/message bus/Todo, or C06 behavior entered the branch.
- [ ] Squash to the single A05 feature commit, rerun the full gate, ff-only merge to `master`, run post-merge regression, archive the task, record the journal, and delete the local feature branch.

## Risk and Rollback Points

- Agent templates depend on an independently revisioned Model catalog. Every write/test must carry both revisions; do not silently commit against a changed A04 catalog.
- A preferred Model may become unavailable. Preserve preference, project an explicit canonical fallback, and never duplicate or mutate A04 Provider/Model data.
- Delegation language can easily imply real execution. DTO capabilities, receipt fields, visible copy, tests, and spec must all say simulated/non-executing.
- Agent instructions and task summaries are user-authored content. Keep them out of runtime events, error context, generic retry state, notifications unrelated to the current form, and fixtures outside the dedicated Mock boundary.
- AppShell already coordinates many epochs. Keep Agent read/mutation/delegation tokens separate from Provider read/mutation/import and cancel the correct owner on tab/navigation changes.
- The Provider settings surface currently owns its full-height outer section. Add a sibling Settings tab shell without introducing nested cards, viewport overflow, or draft/late-result regressions.
- Rollback is the single A05 feature commit; no migration, backend state, run, worktree, or external service exists.

## Test Gate

```powershell
pnpm vitest run src/domain/agentSettings.test.ts src/mocks/fixtures/agentSettingsFixtures.test.ts src/mocks/MockAgentSettingsStore.test.ts src/services/MockAgentSettingsService.test.ts src/features/agent-settings src/features/settings src/app/createAppServices.test.ts src/app/AppShell.test.tsx src/services/MockServices.contract.test.ts
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate .trellis/tasks/07-20-mock-agent-settings
pnpm tauri build --debug --no-bundle
```

Visual checks: real Chrome at 1440x900 and 1024x768 for Agent initial state, long identity/instructions, no-Subagent/no-route state, Model fallback, template/route mutation, delegation success, and real service failure/resubmit. Assert document/body horizontal overflow `0`, bounded local scrolling, no Header/sidebar overlap, and no Composer/Pipeline right sidebar while either Settings tab is active.

## Validation Record

- 2026-07-20 focused gate: 10 test files and 105 tests passed.
- 2026-07-20 full gate: 80 test files and 530 tests passed.
- `pnpm check:hardcoding`: 4 existing baseline findings, 0 new, 0 stale.
- `pnpm build`, `git diff --check`, task validation, and `pnpm tauri build --debug --no-bundle` passed.
- Real Chrome covered 20 deterministic states across 1440x900 and 1024x768. Root/body horizontal overflow was 0; Header/sidebar overlap and Composer/Pipeline-sidebar presence were false; all detail panes remained locally bounded.
- Temporary Vite/CDP processes, screenshots, harness files, and Chrome profiles were removed after visual review.

## Commit and Merge Plan

1. Keep A05 implementation, tests, task artifacts, and required frontend spec updates on `feat/mock-agent-settings`.
2. After final gates, leave exactly one feature commit relative to `master` with the roadmap message and `Task-Id: A05` trailer.
3. Use `git merge --ff-only feat/mock-agent-settings` from clean `master`.
4. Run master regression, archive A05 in a separate task bookkeeping commit, record the journal separately, and delete the local feature branch.
