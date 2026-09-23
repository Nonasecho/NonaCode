//! Unit tests for `mod.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module. //! The body is copied verbatim: re-indenting a module body also re-indents raw string //! literal contents and silently changes fixture data.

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
