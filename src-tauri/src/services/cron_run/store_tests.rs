//! Unit tests for the store in this directory, split out of `store.rs` (#11).
//!
//! Declared from `store.rs` via `#[path]`, so `super` is still the store module and the
//! `use super::*` in here resolves exactly as it did inline.

use chrono::{Duration, NaiveDateTime};
use tempfile::TempDir;

use super::*;
use crate::db::AppDatabase;

fn fixed_now(iso: &str) -> DateTime<Utc> {
    NaiveDateTime::parse_from_str(iso, "%Y-%m-%dT%H:%M:%S%.fZ")
        .expect("valid fixed now")
        .and_utc()
}

fn fixture() -> (TempDir, AppDatabase, CronRunStore) {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    crate::services::provider_model_settings::store::seed_provider_fixture(&db)
        .expect("seed provider fixture");
    let store = CronRunStore::with_now(|| fixed_now("2026-07-23T10:00:00.000Z"));
    (temp_dir, db, store)
}

fn run_input(
    task_id: &str,
    catalog_revision: i64,
    task_revision: i64,
) -> CronRunMutationInputDto {
    CronRunMutationInputDto::Run {
        task_id: task_id.to_owned(),
        expected_catalog_revision: catalog_revision,
        expected_task_revision: task_revision,
        trigger: "manual".to_owned(),
    }
}

fn retry_input(
    task_id: &str,
    catalog_revision: i64,
    task_revision: i64,
    original_run_id: &str,
) -> CronRunMutationInputDto {
    CronRunMutationInputDto::Retry {
        task_id: task_id.to_owned(),
        expected_catalog_revision: catalog_revision,
        expected_task_revision: task_revision,
        original_run_id: original_run_id.to_owned(),
        trigger: "retry".to_owned(),
    }
}

fn find_run<'a>(snapshot: &'a CronRunSnapshotDto, id: &str) -> &'a CronRunDto {
    snapshot
        .runs
        .iter()
        .find(|run| run.id == id)
        .expect("run exists")
}

#[test]
fn loads_the_seeded_history_with_persisted_capabilities() -> Result<()> {
    let (_dir, db, store) = fixture();
    let snapshot = store.load(&db, None, None)?;
    assert_eq!(snapshot.history_revision, 1);
    assert_eq!(snapshot.capabilities.adapter, "tauri");
    assert_eq!(snapshot.capabilities.persistence, "config");
    assert_eq!(snapshot.capabilities.execution, "simulated");
    assert_eq!(snapshot.runs.len(), 3);

    let bash = find_run(&snapshot, "cron-run-bash-1");
    assert_eq!(bash.task_id, "cron-workspace-check");
    assert_eq!(bash.status, "succeeded");
    assert_eq!(bash.trigger, "manual");
    assert_eq!(bash.retry_of, None);
    assert_eq!(bash.duration_ms, 18);
    assert_eq!(
        bash.result,
        Some(CronRunResultDto::Bash {
            exit_code: 0,
            summary: "Mock Bash action completed in 18 ms.".to_owned(),
        })
    );
    assert_eq!(bash.failure, None);
    assert_eq!(bash.handoff, None);
    assert_eq!(bash.logs.len(), 1);
    assert_eq!(bash.logs[0].level, "info");

    let http = find_run(&snapshot, "cron-run-http-1");
    assert_eq!(http.status, "failed");
    assert_eq!(http.result, None);
    assert_eq!(
        http.failure.as_ref().map(|failure| failure.code.as_str()),
        Some("SIMULATED_HTTP_FAILURE")
    );
    assert!(http
        .failure
        .as_ref()
        .is_some_and(|failure| failure.retryable));

    let prompt = find_run(&snapshot, "cron-run-prompt-1");
    assert!(matches!(
        prompt.result,
        Some(CronRunResultDto::Prompt {
            handoff_available: true,
            ..
        })
    ));
    Ok(())
}

#[test]
fn filters_history_by_task_and_status() -> Result<()> {
    let (_dir, db, store) = fixture();
    let by_task = store.load(&db, Some("cron-workspace-check".to_owned()), None)?;
    assert_eq!(
        by_task.filter.task_id.as_deref(),
        Some("cron-workspace-check")
    );
    assert_eq!(by_task.runs.len(), 1);
    assert_eq!(by_task.runs[0].id, "cron-run-bash-1");

    let failed = store.load(&db, None, Some("failed".to_owned()))?;
    assert_eq!(failed.runs.len(), 1);
    assert_eq!(failed.runs[0].id, "cron-run-http-1");

    let both = store.load(
        &db,
        Some("cron-workspace-check".to_owned()),
        Some("succeeded".to_owned()),
    )?;
    assert_eq!(both.runs.len(), 1);
    assert!(both
        .runs
        .iter()
        .all(|run| run.task_id == "cron-workspace-check"));

    let invalid_status = store
        .load(&db, None, Some("running".to_owned()))
        .expect_err("invalid status must be rejected");
    assert!(matches!(
        invalid_status.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "status"
    ));
    Ok(())
}

#[test]
fn history_bounds_the_run_page_and_reports_older_runs() -> Result<()> {
    let (_dir, db, store) = fixture();
    // Three fixture runs plus 52 seeded ones = 55, i.e. more than one page. The
    // seeded rows are ordered so bulk-51 is the newest and bulk-0 the oldest.
    seed_bulk_runs(&db, 52)?;
    let snapshot = store.load(&db, None, None)?;
    assert_eq!(snapshot.runs.len(), MAX_RUN_HISTORY);
    assert!(snapshot.has_more);
    // `ORDER BY completed_at DESC, id DESC` is already the "keep the newest"
    // direction, so the page starts at the newest run...
    assert_eq!(snapshot.runs[0].id, "cron-run-bulk-51");
    assert_eq!(snapshot.runs[MAX_RUN_HISTORY - 1].id, "cron-run-bulk-2");
    // ...and the bound drops the *oldest* runs, never the newest: bulk-1/bulk-0
    // and every fixture run fall outside the page.
    assert!(!snapshot.runs.iter().any(|run| run.id == "cron-run-bulk-1"));
    assert!(!snapshot.runs.iter().any(|run| run.id == "cron-run-bulk-0"));
    assert!(!snapshot
        .runs
        .iter()
        .any(|run| run.id == "cron-run-prompt-1"));

    // The bound applies *after* the SQL filter, not to a prefix of the table: the
    // task filter sees 53 matching rows (52 bulk plus the fixture Bash run) and
    // still returns the newest 50 of them.
    let by_task = store.load(&db, Some("cron-workspace-check".to_owned()), None)?;
    assert_eq!(by_task.runs.len(), MAX_RUN_HISTORY);
    assert!(by_task.has_more);
    assert_eq!(by_task.runs[0].id, "cron-run-bulk-51");
    assert!(!by_task.runs.iter().any(|run| run.id == "cron-run-bash-1"));
    Ok(())
}

#[test]
fn history_reports_a_complete_page_at_the_run_bound() -> Result<()> {
    let (_dir, db, store) = fixture();
    // Exactly the page bound: three fixture runs plus 47 seeded ones = 50, so
    // nothing is dropped and the flag stays false.
    seed_bulk_runs(&db, 47)?;
    let snapshot = store.load(&db, None, None)?;
    assert_eq!(snapshot.runs.len(), MAX_RUN_HISTORY);
    assert!(!snapshot.has_more);
    assert_eq!(snapshot.runs[0].id, "cron-run-bulk-46");
    // A history at the bound is still complete: the oldest run is present.
    assert!(snapshot
        .runs
        .iter()
        .any(|run| run.id == "cron-run-bash-1"));
    Ok(())
}

/// Seeds `count` extra runs whose `completed_at` increases with the index, so
/// the newest seeded run is `cron-run-bulk-{count - 1}` and the oldest is
/// `cron-run-bulk-0`. The rows are inserted directly (rather than through
/// `run`) so the page bound is exercised without paying for `count` simulated
/// executions, and they mirror the seed shape `insert_seed_run` writes so
/// `validate_snapshot` still accepts them.
fn seed_bulk_runs(db: &AppDatabase, count: usize) -> Result<()> {
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start bulk Cron run seed")?;
        let base = fixed_now("2026-07-18T00:00:00.000Z");
        for index in 0..count {
            let timestamp = iso_millis_z(&(base + Duration::seconds(index as i64)));
            let logs_json = format!(
                "[{{\"timestamp\":\"{timestamp}\",\"level\":\"info\",\"message\":\"Seeded bulk run.\"}}]"
            );
            transaction
                .execute(
                    "INSERT INTO cron_run (
                        id, task_id, task_revision, attempt, trigger, retry_of, status,
                        started_at, completed_at, duration_ms, logs_json, result_json,
                        failure_json, handoff_json
                     ) VALUES (?1, 'cron-workspace-check', 1, ?2, 'manual', NULL, 'succeeded',
                               ?3, ?3, 10, ?4, ?5, NULL, NULL)",
                    params![
                        format!("cron-run-bulk-{index}"),
                        index as i64 + 1,
                        timestamp,
                        logs_json,
                        "{\"kind\":\"bash\",\"exitCode\":0,\"summary\":\"Seeded bulk run completed.\"}",
                    ],
                )
                .context("seed bulk Cron run")?;
        }
        transaction.commit().context("commit bulk Cron run seed")?;
        Ok(())
    })
}

#[test]
fn commits_a_simulated_bash_run_with_finite_consumption() -> Result<()> {
    let (_dir, db, store) = fixture();
    let before = store.load(&db, None, None)?;

    let result = store.run(&db, run_input("cron-workspace-check", 1, 1))?;
    assert_eq!(result.action, "run");
    assert_eq!(result.run.task_id, "cron-workspace-check");
    assert_eq!(result.run.status, "succeeded");
    assert_eq!(result.run.trigger, "manual");
    assert_eq!(result.run.retry_of, None);
    assert_eq!(result.run.attempt, 2);
    assert_eq!(result.run.duration_ms, 18);
    assert_eq!(result.run.started_at, "2026-07-23T10:00:00.000Z");
    assert_eq!(result.run.completed_at, "2026-07-23T10:00:00.000Z");

    let task = result
        .task_snapshot
        .tasks
        .iter()
        .find(|task| task.id == "cron-workspace-check")
        .expect("task exists");
    assert_eq!(task.revision, 2);
    assert_eq!(task.remaining_runs, Some(5));
    assert!(task.enabled);
    assert_eq!(
        task.next_run_at.as_deref(),
        Some("2026-07-23T10:30:00.000Z")
    );

    assert_eq!(result.history.history_revision, before.history_revision + 1);
    assert_eq!(result.history.runs.len(), before.runs.len() + 1);
    assert_eq!(result.history.runs[0].id, result.run.id);
    assert_eq!(result.run.id, result.history.runs[0].id);
    Ok(())
}

#[test]
fn commits_http_failures_and_chains_retries_with_attempt_increments() -> Result<()> {
    let (_dir, db, store) = fixture();
    let http_task_id = "cron-http-summary";
    // Enable the fixture HTTP task so it becomes runnable (revision 1 -> 2).
    db.with_config_mut(|connection| {
        let transaction = connection.transaction().context("enable http task")?;
        transaction
            .execute(
                "UPDATE cron_task SET revision = 2, enabled = 1,
                         next_run_at = '2026-07-24T09:15:00.000Z',
                         updated_at = '2026-07-23T10:00:00.000Z'
                 WHERE id = ?1",
                params![http_task_id],
            )
            .context("enable http task")?;
        transaction.commit().context("commit enablement")?;
        Ok(())
    })?;

    let first = store.run(&db, run_input(http_task_id, 1, 2))?;
    assert_eq!(first.run.status, "failed");
    assert_eq!(first.run.attempt, 2);
    assert_eq!(
        first
            .run
            .failure
            .as_ref()
            .map(|failure| failure.code.as_str()),
        Some("SIMULATED_HTTP_FAILURE")
    );
    // run -> simulated duration 18 even for a failing HTTP action.
    assert_eq!(first.run.duration_ms, 18);

    let current = first
        .task_snapshot
        .tasks
        .iter()
        .find(|task| task.id == http_task_id)
        .expect("task exists");
    assert_eq!(current.revision, 2);
    assert_eq!(current.remaining_runs, None);

    let retry = store.retry(&db, retry_input(http_task_id, 1, 2, &first.run.id))?;
    assert_eq!(retry.action, "retry");
    assert_eq!(retry.run.trigger, "retry");
    assert_eq!(retry.run.retry_of.as_deref(), Some(first.run.id.as_str()));
    assert_eq!(retry.run.attempt, first.run.attempt + 1);
    assert_eq!(retry.run.status, "failed");
    // originalRunId "cron-run-<uuid>" has even UTF-16 length (uuid 36 chars
    // plus the fixed 9-char prefix keeps parity with the Mock rule).
    assert!(retry.run.duration_ms == 24 || retry.run.duration_ms == 22);

    // The chain is fully traceable through history.
    let history = store.load(&db, None, None)?;
    let original = find_run(&history, &first.run.id);
    assert_eq!(original.status, "failed");
    let retried = find_run(&history, &retry.run.id);
    assert_eq!(retried.retry_of.as_deref(), Some(first.run.id.as_str()));
    Ok(())
}

#[test]
fn rejects_stale_revisions_unrunnable_tasks_and_invalid_retries() -> Result<()> {
    let (_dir, db, store) = fixture();

    let stale_catalog = store
        .run(&db, run_input("cron-workspace-check", 99, 1))
        .expect_err("stale catalog revision must fail");
    assert!(matches!(
        stale_catalog.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedCatalogRevision"
    ));

    let missing_task = store
        .run(&db, run_input("cron-missing", 1, 1))
        .expect_err("missing task must be classified");
    assert!(matches!(
        missing_task.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "task"
    ));

    let disabled = store
        .run(&db, run_input("cron-http-summary", 1, 1))
        .expect_err("disabled task must be rejected");
    assert!(matches!(
        disabled.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "enabled"
    ));

    // The fixture exhausted task is also disabled; the Mock checks the
    // enabled flag first (src/mocks/MockCronTaskStore.ts assertRunnable).
    let exhausted = store
        .run(&db, run_input("cron-prompt-review", 1, 1))
        .expect_err("disabled exhausted task must be rejected");
    assert!(matches!(
        exhausted.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "enabled"
    ));

    let missing_run = store
        .retry(
            &db,
            retry_input("cron-workspace-check", 1, 1, "cron-run-missing"),
        )
        .expect_err("missing original run must be classified");
    assert!(matches!(
        missing_run.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "run"
    ));

    let wrong_task = store
        .retry(
            &db,
            retry_input("cron-workspace-check", 1, 1, "cron-run-http-1"),
        )
        .expect_err("original run from another task must be rejected");
    assert!(matches!(
        wrong_task.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "run"
    ));

    let non_retryable = store
        .retry(
            &db,
            retry_input("cron-workspace-check", 1, 1, "cron-run-bash-1"),
        )
        .expect_err("succeeded run must not be retryable");
    assert!(matches!(
        non_retryable.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "run"
    ));
    Ok(())
}

#[test]
fn failed_operations_roll_back_atomically_without_partial_state() -> Result<()> {
    let (_dir, db, store) = fixture();
    let before = store.load(&db, None, None)?;
    let task_before =
        db.with_config(|connection| load_task(connection, "cron-workspace-check"))?;

    // A retry that fails after the retryable check (stale task revision)
    // must leave no run row and no history/task revision bump.
    let failed = store
        .retry(
            &db,
            retry_input("cron-workspace-check", 1, 99, "cron-run-http-1"),
        )
        .expect_err("stale task revision must fail");
    assert!(matches!(
        failed.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedTaskRevision"
    ));
    assert_eq!(store.load(&db, None, None)?, before);
    assert_eq!(
        db.with_config(|connection| load_task(connection, "cron-workspace-check"))?,
        task_before
    );
    Ok(())
}

#[test]
fn history_survives_reopen_without_re_execution() -> Result<()> {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    crate::services::provider_model_settings::store::seed_provider_fixture(&db)
        .expect("seed provider fixture");
    let store = CronRunStore::with_now(|| fixed_now("2026-07-23T10:00:00.000Z"));

    let first = store.run(&db, run_input("cron-workspace-check", 1, 1))?;
    let committed_history_revision = first.history.history_revision;
    let committed_count = first.history.runs.len();
    drop(db);

    // Reopen: the run is recoverable and nothing re-executes.
    let reopened =
        AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("reopen database");
    let store = CronRunStore::with_now(|| fixed_now("2026-07-23T10:05:00.000Z"));
    let restored = store.load(&reopened, None, None)?;
    assert_eq!(restored.history_revision, committed_history_revision);
    assert_eq!(restored.runs.len(), committed_count);
    assert!(restored.runs.iter().any(|run| run.id == first.run.id));
    assert_eq!(restored.runs[0].id, first.run.id);
    Ok(())
}

#[test]
fn reset_is_idempotent_and_restores_the_seed() -> Result<()> {
    let (_dir, db, store) = fixture();
    let initial = store.load(&db, None, None)?;
    let result = store.run(&db, run_input("cron-workspace-check", 1, 1))?;
    assert_eq!(
        result.history.history_revision,
        initial.history_revision + 1
    );

    store.reset(&db)?;
    let after_first = store.load(&db, None, None)?;
    assert_eq!(after_first, initial);
    assert_eq!(after_first.history_revision, 1);
    assert_eq!(after_first.runs.len(), 3);

    // Idempotent: a second reset produces the same history.
    store.reset(&db)?;
    assert_eq!(store.load(&db, None, None)?, initial);
    Ok(())
}

#[test]
fn validates_the_action_and_trigger_shapes() -> Result<()> {
    let (_dir, db, store) = fixture();
    let bad_trigger = store
        .run(
            &db,
            CronRunMutationInputDto::Run {
                task_id: "cron-workspace-check".to_owned(),
                expected_catalog_revision: 1,
                expected_task_revision: 1,
                trigger: "scheduled".to_owned(),
            },
        )
        .expect_err("manual trigger is required for run");
    assert!(matches!(
        bad_trigger.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "trigger"
    ));

    let bad_id = store
        .run(&db, run_input("Invalid ID", 1, 1))
        .expect_err("invalid task id must be rejected");
    assert!(matches!(
        bad_id.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "taskId"
    ));
    Ok(())
}

// =========================================================================
// Cron Prompt handoff (Task 7.2.2)
// =========================================================================

fn handoff_fixture() -> (
    TempDir,
    AppDatabase,
    CronRunStore,
    ConversationCatalogStore,
    ChatComposerStore,
) {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    crate::services::provider_model_settings::store::seed_provider_fixture(&db)
        .expect("seed provider fixture");
    let store = CronRunStore::with_now(|| fixed_now("2026-07-23T10:00:00.000Z"));
    let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
    let composer_store = ChatComposerStore::new();
    (temp_dir, db, store, conversation_store, composer_store)
}

fn workspace_path() -> String {
    std::env::temp_dir()
        .join("nonacode-cron-handoff-tests")
        .to_string_lossy()
        .into_owned()
}

fn handoff_input(
    run_id: &str,
    revision: i64,
    workspace: &str,
    conversation_id: Option<&str>,
) -> CronRunHandoffInputDto {
    CronRunHandoffInputDto {
        action: "handoff".to_owned(),
        run_id: run_id.to_owned(),
        expected_history_revision: revision,
        workspace_path: workspace.to_owned(),
        conversation_id: conversation_id.map(ToOwned::to_owned),
    }
}

fn transcript_messages(
    db: &AppDatabase,
    workspace: &str,
    conversation_id: &str,
) -> Result<Vec<crate::services::transcript::store::ChatMessageDto>> {
    let transcript =
        crate::services::transcript::store::ChatTranscriptStore::new(db.chat_history_path());
    let page = db.with_chat_history(|conn| {
        transcript.list_messages(conn, workspace, conversation_id, None, None)
    })?;
    Ok(page.items)
}

#[test]
fn handoff_creates_a_fixed_title_conversation_and_writes_the_prompt_message() -> Result<()> {
    let (_dir, db, store, conversation_store, composer_store) = handoff_fixture();
    let workspace = workspace_path();

    let result = store.handoff(
        &db,
        &conversation_store,
        &composer_store,
        handoff_input("cron-run-prompt-1", 1, &workspace, None),
    )?;

    assert_eq!(result.workspace_path, workspace);
    assert_eq!(result.run.id, "cron-run-prompt-1");
    assert_eq!(result.history.history_revision, 2);
    let handoff = result.run.handoff.expect("run carries a handoff");
    assert_eq!(handoff.workspace_path, workspace);
    assert_eq!(handoff.conversation_id, result.conversation_id);
    assert_eq!(handoff.message_id, result.message_id);
    assert_eq!(handoff.accepted_at, "2026-07-23T10:00:00.000Z");
    // The task snapshot is refreshed and still contains the Prompt task.
    assert!(result
        .task_snapshot
        .tasks
        .iter()
        .any(|task| task.id == "cron-prompt-review"));

    let page =
        db.with_chat_history(|conn| conversation_store.list(conn, &workspace, None, Some(50)))?;
    assert_eq!(page.total, 1);
    assert_eq!(page.items[0].id, result.conversation_id);
    assert_eq!(page.items[0].title, "Cron Prompt handoff");
    assert_eq!(
        page.active_conversation_id.as_deref(),
        Some(result.conversation_id.as_str())
    );

    let messages = transcript_messages(&db, &workspace, &result.conversation_id)?;
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0].id, result.message_id);
    assert_eq!(messages[0].role, PersistedChatRole::User);
    assert_eq!(
        messages[0].content,
        "Review the current workspace changes and summarize unresolved risks."
    );
    Ok(())
}

#[test]
fn handoff_selects_an_existing_conversation_without_creating_one() -> Result<()> {
    let (_dir, db, store, conversation_store, composer_store) = handoff_fixture();
    let workspace = workspace_path();
    let existing = db.with_chat_history_mut(|conn| {
        conversation_store.create(conn, &workspace, Some("Existing"))
    })?;

    let result = store.handoff(
        &db,
        &conversation_store,
        &composer_store,
        handoff_input("cron-run-prompt-1", 1, &workspace, Some(&existing.id)),
    )?;

    assert_eq!(result.conversation_id, existing.id);
    let page =
        db.with_chat_history(|conn| conversation_store.list(conn, &workspace, None, Some(50)))?;
    assert_eq!(page.total, 1, "select must not create a new conversation");
    let messages = transcript_messages(&db, &workspace, &existing.id)?;
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0].id, result.message_id);
    Ok(())
}

#[test]
fn handoff_replays_idempotently_without_duplicating_the_message() -> Result<()> {
    let (_dir, db, store, conversation_store, composer_store) = handoff_fixture();
    let workspace = workspace_path();

    let first = store.handoff(
        &db,
        &conversation_store,
        &composer_store,
        handoff_input("cron-run-prompt-1", 1, &workspace, None),
    )?;
    // Replay with the bumped history revision returns the recorded receipt
    // and appends no second message (R2 idempotency key = run.handoff).
    let replay = store.handoff(
        &db,
        &conversation_store,
        &composer_store,
        handoff_input(
            "cron-run-prompt-1",
            first.history.history_revision,
            &workspace,
            None,
        ),
    )?;

    assert_eq!(replay.conversation_id, first.conversation_id);
    assert_eq!(replay.message_id, first.message_id);
    assert_eq!(replay.run.handoff, first.run.handoff);
    assert_eq!(
        replay.history.history_revision,
        first.history.history_revision
    );
    let messages = transcript_messages(&db, &workspace, &first.conversation_id)?;
    assert_eq!(messages.len(), 1);
    Ok(())
}

#[test]
fn handoff_rejects_stale_revisions_and_ineligible_runs() -> Result<()> {
    let (_dir, db, store, conversation_store, composer_store) = handoff_fixture();
    let workspace = workspace_path();

    let stale = store
        .handoff(
            &db,
            &conversation_store,
            &composer_store,
            handoff_input("cron-run-prompt-1", 99, &workspace, None),
        )
        .expect_err("stale history revision must fail");
    assert!(matches!(
        stale.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedHistoryRevision"
    ));

    let bash = store
        .handoff(
            &db,
            &conversation_store,
            &composer_store,
            handoff_input("cron-run-bash-1", 1, &workspace, None),
        )
        .expect_err("non-Prompt run must not be handoff-able");
    assert!(matches!(
        bash.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "run"
    ));

    let missing_run = store
        .handoff(
            &db,
            &conversation_store,
            &composer_store,
            handoff_input("cron-run-missing", 1, &workspace, None),
        )
        .expect_err("missing run must be classified");
    assert!(matches!(
        missing_run.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "run"
    ));

    // Deleting the Prompt task (no FK from cron_run) makes the handoff
    // target unresolvable without touching the run history.
    db.with_config_mut(|conn| {
        conn.execute("DELETE FROM cron_task WHERE id = 'cron-prompt-review'", [])?;
        Ok::<_, anyhow::Error>(())
    })?;
    let missing_task = store
        .handoff(
            &db,
            &conversation_store,
            &composer_store,
            handoff_input("cron-run-prompt-1", 1, &workspace, None),
        )
        .expect_err("missing Prompt task must be classified");
    assert!(matches!(
        missing_task.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "task"
    ));
    Ok(())
}

#[test]
fn handoff_failures_leave_run_and_history_unchanged() -> Result<()> {
    let (_dir, db, store, conversation_store, composer_store) = handoff_fixture();
    let workspace = workspace_path();
    let before = store.load(&db, None, None)?;
    // A conversation owned by another workspace makes select fail with a
    // typed NotFound; the run's terminal state must not change (R3).
    let other = format!("{workspace}-other");
    let foreign = db.with_chat_history_mut(|conn| {
        conversation_store.create(conn, &other, Some("Foreign"))
    })?;
    let failed = store
        .handoff(
            &db,
            &conversation_store,
            &composer_store,
            handoff_input("cron-run-prompt-1", 1, &workspace, Some(&foreign.id)),
        )
        .expect_err("cross-workspace select must fail");
    assert!(matches!(
        failed.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
    ));
    assert_eq!(store.load(&db, None, None)?, before);
    assert!(db
        .with_config(|conn| load_run(conn, "cron-run-prompt-1"))?
        .and_then(|run| run.handoff)
        .is_none());
    Ok(())
}

#[test]
fn handoff_rejects_replay_with_mismatched_scope() -> Result<()> {
    let (_dir, db, store, conversation_store, composer_store) = handoff_fixture();
    let workspace = workspace_path();
    let first = store.handoff(
        &db,
        &conversation_store,
        &composer_store,
        handoff_input("cron-run-prompt-1", 1, &workspace, None),
    )?;
    let revision = first.history.history_revision;

    let other_workspace = format!("{workspace}-other");
    let bad_workspace = store
        .handoff(
            &db,
            &conversation_store,
            &composer_store,
            handoff_input("cron-run-prompt-1", revision, &other_workspace, None),
        )
        .expect_err("replay with a different workspace must fail");
    assert!(matches!(
        bad_workspace.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "workspacePath"
    ));

    let bad_conversation = store
        .handoff(
            &db,
            &conversation_store,
            &composer_store,
            handoff_input(
                "cron-run-prompt-1",
                revision,
                &workspace,
                Some("conversation-other"),
            ),
        )
        .expect_err("replay with a different conversation must fail");
    assert!(matches!(
        bad_conversation.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "conversationId"
    ));
    Ok(())
}

#[test]
fn validates_the_handoff_input_shapes() -> Result<()> {
    let (_dir, db, store, conversation_store, composer_store) = handoff_fixture();
    let workspace = workspace_path();
    let assert_field = |result: Result<CronRunHandoffResultDto>, field: &'static str| {
        let error = result.expect_err("invalid handoff input must fail");
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field: actual, .. }) if *actual == field
        ));
    };

    assert_field(
        store.handoff(
            &db,
            &conversation_store,
            &composer_store,
            CronRunHandoffInputDto {
                action: "run".to_owned(),
                run_id: "cron-run-prompt-1".to_owned(),
                expected_history_revision: 1,
                workspace_path: workspace.clone(),
                conversation_id: None,
            },
        ),
        "action",
    );
    assert_field(
        store.handoff(
            &db,
            &conversation_store,
            &composer_store,
            handoff_input("Invalid ID", 1, &workspace, None),
        ),
        "runId",
    );
    assert_field(
        store.handoff(
            &db,
            &conversation_store,
            &composer_store,
            handoff_input("cron-run-prompt-1", 1, "  ", None),
        ),
        "workspacePath",
    );
    assert_field(
        store.handoff(
            &db,
            &conversation_store,
            &composer_store,
            handoff_input("cron-run-prompt-1", 1, &workspace, Some("  ")),
        ),
        "conversationId",
    );
    Ok(())
}
