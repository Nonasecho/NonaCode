# Backend Compatibility Decisions

## Status

Accepted for roadmap Task 0.2.1 on 2026-07-26. These decisions preserve the current production IPC while setting one default for new work.

## Current Command Inventory

Do not rename or remove these commands in an unrelated task:

- Health: `health_check`.
- Workspace: `list_workspace_projects`, `add_workspace_project`, `set_active_workspace_project`, `remove_workspace_project`, `refresh_workspace_projects`.
- Pipeline/Ledger: `create_pipeline`, `start_pipeline`, `append_stage_entry`, `finish_stage_entry`, `finish_pipeline`, `increment_retry`, `query_active_pipelines`, `query_pipeline_detail`.

## Decision 1: New Responses Are CamelCase

New Rust response DTOs use explicit camelCase serialization. This is the default for new commands, not a mandate to rewrite existing payloads.

Reasoning:

- Domain and UI types are camelCase.
- Explicit serialization avoids accidental wire changes when Rust field names are refactored.
- A mapper remains mandatory, so camelCase does not remove runtime validation.

## Decision 2: Existing Casing Is Frozen

| Service | Existing response casing | Decision |
|---|---|---|
| Health | snake_case | Keep; existing health mapper is the compatibility boundary |
| Workspace | camelCase | Keep; Rust DTO already has explicit `rename_all` |
| Pipeline/Ledger | snake_case | Keep until a dedicated, staged compatibility task |

No bulk migration is justified by Task 0.2.1. A future casing migration requires dual-read mapper tests, packaged smoke evidence, a removal condition, and a separate rollout.

## Decision 3: Command Names Stay Stable

TypeScript services and transport tests already depend on the registered command names. New commands use snake_case and a collision-resistant service prefix. Existing names remain unchanged unless a dedicated compatibility plan supports both names during transition.

## Decision 4: Mappers Are Always Required

Even when a new wire DTO is camelCase and structurally resembles a domain type:

- `invoke` output is treated as untrusted and reaches a mapper whose input is `unknown`. Existing services may retain their compile-time `invoke<IpcDto>` generic; new services should bind the returned value as `unknown` explicitly.
- A mapper validates and creates detached domain data.
- UI and domain code never import IPC DTO types.

This protects the application from Rust/frontend version skew and malformed nested payloads.

## Decision 5: String Errors Are Legacy

Task 0.2.1 recorded `Result<T, String>` as the original behavior. Task 0.3.1 migrated the registered custom commands to a shared serializable `CommandResult<T>` envelope.

- New commands use typed store/service errors plus centralized `CommandError` conversion, never scattered stringification.
- Stable structured codes include validation, not found, conflict, permission, I/O, and unknown/internal fallback.
- Error message/context must not include secrets, raw paths, identifiers, SQL, private payloads, or the source error chain.
- TypeScript validates codes and normalizes failures through `AppError.fromUnknown(..., 'IPC_ERROR')`.
- Legacy string rejections remain accepted so a newer frontend can communicate with an older backend build during rollout/rollback.

## Decision 6: Registered Commands Do Not Equal Contract Parity

Pipeline has ledger mutation commands but its `PipelineService` lifecycle operations remain unsupported and execution capability unavailable. Keep those capability values and unsupported methods until Task 6.4.1 supplies the missing contract behavior and tests.

Task 6.4.1 (2026-08-15) completed the lifecycle contract: `queryLifecycle`/`mutateLifecycle` are real IPC commands backed by the persisted `pipeline_lifecycle` table, `lifecycleMutations` is advertised as `simulated`, and only `execution` remains `unavailable` (no pipeline execution engine). The ledger commands in the inventory below stay stable; the low-level `start_pipeline` semantics (created→dispatched, idempotent for dispatched/running, terminal rejection) are unchanged.

For the compatible low-level handler, `start_pipeline` transitions `created` to `dispatched`, is idempotent for `dispatched` and `running`, and rejects terminal pipelines. The complete terminal-state lifecycle model remains owned by Task 6.4.1.

The same rule applies to future services: parity requires contract method coverage, registration, mapper/transport boundary, composition routing, and tests.

## Decision 7: Mock Fallback Is Preserved

- New Tauri implementations get an independent feature route.
- Browser/test environments remain Mock-backed.
- A service does not become Tauri-default until its vertical-slice gate passes.
- Mock deletion is reserved for an explicit final parity decision, not individual backend tasks.

## Amendment Rule

Change one of these decisions only in a dedicated task that includes:

- The compatibility problem and affected commands/versions.
- Adapter strategy for old and new payloads.
- Mapper, transport, composition, and packaged Tauri smoke tests.
- Rollout, removal condition, and rollback/recovery evidence.
