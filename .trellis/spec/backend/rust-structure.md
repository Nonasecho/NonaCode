# Rust Backend Structure

## Dependency Direction

Use this flow for a persisted Tauri service:

```text
Tauri command -> AppState-owned service/store -> AppDatabase connection -> SQLite
       |
       +-> serialized IPC response
```

- Commands own transport concerns: Tauri arguments/state extraction, narrow orchestration, locking at the command boundary when required, and error conversion.
- Services/stores own business validation, transactions, state transitions, SQL, row mapping, and repair logic.
- `AppDatabase` owns SQLite connections and migration startup.
- TypeScript contracts/domain types are the behavior boundary, but Rust must define its own wire and persistence representations explicitly.

## Module Layout

Follow the existing shape unless the service has a documented reason to differ:

```text
src-tauri/src/
  commands/
    mod.rs
    <service>.rs
  services/
    mod.rs
    <service>/
      mod.rs
      store.rs
      path.rs        # only for filesystem/path policy
      runtime.rs     # only for long-lived process/stream state
  db/
    connection.rs
    migrations/
      mod.rs
      chat_history/
      config/
      memory/
  lib.rs
```

Use `services/ledger/store.rs` as the general transaction/state-machine reference. Use `services/workspace/store.rs` only when a feature genuinely needs filesystem reconciliation and missing-path behavior. Do not copy the command-inline query style of `health_check` into business services.

## AppState Ownership

- Long-lived stores, supervisors, and shared coordination state are created once in `run()` and owned by `AppState`.
- Add a field only when commands need shared state or stable ownership. Do not recreate stores per invocation.
- State with cross-command mutation must have an explicit synchronization strategy. Prefer database transactions for persisted invariants and a narrowly scoped mutex for process-local race prevention.
- Never hold a mutex guard across unbounded I/O or an await point without a documented reason.
- Related contracts that share one Mock store should normally share one real aggregate/store as documented in the roadmap.

## Commands

Commands should be thin and auditable:

```rust
#[tauri::command]
pub fn load_example(state: State<'_, AppState>) -> CommandResult<ExampleDto> {
    state
        .example_store
        .load(&state.db)
        .map_err(|error| CommandError::from_anyhow("load_example", error))
}
```

Rules:

- Command names are stable snake_case and must be registered in `tauri::generate_handler!`.
- Rust parameter identifiers use snake_case; TypeScript invoke argument keys use the existing Tauri camelCase convention.
- A command may coordinate multiple store calls only when the contract operation is one atomic/logical action. Put reusable state transitions in the store.
- Do not stringify errors in commands. Use shared `CommandResult` and `CommandError::from_anyhow`; use explicit safe constructors for command-owned guards.
- Business validation/not-found/conflict must be represented by typed `ServiceError` at the store/service boundary. Do not recover classification by parsing an `anyhow` message.
- Return explicit serializable DTOs, not raw `rusqlite::Row`, database connection types, or internal process handles.
- A registered internal command does not prove service contract parity. Capability and adapter coverage are separate gates.

## Stores And Transactions

- Store methods return `anyhow::Result<T>` and add operation context with `Context` where it helps diagnosis. Expected business failures remain downcastable typed `ServiceError` variants inside the chain.
- Single-database mutation methods normally take `&mut Connection` (or run inside the matching `AppDatabase::with_*_mut` closure), open a transaction, validate before irreversible writes, and commit only after all invariant checks pass.
- Aggregate stores such as Workspace may accept `&AppDatabase` so they can coordinate multiple database connections and filesystem reconciliation. They must make write ordering, idempotency, compensation, and the absence of cross-database atomicity explicit.
- Read methods use `OptionalExtension` for optional rows and translate absence deliberately into `None` or a not-found error according to the contract.
- Keep row mapping in named functions. Do not duplicate tuple indices across methods.
- Bind user values with `params!` or named parameters. Dynamic SQL fragments may only come from closed, code-owned choices and should be minimized.
- Normalize identifiers/text once at the store boundary; reject empty or invalid enum/status values before SQL.
- Preserve workspace/scope isolation in every query, not only in UI filters.

## Migrations

- The three databases are independent: chat history, config, and memory index. Choose ownership before writing SQL.
- Read `db/migrations/mod.rs` immediately before implementation and allocate the next free contiguous number. Roadmap numbers are never reservations.
- Register every SQL file in the matching migrations list.
- Prefer additive schema changes. Express enum/boolean/non-empty invariants with SQLite constraints where practical.
- Every migration task needs a test that creates the supported old version/fixture, inserts representative data, runs `to_latest`, and checks data, indexes, constraints, and `user_version`.
- There are no down migrations. Recovery evidence is backup plus restore or compatible fallback, not `down()`.
- Cross-database operations cannot rely on one atomic SQLite transaction. Design idempotency, compensation, and a repair check.
- Follow [Migration Upgrade And Recovery](./migration-recovery.md) for fixture versions, WAL-safe Online Backup, fresh-target restore, failure publication rules, and the cross-database repair checklist.

## Serialization

- New IPC response structs use explicit `#[serde(rename_all = "camelCase")]` unless compatibility requires a legacy shape.
- Persistence record naming does not dictate wire naming. Use separate DTOs when exposing a database record would leak internal fields or couple migrations to the IPC contract.
- Serialize enums/statuses as contract-defined string literals and validate them on both Rust and TypeScript boundaries.
- Do not serialize secrets, raw private payloads, internal filesystem handles, or unbounded process output.

## Concurrency And Lifecycle

Task 0.7.1 delivered the reusable lifecycle foundation: `LifecycleSupervisor` in `src-tauri/src/services/lifecycle/mod.rs`, owned by `AppState` and shut down with a deadline on the Tauri exit path. See [Lifecycle, Cancellation And Observability](./lifecycle-observability.md) for the API, limits, and tracing whitelist.

- Long-running operations must run through `spawn_supervised` with a code-owned `OperationKind`; do not detach work with a bare `tokio::spawn`.
- Cancellation is cooperative (`CancelSignal` plus drop at the next await point); never claim preemptive cancellation. Consumers that own OS processes/streams still need their own Drop-based resource cleanup, and any consumer not yet on the supervisor must document its local cancellation, timeout, output limit, and shutdown cleanup.
- Per-kind concurrency limits, overflow policy (queue or reject), and optional timeouts are configured in the `SupervisorConfig` built in `run()`.
- Process/stream state must have one clear owner and deterministic cleanup on command failure and app exit.
- Persisted claim/state transitions must be atomic and restart-safe; the supervisor does not persist anything across restarts.

## Rust Tests

Colocate unit tests under `#[cfg(test)] mod tests` where the existing stores do. Cover:

- Happy-path round trip and returned DTO values.
- Validation failures and illegal state transitions.
- Not-found, conflict, and terminal-state behavior.
- Workspace/project scope isolation.
- Transaction rollback after a mid-operation failure.
- Migration upgrade from the previous supported version.
- Shutdown/recovery semantics for long-lived runtime state.

Production code should propagate errors with `?`, `Context`, and `bail!`; reserve `unwrap`/`expect` for tests and provably infallible startup constants.
