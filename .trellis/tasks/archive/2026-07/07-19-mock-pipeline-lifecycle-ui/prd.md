# Mock Pipeline Lifecycle Controls

## Goal

Add deterministic, workspace-scoped Mock Pipeline lifecycle controls on top of the A01/A02 typed ledger and master-detail surface so users can complete a Stage, review or reject its result, retry rejected work, complete the Pipeline, and record a Mock apply result without implying that a real Agent, worktree, filesystem, or Tauri executor ran.

## Background

- A01 owns the typed `PipelineService`, Tauri ledger mapping, create workflow, active-workspace validation, and list request epoch.
- A02 owns adapter capability metadata, fixture-backed parallel Pipelines, detached list/detail reads, independent detail races, and the read-only Stage timeline.
- The approved roadmap assigns review, reject, retry, completion, and apply controls to A03. Provider/model settings belong to A04, Agent/delegation to A05, Stage workflow editing to A06, and worktree/apply policy plus message bus/Todo to A07.
- Existing Rust commands persist ledger records only. No real execution, review mutation, retry, completion, or apply command is approved for this roadmap.

## Requirements

- Extend the Pipeline domain with explicit lifecycle phases, actions, scoped query/mutation inputs, optimistic revision, rejection/apply metadata, mutation results, cloning, validation, and presentation catalogs. React must not infer allowed actions from ad-hoc status comparisons.
- Keep one replaceable `PipelineService` boundary. Mock advertises simulated lifecycle mutations; Tauri advertises unavailable lifecycle mutations and rejects lifecycle methods with `UNSUPPORTED_OPERATION` before invoking any command.
- Add deterministic lifecycle fixtures aligned with every seeded Pipeline. Fixtures own Stage order and Mock transition data; A03 must not introduce editable Stage workflows, provider/model catalogs, worktree policy, or component-local business arrays.
- Support this state chain with explicit legal transitions:
  - executing/retrying Stage + `complete-stage` advances to the next fixture Stage;
  - reviewing + `reject-review` records a required trimmed rejection reason and enters rejected;
  - rejected + `retry-stage` appends a running retry for the fixture-defined correction Stage and increments retry count;
  - reviewing + `complete-stage` completes the Pipeline and exposes apply;
  - completed + `apply-result` records a session-memory Mock apply receipt and enters applied.
- Invalid action/phase pairs, empty or oversized rejection reasons, wrong workspace/Pipeline identity, and stale optimistic revisions must fail before canonical state changes.
- `MockPipelineService` must mutate staged detached copies atomically, update summary/detail/lifecycle together, use `ScenarioRuntime` clock/ID/delay/error/event facilities, return detached results, preserve workspace and instance isolation, and reset to canonical fixtures.
- Newly created A01 Pipelines must receive a compatible executing lifecycle starting at intake. Existing A02 list/detail behavior must remain readable while lifecycle changes update status, Stage entries, retry counts, finish time, and summary projection.
- `PipelineController` must own lifecycle-read and lifecycle-mutation epochs independent from list/detail epochs. Workspace or selected-Pipeline changes invalidate lifecycle operations; late success/failure returns `null` and cannot overwrite the current selection, loading, error, or mutation state.
- The controller must validate returned lifecycle scope/revision/action set and the atomic summary/detail/lifecycle result before React receives it.
- AppShell must load lifecycle state for the selected Mock Pipeline, atomically apply current mutation results to list/detail/lifecycle projections, retain the last failed mutation for explicit retry, and clear obsolete lifecycle state on workspace/selection changes.
- Repeated lifecycle actions are disabled while one is pending. Selection, workspace, or sidebar changes may make a completion stale in the UI, but cannot leak it into another Pipeline scope.
- Review rejection uses an accessible inline form with submit/cancel and visible validation. The action surface distinguishes lifecycle loading, unavailable, idle/no-action, pending, error/retry, rejected, completed/apply-ready, and applied states.
- Apply requires the existing injected confirmation port. Cancellation must not call the service. Successful Mock apply records only a typed in-memory receipt; it must not mutate `MockWorkspaceFileStore`, Files drafts, Git status, real worktrees, or host files.
- The Tauri ledger surface must show explicit read-only/unavailable lifecycle copy and no enabled mutation controls. No Rust command, IPC DTO, database schema, package dependency, or placeholder invoke may be added.
- Preserve the 420 px right-sidebar ownership. At 1440x900 and 1024x768, lifecycle controls, rejection reason, long timeline content, pending/error states, and apply receipt must wrap or scroll locally with zero root horizontal overflow and no Chat composer/queue/tool overlap.
- Add an English seven-section executable Pipeline lifecycle contract and synchronize the Pipeline ledger/list-detail, frontend component, state, type-safety, and directory guidance.

## Acceptance Criteria

- [x] Domain/fixture tests cover lifecycle enums/catalogs, clone/validation, aligned fixture identity, legal action sets, Stage order, rejection bounds, optimistic revision, new-Pipeline initialization, and complete/reject/retry/complete/apply projections.
- [x] Mock service tests cover the full deterministic chain, atomic summary/detail/lifecycle updates, retry counts, finish/apply metadata, invalid actions/revisions, operation keys/delays/errors, detachment, reset, workspace isolation, and instance isolation.
- [x] Tauri service tests prove lifecycle capability is unavailable, lifecycle calls return `UNSUPPORTED_OPERATION`, and no new or existing `invoke` call is issued for those calls.
- [x] Controller tests cover active-scope rejection, invalid returned lifecycle/result data, independent lifecycle read/mutation epochs, rapid selection replacement, workspace switches, and stale success/failure suppression.
- [x] Component tests cover simulated and unavailable capability copy, complete/reject/cancel/retry/apply controls, rejection validation, pending locks, mutation error/retry, applied receipt, accessible names/status announcements, and local overflow classes.
- [x] AppShell tests cover the visible full lifecycle chain, atomic list/detail refresh, confirmation cancel/accept, failed mutation retry, selection/workspace stale isolation, sidebar close/reopen persistence, and parallel Pipeline isolation.
- [x] Mock apply leaves Files/document/Git canonical state unchanged and does not add any real worktree, filesystem, SCM, or execution mutation.
- [x] 1440x900 and 1024x768 browser checks cover review, rejected/retry, completed/apply-ready, mutation error/retry, and applied states with zero root/body horizontal overflow.
- [x] The executable lifecycle contract and related frontend specs are synchronized without weakening A01/A02 or claiming A04-A07 capabilities.
- [x] Focused Pipeline/AppShell tests, `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug build, and post-merge master regression all pass.

## Out of Scope

- Real Agent/model execution, streaming worker events, Rust lifecycle commands, database/schema changes, or durable lifecycle persistence.
- Provider/model/credential settings (A04), Agent/subagent templates or delegation (A05), editable Stage workflows/model binding (A06), or worktree/apply policy/message bus/Todo (A07).
- Real file changes, patch application, Git stage/commit, worktree creation, merge/rebase, conflict resolution, or rollback of workspace content.
- Pipeline cancel/delete, arbitrary Stage skipping/reordering, custom transition editors, bulk lifecycle actions, background jobs, Terminal, or Remote WebUI parity.
