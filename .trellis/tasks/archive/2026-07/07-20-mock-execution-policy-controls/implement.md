# Implement: Mock Execution Policy and Coordination Controls

## Branch and Dependencies

- Branch: `feat/mock-execution-policy-controls`
- Base: latest clean `master` containing A03, A05, and A06
- Roadmap ID: A07
- Final feature commit:

  ```text
  feat(frontend): add mock execution policy controls

  Task-Id: A07
  ```

- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Inspect `git status --porcelain`, classify every pre-existing dirty path, confirm the task artifacts are the only planning changes, capture the latest master/base hash, then create the feature branch.
- [x] Capture focused A03/A05/A06/Settings/AppShell, hardcoding, full test, and production-build baselines before product edits.
- [x] Add separate policy, Message Bus, and Todo domain DTOs, capability literals, bounds, exhaustive mutations, clone/presentation helpers, form normalization, complete validation, and content-free retry projections.
- [x] Add replaceable `ExecutionPolicyService`, `MessageBusService`, and `TodoService` contracts without Tauri fallbacks or transport DTOs.
- [x] Add detached versioned Agent and Stage identity capture/assert seams to the concrete A05/A06 Mock stores; preserve all existing public behavior and tests.
- [x] Add fixture-owned policy defaults, raw message examples, and Todo examples. Keep every business identity/text/time outside React and service code.
- [x] Implement `MockExecutionCoordinationStore` with three independent workspace maps/revisions, canonical dependency projection, legal policy/path combinations, immutable message identity snapshots, Todo transitions, optimistic rejection, atomic no-op/failure behavior, reset generation, detachment, and instance isolation.
- [x] Implement one `MockExecutionCoordinationService` over all three ports with operation-only runtime events, deterministic ID/time/delay/error handling, dependency captures, delayed-reset protection, and redacted errors.
- [x] Add domain/fixture/store/service tests before React integration, including empty states, Stage/Agent catalog changes, stale dependency revisions, dormant policy restore, message history identity stability, every Todo transition, reset during delay, and no cross-domain revision coupling.
- [x] Inject one A07 store/service and the existing canonical A05/A06 stores through `createAppServices`; extend Mock service contract and shared-composition tests.
- [x] Add `ExecutionCoordinationController` with active-workspace ownership, six independent epochs, mutation-driven read invalidation, output validation, stale success/failure suppression, cancellation, and safe retry projection.
- [x] Extend `SETTINGS_SECTION_ORDER` and `SettingsSectionTabs` with the fourth `execution` tab and complete keyboard/ARIA behavior.
- [x] Integrate A07 AppShell projections, independent tokens/errors/retries, section/view/workspace cancellation, concurrent section loading, notification isolation, and preserved Chat/Pipeline/Files/Git state.
- [x] Build the accessible bounded Policy/Message/Todo UI with local tabs, policy validation/restore confirmation, Message compose/history, Todo CRUD/status/filter/remove confirmation, authored resubmit, safe retry, pending locks, and long-content containment.
- [x] Add controller, component, Settings/AppShell, composition, and non-interference tests for every workflow, race, failure, accessibility requirement, and A03/A05/A06/Files/Git/Chat isolation boundary.
- [x] Add `.trellis/spec/frontend/execution-coordination-contract.md` with all seven code-spec sections and synchronize only directly affected frontend index/directory/component/state/type-safety/Agent/Stage/Pipeline contracts.
- [x] Run focused A03/A05-A07/Settings/AppShell tests and `pnpm check:hardcoding`; keep zero new and zero stale findings.
- [x] Run full Vitest, production build, `git diff --check`, task validation, Mock-backed Tauri debug build, and real Chrome at 1440x900 and 1024x768; fix every failure.
- [x] Run independent acceptance, atomicity, UI, scope, and spec/test reviews. Resolve every finding on the feature branch and rerun affected/full gates.
- [x] Squash to exactly one A07 feature commit, rerun the full gate, ff-only merge to `master`, run post-merge regression, archive with the feature hash, record the journal separately, and delete the local feature branch.

## Risk and Rollback Points

- The A05/A06 capture seams are shared foundations. They must be read-only, detached, generation-aware, and covered by regression tests before A07 store work relies on them.
- A06 Stage changes and A07 policy changes have separate revisions. Never mutate policy during a read or increment policy revision for a Stage-only rename/reorder/toggle.
- Historical Message identities are immutable snapshots. Current Agent catalog changes only alter compose participants and catalog revision.
- Policy output paths and authored message/Todo content must stay out of runtime events, generic retry, error context, and unrelated notifications.
- A07 `auto` is configuration only. No test or copy may imply a real apply, worktree, Agent run, or Pipeline transition.
- AppShell already coordinates many epochs. Keep all three A07 subdomains independent and cancel only the section/scope being replaced.
- Rollback is the single A07 feature commit; there is no migration, process, external state, or persisted data to unwind.

## Test Gate

```powershell
pnpm vitest run src/domain/executionPolicy.test.ts src/domain/messageBus.test.ts src/domain/todo.test.ts src/mocks/MockAgentSettingsStore.test.ts src/mocks/MockStageWorkflowStore.test.ts src/mocks/MockExecutionCoordinationStore.test.ts src/services/MockExecutionCoordinationService.test.ts src/features/execution-coordination src/features/settings src/app/createAppServices.test.ts src/app/AppShell.test.tsx src/services/MockServices.contract.test.ts src/services/MockPipelineService.test.ts
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate .trellis/tasks/07-20-mock-execution-policy-controls
pnpm tauri build --debug --no-bundle
```

Visual checks: real Chrome at 1440x900 and 1024x768 for Policy default/edit/invalid/failure/restore, Stage rename/reorder/remove/recreate projection, Message empty/participant-unavailable/send/failure/history, Todo empty/create/edit/status/filter/failure/remove, long content, and workspace replacement. Assert document/body/root horizontal overflow `0`, local panes remain reachable, no Header/sidebar overlap, and no Composer/Pipeline right sidebar while Settings is active.

## Validation Record

- 2026-07-20 baseline at `master@d74c48f`: 18 focused A03/A05/A06/Settings/AppShell files and 181 tests passed.
- Full baseline: 87 files and 575 tests passed.
- `pnpm check:hardcoding`: 4 existing baseline findings, 0 new, 0 stale; production build passed with the existing chunk-size warning only.
- 2026-07-20 final focused A03/A05-A07/Settings/AppShell gate: 14 test files and 167 tests passed.
- Final full gate: 96 test files and 638 tests passed. `pnpm build` passed both TypeScript projects, the hardcoding guard, and the production Vite build with only the existing chunk-size warning.
- `git diff --check` and A07 Trellis task validation passed. `pnpm tauri build --debug --no-bundle` produced `src-tauri/target/debug/nonacode.exe` with only the existing bundle-identifier, linker, and chunk-size warnings.
- Real Chromium at 1440x900 and 1024x768 completed invalid/valid Policy save and restore, Message send/history, and Todo create/status/filter/remove against the current branch. Document, body, and root horizontal overflow; Header/section and sidebar/section overlap; and horizontally unreachable controls were all zero. The Pipeline right sidebar remained absent, and no actionable console, runtime, or network error occurred.
- Final screenshots are in `C:\Users\16061\AppData\Local\Temp\nonacode-a07-browser-final-286vhU`; all six Policy/Message/Todo captures were visually inspected at both target viewports.
- Independent domain/store/service/controller, AppShell concurrency, UI/accessibility, scope, spec, and test reviews found no remaining defect after explicit form error/count associations, refresh busy state, valid empty-state coverage, and Message/Todo replacement-race coverage were added. The affected 2-file gate passed at 80 tests before the focused and full reruns.
- Post-merge `master` regression at `9572ca87bccaf036f2d1c0f5ccc6892d9ad84420` plus the Trellis-only scope-retirement commit passed all 96 test files / 638 tests and `pnpm build`; hardcoding remained 4 baselined, 0 new, 0 stale.

## Commit and Merge Plan

1. Keep A07 implementation, tests, task artifacts, parent registration, and directly required frontend spec updates on `feat/mock-execution-policy-controls`.
2. Leave exactly one feature commit relative to `master` with the roadmap message and `Task-Id: A07` trailer.
3. Use `git merge --ff-only feat/mock-execution-policy-controls` from clean `master`; do not push.
4. Run master regression, archive A07 in a separate task bookkeeping commit, record the journal separately, and delete the local feature branch.
