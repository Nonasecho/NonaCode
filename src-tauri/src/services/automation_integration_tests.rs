//! Automation integration gate (Task 7.3.1).
//!
//! Verifies the Phase 7 chain end to end on one migrated config database plus
//! the shared chat-history database: a created cron task (013) feeds a
//! run/retry history (014), whose succeeded Prompt runs hand off into
//! conversations (7.2.2) with idempotent replay and full traceability. The
//! injectable clock (7.1.1/7.2.1 `with_now`) makes every timestamp and
//! next-run projection deterministic; the double optimistic lock rejects
//! concurrent run/retry mutations with stale revisions and keeps attempts
//! unique; a database reopen restores the catalog, the run history and the
//! handoff records without re-executing; and the capability surface keeps
//! cron host/network/model execution disabled by default. No production
//! behavior is modified by this gate (only test-only visibility of the
//! injectable clock constructors).

use std::collections::HashSet;
use std::sync::Arc;

use anyhow::Result;
use chrono::{DateTime, NaiveDateTime, Utc};

use crate::db::AppDatabase;
use crate::services::chat_composer::ChatComposerStore;
use crate::services::conversation::store::ConversationCatalogStore;
use crate::services::cron_run::store::{
    CronRunDto, CronRunHandoffInputDto, CronRunMutationInputDto, CronRunMutationResultDto,
    CronRunResultDto, CronRunSnapshotDto, CronRunStore,
};
use crate::services::cron_task::store::{
    CronTaskActionDto, CronTaskDraftDto, CronTaskDto, CronTaskMutationInputDto,
    CronTaskSnapshotDto, CronTaskStore,
};
use crate::services::error::ServiceError;
use crate::services::execution_policy::enforcement::{
    evaluate_network, evaluate_process, PolicyDecision,
};
use crate::services::execution_policy::{
    ExecutionApplyPolicyDto, ExecutionIsolationModeDto, StageExecutionPolicyPreferenceDto,
};
use crate::services::transcript::store::{ChatTranscriptStore, PersistedChatRole};

/// Fixed clock injected into both cron stores so every timestamp, duration
/// and next-run projection is deterministic across the whole gate.
fn fixed_now() -> DateTime<Utc> {
    NaiveDateTime::parse_from_str("2026-07-23T10:00:00.000Z", "%Y-%m-%dT%H:%M:%S%.fZ")
        .expect("valid fixed now")
        .and_utc()
}

/// Shared fixture: one temp workspace + one migrated AppDatabase + the cron
/// task/run stores on the injectable clock + the chat-side stores the Prompt
/// handoff coordinator needs.
struct Fixture {
    _root: tempfile::TempDir,
    db: AppDatabase,
    task_store: CronTaskStore,
    run_store: CronRunStore,
    conversation_store: ConversationCatalogStore,
    composer_store: ChatComposerStore,
    workspace_path: String,
}

impl Fixture {
    fn new() -> Result<Self> {
        let root = tempfile::tempdir()?;
        let db = AppDatabase::open_at(root.path().join("data"))?;
        crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
        let workspace_dir = root.path().join("workspace");
        std::fs::create_dir_all(&workspace_dir)?;
        let workspace_path = workspace_dir.canonicalize()?.to_string_lossy().into_owned();
        let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
        let composer_store = ChatComposerStore::new();
        Ok(Self {
            _root: root,
            db,
            task_store: CronTaskStore::with_now(fixed_now),
            run_store: CronRunStore::with_now(fixed_now),
            conversation_store,
            composer_store,
            workspace_path,
        })
    }
}

fn create_input(
    catalog_revision: i64,
    name: &str,
    cron_expression: &str,
    remaining_runs: Option<i64>,
    action: CronTaskActionDto,
) -> CronTaskMutationInputDto {
    CronTaskMutationInputDto::Create {
        expected_catalog_revision: catalog_revision,
        enabled: true,
        draft: CronTaskDraftDto {
            name: name.to_owned(),
            description: Some("Created by the automation gate.".to_owned()),
            cron_expression: cron_expression.to_owned(),
            remaining_runs,
            action,
        },
    }
}

fn run_input(task_id: &str, catalog_revision: i64, task_revision: i64) -> CronRunMutationInputDto {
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

fn find_task<'a>(snapshot: &'a CronTaskSnapshotDto, id: &str) -> &'a CronTaskDto {
    snapshot
        .tasks
        .iter()
        .find(|task| task.id == id)
        .expect("task exists")
}

fn find_run<'a>(snapshot: &'a CronRunSnapshotDto, id: &str) -> &'a CronRunDto {
    snapshot
        .runs
        .iter()
        .find(|run| run.id == id)
        .expect("run exists")
}

fn assert_validation(error: &anyhow::Error, expected_field: &str) {
    assert!(
        matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == expected_field
        ),
        "expected validation error on {expected_field}, got {error:?}"
    );
}

fn transcript_messages(
    db: &AppDatabase,
    workspace: &str,
    conversation_id: &str,
) -> Result<Vec<crate::services::transcript::store::ChatMessageDto>> {
    let transcript = ChatTranscriptStore::new(db.chat_history_path());
    let page = db.with_chat_history(|conn| {
        transcript.list_messages(conn, workspace, conversation_id, None, None)
    })?;
    Ok(page.items)
}

/// R1: the full Phase 7 chain on one fixture. A created Prompt task (013) is
/// run, the run history (014) records an HTTP failure plus a retry chain, and
/// the Prompt runs hand off into a created conversation and then into an
/// existing one (7.2.2) with every result traceable through history.
#[test]
fn cron_task_run_retry_handoff_share_one_database() -> Result<()> {
    let fixture = Fixture::new()?;
    let workspace = fixture.workspace_path.clone();
    let prompt = "Summarize the workspace state for the automation gate.";

    // --- 013: create a finite Prompt task (catalog revision 1 -> 2) ---
    let created = fixture.task_store.create(
        &fixture.db,
        create_input(
            1,
            "Gate prompt handoff",
            "0 9 * * *",
            Some(3),
            CronTaskActionDto::Prompt {
                prompt: prompt.to_owned(),
                working_directory: Some(workspace.clone()),
            },
        ),
    )?;
    assert_eq!(created.snapshot.catalog_revision, 2);
    let task = find_task(&created.snapshot, &created.task_id);
    assert_eq!(task.revision, 1);
    assert_eq!(task.remaining_runs, Some(3));
    assert_eq!(
        task.next_run_at.as_deref(),
        Some("2026-07-24T09:00:00.000Z")
    );

    // --- 014: run the Prompt task (attempt 1, history 1 -> 2) ---
    let run = fixture
        .run_store
        .run(&fixture.db, run_input(&created.task_id, 2, 1))?;
    assert_eq!(run.action, "run");
    assert_eq!(run.run.attempt, 1);
    assert_eq!(run.run.status, "succeeded");
    assert!(matches!(
        run.run.result,
        Some(CronRunResultDto::Prompt {
            handoff_available: true,
            ..
        })
    ));
    assert_eq!(run.run.started_at, "2026-07-23T10:00:00.000Z");
    assert_eq!(run.run.completed_at, "2026-07-23T10:00:00.000Z");
    let consumed = find_task(&run.task_snapshot, &created.task_id);
    assert_eq!(consumed.revision, 2);
    assert_eq!(consumed.remaining_runs, Some(2));

    // --- 7.2.2: handoff creates the fixed-title conversation + message ---
    let handoff = fixture.run_store.handoff(
        &fixture.db,
        &fixture.conversation_store,
        &fixture.composer_store,
        handoff_input(&run.run.id, run.history.history_revision, &workspace, None),
    )?;
    assert_eq!(handoff.workspace_path, workspace);
    assert_eq!(
        handoff.conversation_id,
        handoff.run.handoff.as_ref().unwrap().conversation_id
    );
    assert_eq!(
        handoff.message_id,
        handoff.run.handoff.as_ref().unwrap().message_id
    );
    let page = fixture.db.with_chat_history(|conn| {
        fixture
            .conversation_store
            .list(conn, &workspace, None, Some(50))
    })?;
    assert_eq!(page.total, 1);
    assert_eq!(page.items[0].id, handoff.conversation_id);
    assert_eq!(page.items[0].title, "Cron Prompt handoff");
    let messages = transcript_messages(&fixture.db, &workspace, &handoff.conversation_id)?;
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0].id, handoff.message_id);
    assert_eq!(messages[0].role, PersistedChatRole::User);
    assert_eq!(messages[0].content, prompt);

    // --- 014: HTTP run + retry chain (enable the seeded HTTP task first) ---
    let enabled = fixture.task_store.enable(
        &fixture.db,
        CronTaskMutationInputDto::Enable {
            task_id: "cron-http-summary".to_owned(),
            expected_catalog_revision: 2,
            expected_task_revision: 1,
        },
    )?;
    let http_task = find_task(&enabled.snapshot, "cron-http-summary");
    assert_eq!(http_task.revision, 2);
    assert!(http_task.enabled);
    let failed = fixture
        .run_store
        .run(&fixture.db, run_input("cron-http-summary", 2, 2))?;
    assert_eq!(failed.run.status, "failed");
    assert_eq!(failed.run.attempt, 2, "seed run is attempt 1 for this task");
    let retried = fixture.run_store.retry(
        &fixture.db,
        retry_input("cron-http-summary", 2, 2, &failed.run.id),
    )?;
    assert_eq!(retried.action, "retry");
    assert_eq!(retried.run.trigger, "retry");
    assert_eq!(
        retried.run.retry_of.as_deref(),
        Some(failed.run.id.as_str())
    );
    assert_eq!(retried.run.attempt, failed.run.attempt + 1);

    // --- 7.2.2: handoff selects the existing conversation for the next run ---
    let second = fixture
        .run_store
        .run(&fixture.db, run_input(&created.task_id, 2, 2))?;
    assert_eq!(second.run.attempt, 2);
    let revision = fixture
        .run_store
        .load(&fixture.db, None, None)?
        .history_revision;
    let selected = fixture.run_store.handoff(
        &fixture.db,
        &fixture.conversation_store,
        &fixture.composer_store,
        handoff_input(
            &second.run.id,
            revision,
            &workspace,
            Some(&handoff.conversation_id),
        ),
    )?;
    assert_eq!(selected.conversation_id, handoff.conversation_id);
    assert_ne!(selected.message_id, handoff.message_id);
    let messages = transcript_messages(&fixture.db, &workspace, &handoff.conversation_id)?;
    assert_eq!(messages.len(), 2, "select must reuse the conversation");
    assert!(messages.iter().all(|message| message.content == prompt));

    // --- Traceability: the task-filtered history shows both Prompt runs with
    //     their handoff receipts, and the HTTP chain is linked by retryOf ---
    let history = fixture
        .run_store
        .load(&fixture.db, Some(created.task_id.clone()), None)?;
    assert_eq!(history.runs.len(), 2);
    assert!(history
        .runs
        .iter()
        .all(|entry| entry.status == "succeeded" && entry.handoff.is_some()));
    let http_history =
        fixture
            .run_store
            .load(&fixture.db, Some("cron-http-summary".to_owned()), None)?;
    let retried_entry = find_run(&http_history, &retried.run.id);
    assert_eq!(
        retried_entry.retry_of.as_deref(),
        Some(failed.run.id.as_str())
    );
    let original_entry = find_run(&http_history, &failed.run.id);
    assert_eq!(original_entry.status, "failed");
    assert!(original_entry
        .failure
        .as_ref()
        .is_some_and(|failure| failure.retryable));

    Ok(())
}

/// R2: the injectable clock drives every timestamp and next-run projection
/// deterministically for both the task catalog and the run history.
#[test]
fn clock_fixture_determines_next_run_and_timestamps() -> Result<()> {
    let fixture = Fixture::new()?;

    // Create projects next_run_at from the injected now (10:00 -> 10:15).
    let created = fixture.task_store.create(
        &fixture.db,
        create_input(
            1,
            "Clock fixture task",
            "*/15 9-17 * * MON-FRI",
            Some(4),
            CronTaskActionDto::Bash {
                script: "pnpm test --run".to_owned(),
                working_directory: None,
            },
        ),
    )?;
    let task = find_task(&created.snapshot, &created.task_id);
    assert_eq!(
        task.next_run_at.as_deref(),
        Some("2026-07-23T10:15:00.000Z")
    );
    assert_eq!(task.created_at, "2026-07-23T10:00:00.000Z");
    assert_eq!(task.updated_at, "2026-07-23T10:00:00.000Z");

    // Run stamps started/completed with the fixed clock and recomputes
    // next_run_at from the same completion instant.
    let run = fixture
        .run_store
        .run(&fixture.db, run_input(&created.task_id, 2, 1))?;
    assert_eq!(run.run.started_at, "2026-07-23T10:00:00.000Z");
    assert_eq!(run.run.completed_at, "2026-07-23T10:00:00.000Z");
    assert_eq!(run.run.duration_ms, 18);
    let consumed = find_task(&run.task_snapshot, &created.task_id);
    assert_eq!(consumed.revision, 2);
    assert_eq!(consumed.remaining_runs, Some(3));
    assert_eq!(
        consumed.next_run_at.as_deref(),
        Some("2026-07-23T10:15:00.000Z")
    );

    // Determinism: a second task created by the same clock projects the same
    // next run; enablement recomputes identically.
    let second = fixture.task_store.create(
        &fixture.db,
        create_input(
            2,
            "Clock fixture task two",
            "*/15 9-17 * * MON-FRI",
            None,
            CronTaskActionDto::Prompt {
                prompt: "Deterministic clock.".to_owned(),
                working_directory: None,
            },
        ),
    )?;
    let task = find_task(&second.snapshot, &second.task_id);
    assert_eq!(
        task.next_run_at.as_deref(),
        Some("2026-07-23T10:15:00.000Z")
    );
    let disabled = fixture.task_store.disable(
        &fixture.db,
        CronTaskMutationInputDto::Disable {
            task_id: second.task_id.clone(),
            expected_catalog_revision: 3,
            expected_task_revision: 1,
        },
    )?;
    let task = find_task(&disabled.snapshot, &second.task_id);
    assert!(task.next_run_at.is_none());
    let reenabled = fixture.task_store.enable(
        &fixture.db,
        CronTaskMutationInputDto::Enable {
            task_id: second.task_id.clone(),
            expected_catalog_revision: 3,
            expected_task_revision: 2,
        },
    )?;
    let task = find_task(&reenabled.snapshot, &second.task_id);
    assert_eq!(
        task.next_run_at.as_deref(),
        Some("2026-07-23T10:15:00.000Z")
    );

    Ok(())
}

/// R3: concurrent run/retry mutations on the same task are isolated by the
/// double optimistic lock. Exactly one of two racing runs commits; the loser
/// is rejected with a stale task revision, attempts stay unique, a stale
/// catalog revision is refused after a membership mutation, and retries
/// cannot cross task boundaries.
#[test]
fn concurrent_run_and_retry_reject_stale_revisions_with_unique_attempts() -> Result<()> {
    let fixture = Fixture::new()?;
    let created = fixture.task_store.create(
        &fixture.db,
        create_input(
            1,
            "Concurrent gate task",
            "*/15 9-17 * * MON-FRI",
            Some(4),
            CronTaskActionDto::Http {
                method: "GET".to_owned(),
                url: "https://fixtures.invalid/api/race".to_owned(),
                headers: Vec::new(),
                body: None,
            },
        ),
    )?;
    let task_id = created.task_id.clone();

    // Two threads race the same pre-race revisions (catalog 2, task 1). The
    // config mutex serializes the transactions, so exactly one commits and
    // the other hits the stale task revision inside the transaction.
    let db = Arc::new(fixture.db);
    let run_store = Arc::new(CronRunStore::with_now(fixed_now));
    let handles: Vec<_> = (0..2)
        .map(|_| {
            let db = Arc::clone(&db);
            let run_store = Arc::clone(&run_store);
            let input = run_input(&task_id, 2, 1);
            std::thread::spawn(move || run_store.run(&db, input))
        })
        .collect();
    let outcomes: Vec<Result<CronRunMutationResultDto>> = handles
        .into_iter()
        .map(|handle| handle.join().unwrap())
        .collect();
    let mut winners = Vec::new();
    let mut losers = Vec::new();
    for outcome in outcomes {
        match outcome {
            Ok(result) => winners.push(result),
            Err(error) => losers.push(error),
        }
    }
    assert_eq!(winners.len(), 1, "exactly one concurrent run must commit");
    assert_eq!(losers.len(), 1, "the racing loser must be rejected");
    assert_validation(&losers[0], "expectedTaskRevision");

    let winner = winners.pop().expect("winner");
    assert_eq!(winner.run.attempt, 1, "fresh task starts attempts at 1");
    assert_eq!(winner.run.status, "failed");
    assert_eq!(winner.history.history_revision, 2);
    let task_after = find_task(&winner.task_snapshot, &task_id);
    assert_eq!(
        task_after.revision, 2,
        "the winner consumed exactly one run"
    );
    assert_eq!(task_after.remaining_runs, Some(3));

    // The pre-race task revision is now stale for a sequential follower.
    let stale_task = fixture
        .run_store
        .run(&db, run_input(&task_id, 2, 1))
        .expect_err("stale task revision must fail");
    assert_validation(&stale_task, "expectedTaskRevision");

    // Retry chain: only the failed winner run is retryable; the attempt
    // counter advances and never collides with the winner's attempt.
    let retried = fixture
        .run_store
        .retry(&db, retry_input(&task_id, 2, 2, &winner.run.id))?;
    assert_eq!(retried.run.attempt, 2);
    assert_eq!(
        retried.run.retry_of.as_deref(),
        Some(winner.run.id.as_str())
    );

    // A stale catalog revision is refused after a membership mutation.
    fixture.task_store.create(
        &db,
        create_input(
            2,
            "Catalog bumper",
            "0 9 * * *",
            None,
            CronTaskActionDto::Bash {
                script: "echo bumped".to_owned(),
                working_directory: None,
            },
        ),
    )?;
    let stale_catalog = fixture
        .run_store
        .run(&db, run_input(&task_id, 2, 3))
        .expect_err("stale catalog revision must fail");
    assert_validation(&stale_catalog, "expectedCatalogRevision");

    // Cross-task isolation: a retry cannot borrow another task's run.
    let cross_task = fixture
        .run_store
        .retry(
            &db,
            retry_input("cron-workspace-check", 3, 1, &winner.run.id),
        )
        .expect_err("original run from another task must be rejected");
    assert!(matches!(
        cross_task.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "run"
    ));

    // Attempts are unique across the task's committed history.
    let history = fixture.run_store.load(&db, Some(task_id.clone()), None)?;
    let attempts: Vec<i64> = history.runs.iter().map(|entry| entry.attempt).collect();
    assert_eq!(attempts.len(), 2);
    assert_eq!(attempts.iter().copied().collect::<HashSet<_>>().len(), 2);
    assert!(history.runs.iter().all(|entry| entry.task_id == task_id));

    Ok(())
}

/// R4: after a database reopen the task catalog, the run history and the
/// handoff records are fully readable, the conversation survives, and nothing
/// re-executes or re-sends.
#[test]
fn automation_state_recovers_after_reopen_without_re_execution() -> Result<()> {
    let root = tempfile::tempdir()?;
    let data_dir = root.path().join("data");
    let workspace_dir = root.path().join("workspace");
    std::fs::create_dir_all(&workspace_dir)?;
    let workspace = workspace_dir.canonicalize()?.to_string_lossy().into_owned();
    let prompt = "Recover the automation chain after restart.";

    let prompt_task_id;
    let run_id;
    let handoff_revision;
    let conversation_id;
    let message_id;
    {
        let db = AppDatabase::open_at(data_dir.clone())?;
        crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
        let task_store = CronTaskStore::with_now(fixed_now);
        let run_store = CronRunStore::with_now(fixed_now);
        let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
        let composer_store = ChatComposerStore::new();

        let created = task_store.create(
            &db,
            create_input(
                1,
                "Recovered prompt task",
                "0 9 * * *",
                Some(3),
                CronTaskActionDto::Prompt {
                    prompt: prompt.to_owned(),
                    working_directory: Some(workspace.clone()),
                },
            ),
        )?;
        prompt_task_id = created.task_id.clone();
        let run = run_store.run(&db, run_input(&prompt_task_id, 2, 1))?;
        run_id = run.run.id.clone();
        let handoff = run_store.handoff(
            &db,
            &conversation_store,
            &composer_store,
            handoff_input(&run_id, run.history.history_revision, &workspace, None),
        )?;
        handoff_revision = handoff.history.history_revision;
        conversation_id = handoff.conversation_id.clone();
        message_id = handoff.message_id.clone();
    }

    // Reopen: the catalog, the history and the handoff record are intact and
    // no run re-executes.
    let reopened = AppDatabase::open_at(data_dir)?;
    let task_store = CronTaskStore::with_now(fixed_now);
    let run_store = CronRunStore::with_now(fixed_now);
    let conversation_store = ConversationCatalogStore::new(reopened.chat_history_path());
    let composer_store = ChatComposerStore::new();

    let catalog = task_store.load(&reopened)?;
    let task = find_task(&catalog, &prompt_task_id);
    assert_eq!(task.revision, 2);
    assert_eq!(task.remaining_runs, Some(2));
    assert_eq!(
        task.next_run_at.as_deref(),
        Some("2026-07-24T09:00:00.000Z")
    );

    let history = run_store.load(&reopened, None, None)?;
    assert_eq!(
        history.history_revision, handoff_revision,
        "no re-execution after reopen"
    );
    let run = find_run(&history, &run_id);
    assert_eq!(
        run.handoff
            .as_ref()
            .map(|handoff| handoff.conversation_id.as_str()),
        Some(conversation_id.as_str())
    );
    assert_eq!(
        run.handoff
            .as_ref()
            .map(|handoff| handoff.message_id.as_str()),
        Some(message_id.as_str())
    );
    assert_eq!(
        run.handoff
            .as_ref()
            .map(|handoff| handoff.workspace_path.as_str()),
        Some(workspace.as_str())
    );

    // Idempotent replay after reopen returns the recorded receipt without
    // re-sending the message.
    let replay = run_store.handoff(
        &reopened,
        &conversation_store,
        &composer_store,
        handoff_input(&run_id, handoff_revision, &workspace, None),
    )?;
    assert_eq!(replay.conversation_id, conversation_id);
    assert_eq!(replay.message_id, message_id);
    assert_eq!(replay.history.history_revision, handoff_revision);

    // The conversation record and the single message survive the reopen.
    let page = reopened
        .with_chat_history(|conn| conversation_store.list(conn, &workspace, None, Some(50)))?;
    assert_eq!(page.total, 1);
    assert_eq!(page.items[0].id, conversation_id);
    assert_eq!(page.items[0].title, "Cron Prompt handoff");
    let messages = transcript_messages(&reopened, &workspace, &conversation_id)?;
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0].id, message_id);
    assert_eq!(messages[0].content, prompt);

    Ok(())
}

/// R5: the cron capability surface keeps host/network/model execution disabled
/// by default and the enforcement evaluators still deny process/network for
/// any stage preference, so a real cron host execution cannot bypass the gate.
#[test]
fn policy_default_deny_keeps_cron_host_execution_disabled() -> Result<()> {
    let fixture = Fixture::new()?;

    let tasks = fixture.task_store.load(&fixture.db)?;
    assert_eq!(tasks.capabilities.host_execution, "disabled");
    assert_eq!(tasks.capabilities.network_access, "disabled");
    assert_eq!(tasks.capabilities.model_execution, "disabled");
    assert_eq!(tasks.capabilities.scheduler, "simulated");
    assert_eq!(tasks.capabilities.mutations, "simulated");

    let runs = fixture.run_store.load(&fixture.db, None, None)?;
    assert_eq!(runs.capabilities.host_execution, "disabled");
    assert_eq!(runs.capabilities.network_access, "disabled");
    assert_eq!(runs.capabilities.model_execution, "disabled");
    assert_eq!(runs.capabilities.execution, "simulated");

    // Enforcement: no stage preference can unlock process or network access,
    // which is the semantic a real cron host execution would be denied by.
    let preference = StageExecutionPolicyPreferenceDto {
        stage_id: "coding".to_owned(),
        mode: ExecutionIsolationModeDto::Worktree,
        apply_policy: ExecutionApplyPolicyDto::Auto,
        allowed_output_paths: vec!["src/**".to_owned()],
    };
    let process = evaluate_process(&preference);
    assert_eq!(process.decision, PolicyDecision::Deny);
    assert!(!process.reason.is_empty(), "denial reason is code-owned");
    let network = evaluate_network(&preference);
    assert_eq!(network.decision, PolicyDecision::Deny);
    assert!(!network.reason.is_empty(), "denial reason is code-owned");

    Ok(())
}
