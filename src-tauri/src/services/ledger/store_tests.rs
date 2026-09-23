//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use std::path::Path;

    use rusqlite::Connection;

    use super::{
        pipeline_summary_from_detail, query_pipeline_entries, MutatePipelineLifecycleRequest,
        PipelineLedgerStore, MAX_PIPELINE_DETAIL_ENTRIES, MAX_PIPELINE_ENTRIES,
    };
    use crate::{
        db::{migrations::chat_history_migrations, AppDatabase},
        services::{error::ServiceError, workspace::path::workspace_path_key},
    };

    #[test]
    fn pipeline_lifecycle_round_trips() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("lifecycle");
        let cwd_key = workspace_path_key(&workspace)?;

        let pipeline_id = store.create_pipeline(
            &mut conn,
            &workspace,
            &cwd_key,
            "Implement Pipeline Ledger",
            Some(r#"[{"id":"intake","label":"需求整理"}]"#),
        )?;
        let active = store.query_active_pipelines(&conn, &cwd_key)?;
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].pipeline_status, "created");
        assert_eq!(active[0].entry_count, 0);

        store.start_pipeline(&mut conn, &cwd_key, &pipeline_id)?;
        let entry_id = store.append_stage_entry(
            &mut conn,
            &cwd_key,
            &pipeline_id,
            "intake",
            Some("run-1"),
            Some("local"),
            Some("codex"),
        )?;
        let retry_count = store.increment_retry(&mut conn, &cwd_key, &pipeline_id, "intake")?;
        assert_eq!(retry_count, 1);

        let active = store.query_active_pipelines(&conn, &cwd_key)?;
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].pipeline_status, "running");
        assert_eq!(active[0].last_stage_id.as_deref(), Some("intake"));
        assert_eq!(active[0].last_outcome.as_deref(), Some("running"));
        assert_eq!(active[0].entry_count, 1);

        store.finish_stage_entry(
            &mut conn,
            &cwd_key,
            entry_id,
            "completed",
            Some("Ready for coding"),
        )?;
        let detail = store.query_pipeline_detail(&conn, &cwd_key, &pipeline_id)?;
        assert_eq!(detail.pipeline.pipeline_id, pipeline_id);
        assert_eq!(detail.entries.len(), 1);
        assert_eq!(detail.entries[0].outcome, "completed");
        assert_eq!(
            detail.entries[0].summary.as_deref(),
            Some("Ready for coding")
        );
        assert_eq!(detail.entries[0].retry_count, 1);

        store.finish_pipeline(&mut conn, &cwd_key, &pipeline_id, "completed")?;
        assert!(store.query_active_pipelines(&conn, &cwd_key)?.is_empty());

        Ok(())
    }

    #[test]
    fn terminal_pipeline_rejects_restart_and_new_stage() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("terminal");
        let cwd_key = workspace_path_key(&workspace)?;
        let pipeline_id =
            store.create_pipeline(&mut conn, &workspace, &cwd_key, "Done task", None)?;

        store.finish_pipeline(&mut conn, &cwd_key, &pipeline_id, "completed")?;
        let restart_error = store
            .start_pipeline(&mut conn, &cwd_key, &pipeline_id)
            .expect_err("terminal pipeline must reject restart");
        assert!(matches!(
            restart_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Conflict { resource, .. }) if *resource == "pipeline"
        ));
        let err = store
            .append_stage_entry(
                &mut conn,
                &cwd_key,
                &pipeline_id,
                "coding",
                None,
                None,
                None,
            )
            .expect_err("terminal pipeline must reject new stages");
        assert!(err.to_string().contains("already terminal"));
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Conflict { resource, .. }) if *resource == "pipeline"
        ));

        Ok(())
    }

    #[test]
    fn active_pipeline_query_can_filter_by_workspace() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let nonacode_path = test_workspace("nonacode");
        let lab_path = test_workspace("lab");
        let nonacode_key = workspace_path_key(&nonacode_path)?;
        let lab_key = workspace_path_key(&lab_path)?;

        let nonacode_id = store.create_pipeline(
            &mut conn,
            &nonacode_path,
            &nonacode_key,
            "NonaCode task",
            None,
        )?;
        let lab_id = store.create_pipeline(&mut conn, &lab_path, &lab_key, "Lab task", None)?;
        store.start_pipeline(&mut conn, &nonacode_key, &nonacode_id)?;
        store.start_pipeline(&mut conn, &lab_key, &lab_id)?;

        let nonacode = store.query_active_pipelines(&conn, &nonacode_key)?;
        assert_eq!(nonacode.len(), 1);
        assert_eq!(nonacode[0].task_summary, "NonaCode task");
        assert_eq!(nonacode[0].cwd, nonacode_path);

        #[cfg(windows)]
        {
            let variant_path = format!("{}/", nonacode_path.to_lowercase().replace('\\', "/"));
            let variant_key = workspace_path_key(&variant_path)?;
            let variant = store.query_active_pipelines(&conn, &variant_key)?;
            assert_eq!(variant.len(), 1);
            assert_eq!(variant[0].task_summary, "NonaCode task");
        }

        let empty_path = test_workspace("missing");
        let empty_key = workspace_path_key(&empty_path)?;
        let empty = store.query_active_pipelines(&conn, &empty_key)?;
        assert!(empty.is_empty());

        Ok(())
    }

    #[test]
    fn create_with_intake_is_atomic_and_returns_the_created_summary() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("atomic-create");
        let cwd_key = workspace_path_key(&workspace)?;

        let summary = store.create_pipeline_with_intake(
            &mut conn,
            &workspace,
            &cwd_key,
            "Atomic task",
            Some(r#"[{"id":"intake"}]"#),
        )?;
        assert_eq!(summary.cwd, workspace);
        assert_eq!(summary.pipeline_status, "running");
        assert_eq!(summary.last_stage_id.as_deref(), Some("intake"));
        assert_eq!(summary.last_outcome.as_deref(), Some("running"));
        assert_eq!(summary.entry_count, 1);

        conn.execute_batch(
            "CREATE TRIGGER fail_pipeline_intake_insert
             BEFORE INSERT ON pipeline_ledger_entry
             WHEN NEW.stage_id = 'intake'
             BEGIN
                 SELECT RAISE(ABORT, 'injected intake failure');
             END;",
        )?;
        store
            .create_pipeline_with_intake(&mut conn, &workspace, &cwd_key, "Rollback task", None)
            .expect_err("intake failure must roll back the ledger insert");
        let ledger_rows: i64 = conn.query_row(
            "SELECT COUNT(*) FROM pipeline_ledger WHERE task_summary = 'Rollback task'",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(ledger_rows, 0);
        assert_eq!(
            store.query_active_pipelines(&conn, &cwd_key)?.len(),
            1,
            "only the successful composite create may remain",
        );
        Ok(())
    }

    #[test]
    fn starting_dispatched_and_running_pipelines_is_idempotent() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("idempotent-start");
        let cwd_key = workspace_path_key(&workspace)?;

        let dispatched_id =
            store.create_pipeline(&mut conn, &workspace, &cwd_key, "Dispatched task", None)?;
        store.start_pipeline(&mut conn, &cwd_key, &dispatched_id)?;
        store.start_pipeline(&mut conn, &cwd_key, &dispatched_id)?;
        let dispatched = store.query_pipeline_detail(&conn, &cwd_key, &dispatched_id)?;
        assert_eq!(dispatched.pipeline.pipeline_status, "dispatched");

        let running = store.create_pipeline_with_intake(
            &mut conn,
            &workspace,
            &cwd_key,
            "Running task",
            None,
        )?;
        assert_eq!(running.pipeline_status, "running");
        store.start_pipeline(&mut conn, &cwd_key, &running.pipeline_id)?;
        let running_detail = store.query_pipeline_detail(&conn, &cwd_key, &running.pipeline_id)?;
        assert_eq!(running_detail.pipeline.pipeline_status, "running");
        assert_eq!(running_detail.entries.len(), 1);
        assert_eq!(running_detail.entries[0].stage_id, "intake");
        Ok(())
    }

    #[test]
    fn every_ledger_read_and_mutation_isolated_by_workspace_key() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace_a = test_workspace("scope-a");
        let workspace_b = test_workspace("scope-b");
        let key_a = workspace_path_key(&workspace_a)?;
        let key_b = workspace_path_key(&workspace_b)?;
        let pipeline_a =
            store.create_pipeline(&mut conn, &workspace_a, &key_a, "Workspace A task", None)?;
        let pipeline_b =
            store.create_pipeline(&mut conn, &workspace_b, &key_b, "Workspace B task", None)?;
        store.start_pipeline(&mut conn, &key_b, &pipeline_b)?;
        let entry_b =
            store.append_stage_entry(&mut conn, &key_b, &pipeline_b, "intake", None, None, None)?;

        let visible = store.query_active_pipelines(&conn, &key_a)?;
        assert_eq!(visible.len(), 1);
        assert_eq!(visible[0].pipeline_id, pipeline_a);

        let errors = vec![
            store
                .query_pipeline_detail(&conn, &key_a, &pipeline_b)
                .expect_err("detail must not cross workspace scope"),
            store
                .start_pipeline(&mut conn, &key_a, &pipeline_b)
                .expect_err("start must not cross workspace scope"),
            store
                .append_stage_entry(&mut conn, &key_a, &pipeline_b, "coding", None, None, None)
                .expect_err("append must not cross workspace scope"),
            store
                .finish_stage_entry(&mut conn, &key_a, entry_b, "completed", None)
                .expect_err("entry finish must not cross workspace scope"),
            store
                .finish_pipeline(&mut conn, &key_a, &pipeline_b, "completed")
                .expect_err("pipeline finish must not cross workspace scope"),
            store
                .increment_retry(&mut conn, &key_a, &pipeline_b, "intake")
                .expect_err("retry must not cross workspace scope"),
        ];
        for error in errors {
            assert!(matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::NotFound { .. })
            ));
        }

        let detail_b = store.query_pipeline_detail(&conn, &key_b, &pipeline_b)?;
        assert_eq!(detail_b.pipeline.pipeline_status, "running");
        assert_eq!(detail_b.entries.len(), 1);
        assert_eq!(detail_b.entries[0].outcome, "running");
        assert_eq!(detail_b.entries[0].retry_count, 0);

        let mismatch = store
            .create_pipeline(&mut conn, &workspace_b, &key_a, "Mismatched scope", None)
            .expect_err("create must reject a path/key mismatch");
        assert!(matches!(
            mismatch.downcast_ref::<ServiceError>(),
            Some(ServiceError::Conflict { resource, .. }) if *resource == "workspace"
        ));
        Ok(())
    }

    #[test]
    fn invalid_inputs_return_actionable_errors() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));

        let workspace = test_workspace("invalid-inputs");
        let cwd_key = workspace_path_key(&workspace)?;
        let err = store
            .create_pipeline(&mut conn, &workspace, &cwd_key, "", None)
            .expect_err("empty summary should fail");
        assert!(err.to_string().contains("task_summary"));
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "task_summary"
        ));

        let pipeline_id = store.create_pipeline(&mut conn, &workspace, &cwd_key, "Task", None)?;
        let err = store
            .finish_pipeline(&mut conn, &cwd_key, &pipeline_id, "paused")
            .expect_err("unknown status should fail");
        assert!(err.to_string().contains("final_status must be one of"));
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "final_status"
        ));

        let err = store
            .create_pipeline(&mut conn, &workspace, &cwd_key, "Task", Some("not-json"))
            .expect_err("invalid JSON should fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "stages_snapshot_json"
        ));

        Ok(())
    }

    #[test]
    fn missing_ledger_resources_return_typed_errors() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("missing-resources");
        let cwd_key = workspace_path_key(&workspace)?;

        let pipeline_error = store
            .start_pipeline(&mut conn, &cwd_key, "missing-pipeline")
            .expect_err("missing pipeline should fail");
        assert!(matches!(
            pipeline_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "pipeline"
        ));

        let entry_error = store
            .finish_stage_entry(&mut conn, &cwd_key, 999, "completed", None)
            .expect_err("missing stage entry should fail");
        assert!(matches!(
            entry_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "pipeline_stage_entry"
        ));

        Ok(())
    }

    #[test]
    fn lifecycle_full_chain_advances_deterministically() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("lifecycle-chain");
        let cwd_key = workspace_path_key(&workspace)?;
        let stages = Some(r#"[{"id":"intake"},{"id":"design"},{"id":"coding"},{"id":"review"}]"#);
        let summary = store.create_pipeline_with_intake(
            &mut conn,
            &workspace,
            &cwd_key,
            "Chain task",
            stages,
        )?;
        let pipeline_id = summary.pipeline_id;

        let initial = store.query_lifecycle(&mut conn, &cwd_key, &workspace, &pipeline_id)?;
        assert_eq!(initial.phase, "executing");
        assert_eq!(initial.revision, 1);
        assert_eq!(initial.active_stage_id.as_deref(), Some("intake"));
        assert_eq!(initial.available_actions, vec!["complete-stage"]);

        let intake_done = store.mutate_lifecycle(
            &mut conn,
            &cwd_key,
            &workspace,
            &lifecycle_mutation(&workspace, &pipeline_id, 1, "complete-stage", None),
        )?;
        assert_eq!(intake_done.lifecycle.phase, "executing");
        assert_eq!(intake_done.lifecycle.revision, 2);
        assert_eq!(
            intake_done.lifecycle.active_stage_id.as_deref(),
            Some("design")
        );
        assert_eq!(intake_done.detail.entries.len(), 2);
        assert_eq!(intake_done.detail.entries[1].stage_id, "design");
        assert_eq!(intake_done.detail.entries[1].outcome, "running");
        assert_eq!(intake_done.detail.entries[0].outcome, "completed");
        assert!(intake_done.detail.entries[0].ended_at.is_some());

        let design_done = store.mutate_lifecycle(
            &mut conn,
            &cwd_key,
            &workspace,
            &lifecycle_mutation(&workspace, &pipeline_id, 2, "complete-stage", None),
        )?;
        assert_eq!(design_done.lifecycle.phase, "executing");
        assert_eq!(
            design_done.lifecycle.active_stage_id.as_deref(),
            Some("coding")
        );

        let coding_done = store.mutate_lifecycle(
            &mut conn,
            &cwd_key,
            &workspace,
            &lifecycle_mutation(&workspace, &pipeline_id, 3, "complete-stage", None),
        )?;
        assert_eq!(coding_done.lifecycle.phase, "reviewing");
        assert_eq!(
            coding_done.lifecycle.active_stage_id.as_deref(),
            Some("review")
        );
        assert_eq!(
            coding_done.lifecycle.available_actions,
            vec!["complete-stage", "reject-review"]
        );

        let rejected = store.mutate_lifecycle(
            &mut conn,
            &cwd_key,
            &workspace,
            &lifecycle_mutation(
                &workspace,
                &pipeline_id,
                4,
                "reject-review",
                Some("请补齐回归测试。"),
            ),
        )?;
        assert_eq!(rejected.lifecycle.phase, "rejected");
        assert_eq!(rejected.lifecycle.revision, 5);
        assert_eq!(
            rejected.lifecycle.rejection_reason.as_deref(),
            Some("请补齐回归测试。")
        );
        let last = rejected.detail.entries.last().expect("last entry");
        assert_eq!(last.outcome, "rejected");
        assert_eq!(last.summary.as_deref(), Some("请补齐回归测试。"));

        let retrying = store.mutate_lifecycle(
            &mut conn,
            &cwd_key,
            &workspace,
            &lifecycle_mutation(&workspace, &pipeline_id, 5, "retry-stage", None),
        )?;
        assert_eq!(retrying.lifecycle.phase, "retrying");
        assert_eq!(retrying.lifecycle.revision, 6);
        assert_eq!(
            retrying.lifecycle.active_stage_id.as_deref(),
            Some("coding")
        );
        let retry_entry = retrying.detail.entries.last().expect("retry entry");
        assert_eq!(retry_entry.stage_id, "coding");
        assert_eq!(retry_entry.retry_count, 1);
        assert_eq!(retry_entry.summary.as_deref(), Some("请补齐回归测试。"));
        assert_eq!(retrying.detail.pipeline.pipeline_status, "running");
        assert!(retrying.detail.pipeline.finished_at.is_none());

        let coding_again = store.mutate_lifecycle(
            &mut conn,
            &cwd_key,
            &workspace,
            &lifecycle_mutation(&workspace, &pipeline_id, 6, "complete-stage", None),
        )?;
        assert_eq!(coding_again.lifecycle.phase, "reviewing");
        assert_eq!(
            coding_again.lifecycle.active_stage_id.as_deref(),
            Some("review")
        );

        let completed = store.mutate_lifecycle(
            &mut conn,
            &cwd_key,
            &workspace,
            &lifecycle_mutation(&workspace, &pipeline_id, 7, "complete-stage", None),
        )?;
        assert_eq!(completed.lifecycle.phase, "completed");
        assert_eq!(completed.lifecycle.revision, 8);
        assert_eq!(completed.lifecycle.active_stage_id, None);
        assert_eq!(completed.lifecycle.available_actions, vec!["apply-result"]);
        assert_eq!(completed.detail.pipeline.pipeline_status, "completed");
        assert!(completed.detail.pipeline.finished_at.is_some());
        assert_eq!(
            completed.detail.entries.last().expect("last entry").outcome,
            "completed"
        );

        let applied = store.mutate_lifecycle(
            &mut conn,
            &cwd_key,
            &workspace,
            &lifecycle_mutation(&workspace, &pipeline_id, 8, "apply-result", None),
        )?;
        assert_eq!(applied.lifecycle.phase, "applied");
        assert_eq!(applied.lifecycle.revision, 9);
        assert!(applied.lifecycle.available_actions.is_empty());
        assert!(applied.lifecycle.applied_at.is_some());
        let apply_entry = applied.detail.entries.last().expect("apply entry");
        assert_eq!(apply_entry.stage_id, "apply");
        assert_eq!(apply_entry.outcome, "completed");
        assert_eq!(
            apply_entry.started_at,
            apply_entry
                .ended_at
                .as_deref()
                .expect("ended apply receipt")
        );
        assert!(apply_entry
            .summary
            .as_deref()
            .is_some_and(|summary| summary.contains("未写入工作空间")));
        assert_eq!(applied.summary.last_stage_id.as_deref(), Some("apply"));
        assert_eq!(
            applied.summary.entry_count,
            applied.detail.entries.len() as i64
        );

        let snapshot = store.query_lifecycle(&mut conn, &cwd_key, &workspace, &pipeline_id)?;
        assert_eq!(snapshot.phase, "applied");
        assert_eq!(snapshot.revision, 9);
        Ok(())
    }

    #[test]
    fn lifecycle_seeds_legacy_pipelines_from_their_ledger_state() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("lifecycle-seeds");
        let cwd_key = workspace_path_key(&workspace)?;

        // A created pipeline with no entries seeds as idle with no actions.
        let created_id =
            store.create_pipeline(&mut conn, &workspace, &cwd_key, "Created task", None)?;
        let created = store.query_lifecycle(&mut conn, &cwd_key, &workspace, &created_id)?;
        assert_eq!(created.phase, "idle");
        assert_eq!(created.revision, 1);
        assert!(created.active_stage_id.is_none());
        assert!(created.available_actions.is_empty());

        // A running pipeline from the legacy low-level flow seeds as executing.
        let running_id =
            store.create_pipeline(&mut conn, &workspace, &cwd_key, "Running task", None)?;
        store.start_pipeline(&mut conn, &cwd_key, &running_id)?;
        store.append_stage_entry(&mut conn, &cwd_key, &running_id, "intake", None, None, None)?;
        let running = store.query_lifecycle(&mut conn, &cwd_key, &workspace, &running_id)?;
        assert_eq!(running.phase, "executing");
        assert_eq!(running.active_stage_id.as_deref(), Some("intake"));

        // A rejected entry with a summary seeds the rejected phase.
        let rejected_id =
            store.create_pipeline(&mut conn, &workspace, &cwd_key, "Rejected task", None)?;
        store.start_pipeline(&mut conn, &cwd_key, &rejected_id)?;
        let entry_id = store.append_stage_entry(
            &mut conn,
            &cwd_key,
            &rejected_id,
            "review",
            None,
            None,
            None,
        )?;
        store.finish_stage_entry(
            &mut conn,
            &cwd_key,
            entry_id,
            "rejected",
            Some("方案需要返工。"),
        )?;
        let rejected = store.query_lifecycle(&mut conn, &cwd_key, &workspace, &rejected_id)?;
        assert_eq!(rejected.phase, "rejected");
        assert_eq!(rejected.active_stage_id.as_deref(), Some("review"));
        assert_eq!(rejected.rejection_reason.as_deref(), Some("方案需要返工。"));
        assert_eq!(rejected.available_actions, vec!["retry-stage"]);

        // A completed pipeline seeds the completed phase.
        let done_id = store.create_pipeline(&mut conn, &workspace, &cwd_key, "Done task", None)?;
        store.start_pipeline(&mut conn, &cwd_key, &done_id)?;
        let done_entry =
            store.append_stage_entry(&mut conn, &cwd_key, &done_id, "intake", None, None, None)?;
        store.finish_stage_entry(&mut conn, &cwd_key, done_entry, "completed", Some("ok"))?;
        store.finish_pipeline(&mut conn, &cwd_key, &done_id, "completed")?;
        let done = store.query_lifecycle(&mut conn, &cwd_key, &workspace, &done_id)?;
        assert_eq!(done.phase, "completed");
        assert_eq!(done.available_actions, vec!["apply-result"]);

        // Ledger data is never rewritten by seeding.
        let detail = store.query_pipeline_detail(&conn, &cwd_key, &running_id)?;
        assert_eq!(detail.entries.len(), 1);
        assert_eq!(detail.entries[0].outcome, "running");
        Ok(())
    }

    #[test]
    fn lifecycle_rejects_invalid_actions_revisions_and_reasons() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("lifecycle-invalid");
        let cwd_key = workspace_path_key(&workspace)?;
        let summary = store.create_pipeline_with_intake(
            &mut conn,
            &workspace,
            &cwd_key,
            "Invalid task",
            None,
        )?;
        let pipeline_id = summary.pipeline_id;

        let oversized_reason = "x".repeat(super::PIPELINE_REJECTION_REASON_MAX_UTF16 + 1);
        let cases: Vec<(&str, i64, Option<&str>, &str)> = vec![
            // action not available in the executing phase
            ("apply-result", 1, None, "action"),
            // stale revision
            ("complete-stage", 9, None, "expectedRevision"),
            // rejection reason required / invalid for reject-review
            ("reject-review", 1, None, "rejectionReason"),
            ("reject-review", 1, Some("   "), "rejectionReason"),
            ("reject-review", 1, Some("  untrimmed  "), "rejectionReason"),
            (
                "reject-review",
                1,
                Some(&oversized_reason),
                "rejectionReason",
            ),
            // a reason is forbidden for every other action
            ("complete-stage", 1, Some("not allowed"), "rejectionReason"),
            // unknown action
            ("cancel-pipeline", 1, None, "action"),
            // non-positive revision
            ("complete-stage", 0, None, "expectedRevision"),
        ];
        for (action, revision, reason, expected_field) in cases {
            let error = store
                .mutate_lifecycle(
                    &mut conn,
                    &cwd_key,
                    &workspace,
                    &lifecycle_mutation(&workspace, &pipeline_id, revision, action, reason),
                )
                .expect_err("invalid lifecycle input must fail");
            assert!(
                matches!(
                    error.downcast_ref::<ServiceError>(),
                    Some(ServiceError::Validation { field, .. })
                        if *field == expected_field
                ),
                "expected validation on {expected_field} for {action:?}, got {error:?}"
            );
        }

        // None of the failures may advance the state.
        let after = store.query_lifecycle(&mut conn, &cwd_key, &workspace, &pipeline_id)?;
        assert_eq!(after.phase, "executing");
        assert_eq!(after.revision, 1);
        Ok(())
    }

    #[test]
    fn lifecycle_enforces_workspace_scope_and_the_active_path_guard() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace_a = test_workspace("lifecycle-scope-a");
        let workspace_b = test_workspace("lifecycle-scope-b");
        let key_a = workspace_path_key(&workspace_a)?;
        let key_b = workspace_path_key(&workspace_b)?;
        let pipeline_a =
            store.create_pipeline_with_intake(&mut conn, &workspace_a, &key_a, "A task", None)?;
        let pipeline_b =
            store.create_pipeline_with_intake(&mut conn, &workspace_b, &key_b, "B task", None)?;

        // Another workspace's pipeline is invisible: not found, not leaked.
        let hidden = store
            .query_lifecycle(&mut conn, &key_a, &workspace_a, &pipeline_b.pipeline_id)
            .expect_err("cross-workspace lifecycle must be hidden");
        assert!(matches!(
            hidden.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "pipeline"
        ));
        let hidden_mutation = store
            .mutate_lifecycle(
                &mut conn,
                &key_a,
                &workspace_a,
                &lifecycle_mutation(
                    &workspace_a,
                    &pipeline_b.pipeline_id,
                    1,
                    "complete-stage",
                    None,
                ),
            )
            .expect_err("cross-workspace lifecycle mutation must be hidden");
        assert!(matches!(
            hidden_mutation.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "pipeline"
        ));

        // The active path guard: the same workspace key but a different path
        // string is rejected even though the pipeline row would be visible.
        let wrong_path = store
            .query_lifecycle(&mut conn, &key_a, &workspace_b, &pipeline_a.pipeline_id)
            .expect_err("lifecycle workspace must match the pipeline cwd");
        assert!(matches!(
            wrong_path.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "workspacePath"
        ));
        let wrong_path_mutation = store
            .mutate_lifecycle(
                &mut conn,
                &key_a,
                &workspace_b,
                &lifecycle_mutation(
                    &workspace_b,
                    &pipeline_a.pipeline_id,
                    1,
                    "complete-stage",
                    None,
                ),
            )
            .expect_err("lifecycle mutation workspace must match the pipeline cwd");
        assert!(matches!(
            wrong_path_mutation.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "workspacePath"
        ));

        // Each workspace still advances its own lifecycle independently.
        store.mutate_lifecycle(
            &mut conn,
            &key_b,
            &workspace_b,
            &lifecycle_mutation(
                &workspace_b,
                &pipeline_b.pipeline_id,
                1,
                "complete-stage",
                None,
            ),
        )?;
        let a_after =
            store.query_lifecycle(&mut conn, &key_a, &workspace_a, &pipeline_a.pipeline_id)?;
        assert_eq!(a_after.revision, 1);
        let b_after =
            store.query_lifecycle(&mut conn, &key_b, &workspace_b, &pipeline_b.pipeline_id)?;
        assert_eq!(b_after.revision, 2);
        Ok(())
    }

    #[test]
    fn lifecycle_state_survives_database_reopen() -> anyhow::Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        let workspace_dir = root.path().join("workspace");
        std::fs::create_dir_all(&workspace_dir)?;
        let workspace = workspace_dir.to_string_lossy().to_string();
        let cwd_key = workspace_path_key(&workspace)?;
        let pipeline_id;
        {
            let db = AppDatabase::open_at(data_dir.clone())?;
            let store = PipelineLedgerStore::new(db.chat_history_path());
            let summary = db.with_chat_history_mut(|conn| {
                store.create_pipeline_with_intake(conn, &workspace, &cwd_key, "Persist task", None)
            })?;
            pipeline_id = summary.pipeline_id;
            db.with_chat_history_mut(|conn| {
                store.mutate_lifecycle(
                    conn,
                    &cwd_key,
                    &workspace,
                    &lifecycle_mutation(&workspace, &pipeline_id, 1, "complete-stage", None),
                )
            })?;
        }

        let reopened = AppDatabase::open_at(data_dir)?;
        let store = PipelineLedgerStore::new(reopened.chat_history_path());
        let snapshot = reopened.with_chat_history_mut(|conn| {
            store.query_lifecycle(conn, &cwd_key, &workspace, &pipeline_id)
        })?;
        assert_eq!(snapshot.phase, "executing");
        assert_eq!(snapshot.revision, 2);
        assert_eq!(snapshot.active_stage_id.as_deref(), Some("design"));
        let detail = reopened
            .with_chat_history(|conn| store.query_pipeline_detail(conn, &cwd_key, &pipeline_id))?;
        assert_eq!(detail.entries.len(), 2);
        Ok(())
    }

    #[test]
    fn lifecycle_mutation_rolls_back_when_the_apply_insert_fails() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("lifecycle-rollback");
        let cwd_key = workspace_path_key(&workspace)?;
        let stages = Some(r#"[{"id":"intake"},{"id":"design"},{"id":"coding"},{"id":"review"}]"#);
        let summary = store.create_pipeline_with_intake(
            &mut conn,
            &workspace,
            &cwd_key,
            "Rollback task",
            stages,
        )?;
        let pipeline_id = summary.pipeline_id;
        for revision in 1..=4 {
            store.mutate_lifecycle(
                &mut conn,
                &cwd_key,
                &workspace,
                &lifecycle_mutation(&workspace, &pipeline_id, revision, "complete-stage", None),
            )?;
        }

        conn.execute_batch(
            "CREATE TRIGGER fail_apply_receipt
             BEFORE INSERT ON pipeline_ledger_entry
             WHEN NEW.stage_id = 'apply'
             BEGIN
                 SELECT RAISE(ABORT, 'injected apply failure');
             END;",
        )?;
        let error = store
            .mutate_lifecycle(
                &mut conn,
                &cwd_key,
                &workspace,
                &lifecycle_mutation(&workspace, &pipeline_id, 5, "apply-result", None),
            )
            .expect_err("apply must fail after the injected trigger");
        assert!(
            error.to_string().contains("apply receipt entry"),
            "expected the apply insert context, got {error:?}"
        );

        let after = store.query_lifecycle(&mut conn, &cwd_key, &workspace, &pipeline_id)?;
        assert_eq!(after.phase, "completed");
        assert_eq!(after.revision, 5);
        let detail = store.query_pipeline_detail(&conn, &cwd_key, &pipeline_id)?;
        assert_eq!(
            detail.entries.last().expect("last entry").stage_id,
            "review"
        );
        assert_eq!(detail.entries.len(), 4);
        Ok(())
    }

    #[test]
    fn pipeline_detail_bounds_the_entry_page_and_keeps_the_newest_entry() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("detail-bound");
        let cwd_key = workspace_path_key(&workspace)?;
        let pipeline_id =
            store.create_pipeline(&mut conn, &workspace, &cwd_key, "Bounded task", None)?;
        seed_pipeline_entries(&conn, &pipeline_id, MAX_PIPELINE_DETAIL_ENTRIES + 70)?;

        let detail = store.query_pipeline_detail(&conn, &cwd_key, &pipeline_id)?;
        assert_eq!(detail.entries.len(), MAX_PIPELINE_DETAIL_ENTRIES);
        assert!(detail.has_more);
        // The bound drops the oldest history but the consumer order is unchanged:
        // oldest-first, ending on the true latest entry.
        assert_eq!(
            detail
                .entries
                .iter()
                .map(|entry| entry.id)
                .collect::<Vec<_>>(),
            (71..=120).collect::<Vec<i64>>()
        );
        assert_eq!(detail.entries[0].stage_id, "stage-70");
        assert_eq!(detail.entries[49].stage_id, "stage-119");

        // The newest entry surviving is what the frontend invariants need:
        // `pipeline_summary_from_detail` derives `last_stage_id`/`last_outcome`
        // from `entries.last()`, and the lifecycle's active Stage comes from the
        // true latest state, so both must agree on `stage-119`.
        let summary = pipeline_summary_from_detail(&detail);
        assert_eq!(summary.last_stage_id.as_deref(), Some("stage-119"));
        assert_eq!(summary.last_outcome.as_deref(), Some("running"));
        // `entryCount` must carry the RETURNED count, never the true total: the
        // TS validator rejects a summary whose `entryCount` differs from
        // `detail.entries.length`.
        assert_eq!(summary.entry_count, detail.entries.len() as i64);

        let lifecycle = store.query_lifecycle(&mut conn, &cwd_key, &workspace, &pipeline_id)?;
        assert_eq!(lifecycle.active_stage_id.as_deref(), Some("stage-119"));
        assert_eq!(
            lifecycle.active_stage_id.as_deref(),
            detail.entries.last().map(|entry| entry.stage_id.as_str())
        );
        Ok(())
    }

    #[test]
    fn pipeline_detail_reports_a_complete_page_at_the_entry_bound() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("detail-bound-exact");
        let cwd_key = workspace_path_key(&workspace)?;
        let pipeline_id =
            store.create_pipeline(&mut conn, &workspace, &cwd_key, "Exact task", None)?;
        // Exactly the bound: the extra row that would flag truncation is absent,
        // so a pipeline at the limit behaves exactly as it did before the bound.
        seed_pipeline_entries(&conn, &pipeline_id, MAX_PIPELINE_DETAIL_ENTRIES)?;

        let detail = store.query_pipeline_detail(&conn, &cwd_key, &pipeline_id)?;
        assert_eq!(detail.entries.len(), MAX_PIPELINE_DETAIL_ENTRIES);
        assert!(!detail.has_more);
        assert_eq!(detail.entries[0].stage_id, "stage-0");
        assert_eq!(detail.entries[49].stage_id, "stage-49");
        Ok(())
    }

    #[test]
    fn bounded_entry_read_seeds_the_lifecycle_from_the_true_latest_entry() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("entry-bound");
        let cwd_key = workspace_path_key(&workspace)?;
        let pipeline_id =
            store.create_pipeline(&mut conn, &workspace, &cwd_key, "Seeded task", None)?;
        seed_pipeline_entries(&conn, &pipeline_id, MAX_PIPELINE_ENTRIES + 70)?;

        // The true latest entry, read without the bounded helper.
        let (true_latest_stage, true_latest_outcome): (String, String) = conn
            .query_row(
                "SELECT stage_id, outcome FROM pipeline_ledger_entry
                 WHERE pipeline_id = ?1
                 ORDER BY started_at DESC, id DESC
                 LIMIT 1",
                rusqlite::params![pipeline_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
        assert_eq!(true_latest_stage, "stage-119");

        // The bounded read returns the newest 50 in chronological order, ending
        // on the true latest entry...
        let entries = query_pipeline_entries(&conn, &cwd_key, &pipeline_id)?;
        assert_eq!(entries.len(), MAX_PIPELINE_ENTRIES);
        assert_eq!(entries[0].stage_id, "stage-70");
        let last = entries.last().expect("last entry");
        assert_eq!(last.stage_id, true_latest_stage);
        assert_eq!(last.outcome, true_latest_outcome);

        // ...so the lifecycle seeded from it - and persisted into
        // `pipeline_lifecycle` - is exactly what the true latest entry implies.
        let seeded = store.query_lifecycle(&mut conn, &cwd_key, &workspace, &pipeline_id)?;
        assert_eq!(seeded.phase, "executing");
        assert_eq!(
            seeded.active_stage_id.as_deref(),
            Some(true_latest_stage.as_str())
        );
        Ok(())
    }

    /// Seeds `count` ledger entries with strictly increasing timestamps and
    /// Stage ids (`stage-0` .. `stage-{count-1}`), the newest left running, so
    /// the true latest entry is unambiguous without relying on insertion order.
    fn seed_pipeline_entries(
        conn: &Connection,
        pipeline_id: &str,
        count: usize,
    ) -> anyhow::Result<()> {
        for index in 0..count {
            let started_at = format!("2026-01-01T00:{:02}:{:02}.000Z", index / 60, index % 60);
            let is_last = index + 1 == count;
            conn.execute(
                "INSERT INTO pipeline_ledger_entry (
                    pipeline_id, stage_id, started_at, ended_at, outcome
                 ) VALUES (?1, ?2, ?3, ?4, ?5)",
                rusqlite::params![
                    pipeline_id,
                    format!("stage-{index}"),
                    started_at.as_str(),
                    if is_last { None } else { Some(started_at.as_str()) },
                    if is_last { "running" } else { "completed" },
                ],
            )?;
        }
        Ok(())
    }

    fn lifecycle_mutation(
        workspace: &str,
        pipeline_id: &str,
        revision: i64,
        action: &str,
        rejection_reason: Option<&str>,
    ) -> MutatePipelineLifecycleRequest {
        MutatePipelineLifecycleRequest {
            workspace_path: workspace.to_owned(),
            pipeline_id: pipeline_id.to_owned(),
            expected_revision: revision,
            action: action.to_owned(),
            rejection_reason: rejection_reason.map(str::to_owned),
        }
    }

    fn test_workspace(name: &str) -> String {
        std::env::temp_dir()
            .join("nonacode-ledger-tests")
            .join(name)
            .to_string_lossy()
            .into_owned()
    }

    fn migrated_connection() -> anyhow::Result<Connection> {
        let mut conn = Connection::open_in_memory()?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        chat_history_migrations().to_latest(&mut conn)?;
        Ok(conn)
    }
