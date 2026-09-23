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


#[path = "store_ops.rs"]
mod ops;
pub(crate) use self::ops::*;

// Bounds mirroring CRON_RUN_BOUNDS in src/domain/cronRun.ts. JS string bounds
// are UTF-16 code-unit counts, so Rust parity uses encode_utf16().count().
const MAX_LOG_MESSAGE_LENGTH: usize = 240;
const MAX_LOGS: usize = 20;
const MAX_RESULT_SUMMARY_LENGTH: usize = 240;
const MAX_FAILURE_MESSAGE_LENGTH: usize = 240;
// Upper bound for one run-history read.
//
// `load_run_snapshot` is the only query that materializes a whole run history,
// so memory grew with it. The bound is safe to apply at 50 because the task and
// status filters plus the `completed_at DESC, id DESC` ordering all live in SQL:
// the bound therefore takes the newest matching rows and drops only the tail.
// No reverse is needed (DESC already means "keep the newest"), and no downstream
// re-sort or re-filter can be invalidated by a prefix of an ordered list.
const MAX_RUN_HISTORY: usize = 50;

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
    /// True when the bounded history dropped older runs. `runs` counts only the
    /// returned page, so this flag is the single "there is more" signal.
    ///
    /// `#[serde(default)]` keeps the field additive: this DTO is only ever
    /// serialized and the TS field is optional, so no construction site breaks.
    #[serde(default)]
    pub has_more: bool,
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


#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;



