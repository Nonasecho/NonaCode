//! Helpers split out of `store.rs` (#11).
//!
//! Child of `store`; pub(crate) keeps the parent glob re-export legal.

use super::*;
use rusqlite::params;

pub(crate) fn assert_history_revision(connection: &Connection, expected: i64) -> Result<()> {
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
pub(crate) fn replay_handoff(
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

pub(crate) fn assert_runnable(task: &crate::services::cron_task::store::CronTaskDto) -> Result<()> {
    if !task.enabled {
        return validation("enabled", "Cron task is disabled");
    }
    if task.remaining_runs == Some(0) {
        return validation("remainingRuns", "Cron task is exhausted");
    }
    Ok(())
}

pub(crate) fn assert_catalog_revision(connection: &Connection, expected: i64) -> Result<()> {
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

pub(crate) fn assert_task_revision(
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
pub(crate) fn max_attempt(connection: &Connection, task_id: &str) -> Result<i64> {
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
pub(crate) fn simulated_duration(trigger: &str, retry_of: Option<&str>) -> i64 {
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

pub(crate) struct CronRunOutcome {
    status: &'static str,
    logs: Vec<CronRunLogDto>,
    result: Option<CronRunResultDto>,
    failure: Option<CronRunFailureDto>,
}

pub(crate) fn action_kind(action: &crate::services::cron_task::store::CronTaskActionDto) -> &'static str {
    match action {
        crate::services::cron_task::store::CronTaskActionDto::Bash { .. } => "bash",
        crate::services::cron_task::store::CronTaskActionDto::Http { .. } => "http",
        crate::services::cron_task::store::CronTaskActionDto::Prompt { .. } => "prompt",
    }
}

/// Replicates `projectCronRunOutcome` from src/domain/cronRun.ts exactly:
/// simulated bash succeeds with exit code 0, http fails with a retryable
/// SIMULATED_HTTP_FAILURE, prompt succeeds with handoff available.
pub(crate) fn project_outcome(kind: &str, timestamp: &str, duration_ms: i64) -> CronRunOutcome {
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

pub(crate) fn iso_millis_z(value: &DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn parse_utc_timestamp(value: &str) -> Result<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .map(|parsed| parsed.with_timezone(&Utc))
        .map_err(|_| ServiceError::validation("timestamp", "Cron run timestamp is invalid").into())
}

// ===========================================================================
// Persistence helpers
// ===========================================================================

pub(crate) fn load_run_snapshot(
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
             ORDER BY completed_at DESC, id DESC
             LIMIT ?3",
        )
        .context("prepare cron run history query")?;
    let mut runs = statement
        .query_map(
            params![filter.task_id, filter.status, MAX_RUN_HISTORY as i64 + 1],
            read_run_row,
        )
        .context("query cron run history")?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("collect cron run history")?;
    // One extra row proves the history continues past this page without a second
    // read of `cron_run`; the tail is dropped so the page stays bounded. The
    // filter and the ordering are both in SQL, so the page is the newest
    // *matching* rows and dropping the tail only loses older runs.
    let has_more = runs.len() > MAX_RUN_HISTORY;
    if has_more {
        runs.truncate(MAX_RUN_HISTORY);
    }
    let snapshot = CronRunSnapshotDto {
        history_revision,
        capabilities: capabilities(),
        filter: filter.clone(),
        runs,
        has_more,
    };
    validate_snapshot(&snapshot)?;
    Ok(snapshot)
}

pub(crate) fn read_run_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CronRunDto> {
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
pub(crate) fn insert_run(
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

pub(crate) fn load_run(connection: &Connection, run_id: &str) -> Result<Option<CronRunDto>> {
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

pub(crate) fn bump_history_revision(transaction: &Transaction<'_>) -> Result<()> {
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
pub(crate) fn consume_task_runs(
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

pub(crate) fn capabilities() -> CronRunCapabilitiesDto {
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
pub(crate) fn validate_snapshot(snapshot: &CronRunSnapshotDto) -> Result<()> {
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

pub(crate) fn validate_run(run: &CronRunDto) -> Result<()> {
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

pub(crate) fn validate_result(result: &CronRunResultDto) -> Result<()> {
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

pub(crate) fn validate_failure(failure: &CronRunFailureDto) -> Result<()> {
    if !FAILURE_CODES.contains(&failure.code.as_str())
        || failure.message.is_empty()
        || utf16_len(&failure.message) > MAX_FAILURE_MESSAGE_LENGTH
    {
        return validation("snapshot", "Cron run failure is invalid");
    }
    Ok(())
}

pub(crate) fn validate_handoff(handoff: &CronRunHandoffDto) -> Result<()> {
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

pub(crate) fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

pub(crate) fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

// ===========================================================================
// Seed fixture (mirrors migration 014 and src/mocks/fixtures/cronRunFixtures.ts)
// ===========================================================================

pub(crate) fn insert_seed_rows(transaction: &Transaction<'_>) -> Result<()> {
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

pub(crate) fn insert_seed_run(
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
