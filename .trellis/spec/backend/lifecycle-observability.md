# Lifecycle, Cancellation And Observability

> Task 0.7.1 foundation for long-running backend operations. Consumers: streaming, queue, cron, MCP, terminal, jobs, tunnel slices.

## Scope

`src-tauri/src/services/lifecycle/mod.rs` provides `LifecycleSupervisor`, owned by `AppState` and constructed once in `run()`. It supervises long-running futures with cooperative cancellation, per-kind concurrency limits, optional timeouts, and deterministic shutdown at app exit. It does not spawn processes, streams, or network connections itself; those remain owned by their consumer tasks.

Cancellation is cooperative only. A supervised future is asked to stop through a `CancelSignal` and is otherwise stopped at its next `await` point when the supervisor wrapper drops it. There is no process-level preemption; a consumer that owns an OS process must terminate it in its own cleanup (Drop guard or post-cancel path).

## API

```rust
LifecycleSupervisor::new(config: SupervisorConfig) -> LifecycleSupervisor   // Clone + Debug
LifecycleSupervisor::spawn_supervised(kind, operation, make_future) -> Result<OperationHandle, SpawnError>
    // make_future: FnOnce(CancelSignal) -> impl Future<Output = ()> + Send + 'static
LifecycleSupervisor::cancel(id: Uuid)
LifecycleSupervisor::cancel_kind(kind: OperationKind)
LifecycleSupervisor::shutdown(deadline: Duration)    // async, idempotent
LifecycleSupervisor::active_count() -> usize

OperationHandle::id() -> Uuid
OperationHandle::cancel()
OperationHandle::join() -> OperationOutcome          // Completed | Cancelled | TimedOut | Failed

CancelSignal::cancelled() -> ()                      // async, resolves on cancellation request
CancelSignal::is_cancelled() -> bool
```

- `OperationKind` is a code-owned enum (`Streaming`, `Queue`, `Cron`, `Mcp`, `Terminal`, `Job`, `Tunnel`, `Maintenance`). It is a limit and cancellation key only and never carries user data.
- `SupervisorConfig` maps kinds to `KindLimit { max_concurrent, default_timeout: Option<Duration>, overflow }`. The code-owned default is `max_concurrent: 4`, no timeout, `OverflowPolicy::Queue`; override per kind with `SupervisorConfig::with_limit` at construction.
- `OverflowPolicy::Reject` fails `spawn_supervised` immediately with `SpawnError::LimitReached`; `OverflowPolicy::Queue` waits for a permit.
- `SpawnError::ShuttingDown` is returned once `shutdown` has started; queued acquisitions also resolve to it because semaphores are closed.

## Semantics And Invariants

- Every supervised operation is registered with a UUID, its kind, a `tokio::sync::watch` cancel channel, and an abort handle. The registry is a `std::sync::Mutex<HashMap>`; no `await` ever happens while the lock is held (watch sends are synchronous).
- The wrapper task races the user future against the cancel signal and the optional timeout with a biased `tokio::select!`: a cooperative future that finishes promptly after observing its `CancelSignal` reports `Completed`; a future that ignores the signal is dropped and reports `Cancelled` or `TimedOut`.
- An RAII guard inside the wrapper owns the semaphore permit and the registry entry. It runs on every exit path — completion, cancellation, timeout, panic, and abort — so permits and entries never leak. A panicking future yields `OperationOutcome::Failed` from `join()`.
- `shutdown(deadline)` sets a rejection flag, closes all semaphores, requests cancellation of every registered operation, and waits for the registry to drain. Operations still alive after the deadline are aborted (guards still clean up) and the abort count is logged as a warning. After `shutdown` returns, `active_count()` is `0`; the call is idempotent.
- `run()` in `src-tauri/src/lib.rs` invokes `shutdown(SUPERVISOR_SHUTDOWN_DEADLINE)` (5 s) on `RunEvent::ExitRequested` and `RunEvent::Exit` via `tauri::async_runtime::block_on`. Packaged-runtime verification of the exit path belongs to Task 0.8.1.

## Tracing Policy

Structured events are emitted with `tracing` and must only carry code-owned values. Field whitelist:

`operation`, `resource`, `kind`, `id`, `status`, `count`, `elapsed_ms`, `from_version`, `to_version`, `code`

Never log secrets, filesystem paths, payloads, user text, env/header values, or raw error chains (including error message text).

Current emission points:

| Target | Event | Fields |
|---|---|---|
| `lifecycle` | operation started / finished | `operation`, `kind`, `id`, `status`, `elapsed_ms` |
| `lifecycle` | shutdown completed / stragglers aborted | `operation = "shutdown"`, `status`, `count` |
| `migration` | each database `to_latest` started / completed / failed | `operation = "to_latest"`, `resource` (db label), `from_version`, `to_version`, `elapsed_ms`, `status` |
| `command` | `CommandError::from_anyhow` classification | `operation`, `code`, `status = "failed"` |

The `command` event logs only the operation name and the resulting `CommandErrorCode`; the anyhow chain is classified, never printed.

## Adopting The Supervisor In A New Slice

1. Pick the `OperationKind` for the operation and decide its `KindLimit` (concurrency, timeout, overflow policy) in the `SupervisorConfig` built in `run()`.
2. In the command/service, call `state.supervisor.spawn_supervised(kind, "operation_name", |signal| async move { ... })` and keep the `OperationHandle` wherever the contract needs cancel/join access.
3. Make the future genuinely cooperative: check `signal.cancelled()` (or `is_cancelled()`) around long steps, and put external-resource cleanup (child processes, sockets, temp files) in Drop guards so drop-based cancellation is also safe.
4. Do not detach work with a bare `tokio::spawn`; everything long-lived must be registered so `shutdown` can reach it.
5. Test explicit cancel, timeout, limit behavior, and shutdown for the new consumer; the supervisor's own guarantees are covered by its unit tests.

## Quality Check

- [ ] No long-running future escapes the supervisor (no detached `tokio::spawn`).
- [ ] Documentation and UI never claim preemptive cancellation.
- [ ] New tracing fields stay inside the whitelist above.
- [ ] Per-kind limits are set deliberately, not left at defaults, when the first real consumer of a kind lands.
- [ ] External resources owned by supervised futures are released on drop-based cancellation, not only on the graceful path.
