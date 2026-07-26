# Backend Roadmap Audit Evidence

## Baseline

- Audit date: 2026-07-26
- Branch: `master`
- Commit: `b8f4143`
- Worktree was clean before planning.
- Verification from the audit: `cargo test` 22/22 passed; Vitest 193 files and 1215/1215 tests passed; `pnpm build` passed with existing large-chunk warnings.

## Inventory Facts

- `src/app/createAppServices.ts:99-140` defines 40 application service slots.
- `src/contracts/*.ts` contains 40 files: 39 `*Service` interfaces plus `PlatformPort`.
- `src/services/Mock*.ts` contains 35 production service files; multi-contract classes cover all 40 slots.
- `src/services/Tauri*.ts` contains four production adapters, but only Health, Workspace and Pipeline use custom Rust commands.
- `src/app/createAppServices.ts:157-168,266-268` selects Tauri only for Health, Workspace, Pipeline and Platform. Lines 169-264 instantiate Mock implementations unconditionally for the other 36 slots.

## Current Backend Maturity

- Health: complete current contract; `TauriHealthService` invokes `health_check`.
- Workspace: complete current contract; five frontend methods map to five registered commands.
- Pipeline: partial; create/ledger queries work, while `queryLifecycle` and `mutateLifecycle` throw unsupported and execution capability is unavailable (`src/services/TauriPipelineService.ts:28-34,56-62`).
- PlatformPort: complete platform adapter using `@tauri-apps/plugin-dialog` and `window.confirm`; no custom Rust command (`src/services/TauriPlatformPort.ts:1-23`).
- Rust registers 14 commands: one health, eight ledger and five workspace (`src-tauri/src/lib.rs:47-62`).
- Rust `MemoryStore` currently owns paths and limits only; it has no browse/mutation/organizer commands (`src-tauri/src/services/memory/store.rs:17-57`).

## Database Facts

- `src-tauri/src/db/connection.rs:14-25` defines three SQLite files and one Mutex-wrapped connection per database.
- `chat-history.sqlite3` has migration version 12 and includes conversations, segments, sharing, FTS, subagents, pipeline ledger and workspace cwd keys.
- `config.sqlite3` has migration version 1 and currently contains workspace catalog/state.
- `memory/memory-index.sqlite3` has migration version 3 and contains memory metadata plus FTS indexes.
- All migrations are `M::up`; startup runs `to_latest` directly (`src-tauri/src/db/migrations/mod.rs:3-31`, `src-tauri/src/db/connection.rs:46-54`).
- Connection setup enables foreign keys, WAL and synchronous NORMAL (`src-tauri/src/db/connection.rs:160-165`).

## Dependency Evidence

- Chat message source is shared by HistorySearch, Transcript, Composer, Streaming and Context (`src/app/createAppServices.ts:147,171-185`).
- Provider model state is shared by ProviderSettings, Composer, Streaming, Queue, Agent, StageWorkflow and MemoryOrganizer (`src/app/createAppServices.ts:150,173-205,240-244`).
- Skill state is shared by StageWorkflow, SkillLibrary and ClawHub (`src/app/createAppServices.ts:151,199-205,226-231`).
- Memory state is shared by Browser, Mutation and Organizer; Organizer also depends on Provider (`src/app/createAppServices.ts:152,232-244`).
- File state is shared by FileTree, WorkspaceDocument and the Git repository projection (`src/app/createAppServices.ts:148-149,186-192`).
- CronRun shares CronTask state and calls ConversationCatalog plus ChatComposer for handoff (`src/app/createAppServices.ts:153,245-251`).
- ExecutionPolicy, MessageBus and Todo share one coordination service that depends on Agent and StageWorkflow (`src/app/createAppServices.ts:206-211,291-293`).
- Terminal and BackgroundJobs share one service/store (`src/app/createAppServices.ts:212-215,294-295`).
- McpServer reads installed sources from the McpHub store (`src/app/createAppServices.ts:220-225`).

## Coverage and Scope Errors in v1.0

- `ClawHubService` and `MemoryOrganizerService` have application slots but no v1.0 task.
- `CapabilityService` is unclassified; its domain catalog includes UI `LucideIcon` values, so it should not be migrated wholesale without a split.
- `AgentSettingsService` is not a contract. The real contracts are AgentCatalog and Delegation, currently implemented by one Mock class.
- ConversationCatalog v1.0 omits `select`.
- GitReview contract covers local diff/review/viewed state, not Pull Request integration.
- McpHub contract covers browse/install, not tool-call dispatch.
- Hook contract covers load/enable/reset, not hook runtime registration/execution.
- StageWorkflow contract covers configuration load/mutate/restore, not workflow execution.
- WorkspaceDocument contract covers load/save, not indexing/search.
- MessageBus contract covers load/send, not subscription.
- AppUpdate contract covers load/check/download, not install.
- ChatComposer covers configuration/send, not draft persistence.

## Required Cross-Cutting Gates

- IPC: choose one wire casing convention; current Workspace uses camelCase while Health/Pipeline DTOs are snake_case and mapped.
- Errors: replace ad hoc `Result<T, String>` expansion with a structured, sanitized command error contract.
- Security: ExecutionPolicy, path safety and minimal capabilities must precede FileTree, Terminal, MCP, Hook and Tunnel. Current CSP is null and capability grants only core/dialog.
- Secrets: Provider credentials carry a plaintext `secret`; secure storage and log redaction are prerequisites, not later debt.
- Lifecycle: streaming/process/job services need shared cancellation, shutdown cleanup, backpressure and crash recovery policy.
- Migration: additive-first, old-version upgrade fixtures, pre-release backup and documented restore path.
- Rollout: per-feature Tauri selection, Mock parity and fallback retained until acceptance.
- Quality: frontend tests/build and Rust fmt/clippy/test must be separate explicit gates; Tauri transport unit tests that mock invoke do not replace real IPC/package smoke tests.
- Observability: tracing is initialized but current Rust code has no meaningful tracing call sites; commands and migrations need structured context without leaking private data.

## Estimate Guidance

- S: 2-4 person-days for an existing-schema read-only or small service.
- M: 4-8 person-days for a standard persisted store/command/mapper slice.
- L: 8-15 person-days for shared runtime state, streaming, process management or cross-service handoff.
- XL: 10-20 person-days for external execution/network/multi-platform integrations.
- Sum task ranges mechanically; show a separate 20%-30% risk buffer.
