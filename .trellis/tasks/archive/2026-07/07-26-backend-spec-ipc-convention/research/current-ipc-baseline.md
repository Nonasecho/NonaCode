# Current IPC And Backend Baseline

## Registered Surface

- `src-tauri/src/lib.rs:15-22`: `AppState` owns DB/stores and workspace guard.
- `src-tauri/src/lib.rs:47-62`: 14 registered commands covering Health, Pipeline/Ledger and Workspace.
- `src/app/createAppServices.ts:157-167`: only Health, Workspace and Pipeline currently route by feature.

## Health

- Rust response is snake_case and command returns `Result<HealthStatus, String>`: `src-tauri/src/commands/mod.rs:9-29`.
- TS DTO/mapper decodes snake_case: `src/adapters/tauri/ipc/health.ts:1-26`, `src/adapters/tauri/mappers/healthMapper.ts:8-36`.
- Tauri service normalizes failures to `IPC_ERROR`: `src/services/TauriHealthService.ts:8-15`.

## Workspace

- Five thin commands use a shared guard: `src-tauri/src/commands/workspace.rs:7-66`.
- Rust DTO explicitly serializes camelCase: `src-tauri/src/services/workspace/store.rs:21-37`.
- TS DTO/mapper remains an explicit validation boundary: `src/adapters/tauri/ipc/workspace.ts:1-17`, `src/adapters/tauri/mappers/workspaceMapper.ts:15-47`.

## Pipeline

- Eight ledger commands are registered: `src-tauri/src/lib.rs:49-56`.
- Rust records serialize snake_case: `src-tauri/src/services/ledger/store.rs:29-75`.
- Store owns transactions, validation, state transitions and row mapping: `src-tauri/src/services/ledger/store.rs:88-530`.
- Tauri service remains partial; lifecycle methods are unsupported: `src/services/TauriPipelineService.ts:28-34`, `src/services/TauriPipelineService.ts:56-62`.

## Existing Frontend Boundary

- Tauri imports/invoke are restricted to `Tauri*.ts` and `adapters/tauri`: `.trellis/spec/frontend/quality-guidelines.md:32-38`.
- IPC mappers accept unknown payloads and throw stable `IPC_ERROR`: `src/adapters/tauri/mappers/validation.ts:5-72`.
- Mapper and transport tests live in `src/adapters/tauri/mappers/*.test.ts` and `src/services/TauriServices.test.ts`.

## Trellis Discovery

- `.trellis/scripts/common/packages_context.py:30-41` discovers immediate `.trellis/spec/*` directories except `guides`.
- A new `.trellis/spec/backend/` layer will therefore appear without changing package configuration.
