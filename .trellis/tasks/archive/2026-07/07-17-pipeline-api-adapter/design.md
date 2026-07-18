# Design: Pipeline Ledger API Adapter

## Scope and Boundaries

A01 exposes the existing Pipeline Ledger as a typed frontend capability. It does not create an Agent executor or imply that a database `running` status represents model execution.

The dependency direction is:

```text
React UI -> PipelineController -> PipelineService
                              -> MockPipelineService
                              -> TauriPipelineService -> IPC DTOs -> Rust ledger commands
```

- `src/domain/pipeline.ts` owns camelCase domain models and stable status enums.
- `src/contracts/PipelineService.ts` owns active-list, detail, and create operations.
- `src/adapters/tauri/ipc/pipeline.ts` owns command argument and snake_case response DTOs.
- `src/adapters/tauri/mappers/pipelineMapper.ts` validates unknown transport values and creates fresh domain objects.
- `src/services/TauriPipelineService.ts` is the only frontend module that invokes ledger commands.
- `src/features/pipeline/PipelineController.ts` owns active-workspace consistency and stale-query rejection.

## Create Workflow

`PipelineService.create()` is one frontend operation backed by the registered Rust commands:

1. `create_pipeline` with the expected active workspace path and task summary;
2. `start_pipeline` with the returned pipeline ID;
3. `append_stage_entry` for the `intake` stage;
4. `query_active_pipelines` to return the newly created mapped summary.

The adapter must not call the unregistered `request_new_pipeline` command. Any failed step is normalized to `AppError` with code `IPC_ERROR` and the remaining steps are not called.

The Rust `create_pipeline` command validates `expected_workspace_path` against the active workspace while holding the workspace operation lock. The controller also rejects a create request whose path is no longer the active UI path.

## Query and Race Handling

The controller tracks the active workspace and a monotonically increasing refresh epoch. A workspace change invalidates outstanding queries. A response is applicable only when both its epoch and workspace path still match; otherwise it is returned as stale and must not replace UI state.

Pipeline detail is mapped through the same transport boundary but is not rendered by A01. A02 owns the detail UI.

## Error Contract

- Invalid wire shapes and enum values throw `AppError('IPC_ERROR', ...)` from mappers.
- Tauri command failures remain `IPC_ERROR` with the original displayable message.
- Active-workspace mismatches detected before a request throw `AppError('VALIDATION_ERROR', ...)`.
- A create workflow that cannot find its new pipeline in the refreshed active list throws `IPC_ERROR` instead of fabricating a summary.

## Compatibility

- Existing active-list rendering and composer entry points remain unchanged.
- Mock and Tauri implementations remain assignable to `PipelineService`.
- No Rust commands or database schema are changed.
- The UI continues to present ledger state, not real Agent execution progress.

## Verification

- Mapper tests cover summaries, details, nullable fields, invalid primitives, and invalid enums.
- Tauri service tests cover command order, each create-step failure, detail mapping, and the absence of `request_new_pipeline`.
- Controller tests cover active-path validation and late response rejection.
- Full gates: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, plus a Tauri ledger smoke when the desktop runtime is available.
