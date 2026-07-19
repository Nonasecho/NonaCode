# Pipeline Ledger Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code reads Pipeline Ledger state, creates a ledger pipeline, or adds a pipeline-facing controller/UI. The ledger records workflow state; it does not prove that an Agent or model is executing. A06 editable Stage workflow configuration is a separate domain and never reads or rewrites ledger state.

## 2. Signatures

Frontend service:

```typescript
interface PipelineService {
  readonly capabilities: PipelineCapabilities;
  queryActive(cwd: string): Promise<PipelineSummary[]>;
  queryDetail(pipelineId: string): Promise<PipelineDetail>;
  queryLifecycle(input: PipelineLifecycleScopeInput): Promise<PipelineLifecycleSnapshot>;
  mutateLifecycle(input: PipelineLifecycleMutationInput): Promise<PipelineLifecycleMutationResult>;
  create(input: CreatePipelineInput): Promise<PipelineSummary>;
}
```

Registered Tauri commands used by the frontend:

```text
query_active_pipelines({ cwd }) -> PipelineSummaryIpcDto[]
query_pipeline_detail({ pipelineId }) -> PipelineDetailIpcDto
create_pipeline({ expectedWorkspacePath, taskSummary, stagesSnapshotJson }) -> string
start_pipeline({ pipelineId }) -> void
append_stage_entry({ pipelineId, stageId, subagentRunId, providerId, model }) -> number
```

There are no registered Tauri lifecycle commands. The A03 query/mutation methods are simulated by Mock and explicitly unsupported by the Tauri ledger adapter.

## 3. Contracts

- JavaScript command arguments use camelCase because Tauri maps them to Rust snake_case parameters.
- Rust ledger responses use snake_case and remain private to `src/adapters/tauri/ipc/pipeline.ts`.
- Domain models use camelCase and stable `PipelineStatus` / `PipelineStageOutcome` unions.
- `create()` runs `create_pipeline -> start_pipeline -> append_stage_entry(intake) -> query_active_pipelines` and returns the mapped summary matching the created ID.
- `expectedWorkspacePath` is always the currently active workspace path. The Rust command validates it while holding the workspace operation lock.
- `PipelineController` invalidates an outstanding active-list response when its request epoch or workspace path is no longer current. This applies to both fulfilled and rejected service promises, so a late failure cannot clear the state or loading indicator for a newer refresh.
- A02 adds adapter-owned capability metadata plus a separate detail request epoch. See `pipeline-list-detail-contract.md` for selected-detail validation and UI behavior; A01 command names and mapper ownership remain unchanged.
- A03 adds a separate lifecycle snapshot and atomic summary/detail/lifecycle mutation result without changing the Rust ledger schema or command sequence. See `pipeline-lifecycle-contract.md`; Mock Apply is session-memory only.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Missing/invalid response field | `AppError` with `IPC_ERROR` from the mapper |
| Unknown pipeline status or stage outcome | `AppError` with `IPC_ERROR` |
| UI create path differs from active controller path | `AppError` with `VALIDATION_ERROR`; no command invoked |
| Active workspace changes during create | Rust rejects `create_pipeline`, or controller rejects the late result |
| Any create/start/append command fails | `AppError` with `IPC_ERROR`; later workflow commands are not invoked |
| Created ID is absent from refreshed active list | `AppError` with `IPC_ERROR`; no fabricated summary |
| Tauri lifecycle query/mutation | `AppError` with `UNSUPPORTED_OPERATION`; no invoke |

## 5. Good / Base / Bad Cases

- Good: active workspace is stable; all three write commands succeed; refreshed list contains the created ID.
- Base: active-list and detail queries return empty/nullable values that pass explicit mapper validation.
- Bad: workspace changes while a query is pending; the controller returns a stale result and React keeps current state.
- Bad: a second refresh starts for the same workspace and the first request rejects late; the controller returns `null` for that failure and React leaves the newer request's loading/error state untouched.
- Bad: transport returns an unknown enum, missing field, or wrong primitive; the mapper rejects it.

## 6. Tests Required

- Mapper: valid summary/detail, nullable fields, invalid primitives, invalid enums, and non-array list responses.
- Tauri service: exact command names/arguments/order, each create-step failure, detail mapping, and proof that `request_new_pipeline` is never invoked.
- Controller: mismatched create path, late query after workspace switch, late rejection after a same-workspace refresh, current query, and delegated create.
- Lifecycle: Mock/Tauri capability semantics, zero-invoke unsupported Tauri calls, atomic Mock projection, and no-write Apply isolation per `pipeline-lifecycle-contract.md`.
- Integration: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, Rust ledger tests, and a Tauri debug executable build.

## 7. Wrong vs Correct

Wrong: calling an unregistered convenience command or exposing wire data to React.

```typescript
const pipeline = await invoke<PipelineSummaryIpcDto>('request_new_pipeline', args);
setPipeline(pipeline);
```

Correct: use the typed service and let its adapter own command sequencing and mapping.

```typescript
const pipeline = await pipelineController.create({ cwd: activePath, taskSummary });
setPipelines((current) => [...current, pipeline]);
```
