//! Lifecycle supervision foundation (Task 0.7.1).
//!
//! `LifecycleSupervisor` owns registration, cooperative cancellation, per-kind
//! concurrency limits, optional timeouts, and deterministic shutdown for
//! long-running backend operations. Cancellation is cooperative: a supervised
//! future is asked to stop through a `CancelSignal` and is dropped at its next
//! await point by the supervisor wrapper. There is no process-level preemption.
//!
//! Tracing events on this boundary only carry code-owned values:
//! `operation`, `kind`, `id`, `status`, `elapsed_ms`, and `count`.

use std::{
    collections::HashMap,
    fmt,
    future::Future,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use tokio::sync::{watch, OwnedSemaphorePermit, Semaphore};
use tokio::task::{AbortHandle, JoinHandle};
use uuid::Uuid;

/// Code-owned classification for supervised operations. Used only as a limit
/// and cancellation key; never derived from user data.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum OperationKind {
    Streaming,
    Queue,
    Cron,
    Mcp,
    Terminal,
    Job,
    Tunnel,
    Maintenance,
}

impl OperationKind {
    pub const ALL: [OperationKind; 8] = [
        OperationKind::Streaming,
        OperationKind::Queue,
        OperationKind::Cron,
        OperationKind::Mcp,
        OperationKind::Terminal,
        OperationKind::Job,
        OperationKind::Tunnel,
        OperationKind::Maintenance,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            OperationKind::Streaming => "streaming",
            OperationKind::Queue => "queue",
            OperationKind::Cron => "cron",
            OperationKind::Mcp => "mcp",
            OperationKind::Terminal => "terminal",
            OperationKind::Job => "job",
            OperationKind::Tunnel => "tunnel",
            OperationKind::Maintenance => "maintenance",
        }
    }
}

/// Behavior when a kind is already at `max_concurrent`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OverflowPolicy {
    /// `spawn_supervised` fails immediately with `SpawnError::LimitReached`.
    Reject,
    /// `spawn_supervised` waits until a permit is released.
    Queue,
}

#[derive(Debug, Clone, Copy)]
pub struct KindLimit {
    pub max_concurrent: usize,
    pub default_timeout: Option<Duration>,
    pub overflow: OverflowPolicy,
}

impl Default for KindLimit {
    fn default() -> Self {
        Self {
            max_concurrent: 4,
            default_timeout: None,
            overflow: OverflowPolicy::Queue,
        }
    }
}

/// Per-kind limits, resolved at supervisor construction from a code-owned
/// default table plus explicit overrides.
#[derive(Debug, Clone, Default)]
pub struct SupervisorConfig {
    overrides: HashMap<OperationKind, KindLimit>,
}

impl SupervisorConfig {
    pub fn with_limit(mut self, kind: OperationKind, limit: KindLimit) -> Self {
        self.overrides.insert(kind, limit);
        self
    }

    fn limit_for(&self, kind: OperationKind) -> KindLimit {
        self.overrides.get(&kind).copied().unwrap_or_default()
    }
}

/// Final state of a supervised operation as observed through its handle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OperationOutcome {
    Completed,
    Cancelled,
    TimedOut,
    /// The supervised future panicked or was aborted at shutdown.
    Failed,
}

impl OperationOutcome {
    fn as_str(self) -> &'static str {
        match self {
            OperationOutcome::Completed => "completed",
            OperationOutcome::Cancelled => "cancelled",
            OperationOutcome::TimedOut => "timed_out",
            OperationOutcome::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum SpawnError {
    #[error("operation limit reached for kind {kind}")]
    LimitReached { kind: &'static str },
    #[error("lifecycle supervisor is shutting down")]
    ShuttingDown,
}

/// Cooperative cancellation signal handed to every supervised future.
#[derive(Debug, Clone)]
pub struct CancelSignal {
    receiver: watch::Receiver<bool>,
}

impl CancelSignal {
    /// Resolves once cancellation is requested (or the operation entry is
    /// gone, which only happens after the operation itself finished).
    pub async fn cancelled(&mut self) {
        loop {
            if *self.receiver.borrow_and_update() {
                return;
            }
            if self.receiver.changed().await.is_err() {
                return;
            }
        }
    }

    pub fn is_cancelled(&self) -> bool {
        *self.receiver.borrow()
    }

    /// Clone the underlying watch receiver so a supervised future can hand it
    /// to a sub-task (for example an HTTP stream that selects on cancellation).
    /// The returned receiver starts at the current value; both receivers update
    /// together when the supervisor fires cancellation.
    pub fn share(&self) -> watch::Receiver<bool> {
        self.receiver.clone()
    }
}

#[derive(Debug)]
struct OperationEntry {
    kind: OperationKind,
    cancel_tx: watch::Sender<bool>,
    abort: Option<AbortHandle>,
}

#[derive(Debug)]
struct SupervisorInner {
    config: SupervisorConfig,
    semaphores: HashMap<OperationKind, Arc<Semaphore>>,
    registry: Mutex<HashMap<Uuid, OperationEntry>>,
    count_tx: watch::Sender<usize>,
    count_rx: watch::Receiver<usize>,
    shutting_down: AtomicBool,
}

impl SupervisorInner {
    fn remove_entry(&self, id: Uuid) {
        let mut registry = self
            .registry
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        registry.remove(&id);
        // Synchronous send under the lock keeps the published count ordered.
        self.count_tx.send_replace(registry.len());
    }
}

/// RAII guard owned by the spawned wrapper task. Dropping it on any exit path
/// (completion, cancellation, timeout, panic, abort) releases the semaphore
/// permit and removes the registry entry.
struct OperationGuard {
    inner: Arc<SupervisorInner>,
    id: Uuid,
    _permit: OwnedSemaphorePermit,
}

impl Drop for OperationGuard {
    fn drop(&mut self) {
        self.inner.remove_entry(self.id);
    }
}

/// Handle for one supervised operation.
#[derive(Debug)]
pub struct OperationHandle {
    id: Uuid,
    inner: Arc<SupervisorInner>,
    join: JoinHandle<OperationOutcome>,
}

impl OperationHandle {
    pub fn id(&self) -> Uuid {
        self.id
    }

    /// Requests cooperative cancellation for this operation.
    pub fn cancel(&self) {
        request_cancel(&self.inner, |entry_id, _| entry_id == self.id);
    }

    /// Waits for the operation to finish and returns its final outcome.
    pub async fn join(self) -> OperationOutcome {
        self.join.await.unwrap_or(OperationOutcome::Failed)
    }
}

fn request_cancel(inner: &SupervisorInner, matches: impl Fn(Uuid, OperationKind) -> bool) {
    let registry = inner
        .registry
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    for (id, entry) in registry.iter() {
        if matches(*id, entry.kind) {
            // watch send is synchronous; no await happens under this lock.
            entry.cancel_tx.send_replace(true);
        }
    }
}

/// Shared, cloneable supervisor owned by `AppState`.
#[derive(Debug, Clone)]
pub struct LifecycleSupervisor {
    inner: Arc<SupervisorInner>,
}

impl LifecycleSupervisor {
    pub fn new(config: SupervisorConfig) -> Self {
        let semaphores = OperationKind::ALL
            .into_iter()
            .map(|kind| {
                let limit = config.limit_for(kind);
                (kind, Arc::new(Semaphore::new(limit.max_concurrent)))
            })
            .collect();
        let (count_tx, count_rx) = watch::channel(0usize);
        Self {
            inner: Arc::new(SupervisorInner {
                config,
                semaphores,
                registry: Mutex::new(HashMap::new()),
                count_tx,
                count_rx,
                shutting_down: AtomicBool::new(false),
            }),
        }
    }

    /// Number of currently registered (running) operations.
    pub fn active_count(&self) -> usize {
        self.inner
            .registry
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .len()
    }

    /// Requests cooperative cancellation of one operation by id.
    pub fn cancel(&self, id: Uuid) {
        request_cancel(&self.inner, |entry_id, _| entry_id == id);
    }

    /// Requests cooperative cancellation of every operation of one kind.
    pub fn cancel_kind(&self, kind: OperationKind) {
        request_cancel(&self.inner, |_, entry_kind| entry_kind == kind);
    }

    /// Spawns a supervised operation. The factory receives a `CancelSignal`
    /// the future may observe for graceful early exit; the supervisor wrapper
    /// additionally stops the future at its next await point on cancellation
    /// or timeout.
    pub async fn spawn_supervised<F, Fut>(
        &self,
        kind: OperationKind,
        operation: &'static str,
        make_future: F,
    ) -> Result<OperationHandle, SpawnError>
    where
        F: FnOnce(CancelSignal) -> Fut,
        Fut: Future<Output = ()> + Send + 'static,
    {
        if self.inner.shutting_down.load(Ordering::SeqCst) {
            return Err(SpawnError::ShuttingDown);
        }

        let limit = self.inner.config.limit_for(kind);
        let semaphore = Arc::clone(
            self.inner
                .semaphores
                .get(&kind)
                .expect("every OperationKind has a semaphore"),
        );
        let permit = match limit.overflow {
            OverflowPolicy::Reject => {
                semaphore
                    .try_acquire_owned()
                    .map_err(|_| SpawnError::LimitReached {
                        kind: kind.as_str(),
                    })?
            }
            OverflowPolicy::Queue => semaphore
                .acquire_owned()
                .await
                .map_err(|_| SpawnError::ShuttingDown)?,
        };
        if self.inner.shutting_down.load(Ordering::SeqCst) {
            return Err(SpawnError::ShuttingDown);
        }

        let id = Uuid::new_v4();
        let (cancel_tx, cancel_rx) = watch::channel(false);
        {
            let mut registry = self
                .inner
                .registry
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            registry.insert(
                id,
                OperationEntry {
                    kind,
                    cancel_tx,
                    abort: None,
                },
            );
            self.inner.count_tx.send_replace(registry.len());
        }

        let guard = OperationGuard {
            inner: Arc::clone(&self.inner),
            id,
            _permit: permit,
        };
        let mut wrapper_signal = CancelSignal {
            receiver: cancel_rx.clone(),
        };
        let user_future = make_future(CancelSignal {
            receiver: cancel_rx,
        });
        let started = Instant::now();
        tracing::info!(
            target: "lifecycle",
            operation,
            kind = kind.as_str(),
            id = %id,
            status = "started",
        );

        let task = tokio::spawn(async move {
            let _guard = guard;
            let timeout_future = async {
                match limit.default_timeout {
                    Some(duration) => tokio::time::sleep(duration).await,
                    None => std::future::pending::<()>().await,
                }
            };
            tokio::pin!(user_future);
            let outcome = tokio::select! {
                // Biased: when cancellation and completion are ready together
                // (a cooperative future exiting on the signal), completion wins.
                biased;
                _ = &mut user_future => OperationOutcome::Completed,
                _ = wrapper_signal.cancelled() => OperationOutcome::Cancelled,
                _ = timeout_future => OperationOutcome::TimedOut,
            };
            tracing::info!(
                target: "lifecycle",
                operation,
                kind = kind.as_str(),
                id = %id,
                status = outcome.as_str(),
                elapsed_ms = started.elapsed().as_millis() as u64,
            );
            outcome
        });

        {
            let mut registry = self
                .inner
                .registry
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(entry) = registry.get_mut(&id) {
                entry.abort = Some(task.abort_handle());
            }
        }

        Ok(OperationHandle {
            id,
            inner: Arc::clone(&self.inner),
            join: task,
        })
    }

    /// Cancels every registered operation, rejects new spawns, and waits until
    /// the registry drains. Operations still registered after `deadline` are
    /// aborted (their guards still release permits and registry entries).
    pub async fn shutdown(&self, deadline: Duration) {
        self.inner.shutting_down.store(true, Ordering::SeqCst);
        for semaphore in self.inner.semaphores.values() {
            semaphore.close();
        }
        request_cancel(&self.inner, |_, _| true);

        if self.wait_for_drain(deadline).await {
            tracing::info!(
                target: "lifecycle",
                operation = "shutdown",
                status = "completed",
                count = 0usize,
            );
            return;
        }

        let aborts: Vec<AbortHandle> = {
            let mut registry = self
                .inner
                .registry
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            registry
                .values_mut()
                .filter_map(|entry| entry.abort.take())
                .collect()
        };
        tracing::warn!(
            target: "lifecycle",
            operation = "shutdown",
            status = "aborted",
            count = aborts.len(),
        );
        for abort in aborts {
            abort.abort();
        }
        if !self.wait_for_drain(Duration::from_secs(1)).await {
            // Last resort: clear stale entries so the registry is empty even
            // if a guard drop was lost. Later guard drops remove by id and
            // are no-ops on an already-cleared registry.
            let mut registry = self
                .inner
                .registry
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            registry.clear();
            self.inner.count_tx.send_replace(0);
        }
        tracing::info!(
            target: "lifecycle",
            operation = "shutdown",
            status = "completed",
            count = self.active_count(),
        );
    }

    async fn wait_for_drain(&self, deadline: Duration) -> bool {
        let mut count_rx = self.inner.count_rx.clone();
        tokio::time::timeout(deadline, async move {
            while *count_rx.borrow_and_update() > 0 {
                if count_rx.changed().await.is_err() {
                    break;
                }
            }
        })
        .await
        .is_ok()
    }
}

impl fmt::Display for OperationKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use super::{
        KindLimit, LifecycleSupervisor, OperationKind, OperationOutcome, OverflowPolicy,
        SpawnError, SupervisorConfig,
    };

    fn supervisor_with(kind: OperationKind, limit: KindLimit) -> LifecycleSupervisor {
        LifecycleSupervisor::new(SupervisorConfig::default().with_limit(kind, limit))
    }

    #[tokio::test]
    async fn completes_and_clears_the_registry() {
        let supervisor = LifecycleSupervisor::new(SupervisorConfig::default());
        let handle = supervisor
            .spawn_supervised(OperationKind::Job, "test_complete", |_signal| async {})
            .await
            .expect("spawn should succeed");
        assert_eq!(handle.join().await, OperationOutcome::Completed);
        assert_eq!(supervisor.active_count(), 0);
    }

    #[tokio::test]
    async fn explicit_cancel_stops_a_pending_operation() {
        let supervisor = LifecycleSupervisor::new(SupervisorConfig::default());
        let handle = supervisor
            .spawn_supervised(OperationKind::Streaming, "test_cancel", |_signal| async {
                std::future::pending::<()>().await;
            })
            .await
            .expect("spawn should succeed");
        handle.cancel();
        assert_eq!(handle.join().await, OperationOutcome::Cancelled);
        assert_eq!(supervisor.active_count(), 0);
    }

    #[tokio::test]
    async fn cooperative_future_observes_the_cancel_signal() {
        let supervisor = LifecycleSupervisor::new(SupervisorConfig::default());
        let cleaned_up = Arc::new(AtomicBool::new(false));
        let observed = Arc::clone(&cleaned_up);
        let handle = supervisor
            .spawn_supervised(
                OperationKind::Streaming,
                "test_cooperative",
                move |mut signal| async move {
                    signal.cancelled().await;
                    observed.store(true, Ordering::SeqCst);
                },
            )
            .await
            .expect("spawn should succeed");
        supervisor.cancel(handle.id());
        let outcome = handle.join().await;
        assert_eq!(outcome, OperationOutcome::Completed);
        assert!(cleaned_up.load(Ordering::SeqCst));
        assert_eq!(supervisor.active_count(), 0);
    }

    #[tokio::test]
    async fn cancel_kind_cancels_every_operation_of_that_kind() {
        let supervisor = LifecycleSupervisor::new(SupervisorConfig::default());
        let first = supervisor
            .spawn_supervised(OperationKind::Mcp, "test_kind_a", |_signal| async {
                std::future::pending::<()>().await;
            })
            .await
            .expect("spawn should succeed");
        let second = supervisor
            .spawn_supervised(OperationKind::Mcp, "test_kind_b", |_signal| async {
                std::future::pending::<()>().await;
            })
            .await
            .expect("spawn should succeed");
        supervisor.cancel_kind(OperationKind::Mcp);
        assert_eq!(first.join().await, OperationOutcome::Cancelled);
        assert_eq!(second.join().await, OperationOutcome::Cancelled);
        assert_eq!(supervisor.active_count(), 0);
    }

    #[tokio::test]
    async fn default_timeout_cancels_a_stuck_operation() {
        let supervisor = supervisor_with(
            OperationKind::Cron,
            KindLimit {
                max_concurrent: 1,
                default_timeout: Some(Duration::from_millis(10)),
                overflow: OverflowPolicy::Reject,
            },
        );
        let handle = supervisor
            .spawn_supervised(OperationKind::Cron, "test_timeout", |_signal| async {
                std::future::pending::<()>().await;
            })
            .await
            .expect("spawn should succeed");
        assert_eq!(handle.join().await, OperationOutcome::TimedOut);
        assert_eq!(supervisor.active_count(), 0);
    }

    #[tokio::test]
    async fn reject_policy_fails_fast_at_the_limit() {
        let supervisor = supervisor_with(
            OperationKind::Terminal,
            KindLimit {
                max_concurrent: 1,
                default_timeout: None,
                overflow: OverflowPolicy::Reject,
            },
        );
        let first = supervisor
            .spawn_supervised(OperationKind::Terminal, "test_reject_a", |_signal| async {
                std::future::pending::<()>().await;
            })
            .await
            .expect("first spawn should succeed");
        let second = supervisor
            .spawn_supervised(OperationKind::Terminal, "test_reject_b", |_signal| async {})
            .await;
        assert_eq!(
            second.expect_err("second spawn should be rejected"),
            SpawnError::LimitReached { kind: "terminal" }
        );
        first.cancel();
        assert_eq!(first.join().await, OperationOutcome::Cancelled);
        // After the first releases its permit the kind is usable again.
        let third = supervisor
            .spawn_supervised(OperationKind::Terminal, "test_reject_c", |_signal| async {})
            .await
            .expect("third spawn should succeed");
        assert_eq!(third.join().await, OperationOutcome::Completed);
    }

    #[tokio::test]
    async fn queue_policy_waits_for_a_free_permit() {
        let supervisor = supervisor_with(
            OperationKind::Queue,
            KindLimit {
                max_concurrent: 1,
                default_timeout: None,
                overflow: OverflowPolicy::Queue,
            },
        );
        let (release_tx, release_rx) = tokio::sync::oneshot::channel::<()>();
        let first = supervisor
            .spawn_supervised(OperationKind::Queue, "test_queue_a", |_signal| async {
                let _ = release_rx.await;
            })
            .await
            .expect("first spawn should succeed");

        let queued_supervisor = supervisor.clone();
        let queued = tokio::spawn(async move {
            let handle = queued_supervisor
                .spawn_supervised(OperationKind::Queue, "test_queue_b", |_signal| async {})
                .await
                .expect("queued spawn should succeed once a permit frees");
            handle.join().await
        });

        // The queued spawn cannot start while the first holds the permit.
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert!(!queued.is_finished());
        assert_eq!(supervisor.active_count(), 1);

        release_tx.send(()).expect("release the first operation");
        assert_eq!(first.join().await, OperationOutcome::Completed);
        assert_eq!(
            queued.await.expect("queued task should not panic"),
            OperationOutcome::Completed
        );
        assert_eq!(supervisor.active_count(), 0);
    }

    #[tokio::test]
    async fn shutdown_drains_the_registry_and_rejects_new_spawns() {
        let supervisor = LifecycleSupervisor::new(SupervisorConfig::default());
        let mut handles = Vec::new();
        for operation in ["test_shutdown_a", "test_shutdown_b", "test_shutdown_c"] {
            handles.push(
                supervisor
                    .spawn_supervised(OperationKind::Job, operation, |_signal| async {
                        std::future::pending::<()>().await;
                    })
                    .await
                    .expect("spawn should succeed"),
            );
        }
        assert_eq!(supervisor.active_count(), 3);

        supervisor.shutdown(Duration::from_millis(200)).await;

        assert_eq!(supervisor.active_count(), 0);
        for handle in handles {
            assert!(matches!(
                handle.join().await,
                OperationOutcome::Cancelled | OperationOutcome::Failed
            ));
        }
        let after = supervisor
            .spawn_supervised(OperationKind::Job, "test_after_shutdown", |_signal| async {
            })
            .await;
        assert_eq!(
            after.expect_err("spawn after shutdown must fail"),
            SpawnError::ShuttingDown
        );
    }

    #[tokio::test]
    async fn guard_releases_the_permit_after_a_panic() {
        let supervisor = supervisor_with(
            OperationKind::Maintenance,
            KindLimit {
                max_concurrent: 1,
                default_timeout: None,
                overflow: OverflowPolicy::Reject,
            },
        );
        let panicking = supervisor
            .spawn_supervised(OperationKind::Maintenance, "test_panic", |_signal| async {
                panic!("supervised future panicked in a test");
            })
            .await
            .expect("spawn should succeed");
        assert_eq!(panicking.join().await, OperationOutcome::Failed);
        assert_eq!(supervisor.active_count(), 0);

        // The registry entry and the single permit were both reclaimed.
        let next = supervisor
            .spawn_supervised(
                OperationKind::Maintenance,
                "test_after_panic",
                |_signal| async {},
            )
            .await
            .expect("spawn after panic should succeed");
        assert_eq!(next.join().await, OperationOutcome::Completed);
    }
}
