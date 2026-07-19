# Mock Pipeline List, Detail, and Stage Timeline

## Goal

Turn the existing Pipeline Ledger sidebar into a deterministic, readable master-detail surface where users can compare multiple workspace-scoped Pipelines, select one, and inspect its ordered Stage history without implying that the Tauri ledger is a real Agent executor.

## Background

- A01 already owns the stable `PipelineService` boundary, Tauri snake_case mapping, active-workspace validation, create workflow, and stale active-list protection.
- The current right sidebar renders summary cards only. `queryDetail()` and typed `PipelineDetail` / `PipelineLedgerEntry` contracts exist but are not composed into React state or UI.
- `MockPipelineService` starts empty and synthesizes an empty detail from a summary, so the approved multi-Pipeline and Stage-timeline surface cannot yet be demonstrated deterministically.
- The superseded broad Pipeline task was split into A02 for read-only list/detail/timeline and A03 for review, reject, retry, completion, and apply controls.
- The Tauri adapter exposes ledger records only. A database `running` value must not be presented as proof of model, provider, subagent, or worktree execution.

## Requirements

- Keep React dependent only on camelCase Pipeline domain models, `PipelineService`, and a feature controller. Components must not import Tauri APIs, IPC DTOs, database JSON, or Mock fixtures.
- Add a typed Pipeline capability descriptor so the same UI can distinguish deterministic Mock simulation from Tauri ledger-only data. Capability copy must state what is available without silently degrading or fabricating execution semantics.
- Extend the Pipeline controller with detail-request coordination independent from active-list refresh. A detail result or failure may update UI only when the active workspace, selected Pipeline ID, and detail request epoch still match.
- Validate that a returned detail belongs to the requested Pipeline, that every entry belongs to the detail Pipeline, and that entry identity/order is stable before exposing it to React. Invalid domain output must become a testable application error.
- Provide fixture-owned initial Pipeline stores keyed by workspace path. The default Mock workspace must contain at least two simultaneous Pipelines with distinct statuses and Stage histories so selection isolation and parallel display are observable.
- Mock detail fixtures must cover ordered intake/design/coding/review entries, running and terminal Stage outcomes, nullable provider/model/subagent fields, summaries, retry counts, timestamps, and long content. All IDs, times, delays, errors, labels, and business entities stay outside JSX and use the shared `ScenarioRuntime` where runtime values are needed.
- `MockPipelineService` must return detached summaries/details, support deterministic list/detail delay and injected errors, keep newly created Pipelines compatible with A01, and expose a reset that restores canonical fixtures without sharing mutation across instances.
- Preserve active-workspace scoping. Switching workspace clears the visible selection/detail; late list or detail success/failure from the previous workspace must not replace the new workspace state or loading/error indicators.
- Render Pipeline summaries as accessible selection controls with selected state, status, current Stage, entry count, and created time. List loading, empty, error, refresh, and create behavior must remain available.
- Render an accessible detail surface inside the existing right sidebar with task summary, capability/source notice, Pipeline status, cwd, created/finished time, and an ordered Stage timeline.
- Each timeline item must show typed Stage/outcome presentation plus available provider, model, retry count, duration/timestamps, and summary. Missing ledger fields must render as unavailable/not recorded rather than invented values.
- Closing and reopening the detail surface, collapsing and expanding the right sidebar, and refreshing the list must preserve the selected Pipeline while it still exists. If refresh removes it, selection and detail must clear deterministically.
- The 420 px expanded sidebar and 64 px rail remain the owning layout. At 1440x900 and 1024x768, long paths/summaries must wrap or scroll locally with zero root horizontal overflow and no overlap with Chat bottom surfaces.
- A02 is read-only apart from the existing A01 refresh/create workflow. It must not add review, reject, retry, complete, cancel, apply, worktree policy, Stage workflow editing, provider/model settings, or real execution controls.
- Update the English frontend Pipeline contracts and state/component indexes with the capability, selection, detail-race, Mock fixture, and timeline rules learned by this task.

## Acceptance Criteria

- [x] Domain/service tests cover capability metadata, seeded parallel Pipelines, detached list/detail snapshots, nullable fields, long summaries, create compatibility, injected list/detail errors, and reset isolation.
- [x] Controller tests cover current detail success, returned-ID/entry mismatch rejection, rapid selection replacement, late success, late rejection, workspace switch, and independent list/detail epochs.
- [x] Component tests cover accessible selection, selected state, detail open/close/reopen, ordered timeline content, unavailable Tauri ledger fields, loading/error/retry, empty state, and long-content bounds.
- [x] AppShell tests prove workspace scoping, selection persistence through sidebar collapse/expand and list refresh, selection clearing when absent, and stale detail isolation across workspace changes.
- [x] Default Mock mode visibly renders at least two simultaneous Pipelines with distinct Stage histories; selecting one never leaks another Pipeline's detail.
- [x] Tauri mode continues to use only A01 ledger commands and renders ledger-only capability/missing-field language without adding Rust commands or claiming real Agent execution.
- [x] Existing Pipeline create/refresh behavior and C01-C07 Chat/workspace interactions remain green.
- [x] 1440x900 and 1024x768 visual checks show usable list/detail/timeline surfaces, wrapped long content, zero root horizontal overflow, and no Chat composer/queue/tool overlap.
- [x] A dedicated English Pipeline list/detail executable contract is added and relevant existing frontend specs are synchronized.
- [ ] `pnpm check:hardcoding`, focused Pipeline tests, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri desktop smoke, and post-merge master regression all pass.

## Out of Scope

- Review approval/rejection, Stage retry, completion/cancel, apply, worktree policy, message bus, Todo, or lifecycle mutation controls (A03/A07).
- Provider/model credentials or catalog management, Agent/subagent templates, delegation, or Stage workflow editing/binding (A04-A06).
- Real model execution, event streaming, background workers, new Rust commands, database/schema changes, or persistence beyond the existing Tauri ledger.
- File tree/editor/Git review surfaces, terminal/background jobs, Remote WebUI parity, or Gateway synchronization.
