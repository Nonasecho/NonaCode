# Implement: Mock Pipeline Lifecycle Controls

## Branch and Dependencies

- Branch: `feat/mock-pipeline-lifecycle-ui`
- Base: latest clean `master` containing A01, A02, W01-W04, and C01-C07
- Roadmap ID: A03
- Dependencies: A01 and A02 are ff-only merged and archived.
- Final feature commit:

  ```text
  feat(frontend): add mock pipeline lifecycle controls

  Task-Id: A03
  ```

- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Add lifecycle phase/action/snapshot/input/result contracts, clone/validation helpers, and typed presentation catalogs.
- [x] Extend `PipelineCapabilities` and `PipelineService` with explicit simulated/unavailable lifecycle query and mutation operations.
- [x] Add aligned fixture-owned Stage sequences and initial lifecycle snapshots for every A02 Pipeline plus A01-created Pipelines.
- [x] Implement atomic Mock complete/reject/retry/complete/apply transitions with optimistic revision, runtime keys/delays/errors, detached results, reset, and instance isolation.
- [x] Implement Tauri lifecycle methods as `UNSUPPORTED_OPERATION` without invoking new or existing commands.
- [x] Extend `PipelineController` with selected-scope management, independent lifecycle read/mutation epochs, full result validation, and stale success/failure suppression.
- [x] Add domain, fixture, Mock/Tauri service, and controller tests before React integration.
- [x] Add AppShell lifecycle load/mutation/retry state, atomic summary/detail/lifecycle projection, scope clearing, and apply confirmation through the platform port.
- [x] Add accessible lifecycle phase/action UI, rejection form, pending/error/retry/unavailable/applied states, and locally bounded long content to `PipelinePanel`/`RightSidebar`.
- [x] Add component and AppShell tests for the full chain, confirmation cancel/accept, failure retry, sidebar persistence, workspace/selection races, and parallel Pipeline isolation.
- [x] Prove Mock apply does not mutate workspace file/document/Git services and add a regression assertion for that boundary.
- [x] Add `.trellis/spec/frontend/pipeline-lifecycle-contract.md` and synchronize Pipeline ledger/list-detail, frontend index, component, state, type-safety, and directory contracts.
- [x] Run focused Pipeline/AppShell/platform tests and `pnpm check:hardcoding`; remove every new/stale finding.
- [x] Run full Vitest, build, staged diff check, task validation, 1440x900/1024x768 browser captures/measurements, and Mock-backed Tauri debug build; fix every failure.
- [x] Review the final diff for A03-only scope and confirm no package/lock/Rust/Tauri command, real execution, file/Git/worktree mutation, A04-A07 settings/policy, or unrelated feature entered the branch.

## Risk and Rollback Points

- `PipelineService` has Mock/Tauri implementations and many test doubles. Update every implementation and capability assertion atomically.
- `AppShell` already coordinates many independent epochs. Keep lifecycle read/mutation state isolated from Chat, list/detail, Files, and Git state.
- Mutation results must update summary/detail/lifecycle together; partial React or service updates can create impossible action sets.
- Rejection/retry progression needs fixture-owned Stage order. Do not hardcode an editable workflow or provider/model selection into components/controllers.
- A stale UI mutation can still finish in canonical Mock state. Tests must prove it cannot leak into another workspace/Pipeline and reload returns the canonical result.
- Apply is a receipt only. Any attempt to touch `MockWorkspaceFileStore`, Git review state, host files, Rust, or Tauri is a scope violation.
- Rollback is the single A03 feature commit; no migration or backend rollback is required.

## Test Gate

```powershell
pnpm vitest run src/domain/pipeline.test.ts src/domain/pipelinePresentation.test.ts src/services/MockPipelineService.test.ts src/services/TauriServices.test.ts src/features/pipeline src/services/MockPlatformPort.test.ts src/app/createAppServices.test.ts src/app/AppShell.test.tsx
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate .trellis/tasks/07-19-mock-pipeline-lifecycle-ui
pnpm tauri build --debug --no-bundle
```

Visual checks: 1440x900 and 1024x768 for reviewing, rejection form, rejected/retry, retrying, completed/apply-ready, mutation error/retry, Tauri unavailable, and applied receipt. Assert root/body overflow `0`, local sidebar scrolling, and no Chat composer/queue/tool overlap.

Verification evidence:

- Real Chrome CDP captures covered every listed state at both 1440x900 and 1024x768. Mock states used the live AppShell chain; mutation error used the production `PipelinePanel`; Tauri unavailable used a full AppShell with injected ledger IPC responses.
- All 16 measurements reported document/body horizontal overflow `0`, an exact `420 px` expanded sidebar, lifecycle containment inside that sidebar, and no sidebar/composer rectangle overlap.
- At 1024x768 the lifecycle surface remained `322 px` wide inside the sidebar while the sidebar scrolled locally (`1226`-`2702 px` content in a `684 px` pane across full-shell states). The rejection form, long mutation error, applied receipt, and ledger-unavailable copy wrapped without clipping.

## Commit and Merge Plan

1. Keep A03 implementation, tests, task artifacts, and required frontend spec updates on `feat/mock-pipeline-lifecycle-ui`.
2. After final gates, leave exactly one feature commit relative to `master` with the roadmap message and `Task-Id: A03` trailer.
3. Use `git merge --ff-only feat/mock-pipeline-lifecycle-ui` from clean `master`.
4. Run master regression, archive A03 in a separate task bookkeeping commit, record the journal separately, and delete the local feature branch.
