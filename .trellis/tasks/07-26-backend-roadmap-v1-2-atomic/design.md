# 设计：后端路线图纠错版

## Boundaries

`BACKEND_ROADMAP.md` 是阶段级执行索引，不替代每个后续 Trellis child task 的 PRD/design/implement。路线图中的一个 Task 必须形成可验收的纵向切片；同一共享 store 可以覆盖多个紧耦合 contract，但必须在服务矩阵中明确映射。

## Truth Sources

1. Contract surface：`src/contracts/*.ts`。
2. Composition and shared state：`src/app/createAppServices.ts`。
3. Runtime rollout：`src/app/runtimeConfig.ts`。
4. Registered Rust IPC：`src-tauri/src/lib.rs` 和 `src-tauri/src/commands/`。
5. Persistence：`src-tauri/src/db/migrations/mod.rs` 及其 SQL。

任何 roadmap 描述与这些文件冲突时，以代码为准，并在下一次路线图修订中更新。

## Task Shape

- 一个业务任务包含其完成所需的 migration/store/command/DTO/mapper/wiring/tests。
- 仅当子能力可以独立上线、独立回退且有明确 contract 方法边界时拆分。
- 共享实现保持内聚：Streaming+ToolApproval、AgentCatalog+Delegation、MessageBus+Todo、Terminal+BackgroundJobs、SystemToolSettings+Hook。
- 跨服务高风险能力单独后置：Cron handoff、MCP lifecycle、Memory organizer execution、默认数据源切换。

## Phase Topology

Phase 0 readiness -> Phase 1 chat history -> Phase 2 provider/agent/skill -> Phase 3 memory and Phase 4 workspace/git -> Phase 5 chat runtime -> Phase 6 workflow/execution -> Phase 7 automation, Phase 8 MCP/hubs, Phase 9 terminal/system -> Phase 10 app integration.

Phase 3 and Phase 4 can run in parallel after their explicit dependencies are met. External process/network execution must not ship before Phase 0 security/lifecycle gates and Phase 6 execution-policy integration are available.

## Data Ownership

- `chat-history.sqlite3`: existing chat history, segment, FTS, subagent and pipeline ledger data.
- `config.sqlite3`: workspace catalog/state and future user configuration/catalog aggregates.
- `memory/memory-index.sqlite3`: memory metadata and FTS indexes.
- No cross-database transaction is assumed. Cross-DB workflows use ordered writes, idempotency, compensation and repair checks.
- Existing migrations have no down path. Rollback means pre-upgrade backup, compatible reads or feature fallback, and documented restore; it does not mean a fictional down migration.

## IPC And Rollout

- New wire DTOs use explicit IPC types and mappers; mapper validation failures become the project-standard IPC error.
- Existing casing differences are compatibility constraints. New endpoints follow the Phase 0 convention; existing endpoints migrate only with mapper compatibility tests.
- Every new service gets an independent runtime feature switch and retains Mock fallback until parity is accepted.

## Verification Design

- `verify_contracts.mjs` uses the TypeScript compiler API to extract exported interfaces and `AppServices` slot types, avoiding grep truncation on multiline signatures.
- `verify_backend_roadmap.mjs` checks Phase 0-10, task uniqueness/order, dependencies, estimates, summary arithmetic and exact 40-slot matrix coverage.
- Roadmap validation is deterministic and produces no network or repository mutation.

## Rollback

- Keep `BACKEND_ROADMAP.v1.1.backup.md` as historical recovery input.
- Restore the previous roadmap only by an explicit user-approved change; never overwrite the backup.
- Generated research can be regenerated from source with the verifier and is not the authority over source code.
