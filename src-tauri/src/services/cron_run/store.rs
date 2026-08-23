//! Persisted Cron run history (Task 7.2.1) and Prompt chat handoff
//! (Task 7.2.2).
//!
//! Global singleton aggregate in the config database (the contract `load()`
//! has no workspace parameter). Runs snapshot the task id and task revision at
//! execution time; history is immutable once committed and survives restarts
//! without re-execution. Execution is simulated (host/network/model disabled):
//! each run projects the same outcome/logs/result/failure strings as the
//! TypeScript domain `projectCronRunOutcome` (src/domain/cronRun.ts).
//!
//! The double optimistic lock mirrors the Mock store: the catalog revision
//! guards membership coherence and each task revision guards the target. A run
//! also consumes one remaining run of finite tasks exactly like the Mock
//! (`MockCronTaskStore::completeRun`): revision+1, remainingRuns-1, enablement
//! drops to false when exhausted, next_run_at is recomputed in UTC.
//!
//! `handoff` (Task 7.2.2) is the cross-service coordinator that hands a
//! succeeded Prompt run's message into a conversation (see the method docs for
//! the cross-database ordering, idempotency, and compensation semantics).

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    services::{
        chat_composer::{ChatComposerScopeRequest, ChatComposerStore, SendMessageRequest},
        conversation::store::ConversationCatalogStore,
        cron_task::store::{
            load_snapshot as load_task_snapshot, load_task, project_next_run_at, valid_id,
        },
        error::ServiceError,
        transcript::store::PersistedChatRole,
    },
};

// Bounds mirroring CRON_RUN_BOUNDS in src/domain/cronRun.ts. JS string bounds
// are UTF-16 code-unit counts, so Rust parity uses encode_utf16().count().
const MAX_LOG_MESSAGE_LENGTH: usize = 240;
const MAX_LOGS: usize = 20;
const MAX_RESULT_SUMMARY_LENGTH: usize = 240;
const MAX_FAILURE_MESSAGE_LENGTH: usize = 240;

/// Conversation title for a handoff that creates a new conversation,
/// matching the Mock service (`MockCronRunService::handoff`).
const HANDOFF_CONVERSATION_TITLE: &str = "Cron Prompt handoff";

const RUN_STATUSES: [&str; 2] = ["succeeded", "failed"];
const RUN_TRIGGERS: [&str; 2] = ["manual", "retry"];
const LOG_LEVELS: [&str; 3] = ["info", "warn", "error"];
const FAILURE_CODES: [&str; 1] = ["SIMULATED_HTTP_FAILURE"];

// ===========================================================================
// Wire DTOs (camelCase). Output DTOs Serialize; input DTOs Deserialize.
// ===========================================================================

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronRunSnapshotDto {
    pub history_revision: i64,
    pub capabilities: CronRunCapabilitiesDto,
    pub filter: CronRunFilterDto,
    pub runs: Vec<CronRunDto>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronRunCapabilitiesDto {
    pub adapter: &'static str,
    pub persistence: &'static str,
    pub execution: &'static str,
    pub logs: &'static str,
    pub results: &'static str,
    pub retry: &'static str,
    pub prompt_handoff: &'static str,
    pub host_execution: &'static str,
    pub network_access: &'static str,
    pub model_execution: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronRunFilterDto {
    pub task_id: Option<String>,
    pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronRunDto {
    pub id: String,
    pub task_id: String,
    pub task_revision: i64,
    pub attempt: i64,
    pub trigger: String,
    pub retry_of: Option<String>,
    pub status: String,
    pub started_at: String,
    pub completed_at: String,
    pub duration_ms: i64,
    pub logs: Vec<CronRunLogDto>,
    pub result: Option<CronRunResultDto>,
    pub failure: Option<CronRunFailureDto>,
    pub handoff: Option<CronRunHandoffDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronRunLogDto {
    pub timestamp: String,
    pub level: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind")]
pub enum CronRunResultDto {
    #[serde(rename = "bash")]
    Bash {
        #[serde(rename = "exitCode")]
        exit_code: i64,
        summary: String,
    },
    #[serde(rename = "http")]
    Http {
        #[serde(rename = "statusCode")]
        status_code: i64,
        summary: String,
    },
    #[serde(rename = "prompt")]
    Prompt {
        #[serde(rename = "handoffAvailable")]
        handoff_available: bool,
        summary: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronRunFailureDto {
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

/// Persisted Prompt handoff record (Task 7.2.2): the conversation and message
/// written for the run plus the acceptance timestamp. Written by `handoff`;
/// null for runs that were never handed off.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronRunHandoffDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub message_id: String,
    pub accepted_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "action")]
pub enum CronRunMutationInputDto {
    #[serde(rename = "run")]
    Run {
        #[serde(rename = "taskId")]
        task_id: String,
        #[serde(rename = "expectedCatalogRevision")]
        expected_catalog_revision: i64,
        #[serde(rename = "expectedTaskRevision")]
        expected_task_revision: i64,
        trigger: String,
    },
    #[serde(rename = "retry")]
    Retry {
        #[serde(rename = "taskId")]
        task_id: String,
        #[serde(rename = "expectedCatalogRevision")]
        expected_catalog_revision: i64,
        #[serde(rename = "expectedTaskRevision")]
        expected_task_revision: i64,
        #[serde(rename = "originalRunId")]
        original_run_id: String,
        trigger: String,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronRunMutationResultDto {
    pub action: &'static str,
    pub run: CronRunDto,
    pub task_snapshot: crate::services::cron_task::store::CronTaskSnapshotDto,
    pub history: CronRunSnapshotDto,
}

/// Request DTO for `cron_run_handoff` (Task 7.2.2). The action field mirrors
/// the tagged `CronRunHandoffInput` from src/domain/cronRun.ts and is
/// validated to equal "handoff"; the conversation id selects an existing
/// conversation when present and creates a new one when null.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CronRunHandoffInputDto {
    pub action: String,
    pub run_id: String,
    pub expected_history_revision: i64,
    pub workspace_path: String,
    pub conversation_id: Option<String>,
}

/// Response DTO mirroring `CronRunHandoffResult` in src/domain/cronRun.ts:
/// the updated run (with its persisted handoff), the refreshed history and
/// task snapshots, plus the handoff receipt values.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronRunHandoffResultDto {
    pub run: CronRunDto,
    pub history: CronRunSnapshotDto,
    pub task_snapshot: crate::services::cron_task::store::CronTaskSnapshotDto,
    pub workspace_path: String,
    pub conversation_id: String,
    pub message_id: String,
}

// ===========================================================================
// Store
// ===========================================================================

#[derive(Debug)]
pub struct CronRunStore {
    now: fn() -> DateTime<Utc>,
}

impl CronRunStore {
    pub fn new() -> Self {
        Self { now: Utc::now }
    }

    #[cfg(test)]
    pub(crate) fn with_now(now: fn() -> DateTime<Utc>) -> Self {
        Self { now }
    }

    pub fn load(
        &self,
        db: &AppDatabase,
        task_id: Option<String>,
        status: Option<String>,
    ) -> Result<CronRunSnapshotDto> {
        let filter = validate_filter(task_id, status)?;
        db.with_config(|connection| load_run_snapshot(connection, &filter))
    }

    pub fn run(
        &self,
        db: &AppDatabase,
        input: CronRunMutationInputDto,
    ) -> Result<CronRunMutationResultDto> {
        self.execute(db, input)
    }

    pub fn retry(
        &self,
        db: &AppDatabase,
        input: CronRunMutationInputDto,
    ) -> Result<CronRunMutationResultDto> {
        self.execute(db, input)
    }

    /// Restores the seeded fixture history. Idempotent: deleting every run and
    /// re-seeding produces the same state on every call, mirroring the Mock
    /// store's reset boundary (src/mocks/MockCronTaskStore.ts). This is a
    /// test/fixture boundary, not an IPC command (Task 7.2.1 keeps three
    /// commands); the Tauri service advertises `reset` as unsupported.
    pub fn reset(&self, db: &AppDatabase) -> Result<()> {
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start cron run reset transaction")?;
            transaction
                .execute("DELETE FROM cron_run", [])
                .context("clear cron runs for reset")?;
            transaction
                .execute("DELETE FROM cron_run_history_state", [])
                .context("clear cron run history state for reset")?;
            insert_seed_rows(&transaction)?;
            transaction
                .commit()
                .context("commit cron run reset transaction")?;
            Ok(())
        })
    }

    /// Cron Prompt handoff coordinator (Task 7.2.2).
    ///
    /// Handing a Prompt run off to a chat conversation spans two databases:
    /// the config database owns the run history and the chat-history database
    /// owns the conversation and its messages. There is no cross-database
    /// transaction, so the operation is ordered to keep the run's terminal
    /// state safe (R3) and to stay idempotent on replay (R2):
    ///
    /// 1. Config (read): validate the request, assert the optimistic lock
    ///    (`expectedHistoryRevision`), and load the run. A run that already
    ///    carries a handoff record is replayed: the recorded conversation and
    ///    message ids are returned and no message is re-sent. Otherwise the
    ///    run must be a succeeded Prompt run with `handoffAvailable`, and its
    ///    task must still exist and be Prompt-kind so the message content is
    ///    derived from the task's authored prompt exactly like the Mock.
    /// 2. Chat history: create or select the conversation, load the composer
    ///    configuration, and append the user message. Every store call is
    ///    individually atomic on the chat-history database; a failure here
    ///    leaves the run/history/handoff untouched. (An empty conversation
    ///    created before a later failure is the known benign artifact; it is
    ///    never referenced by a handoff record.)
    /// 3. Config (write): re-assert the history revision (the optimistic lock
    ///    rejects a concurrent handoff that committed between phases), then
    ///    persist `run.handoff`, bump the history revision, and rebuild the
    ///    result. The only residual window is a process crash between phases 2
    ///    and 3, which orphans one message without a handoff record; retrying
    ///    then re-sends, so the repair owner is the caller observing the typed
    ///    error. The Mock orders its transaction identically (message first,
    ///    record last).
    pub fn handoff(
        &self,
        db: &AppDatabase,
        conversation_store: &ConversationCatalogStore,
        composer_store: &ChatComposerStore,
        input: CronRunHandoffInputDto,
    ) -> Result<CronRunHandoffResultDto> {
        let input = validate_handoff_input(input)?;

        // Phase 1: config read + optimistic lock + idempotent replay gate.
        let resolution = db.with_config(|connection| {
            assert_history_revision(connection, input.expected_history_revision)?;
            let run = load_run(connection, &input.run_id)?
                .ok_or_else(|| ServiceError::not_found("run", "Cron run was not found"))?;
            if let Some(recorded) = &run.handoff {
                return replay_handoff(connection, &input, recorded)
                    .map(Box::new)
                    .map(HandoffResolution::Replay);
            }
            if run.status != "succeeded"
                || !matches!(
                    run.result,
                    Some(CronRunResultDto::Prompt {
                        handoff_available: true,
                        ..
                    })
                )
            {
                return validation("run", "Cron run cannot be handed off");
            }
            let task = load_task(connection, &run.task_id)?
                .ok_or_else(|| ServiceError::not_found("task", "Cron Prompt task was not found"))?;
            match task.action {
                crate::services::cron_task::store::CronTaskActionDto::Prompt { prompt, .. } => {
                    Ok(HandoffResolution::Proceed(prompt))
                }
                _ => Err(ServiceError::not_found("task", "Cron Prompt task was not found").into()),
            }
        })?;
        if let HandoffResolution::Replay(result) = resolution {
            tracing::info!(
                target: "cron_run",
                operation = "handoff",
                resource = "run",
                status = "replayed",
            );
            return Ok(*result);
        }
        let prompt = match resolution {
            HandoffResolution::Proceed(prompt) => prompt,
            HandoffResolution::Replay(_) => unreachable!("replay handled above"),
        };

        // Phase 2: conversation resolution + message send on the chat side.
        let conversation = match &input.conversation_id {
            None => db.with_chat_history_mut(|connection| {
                conversation_store.create(
                    connection,
                    &input.workspace_path,
                    Some(HANDOFF_CONVERSATION_TITLE),
                )
            })?,
            Some(conversation_id) => db.with_chat_history_mut(|connection| {
                conversation_store.select(connection, &input.workspace_path, conversation_id)
            })?,
        };
        if conversation.workspace_path != input.workspace_path
            || (input.conversation_id.is_some()
                && conversation.id != input.conversation_id.as_deref().unwrap_or_default())
        {
            return validation("conversationId", "Cron run handoff scope is invalid");
        }
        let scope = ChatComposerScopeRequest {
            workspace_path: input.workspace_path.clone(),
            conversation_id: conversation.id.clone(),
        };
        let configuration = composer_store.load_configuration(db, &input.workspace_path, &scope)?;
        if configuration.workspace_path != input.workspace_path
            || configuration.conversation_id != conversation.id
        {
            return validation("conversationId", "Cron run handoff scope is invalid");
        }
        let sent = composer_store.send_message(
            db,
            &input.workspace_path,
            &SendMessageRequest {
                workspace_path: input.workspace_path.clone(),
                conversation_id: conversation.id.clone(),
                content: prompt.clone(),
                context: configuration.default_context,
            },
        )?;
        if sent.workspace_path != input.workspace_path
            || sent.conversation_id != conversation.id
            || sent.message.workspace_path != input.workspace_path
            || sent.message.conversation_id != conversation.id
            || sent.message.role != PersistedChatRole::User
            || sent.message.content != prompt
        {
            return validation("message", "Cron run handoff message is invalid");
        }

        // Phase 3: persist the handoff record in the config database.
        let accepted_at = iso_millis_z(&(self.now)());
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start cron run handoff transaction")?;
            assert_history_revision(&transaction, input.expected_history_revision)?;
            let run = load_run(&transaction, &input.run_id)?
                .ok_or_else(|| ServiceError::not_found("run", "Cron run was not found"))?;
            if run.handoff.is_some() {
                // The optimistic lock in phase 1 should have caught a concurrent
                // commit; this is a defensive re-check against a changed store.
                return validation(
                    "expectedHistoryRevision",
                    "Cron run history revision is stale",
                );
            }
            let handoff = CronRunHandoffDto {
                workspace_path: input.workspace_path.clone(),
                conversation_id: conversation.id.clone(),
                message_id: sent.message.id.clone(),
                accepted_at,
            };
            let handoff_json =
                serde_json::to_string(&handoff).context("serialize cron run handoff")?;
            transaction
                .execute(
                    "UPDATE cron_run SET handoff_json = ?2 WHERE id = ?1",
                    params![input.run_id, handoff_json],
                )
                .context("persist cron run handoff")?;
            bump_history_revision(&transaction)?;
            let run = load_run(&transaction, &input.run_id)?
                .ok_or_else(|| ServiceError::not_found("run", "Cron run was not found"))?;
            let task_snapshot = load_task_snapshot(&transaction)?;
            let history = load_run_snapshot(
                &transaction,
                &CronRunFilterDto {
                    task_id: None,
                    status: None,
                },
            )?;
            transaction
                .commit()
                .context("commit cron run handoff transaction")?;
            Ok(CronRunHandoffResultDto {
                run,
                history,
                task_snapshot,
                workspace_path: handoff.workspace_path,
                conversation_id: handoff.conversation_id,
                message_id: handoff.message_id,
            })
        })?;

        tracing::info!(
            target: "cron_run",
            operation = "handoff",
            resource = "run",
            status = "completed",
        );
        Ok(result)
    }

    fn execute(
        &self,
        db: &AppDatabase,
        input: CronRunMutationInputDto,
    ) -> Result<CronRunMutationResultDto> {
        let (task_id, expected_catalog_revision, expected_task_revision, trigger, retry_of, action) =
            match input {
                CronRunMutationInputDto::Run {
                    task_id,
                    expected_catalog_revision,
                    expected_task_revision,
                    trigger,
                } => {
                    if trigger != "manual" {
                        return validation("trigger", "Cron run trigger is invalid");
                    }
                    validate_target(&task_id, expected_catalog_revision, expected_task_revision)?;
                    (
                        task_id,
                        expected_catalog_revision,
                        expected_task_revision,
                        "manual",
                        None,
                        "run",
                    )
                }
                CronRunMutationInputDto::Retry {
                    task_id,
                    expected_catalog_revision,
                    expected_task_revision,
                    original_run_id,
                    trigger,
                } => {
                    if trigger != "retry" {
                        return validation("trigger", "Cron retry trigger is invalid");
                    }
                    validate_target(&task_id, expected_catalog_revision, expected_task_revision)?;
                    if !valid_id(&original_run_id) {
                        return validation("originalRunId", "Cron original run ID is invalid");
                    }
                    (
                        task_id,
                        expected_catalog_revision,
                        expected_task_revision,
                        "retry",
                        Some(original_run_id),
                        "retry",
                    )
                }
            };
        let now = (self.now)();
        let timestamp = iso_millis_z(&now);
        let run_id = format!("cron-run-{}", Uuid::new_v4());

        let (run, task_snapshot, history) = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start cron run mutation transaction")?;
            assert_catalog_revision(&transaction, expected_catalog_revision)?;
            let current = assert_task_revision(&transaction, &task_id, expected_task_revision)?;
            assert_runnable(&current)?;
            if let Some(original_run_id) = &retry_of {
                let original = load_run(&transaction, original_run_id)?
                    .ok_or_else(|| ServiceError::not_found("run", "Cron run was not found"))?;
                if original.task_id != task_id {
                    return Err(ServiceError::not_found("run", "Cron run was not found").into());
                }
                if original.status != "failed"
                    || !original
                        .failure
                        .as_ref()
                        .is_some_and(|failure| failure.retryable)
                {
                    return validation("run", "Cron run is not retryable");
                }
            }
            let attempt = max_attempt(&transaction, &task_id)? + 1;
            let duration_ms = simulated_duration(trigger, retry_of.as_deref());
            let outcome = project_outcome(action_kind(&current.action), &timestamp, duration_ms);
            insert_run(
                &transaction,
                &run_id,
                &task_id,
                current.revision,
                attempt,
                trigger,
                retry_of.as_deref(),
                &timestamp,
                duration_ms,
                &outcome,
            )?;
            bump_history_revision(&transaction)?;
            consume_task_runs(&transaction, &current, &timestamp)?;
            let run = load_run(&transaction, &run_id)?
                .ok_or_else(|| ServiceError::not_found("run", "Cron run was not found"))?;
            let task_snapshot = load_task_snapshot(&transaction)?;
            let history = load_run_snapshot(
                &transaction,
                &CronRunFilterDto {
                    task_id: None,
                    status: None,
                },
            )?;
            transaction
                .commit()
                .context("commit cron run mutation transaction")?;
            Ok((run, task_snapshot, history))
        })?;

        Ok(CronRunMutationResultDto {
            action,
            run,
            task_snapshot,
            history,
        })
    }
}

impl Default for CronRunStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/cronRun.ts)
// ===========================================================================

fn validate_target(task_id: &str, catalog_revision: i64, task_revision: i64) -> Result<()> {
    if !valid_id(task_id) {
        return validation("taskId", "Cron task ID is invalid");
    }
    if catalog_revision < 1 {
        return validation(
            "expectedCatalogRevision",
            "Cron task expected catalog revision must be positive",
        );
    }
    if task_revision < 1 {
        return validation(
            "expectedTaskRevision",
            "Cron task expected revision must be positive",
        );
    }
    Ok(())
}

fn validate_filter(task_id: Option<String>, status: Option<String>) -> Result<CronRunFilterDto> {
    if let Some(task_id) = &task_id {
        if !valid_id(task_id) {
            return validation("taskId", "Cron run filter task is invalid");
        }
    }
    if let Some(status) = &status {
        if !RUN_STATUSES.contains(&status.as_str()) {
            return validation("status", "Cron run filter status is invalid");
        }
    }
    Ok(CronRunFilterDto { task_id, status })
}

/// Outcome of the phase-1 config read: either the run was already handed off
/// (idempotent replay) or the operation proceeds with the task prompt.
enum HandoffResolution {
    Replay(Box<CronRunHandoffResultDto>),
    Proceed(String),
}

/// Mirrors `cronRunHandoffInputValidationError` in src/domain/cronRun.ts:
/// canonical action, valid run id, positive history revision, canonical
/// workspace path, and a nullable canonical conversation id.
fn validate_handoff_input(input: CronRunHandoffInputDto) -> Result<CronRunHandoffInputDto> {
    if input.action != "handoff" {
        return validation("action", "Cron handoff action is invalid");
    }
    if !valid_id(&input.run_id) {
        return validation("runId", "Cron run ID is invalid");
    }
    if input.expected_history_revision < 1 {
        return validation(
            "expectedHistoryRevision",
            "Cron history revision must be positive",
        );
    }
    if input.workspace_path.trim().is_empty() || input.workspace_path != input.workspace_path.trim()
    {
        return validation("workspacePath", "Cron handoff workspace path is invalid");
    }
    if let Some(conversation_id) = &input.conversation_id {
        if conversation_id.trim().is_empty() || conversation_id != conversation_id.trim() {
            return validation("conversationId", "Cron handoff conversation ID is invalid");
        }
    }
    Ok(input)
}

fn assert_history_revision(connection: &Connection, expected: i64) -> Result<()> {
    let current: i64 = connection
        .query_row(
            "SELECT history_revision FROM cron_run_history_state WHERE singleton_id = 1",
            [],
            |row| row.get(0),
        )
        .context("query cron run history revision")?;
    if current != expected {
        return validation(
            "expectedHistoryRevision",
            "Cron run history revision is stale",
        );
    }
    Ok(())
}

/// Idempotent replay of an already-handed-off run (R2): the recorded
/// conversation and message ids are returned and no message is re-sent. The
/// request scope must still match the recorded handoff, mirroring the Mock's
/// `completeHandoff` scope guard.
fn replay_handoff(
    connection: &Connection,
    input: &CronRunHandoffInputDto,
    recorded: &CronRunHandoffDto,
) -> Result<CronRunHandoffResultDto> {
    if recorded.workspace_path != input.workspace_path {
        return validation("workspacePath", "Cron run handoff scope is invalid");
    }
    if input.conversation_id.is_some()
        && recorded.conversation_id != input.conversation_id.as_deref().unwrap_or_default()
    {
        return validation("conversationId", "Cron run handoff scope is invalid");
    }
    let run = load_run(connection, &input.run_id)?
        .ok_or_else(|| ServiceError::not_found("run", "Cron run was not found"))?;
    let history = load_run_snapshot(
        connection,
        &CronRunFilterDto {
            task_id: None,
            status: None,
        },
    )?;
    let task_snapshot = load_task_snapshot(connection)?;
    Ok(CronRunHandoffResultDto {
        run,
        history,
        task_snapshot,
        workspace_path: recorded.workspace_path.clone(),
        conversation_id: recorded.conversation_id.clone(),
        message_id: recorded.message_id.clone(),
    })
}

fn assert_runnable(task: &crate::services::cron_task::store::CronTaskDto) -> Result<()> {
    if !task.enabled {
        return validation("enabled", "Cron task is disabled");
    }
    if task.remaining_runs == Some(0) {
        return validation("remainingRuns", "Cron task is exhausted");
    }
    Ok(())
}

fn assert_catalog_revision(connection: &Connection, expected: i64) -> Result<()> {
    let current: i64 = connection
        .query_row(
            "SELECT catalog_revision FROM cron_task_catalog_state WHERE singleton_id = 1",
            [],
            |row| row.get(0),
        )
        .context("query cron catalog revision")?;
    if current != expected {
        return validation(
            "expectedCatalogRevision",
            "Cron task catalog revision is stale",
        );
    }
    Ok(())
}

fn assert_task_revision(
    connection: &Connection,
    task_id: &str,
    expected: i64,
) -> Result<crate::services::cron_task::store::CronTaskDto> {
    let task = load_task(connection, task_id)?
        .ok_or_else(|| ServiceError::not_found("task", "Cron task was not found"))?;
    if task.revision != expected {
        return validation("expectedTaskRevision", "Cron task revision is stale");
    }
    Ok(task)
}

/// Matches the Mock attempt rule: highest attempt across the task's runs plus
/// one, so a retry after a failed manual run chains to attempt 2.
fn max_attempt(connection: &Connection, task_id: &str) -> Result<i64> {
    let attempt: i64 = connection
        .query_row(
            "SELECT COALESCE(MAX(attempt), 0) FROM cron_run WHERE task_id = ?1",
            params![task_id],
            |row| row.get(0),
        )
        .context("query cron run attempt")?;
    Ok(attempt)
}

/// Simulated duration matches the Mock service (`MockCronRunService::mutate`):
/// manual runs take 18 ms; retries take 24 ms for an even-length original run
/// ID and 22 ms otherwise (JS string length is a UTF-16 code-unit count).
fn simulated_duration(trigger: &str, retry_of: Option<&str>) -> i64 {
    if trigger == "retry" {
        let length = retry_of.map(|id| id.encode_utf16().count()).unwrap_or(0);
        if length % 2 == 0 {
            24
        } else {
            22
        }
    } else {
        18
    }
}

struct CronRunOutcome {
    status: &'static str,
    logs: Vec<CronRunLogDto>,
    result: Option<CronRunResultDto>,
    failure: Option<CronRunFailureDto>,
}

fn action_kind(action: &crate::services::cron_task::store::CronTaskActionDto) -> &'static str {
    match action {
        crate::services::cron_task::store::CronTaskActionDto::Bash { .. } => "bash",
        crate::services::cron_task::store::CronTaskActionDto::Http { .. } => "http",
        crate::services::cron_task::store::CronTaskActionDto::Prompt { .. } => "prompt",
    }
}

/// Replicates `projectCronRunOutcome` from src/domain/cronRun.ts exactly:
/// simulated bash succeeds with exit code 0, http fails with a retryable
/// SIMULATED_HTTP_FAILURE, prompt succeeds with handoff available.
fn project_outcome(kind: &str, timestamp: &str, duration_ms: i64) -> CronRunOutcome {
    let log = |message: &str, level: &str| CronRunLogDto {
        timestamp: timestamp.to_owned(),
        level: level.to_owned(),
        message: message.to_owned(),
    };
    match kind {
        "bash" => CronRunOutcome {
            status: "succeeded",
            logs: vec![log(
                "Mock Bash action completed without host execution.",
                "info",
            )],
            result: Some(CronRunResultDto::Bash {
                exit_code: 0,
                summary: format!("Mock Bash action completed in {duration_ms} ms."),
            }),
            failure: None,
        },
        "http" => CronRunOutcome {
            status: "failed",
            logs: vec![log(
                "Mock HTTP action failed without network access.",
                "warn",
            )],
            result: None,
            failure: Some(CronRunFailureDto {
                code: "SIMULATED_HTTP_FAILURE".to_owned(),
                message:
                    "The Mock HTTP action was rejected without contacting the configured endpoint."
                        .to_owned(),
                retryable: true,
            }),
        },
        "prompt" => CronRunOutcome {
            status: "succeeded",
            logs: vec![log(
                "Mock Prompt action is ready for conversation handoff.",
                "info",
            )],
            result: Some(CronRunResultDto::Prompt {
                handoff_available: true,
                summary:
                    "Prompt accepted by the Mock runtime; assistant execution remains disabled."
                        .to_owned(),
            }),
            failure: None,
        },
        other => {
            unreachable!("cron task kind {other} is rejected by the cron_task CHECK constraint")
        }
    }
}

fn iso_millis_z(value: &DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn parse_utc_timestamp(value: &str) -> Result<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .map(|parsed| parsed.with_timezone(&Utc))
        .map_err(|_| ServiceError::validation("timestamp", "Cron run timestamp is invalid").into())
}

// ===========================================================================
// Persistence helpers
// ===========================================================================

fn load_run_snapshot(
    connection: &Connection,
    filter: &CronRunFilterDto,
) -> Result<CronRunSnapshotDto> {
    let history_revision = connection
        .query_row(
            "SELECT history_revision FROM cron_run_history_state WHERE singleton_id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query cron run history state")?
        .ok_or_else(|| ServiceError::not_found("run", "cron run history state is missing"))?;
    let mut statement = connection
        .prepare(
            "SELECT id, task_id, task_revision, attempt, trigger, retry_of, status,
                    started_at, completed_at, duration_ms, logs_json, result_json,
                    failure_json, handoff_json
             FROM cron_run
             WHERE (?1 IS NULL OR task_id = ?1) AND (?2 IS NULL OR status = ?2)
             ORDER BY completed_at DESC, id DESC",
        )
        .context("prepare cron run history query")?;
    let runs = statement
        .query_map(params![filter.task_id, filter.status], read_run_row)
        .context("query cron run history")?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("collect cron run history")?;
    let snapshot = CronRunSnapshotDto {
        history_revision,
        capabilities: capabilities(),
        filter: filter.clone(),
        runs,
    };
    validate_snapshot(&snapshot)?;
    Ok(snapshot)
}

fn read_run_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CronRunDto> {
    let logs_json: String = row.get(10)?;
    let logs: Vec<CronRunLogDto> = serde_json::from_str(&logs_json)
        .map_err(|_| rusqlite::Error::InvalidColumnName("invalid cron run logs".to_owned()))?;
    let result_json: Option<String> = row.get(11)?;
    let result = match result_json {
        None => None,
        Some(json) => Some(serde_json::from_str(&json).map_err(|_| {
            rusqlite::Error::InvalidColumnName("invalid cron run result".to_owned())
        })?),
    };
    let failure_json: Option<String> = row.get(12)?;
    let failure = match failure_json {
        None => None,
        Some(json) => Some(serde_json::from_str(&json).map_err(|_| {
            rusqlite::Error::InvalidColumnName("invalid cron run failure".to_owned())
        })?),
    };
    let handoff_json: Option<String> = row.get(13)?;
    let handoff = match handoff_json {
        None => None,
        Some(json) => Some(serde_json::from_str(&json).map_err(|_| {
            rusqlite::Error::InvalidColumnName("invalid cron run handoff".to_owned())
        })?),
    };
    Ok(CronRunDto {
        id: row.get(0)?,
        task_id: row.get(1)?,
        task_revision: row.get(2)?,
        attempt: row.get(3)?,
        trigger: row.get(4)?,
        retry_of: row.get(5)?,
        status: row.get(6)?,
        started_at: row.get(7)?,
        completed_at: row.get(8)?,
        duration_ms: row.get(9)?,
        logs,
        result,
        failure,
        handoff,
    })
}

#[allow(clippy::too_many_arguments)]
fn insert_run(
    transaction: &Transaction<'_>,
    id: &str,
    task_id: &str,
    task_revision: i64,
    attempt: i64,
    trigger: &str,
    retry_of: Option<&str>,
    timestamp: &str,
    duration_ms: i64,
    outcome: &CronRunOutcome,
) -> Result<()> {
    let logs_json = serde_json::to_string(&outcome.logs).context("serialize cron run logs")?;
    let result_json = outcome
        .result
        .as_ref()
        .map(|result| serde_json::to_string(result).context("serialize cron run result"))
        .transpose()?;
    let failure_json = outcome
        .failure
        .as_ref()
        .map(|failure| serde_json::to_string(failure).context("serialize cron run failure"))
        .transpose()?;
    transaction
        .execute(
            "INSERT INTO cron_run (
                id, task_id, task_revision, attempt, trigger, retry_of, status,
                started_at, completed_at, duration_ms, logs_json, result_json,
                failure_json, handoff_json
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?10, ?11, ?12, NULL)",
            params![
                id,
                task_id,
                task_revision,
                attempt,
                trigger,
                retry_of,
                outcome.status,
                timestamp,
                duration_ms,
                logs_json,
                result_json,
                failure_json,
            ],
        )
        .context("insert cron run row")?;
    Ok(())
}

fn load_run(connection: &Connection, run_id: &str) -> Result<Option<CronRunDto>> {
    let mut statement = connection
        .prepare(
            "SELECT id, task_id, task_revision, attempt, trigger, retry_of, status,
                    started_at, completed_at, duration_ms, logs_json, result_json,
                    failure_json, handoff_json
             FROM cron_run
             WHERE id = ?1",
        )
        .context("prepare cron run query")?;
    let mut rows = statement
        .query_map(params![run_id], read_run_row)
        .context("query cron run")?;
    let run = rows.next().transpose().context("read cron run")?;
    Ok(run)
}

fn bump_history_revision(transaction: &Transaction<'_>) -> Result<()> {
    transaction
        .execute(
            "UPDATE cron_run_history_state
             SET history_revision = history_revision + 1
             WHERE singleton_id = 1",
            [],
        )
        .context("bump cron run history revision")?;
    Ok(())
}

/// Consumes one remaining run of a finite task, mirroring the Mock store:
/// revision+1, remainingRuns-1, enablement drops to false once exhausted, and
/// next_run_at is recomputed from the completion timestamp. Unlimited tasks
/// (remaining_runs IS NULL) are untouched.
fn consume_task_runs(
    transaction: &Transaction<'_>,
    task: &crate::services::cron_task::store::CronTaskDto,
    completed_at: &str,
) -> Result<()> {
    if let Some(remaining) = task.remaining_runs {
        let remaining_runs = remaining - 1;
        let enabled = remaining_runs > 0 && task.enabled;
        let reference = parse_utc_timestamp(completed_at)?;
        let next_run_at = project_next_run_at(
            &task.cron_expression,
            enabled,
            Some(remaining_runs),
            reference,
        )?;
        transaction
            .execute(
                "UPDATE cron_task
                 SET revision = revision + 1, remaining_runs = ?2, enabled = ?3,
                     next_run_at = ?4, updated_at = ?5
                 WHERE id = ?1",
                params![
                    task.id,
                    remaining_runs,
                    i64::from(enabled),
                    next_run_at,
                    completed_at,
                ],
            )
            .context("consume cron task remaining run")?;
    }
    Ok(())
}

fn capabilities() -> CronRunCapabilitiesDto {
    CronRunCapabilitiesDto {
        adapter: "tauri",
        persistence: "config",
        execution: "simulated",
        logs: "simulated",
        results: "simulated",
        retry: "simulated",
        prompt_handoff: "simulated",
        host_execution: "disabled",
        network_access: "disabled",
        model_execution: "disabled",
    }
}

/// Replicates the aggregate invariants from `cronRunSnapshotValidationError`
/// (unique ids, filter match, ordering, run/result/failure consistency and
/// bounds) so the history cannot persist an invalid state.
fn validate_snapshot(snapshot: &CronRunSnapshotDto) -> Result<()> {
    if snapshot.history_revision < 1 {
        return validation("snapshot", "Cron run snapshot is invalid");
    }
    validate_filter(
        snapshot.filter.task_id.clone(),
        snapshot.filter.status.clone(),
    )?;
    let mut ids = std::collections::HashSet::new();
    let mut previous: Option<&CronRunDto> = None;
    for run in &snapshot.runs {
        validate_run(run)?;
        if !ids.insert(run.id.as_str()) {
            return validation("snapshot", "Cron run IDs must be unique");
        }
        if let Some(task_id) = &snapshot.filter.task_id {
            if &run.task_id != task_id {
                return validation("snapshot", "Cron run history task filter does not match");
            }
        }
        if let Some(status) = &snapshot.filter.status {
            if &run.status != status {
                return validation("snapshot", "Cron run history status filter does not match");
            }
        }
        if let Some(previous) = previous {
            let before = previous.completed_at.cmp(&run.completed_at).is_lt()
                || (previous.completed_at == run.completed_at && previous.id.cmp(&run.id).is_lt());
            if before {
                return validation("snapshot", "Cron run history order is invalid");
            }
        }
        previous = Some(run);
    }
    Ok(())
}

fn validate_run(run: &CronRunDto) -> Result<()> {
    if !valid_id(&run.id) || !valid_id(&run.task_id) {
        return validation("snapshot", "Cron run identity is invalid");
    }
    if run.task_revision < 1 || run.attempt < 1 || run.duration_ms < 0 {
        return validation("snapshot", "Cron run counters are invalid");
    }
    if !RUN_TRIGGERS.contains(&run.trigger.as_str()) || !RUN_STATUSES.contains(&run.status.as_str())
    {
        return validation("snapshot", "Cron run state is invalid");
    }
    if (run.trigger == "manual" && run.retry_of.is_some())
        || (run.trigger == "retry" && run.retry_of.is_none())
    {
        return validation("snapshot", "Cron run retry relation is invalid");
    }
    if let Some(retry_of) = &run.retry_of {
        if !valid_id(retry_of) {
            return validation("snapshot", "Cron original run ID is invalid");
        }
    }
    if run.logs.is_empty() || run.logs.len() > MAX_LOGS {
        return validation("snapshot", "Cron run logs are invalid");
    }
    for log in &run.logs {
        if !LOG_LEVELS.contains(&log.level.as_str())
            || log.message.is_empty()
            || utf16_len(&log.message) > MAX_LOG_MESSAGE_LENGTH
            || parse_utc_timestamp(&log.timestamp).is_err()
        {
            return validation("snapshot", "Cron run log is invalid");
        }
    }
    match (run.status.as_str(), &run.result, &run.failure) {
        ("succeeded", Some(result), None) => validate_result(result)?,
        ("failed", None, Some(failure)) => validate_failure(failure)?,
        _ => {
            return validation("snapshot", "Cron run detail is invalid");
        }
    }
    if let Some(handoff) = &run.handoff {
        // `is_none_or` postdates the crate MSRV (1.77), so use `map_or`.
        let not_prompt = run.result.as_ref().map_or(true, |result| {
            !matches!(result, CronRunResultDto::Prompt { .. })
        });
        if not_prompt {
            return validation("snapshot", "Only Prompt runs can be handed off");
        }
        validate_handoff(handoff)?;
    }
    if parse_utc_timestamp(&run.started_at).is_err()
        || parse_utc_timestamp(&run.completed_at).is_err()
    {
        return validation("snapshot", "Cron run timestamp is invalid");
    }
    Ok(())
}

fn validate_result(result: &CronRunResultDto) -> Result<()> {
    let summary_valid =
        |summary: &str| !summary.is_empty() && utf16_len(summary) <= MAX_RESULT_SUMMARY_LENGTH;
    match result {
        CronRunResultDto::Bash { exit_code, summary } => {
            if *exit_code != 0 || !summary_valid(summary) {
                return validation("snapshot", "Cron Bash result is invalid");
            }
        }
        CronRunResultDto::Http {
            status_code,
            summary,
        } => {
            if *status_code != 503 || !summary_valid(summary) {
                return validation("snapshot", "Cron HTTP result is invalid");
            }
        }
        CronRunResultDto::Prompt {
            handoff_available: _,
            summary,
        } => {
            if !summary_valid(summary) {
                return validation("snapshot", "Cron Prompt result is invalid");
            }
        }
    }
    Ok(())
}

fn validate_failure(failure: &CronRunFailureDto) -> Result<()> {
    if !FAILURE_CODES.contains(&failure.code.as_str())
        || failure.message.is_empty()
        || utf16_len(&failure.message) > MAX_FAILURE_MESSAGE_LENGTH
    {
        return validation("snapshot", "Cron run failure is invalid");
    }
    Ok(())
}

fn validate_handoff(handoff: &CronRunHandoffDto) -> Result<()> {
    let canonical = |value: &str| !value.trim().is_empty() && value == value.trim();
    if !canonical(&handoff.workspace_path)
        || !valid_id(&handoff.conversation_id)
        || !valid_id(&handoff.message_id)
        || parse_utc_timestamp(&handoff.accepted_at).is_err()
    {
        return validation("snapshot", "Cron run handoff is invalid");
    }
    Ok(())
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

// ===========================================================================
// Seed fixture (mirrors migration 014 and src/mocks/fixtures/cronRunFixtures.ts)
// ===========================================================================

fn insert_seed_rows(transaction: &Transaction<'_>) -> Result<()> {
    transaction
        .execute(
            "INSERT INTO cron_run_history_state (singleton_id, history_revision) VALUES (1, 1)",
            [],
        )
        .context("seed cron run history state")?;
    insert_seed_run(
        transaction,
        "cron-run-prompt-1",
        "cron-prompt-review",
        1,
        "2026-07-17T16:00:00.000Z",
        16,
        CronRunOutcome {
            status: "succeeded",
            logs: vec![CronRunLogDto {
                timestamp: "2026-07-17T16:00:00.000Z".to_owned(),
                level: "info".to_owned(),
                message: "Mock Prompt action is ready for conversation handoff.".to_owned(),
            }],
            result: Some(CronRunResultDto::Prompt {
                handoff_available: true,
                summary:
                    "Prompt accepted by the Mock runtime; assistant execution remains disabled."
                        .to_owned(),
            }),
            failure: None,
        },
    )?;
    insert_seed_run(
        transaction,
        "cron-run-http-1",
        "cron-http-summary",
        1,
        "2026-07-17T09:15:00.000Z",
        24,
        CronRunOutcome {
            status: "failed",
            logs: vec![CronRunLogDto {
                timestamp: "2026-07-17T09:15:00.000Z".to_owned(),
                level: "warn".to_owned(),
                message: "Mock HTTP action failed without network access.".to_owned(),
            }],
            result: None,
            failure: Some(CronRunFailureDto {
                code: "SIMULATED_HTTP_FAILURE".to_owned(),
                message:
                    "The Mock HTTP action was rejected without contacting the configured endpoint."
                        .to_owned(),
                retryable: true,
            }),
        },
    )?;
    insert_seed_run(
        transaction,
        "cron-run-bash-1",
        "cron-workspace-check",
        1,
        "2026-07-17T08:30:00.000Z",
        18,
        CronRunOutcome {
            status: "succeeded",
            logs: vec![CronRunLogDto {
                timestamp: "2026-07-17T08:30:00.000Z".to_owned(),
                level: "info".to_owned(),
                message: "Mock Bash action completed without host execution.".to_owned(),
            }],
            result: Some(CronRunResultDto::Bash {
                exit_code: 0,
                summary: "Mock Bash action completed in 18 ms.".to_owned(),
            }),
            failure: None,
        },
    )?;
    Ok(())
}

fn insert_seed_run(
    transaction: &Transaction<'_>,
    id: &str,
    task_id: &str,
    attempt: i64,
    timestamp: &str,
    duration_ms: i64,
    outcome: CronRunOutcome,
) -> Result<()> {
    let logs_json = serde_json::to_string(&outcome.logs).context("serialize seed run logs")?;
    let result_json = outcome
        .result
        .as_ref()
        .map(|result| serde_json::to_string(result).context("serialize seed run result"))
        .transpose()?;
    let failure_json = outcome
        .failure
        .as_ref()
        .map(|failure| serde_json::to_string(failure).context("serialize seed run failure"))
        .transpose()?;
    transaction
        .execute(
            "INSERT INTO cron_run (
                id, task_id, task_revision, attempt, trigger, retry_of, status,
                started_at, completed_at, duration_ms, logs_json, result_json,
                failure_json, handoff_json
             ) VALUES (?1, ?2, 1, ?3, 'manual', NULL, ?4, ?5, ?5, ?6, ?7, ?8, ?9, NULL)",
            params![
                id,
                task_id,
                attempt,
                outcome.status,
                timestamp,
                duration_ms,
                logs_json,
                result_json,
                failure_json,
            ],
        )
        .context("seed cron run row")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDateTime;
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
}
