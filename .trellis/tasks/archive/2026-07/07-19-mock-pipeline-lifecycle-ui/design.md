# Design: Mock Pipeline Lifecycle Controls

## Boundaries

```text
A02 Pipeline detail + A03 lifecycle fixtures
                 |
                 v
          MockPipelineService
      list/detail/lifecycle/mutate
                 |
                 v
          PipelineController
 list | detail | lifecycle | mutation epochs
                 |
                 v
             AppShell
 atomic summary/detail/lifecycle projection
                 |
                 v
 PipelinePanel lifecycle controls in 420 px sidebar
```

- `src/domain/pipeline.ts` owns lifecycle phases/actions, scoped inputs, snapshots/results, cloning, and validation helpers beside the existing ledger DTOs.
- `src/domain/pipelinePresentation.ts` owns phase/action/capability labels and tones.
- `src/contracts/PipelineService.ts` remains the single replaceable Pipeline port.
- `src/mocks/fixtures/pipelineFixture.ts` keeps A02 ledger fixtures; A03 adds aligned fixture-owned Stage order and initial lifecycle snapshots.
- `MockPipelineService` remains the canonical session-memory owner for Pipeline summaries, details, and lifecycle state.
- `TauriPipelineService` remains ledger-only and never invokes a lifecycle command.
- `PipelineController` coordinates lifecycle reads/mutations and validates returned atomic results.
- `AppShell` owns visible lifecycle loading/error/pending/retry state; `PipelinePanel` owns only rejection-form presentation state.

## Domain and Service Shape

```text
PipelineLifecycleSnapshot {
  workspacePath
  pipelineId
  phase: idle | executing | reviewing | rejected | retrying | completed | applied
  revision
  activeStageId
  availableActions[]
  rejectionReason
  appliedAt
}

PipelineLifecycleMutationInput {
  workspacePath
  pipelineId
  expectedRevision
  action: complete-stage | reject-review | retry-stage | apply-result
  rejectionReason
}

PipelineLifecycleMutationResult {
  workspacePath
  summary
  detail
  lifecycle
}
```

`PipelineService` adds `queryLifecycle(input)` and `mutateLifecycle(input)`. Mock capability changes from `deferred` to `simulated`; Tauri changes to `unavailable`. Tauri methods throw `AppError('UNSUPPORTED_OPERATION', ...)` without calling `invoke`.

Lifecycle state is separate from the ledger detail because the existing Tauri detail has no lifecycle revision, available-action, rejection-reason, or apply-receipt fields. The mutation result returns summary, detail, and lifecycle together so React never reconstructs canonical state piecemeal.

## Deterministic State Machine

```text
idle                         -> no actions
executing/retrying           -- complete-stage --> next executing/reviewing
reviewing                    -- reject-review --> rejected
rejected                     -- retry-stage --> retrying correction Stage
reviewing                    -- complete-stage --> completed
completed                    -- apply-result --> applied
applied                      -> no actions
```

The fixture owns the ordered Stage sequence for each Pipeline. A review rejection retries the fixture-defined predecessor/correction Stage; A03 does not create an editable workflow model. Completing a non-final Stage closes the running entry and appends the next Stage. Completing review closes the entry, sets `pipelineStatus: completed`, and records `finishedAt`. Apply appends a typed `apply` receipt entry and records `appliedAt`, but performs no workspace or Git mutation.

Every mutation:

1. logs and checks the action-specific runtime operation key;
2. awaits the deterministic delay;
3. loads canonical summary/detail/lifecycle for the workspace and Pipeline;
4. validates expected revision, phase/action legality, and rejection input;
5. stages detached clones and applies the transition;
6. validates the resulting identities and projections;
7. commits all three maps atomically;
8. returns detached clones.

New entry IDs are the next Pipeline-local integer. New run IDs and timestamps come from `ScenarioRuntime`. Retry entries copy only already-recorded fixture execution metadata for the same Stage; no provider/model selection UI or catalog is introduced.

## Controller and App State

The controller keeps independent epochs for list, detail, lifecycle read, and lifecycle mutation. It also tracks active workspace and selected Pipeline.

- Workspace change invalidates all Pipeline epochs and clears selection.
- Selection change invalidates detail, lifecycle read, and lifecycle mutation.
- Lifecycle query validates workspace/Pipeline identity, revision, action uniqueness, and phase/action consistency.
- Mutation validates the returned workspace, summary/detail/lifecycle identity, detail ownership, revision increment, and summary/detail agreement.
- A stale mutation may have completed canonically in the old Mock scope, but returns `null` and cannot alter the newly selected UI scope.

AppShell adds lifecycle snapshot/loading/error plus mutation pending/error/retry input. A current result replaces the matching list summary and selected detail/lifecycle in one render update. A current failure retains the prior detached detail/lifecycle and exposes explicit retry. Workspace/selection changes clear the retry input.

Apply confirmation is outside the service and uses `services.platform.confirm`. Cancel returns before `mutateLifecycle`. The confirmation copy states that this is a Mock receipt and does not write Files, Git, or a worktree.

## UI Composition

The lifecycle surface stays inside `PipelineDetailPanel`:

- adapter capability notice: simulated controls or Tauri ledger unavailable;
- current phase and active Stage;
- last rejection reason and applied time when present;
- action buttons derived from validated `availableActions`;
- inline required rejection form with 500-character bound, submit, and cancel;
- pending action status with all repeat actions disabled;
- mutation error with explicit retry of the last scoped input;
- applied receipt copy that explicitly states no workspace/Git write occurred.

Action labels depend only on typed presentation helpers. `complete-stage` can say “complete current Stage” or “approve review and complete” based on the validated lifecycle phase, without component-owned workflow arrays.

## Compatibility and Rollback

- A01 command names, create sequencing, IPC DTOs, mapper shapes, and Rust ledger behavior remain unchanged.
- A02 list/detail/timeline behavior remains readable. Existing fixture summaries/details gain aligned lifecycle state without moving provider/model or Stage data into React.
- Tauri runtime displays lifecycle unavailable and does not add placeholder commands.
- Files, documents, Git, Chat, and Pipeline creation remain independent. Mock apply never touches their stores.
- Rollback is the single A03 feature commit; no backend or data migration exists.

## Verification Strategy

- Domain/fixture tests prove lifecycle validation, alignment, presentation, and transition inputs.
- Mock service tests execute the complete reject/retry/review-complete/apply chain and invalid/error/reset cases.
- Tauri tests prove unsupported lifecycle calls issue zero invokes.
- Controller tests prove scope, validation, independent epochs, and stale suppression.
- Component/AppShell tests prove accessible controls, confirmations, retries, atomic projections, and parallel isolation.
- Full gates include hardcoding, all Vitest tests, production build, diff/task validation, 1440x900/1024x768 browser measurements, and Mock-backed Tauri debug build.
