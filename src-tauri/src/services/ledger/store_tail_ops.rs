//! Helpers split out of `store_tail.rs` (#11).
//!
//! Child of `store_tail`; pub(crate) keeps the parent glob re-export legal.

use super::*;

/// Finishes the active running Stage and either advances to the next Stage or
/// completes the pipeline from the reviewing phase.
pub(crate) fn apply_complete_stage(
    tx: &Transaction<'_>,
    lifecycle: &mut StoredPipelineLifecycle,
    pipeline_id: &str,
    timestamp: &str,
    stage_sequence: &[String],
) -> Result<()> {
    let (entry_id, current_stage) =
        require_active_running_entry(tx, pipeline_id, lifecycle.active_stage_id.as_deref())?;
    tx.execute(
        "UPDATE pipeline_ledger_entry SET outcome = 'completed', ended_at = ?2 WHERE id = ?1",
        params![entry_id, timestamp],
    )
    .context("failed to complete pipeline stage entry")?;

    if lifecycle.phase == "reviewing" {
        tx.execute(
            "UPDATE pipeline_ledger SET pipeline_status = 'completed', finished_at = ?2
             WHERE pipeline_id = ?1",
            params![pipeline_id, timestamp],
        )
        .context("failed to complete pipeline")?;
        lifecycle.phase = "completed".to_owned();
        lifecycle.active_stage_id = None;
        return Ok(());
    }

    let next_stage = next_stage_in_sequence(stage_sequence, &current_stage).ok_or_else(|| {
        ServiceError::validation(
            "action",
            "pipeline lifecycle Stage has no configured successor",
        )
    })?;
    let retry_count = next_retry_count(tx, pipeline_id, &next_stage)?;
    tx.execute(
        "INSERT INTO pipeline_ledger_entry (
            pipeline_id, stage_id, started_at, outcome, retry_count
         ) VALUES (?1, ?2, ?3, 'running', ?4)",
        params![pipeline_id, next_stage, timestamp, retry_count],
    )
    .context("failed to insert next pipeline stage entry")?;
    let is_last_in_sequence =
        stage_sequence.last().map(String::as_str) == Some(next_stage.as_str());
    lifecycle.phase = if is_last_in_sequence {
        "reviewing"
    } else {
        "executing"
    }
    .to_owned();
    lifecycle.active_stage_id = Some(next_stage);
    Ok(())
}

/// Records a review rejection on the active Stage and moves to the rejected
/// phase with the validated rejection reason.
pub(crate) fn apply_reject_review(
    tx: &Transaction<'_>,
    lifecycle: &mut StoredPipelineLifecycle,
    pipeline_id: &str,
    input: &MutatePipelineLifecycleRequest,
    timestamp: &str,
) -> Result<()> {
    let (entry_id, _) =
        require_active_running_entry(tx, pipeline_id, lifecycle.active_stage_id.as_deref())?;
    let reason = input.rejection_reason.as_deref().ok_or_else(|| {
        ServiceError::validation("rejectionReason", "pipeline rejection reason is required")
    })?;
    tx.execute(
        "UPDATE pipeline_ledger_entry SET outcome = 'rejected', ended_at = ?2, summary = ?3
         WHERE id = ?1",
        params![entry_id, timestamp, reason],
    )
    .context("failed to reject pipeline stage entry")?;
    lifecycle.phase = "rejected".to_owned();
    lifecycle.rejection_reason = Some(reason.to_owned());
    Ok(())
}

/// Re-runs the Stage before the rejected one, reactivating the pipeline and
/// recording the rejection reason on the new running entry.
pub(crate) fn apply_retry_stage(
    tx: &Transaction<'_>,
    lifecycle: &mut StoredPipelineLifecycle,
    pipeline: &PipelineRecord,
    timestamp: &str,
    stage_sequence: &[String],
) -> Result<()> {
    let rejected_stage = lifecycle.active_stage_id.as_deref().ok_or_else(|| {
        ServiceError::validation("action", "rejected pipeline lifecycle has no active Stage")
    })?;
    let rejected_index = stage_sequence
        .iter()
        .position(|stage| stage == rejected_stage)
        .ok_or_else(|| {
            ServiceError::validation(
                "action",
                "rejected pipeline lifecycle Stage has no configured correction Stage",
            )
        })?;
    if rejected_index == 0 {
        return lifecycle_validation("action");
    }
    let correction_stage = stage_sequence[rejected_index - 1].clone();
    let retry_count = next_retry_count(tx, &pipeline.pipeline_id, &correction_stage)?;
    tx.execute(
        "INSERT INTO pipeline_ledger_entry (
            pipeline_id, stage_id, started_at, outcome, summary, retry_count
         ) VALUES (?1, ?2, ?3, 'running', ?4, ?5)",
        params![
            pipeline.pipeline_id,
            correction_stage,
            timestamp,
            lifecycle.rejection_reason,
            retry_count,
        ],
    )
    .context("failed to insert pipeline retry stage entry")?;
    tx.execute(
        "UPDATE pipeline_ledger SET pipeline_status = 'running', finished_at = NULL
         WHERE pipeline_id = ?1",
        params![pipeline.pipeline_id],
    )
    .context("failed to reactivate pipeline for retry")?;
    lifecycle.phase = "retrying".to_owned();
    lifecycle.active_stage_id = Some(correction_stage);
    Ok(())
}

/// Records an Apply receipt entry (a ledger-only marker; no filesystem, Git,
/// or worktree write happens while execution stays unavailable).
pub(crate) fn apply_apply_result(
    tx: &Transaction<'_>,
    lifecycle: &mut StoredPipelineLifecycle,
    pipeline: &PipelineRecord,
    timestamp: &str,
) -> Result<()> {
    if pipeline.pipeline_status != "completed" {
        return Err(ServiceError::validation(
            "action",
            "only a completed pipeline can record Apply",
        )
        .into());
    }
    let retry_count = next_retry_count(tx, &pipeline.pipeline_id, "apply")?;
    tx.execute(
        "INSERT INTO pipeline_ledger_entry (
            pipeline_id, stage_id, started_at, ended_at, outcome, summary, retry_count
         ) VALUES (?1, 'apply', ?2, ?2, 'completed', ?3, ?4)",
        params![
            pipeline.pipeline_id,
            timestamp,
            PIPELINE_APPLY_SUMMARY,
            retry_count,
        ],
    )
    .context("failed to insert pipeline apply receipt entry")?;
    lifecycle.phase = "applied".to_owned();
    lifecycle.active_stage_id = None;
    lifecycle.applied_at = Some(timestamp.to_owned());
    Ok(())
}

/// The single running, unfinished Stage of the pipeline; it must match the
/// lifecycle's active Stage id or the ledger is inconsistent.
pub(crate) fn require_active_running_entry(
    tx: &Transaction<'_>,
    pipeline_id: &str,
    active_stage_id: Option<&str>,
) -> Result<(i64, String)> {
    let active_stage_id = active_stage_id.ok_or_else(|| {
        ServiceError::validation("action", "pipeline lifecycle active Stage is missing")
    })?;
    let (entry_id, stage_id): (i64, String) = tx
        .query_row(
            "SELECT id, stage_id
             FROM pipeline_ledger_entry
             WHERE pipeline_id = ?1 AND outcome = 'running' AND ended_at IS NULL
             ORDER BY started_at DESC, id DESC
             LIMIT 1",
            params![pipeline_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .context("failed to query active pipeline stage entry")?
        .ok_or_else(|| {
            ServiceError::validation(
                "action",
                "pipeline lifecycle active Stage is inconsistent with its ledger",
            )
        })?;
    if stage_id != active_stage_id {
        return Err(ServiceError::validation(
            "action",
            "pipeline lifecycle active Stage is inconsistent with its ledger",
        )
        .into());
    }
    Ok((entry_id, stage_id))
}

/// Next retry count for a Stage: one more than its highest recorded retry,
/// never negative (mirrors the Mock `runningEntry` retry projection).
pub(crate) fn next_retry_count(conn: &Connection, pipeline_id: &str, stage_id: &str) -> Result<i64> {
    let count: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(retry_count), -1) + 1
             FROM pipeline_ledger_entry
             WHERE pipeline_id = ?1 AND stage_id = ?2",
            params![pipeline_id, stage_id],
            |row| row.get(0),
        )
        .context("failed to compute next pipeline stage retry count")?;
    Ok(count.max(0))
}

/// Resolves the Stage order from the ledger's stages snapshot, falling back to
/// the default fixture sequence when the snapshot is absent or unparseable.
pub(crate) fn stage_sequence_from_snapshot(snapshot: Option<&str>) -> Vec<String> {
    let default_sequence = || {
        DEFAULT_STAGE_SEQUENCE
            .iter()
            .map(|stage| (*stage).to_owned())
            .collect::<Vec<_>>()
    };
    let Some(json) = snapshot else {
        return default_sequence();
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
        return default_sequence();
    };
    let Some(array) = value.as_array() else {
        return default_sequence();
    };
    let mut sequence: Vec<String> = Vec::new();
    for item in array {
        let Some(id) = item.get("id").and_then(|id| id.as_str()) else {
            continue;
        };
        let id = id.trim();
        if !id.is_empty() && !sequence.iter().any(|existing| existing == id) {
            sequence.push(id.to_owned());
        }
    }
    if sequence.is_empty() {
        default_sequence()
    } else {
        sequence
    }
}

/// Next Stage after the given one in the configured order. Returns `None` when
/// the Stage is absent from the sequence or is the last Stage.
pub(crate) fn next_stage_in_sequence(sequence: &[String], stage_id: &str) -> Option<String> {
    let index = sequence.iter().position(|stage| stage == stage_id)?;
    sequence.get(index + 1).cloned()
}

/// Monotonic lifecycle timestamp: at least one second past the latest ledger
/// timestamp, never behind the current clock (mirrors the Mock's
/// `nextLifecycleTimestamp`).
pub(crate) fn next_lifecycle_timestamp(conn: &Connection, pipeline: &PipelineRecord) -> Result<String> {
    let mut latest = parse_timestamp_millis(&pipeline.created_at).unwrap_or(0);
    if let Some(finished_at) = &pipeline.finished_at {
        latest = latest.max(parse_timestamp_millis(finished_at).unwrap_or(0));
    }
    let mut stmt = conn
        .prepare("SELECT started_at, ended_at FROM pipeline_ledger_entry WHERE pipeline_id = ?1")
        .context("failed to prepare lifecycle timestamp query")?;
    let rows = stmt
        .query_map(params![pipeline.pipeline_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
        })
        .context("failed to query lifecycle timestamps")?;
    for row in rows {
        let (started_at, ended_at) = row.context("failed to read lifecycle timestamp row")?;
        latest = latest.max(parse_timestamp_millis(&started_at).unwrap_or(0));
        if let Some(ended_at) = ended_at {
            latest = latest.max(parse_timestamp_millis(&ended_at).unwrap_or(0));
        }
    }
    let now = parse_timestamp_millis(&now_iso()).unwrap_or(0);
    Ok(format_timestamp_millis(now.max(latest + 1000)))
}

/// Reads the ledger record for one pipeline, scoped to the workspace key.
pub(crate) fn query_pipeline_record(
    conn: &Connection,
    active_cwd_key: &str,
    pipeline_id: &str,
) -> Result<PipelineRecord> {
    conn.query_row(
        "SELECT
            pipeline_id, cwd, task_summary, pipeline_status,
            stages_snapshot_json, created_at, finished_at
         FROM pipeline_ledger
         WHERE pipeline_id = ?1 AND cwd_key = ?2",
        params![pipeline_id, active_cwd_key],
        read_pipeline_record,
    )
    .optional()
    .context("failed to query pipeline lifecycle record")?
    .ok_or_else(|| {
        ServiceError::not_found("pipeline", format!("pipeline not found: {pipeline_id}")).into()
    })
}

/// Upper bound for one `query_pipeline_entries` read, so seeding a lifecycle
/// never materializes a pipeline's whole history.
///
/// `derive_seed_lifecycle` reads `entries.last()` as the latest Stage and the
/// result is *persisted* into `pipeline_lifecycle`, so the bound must keep the
/// newest entry: the query orders in SQL, reads `MAX_PIPELINE_ENTRIES + 1` rows
/// newest-first, and the chronological order is restored by reversing in Rust.
/// With the reverse, the newest entry is still last and the seeded phase and
/// active Stage are identical to the unbounded read. This path is internal (no
/// UI), so the truncation is not reported anywhere. `pub(crate)` (like every
/// other item in this file) so `store_tests` can pin the bound.
pub(crate) const MAX_PIPELINE_ENTRIES: usize = 50;

/// Reads the newest ledger entries of one pipeline in chronological order,
/// bounded at `MAX_PIPELINE_ENTRIES`.
pub(crate) fn query_pipeline_entries(
    conn: &Connection,
    active_cwd_key: &str,
    pipeline_id: &str,
) -> Result<Vec<PipelineLedgerEntry>> {
    let mut stmt = conn
        .prepare(
            "SELECT
                e.id, e.pipeline_id, e.stage_id, e.subagent_run_id, e.provider_id, e.model,
                e.started_at, e.ended_at, e.outcome, e.summary, e.retry_count
             FROM pipeline_ledger_entry e
             JOIN pipeline_ledger p ON p.pipeline_id = e.pipeline_id
             WHERE e.pipeline_id = ?1 AND p.cwd_key = ?2
             ORDER BY e.started_at DESC, e.id DESC
             LIMIT ?3",
        )
        .context("failed to prepare pipeline lifecycle entry query")?;
    let rows = stmt
        .query_map(
            params![
                pipeline_id,
                active_cwd_key,
                MAX_PIPELINE_ENTRIES as i64 + 1
            ],
            read_pipeline_entry,
        )
        .context("failed to query pipeline lifecycle entries")?;
    let mut entries =
        collect_rows(rows).context("failed to read pipeline lifecycle entry rows")?;
    if entries.len() > MAX_PIPELINE_ENTRIES {
        entries.truncate(MAX_PIPELINE_ENTRIES);
    }
    // The page was read newest-first; seeding needs the chronological order so
    // that `entries.last()` stays the true latest entry.
    entries.reverse();
    Ok(entries)
}

/// Projects a persisted lifecycle into the public snapshot shape with the
/// phase's available actions.
pub(crate) fn project_lifecycle_snapshot(
    workspace_path: &str,
    pipeline_id: &str,
    state: &StoredPipelineLifecycle,
) -> PipelineLifecycleSnapshotDto {
    PipelineLifecycleSnapshotDto {
        workspace_path: workspace_path.to_owned(),
        pipeline_id: pipeline_id.to_owned(),
        phase: state.phase.clone(),
        revision: state.revision,
        active_stage_id: state.active_stage_id.clone(),
        available_actions: lifecycle_actions_for_phase(&state.phase)
            .iter()
            .map(|action| (*action).to_owned())
            .collect(),
        rejection_reason: state.rejection_reason.clone(),
        applied_at: state.applied_at.clone(),
    }
}

/// Builds the summary projection from a detail, matching
/// `createPipelineSummaryFixture` in `src/mocks/fixtures/pipelineFixture.ts`.
pub(crate) fn pipeline_summary_from_detail(detail: &PipelineDetail) -> PipelineSummary {
    let last_entry = detail.entries.last();
    PipelineSummary {
        pipeline_id: detail.pipeline.pipeline_id.clone(),
        cwd: detail.pipeline.cwd.clone(),
        task_summary: detail.pipeline.task_summary.clone(),
        pipeline_status: detail.pipeline.pipeline_status.clone(),
        stages_snapshot_json: detail.pipeline.stages_snapshot_json.clone(),
        created_at: detail.pipeline.created_at.clone(),
        finished_at: detail.pipeline.finished_at.clone(),
        last_stage_id: last_entry.map(|entry| entry.stage_id.clone()),
        last_model: last_entry.and_then(|entry| entry.model.clone()),
        last_outcome: last_entry.map(|entry| entry.outcome.clone()),
        last_started_at: last_entry.map(|entry| entry.started_at.clone()),
        entry_count: detail.entries.len() as i64,
    }
}

pub(crate) fn parse_timestamp_millis(value: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|timestamp| timestamp.timestamp_millis())
}

pub(crate) fn format_timestamp_millis(millis: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(millis)
        .map(|timestamp| timestamp.to_rfc3339_opts(SecondsFormat::Millis, true))
        .unwrap_or_else(now_iso)
}

pub(crate) fn canonical_text(value: &str) -> bool {
    !value.trim().is_empty() && value == value.trim()
}

pub(crate) fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

pub(crate) fn lifecycle_validation<T>(field: &'static str) -> Result<T> {
    Err(ServiceError::validation(field, "pipeline lifecycle input is invalid").into())
}

pub(crate) fn require_non_empty<'a>(field: &'static str, value: &'a str) -> Result<&'a str> {
    let value = value.trim();
    if value.is_empty() {
        return Err(ServiceError::validation(field, format!("{field} cannot be empty")).into());
    }
    Ok(value)
}

pub(crate) fn normalize_optional(value: Option<&str>) -> Option<String> {
    value.and_then(|text| {
        let text = text.trim();
        if text.is_empty() {
            None
        } else {
            Some(text.to_string())
        }
    })
}

pub(crate) fn ensure_allowed(field: &'static str, value: &str, allowed: &[&str]) -> Result<()> {
    if allowed.contains(&value) {
        return Ok(());
    }

    Err(ServiceError::validation(
        field,
        format!("{field} must be one of: {}", allowed.join(", ")),
    )
    .into())
}

pub(crate) fn ensure_active_pipeline_status(status: &str) -> Result<()> {
    ensure_allowed("pipeline_status", status, ALL_PIPELINE_STATUSES)?;
    if ACTIVE_PIPELINE_STATUSES.contains(&status) {
        return Ok(());
    }

    Err(ServiceError::conflict(
        "pipeline",
        format!("pipeline is already terminal: {status}"),
    )
    .into())
}

pub(crate) fn query_pipeline_status(
    conn: &Connection,
    active_cwd_key: &str,
    pipeline_id: &str,
) -> Result<String> {
    conn.query_row(
        "SELECT pipeline_status
         FROM pipeline_ledger
         WHERE pipeline_id = ?1 AND cwd_key = ?2",
        params![pipeline_id, active_cwd_key],
        |row| row.get::<_, String>(0),
    )
    .optional()
    .context("failed to query pipeline status")?
    .ok_or_else(|| {
        ServiceError::not_found("pipeline", format!("pipeline not found: {pipeline_id}")).into()
    })
}

pub(crate) fn read_pipeline_record(row: &Row<'_>) -> rusqlite::Result<PipelineRecord> {
    Ok(PipelineRecord {
        pipeline_id: row.get(0)?,
        cwd: row.get(1)?,
        task_summary: row.get(2)?,
        pipeline_status: row.get(3)?,
        stages_snapshot_json: row.get(4)?,
        created_at: row.get(5)?,
        finished_at: row.get(6)?,
    })
}

pub(crate) fn read_pipeline_entry(row: &Row<'_>) -> rusqlite::Result<PipelineLedgerEntry> {
    Ok(PipelineLedgerEntry {
        id: row.get(0)?,
        pipeline_id: row.get(1)?,
        stage_id: row.get(2)?,
        subagent_run_id: row.get(3)?,
        provider_id: row.get(4)?,
        model: row.get(5)?,
        started_at: row.get(6)?,
        ended_at: row.get(7)?,
        outcome: row.get(8)?,
        summary: row.get(9)?,
        retry_count: row.get(10)?,
    })
}

pub(crate) fn read_pipeline_summary(row: &Row<'_>) -> rusqlite::Result<PipelineSummary> {
    Ok(PipelineSummary {
        pipeline_id: row.get(0)?,
        cwd: row.get(1)?,
        task_summary: row.get(2)?,
        pipeline_status: row.get(3)?,
        stages_snapshot_json: row.get(4)?,
        created_at: row.get(5)?,
        finished_at: row.get(6)?,
        last_stage_id: row.get(7)?,
        last_model: row.get(8)?,
        last_outcome: row.get(9)?,
        last_started_at: row.get(10)?,
        entry_count: row.get(11)?,
    })
}

pub(crate) fn collect_rows<T>(
    rows: rusqlite::MappedRows<'_, impl FnMut(&Row<'_>) -> rusqlite::Result<T>>,
) -> Result<Vec<T>> {
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(Into::into)
}
