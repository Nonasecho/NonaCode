# Pipeline Lifecycle Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code queries or mutates Pipeline lifecycle state, renders review/reject/retry/complete/apply controls, changes Mock lifecycle fixtures, or coordinates a selected Pipeline across `PipelineService`, `PipelineController`, `AppShell`, and the Pipeline Tool Dock surface.

A03 is a deterministic Mock workflow only. It records lifecycle and Mock Apply receipts in session memory; it does not run an Agent, create a worktree, write workspace files, change Git state, add a Rust command, or imply durable execution. Its fixture-owned run Stage sequence is not A06 editable workspace configuration.

## 2. Signatures

```typescript
type PipelineLifecyclePhase =
  | 'idle'
  | 'executing'
  | 'reviewing'
  | 'rejected'
  | 'retrying'
  | 'completed'
  | 'applied';

type PipelineLifecycleAction =
  | 'complete-stage'
  | 'reject-review'
  | 'retry-stage'
  | 'apply-result';

interface PipelineLifecycleSnapshot {
  workspacePath: string;
  pipelineId: string;
  phase: PipelineLifecyclePhase;
  revision: number;
  activeStageId: string | null;
  availableActions: PipelineLifecycleAction[];
  rejectionReason: string | null;
  appliedAt: string | null;
}

interface PipelineLifecycleMutationInput {
  workspacePath: string;
  pipelineId: string;
  expectedRevision: number;
  action: PipelineLifecycleAction;
  rejectionReason: string | null;
}

interface PipelineLifecycleMutationResult {
  workspacePath: string;
  summary: PipelineSummary;
  detail: PipelineDetail;
  lifecycle: PipelineLifecycleSnapshot;
}

interface PipelineService {
  readonly capabilities: PipelineCapabilities;
  queryLifecycle(input: PipelineLifecycleScopeInput): Promise<PipelineLifecycleSnapshot>;
  mutateLifecycle(input: PipelineLifecycleMutationInput): Promise<PipelineLifecycleMutationResult>;
}

class PipelineController {
  loadLifecycle(input: PipelineLifecycleScopeInput): Promise<PipelineLifecycleSnapshot | null>;
  mutateLifecycle(input: PipelineLifecycleMutationInput): Promise<PipelineLifecycleMutationResult | null>;
}
```

`PipelineCapabilities.lifecycleMutations` is exactly `'simulated' | 'unavailable'`. Mock uses `simulated`; Tauri uses `unavailable`.

## 3. Contracts

- The domain owns phase/action unions, the 500-character rejection bound, phase-to-action catalogs, scoped input factories, detached clone helpers, and complete snapshot/result validation. React renders validated `availableActions`; it does not reconstruct legality from Pipeline status.
- Lifecycle fixtures are keyed by workspace and Pipeline, own the ordered Stage sequence and Apply receipt summary, and align with every seeded detail. A newly created Mock Pipeline receives an executing intake lifecycle.
- The legal transition chain is:
  - `executing` or `retrying` + `complete-stage` -> the next fixture Stage, ending in `reviewing` at review;
  - `reviewing` + `reject-review` -> `rejected` with a required trimmed reason;
  - `rejected` + `retry-stage` -> `retrying` on the fixture-defined correction Stage;
  - `reviewing` + `complete-stage` -> `completed` with `finishedAt` and Apply availability;
  - `completed` + `apply-result` -> `applied` with an in-memory receipt and `appliedAt`.
- `MockPipelineService` checks the action-specific `ScenarioRuntime` operation, waits its deterministic delay, validates the current revision/action/scope, mutates detached copies, validates the resulting summary/detail/lifecycle projection, then commits all three maps together. Returned values are detached.
- `TauriPipelineService.queryLifecycle()` and `mutateLifecycle()` throw `AppError('UNSUPPORTED_OPERATION', ...)` before invoking any Tauri command. A03 adds no IPC DTO, Rust command, database field, or placeholder invoke.
- `PipelineController` has independent lifecycle-read and lifecycle-mutation epochs. Workspace or selected-Pipeline replacement invalidates both. A late success or failure returns `null` and cannot alter the current UI scope.
- `AppShell` stores lifecycle read state separately from mutation pending/error/retry state. A current mutation result replaces the matching list summary, selected detail, and lifecycle in one React update. A current failure retains the prior projection and the exact failed input for explicit retry.
- Apply calls the injected confirmation port before `mutateLifecycle`. Cancellation issues no service call. While confirmation or mutation is pending, repeated lifecycle actions are disabled.
- `PipelinePanel` owns only rejection-form presentation state. It uses typed phase/action/capability presentation helpers and exposes loading, unavailable, no-action, pending, mutation-error/retry, rejected, apply-ready, and applied states.
- Mock Apply changes only Pipeline service session memory. File tree/document services, `MockWorkspaceFileStore`, SCM snapshots, Git diffs/review memory, host files, and real worktrees remain unchanged.
- Lifecycle transitions never read, mutate, reorder, or restore A06 Stage workflow settings; changing A06 configuration cannot rewrite an existing Pipeline run.
- A07 execution policy never queries or mutates Pipeline lifecycle/history and never calls Mock Apply. `applyPolicy='auto'` is configuration only and cannot change a Pipeline summary, detail, lifecycle, ledger entry, Files, Git, or a worktree.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Empty workspace or Pipeline ID | `AppError('VALIDATION_ERROR', ...)`; no canonical mutation |
| Non-positive/non-integer expected revision | `VALIDATION_ERROR`; no canonical mutation |
| Empty, untrimmed, or over-500-character rejection reason | `VALIDATION_ERROR`; no canonical mutation |
| Rejection reason supplied for a non-reject action | `VALIDATION_ERROR`; no canonical mutation |
| Action absent from the current phase's typed action list | `VALIDATION_ERROR`; no canonical mutation |
| Expected revision differs from canonical revision | `VALIDATION_ERROR`; no canonical mutation |
| Workspace/Pipeline identity differs at any boundary | `VALIDATION_ERROR` before React receives the result |
| Returned revision does not advance exactly once | Controller rejects the mutation result |
| Summary, detail, entries, or lifecycle disagree | Controller rejects the atomic result |
| Tauri lifecycle query or mutation | `UNSUPPORTED_OPERATION`; zero invokes |
| Lifecycle read/mutation becomes stale after selection/workspace replacement | Controller returns `null`; current loading/error/data stays owned by the newer scope |
| Apply confirmation returns `false` | No `mutateLifecycle` call and no error state |
| Current mutation fails | Prior detail/lifecycle remain visible; exact input is retained for explicit retry |

## 5. Good / Base / Bad Cases

- Good: a reviewing Mock Pipeline is rejected with a trimmed reason, retried on the fixture correction Stage, returned to review, completed, confirmed, and applied; summary/detail/lifecycle advance together after every action.
- Good: a mutation finishes canonically after the user switches workspaces; the old completion returns stale and cannot enter the new UI, while returning to the old scope reloads the canonical result.
- Base: an idle lifecycle has no actions; an applied lifecycle shows a no-write receipt; a Tauri ledger detail shows explicit unavailable copy and no enabled controls.
- Base: closing or collapsing the right sidebar preserves the selected detached lifecycle; changing selection or workspace clears obsolete mutation/error/retry state.
- Bad: JSX infers actions from `pipelineStatus`, hardcodes Stage order, or invents provider/model/worktree behavior.
- Bad: Apply updates the Pipeline card but not its selected detail/lifecycle, or touches Files/Git state.
- Bad: an older lifecycle response, error, confirmation, or mutation clears pending/error state for the current Pipeline.

## 6. Tests Required

- Domain/presentation: phase/action catalogs, clone detachment, scope/revision/rejection validation, action labels, and simulated/unavailable copy.
- Fixtures/Mock service: aligned identity and Stage order, new-Pipeline initialization, the complete reject/retry/review-complete/apply chain, optimistic revision, action-specific runtime keys/errors/delays, reset, workspace isolation, instance isolation, and detached atomic results.
- Tauri service: both lifecycle methods return `UNSUPPORTED_OPERATION` and issue zero new or existing invokes.
- Controller: wrong active scope, invalid returned snapshots/results, independent read/mutation epochs, rapid selection, workspace replacement, and late success/failure suppression.
- Component: simulated/unavailable copy, loading/error retry, complete/reject/cancel/retry/apply controls, rejection validation, pending locks, mutation retry, applied receipt, accessible status names, and bounded long text.
- AppShell: visible full chain, atomic card/detail/lifecycle projection, confirmation cancel/accept, failed mutation retry, sidebar persistence, selection/workspace races, and parallel Pipeline isolation.
- Composition regression: capture file tree, a document, SCM snapshot, review state, diff, and A07 Policy/Message/Todo state before Apply; assert deep equality afterward while the Pipeline reaches `applied`. A07 mutations must likewise leave Pipeline lifecycle/history unchanged.
- Gates: focused lifecycle/AppShell tests, `pnpm check:hardcoding`, full Vitest, production build, `git diff --check`, task validation, both target viewport checks, and Mock-backed Tauri debug build.

## 7. Wrong vs Correct

Wrong: infer legality in React and perform unrelated side effects after Apply.

```typescript
if (pipeline.pipelineStatus === 'running') {
  await pipelineService.mutateLifecycle({ action: 'apply-result' } as any);
  await fileTreeService.refresh({ workspacePath });
  await scmService.load({ workspacePath, branchName: null });
}
```

Correct: use the validated lifecycle revision/action set and consume the atomic result only after confirmation.

```typescript
if (lifecycle.availableActions.includes('apply-result')) {
  const confirmed = await platform.confirm.confirm(
    'Record the Mock Apply receipt without writing Files, Git, or a worktree?',
  );
  if (!confirmed) return;

  const result = await pipelineController.mutateLifecycle(
    pipelineLifecycleMutationInput(
      lifecycle.workspacePath,
      lifecycle.pipelineId,
      lifecycle.revision,
      'apply-result',
    ),
  );
  if (result) applyPipelineLifecycleMutationResult(result);
}
```
