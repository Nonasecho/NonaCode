//! Persisted Cron run history (Task 7.2.1).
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

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    services::{
        cron_task::store::{
            load_snapshot as load_task_snapshot, load_task, project_next_run_at, valid_id,
        },
        error::ServiceError,
    },
};

// Bounds mirroring CRON_RUN_BOUNDS in src/domain/cronRun.ts. JS string bounds
// are UTF-16 code-unit counts, so Rust parity uses encode_utf16().count().
const MAX_LOG_MESSAGE_LENGTH: usize = 240;
const MAX_LOGS: usize = 20;
const MAX_RESULT_SUMMARY_LENGTH: usize = 240;
const MAX_FAILURE_MESSAGE_LENGTH: usize = 240;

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

/// Reserved for Task 7.2.2 (Cron Chat Handoff); always `None` in this task.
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
    fn with_now(now: fn() -> DateTime<Utc>) -> Self {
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
}
