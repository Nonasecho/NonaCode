//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(crate)` here exposes these items to the parent
//! (and its test child, which imports some of them by name) without widening the public API.

use super::*;
use rusqlite::params;


#[path = "store_tail_ops.rs"]
mod ops;
pub(crate) use self::ops::*;

pub(crate) struct ValidatedPipelineCreate<'a> {
    pub(crate) cwd: &'a str,
    pub(crate) active_cwd_key: &'a str,
    pub(crate) task_summary: &'a str,
    pub(crate) stages_snapshot_json: Option<String>,
}

pub(crate) fn validate_create_input<'a>(
    cwd: &'a str,
    active_cwd_key: &'a str,
    task_summary: &'a str,
    stages_snapshot_json: Option<&str>,
) -> Result<ValidatedPipelineCreate<'a>> {
    let cwd = require_non_empty("cwd", cwd)?;
    let active_cwd_key = require_non_empty("cwd_key", active_cwd_key)?;
    if workspace_path_key(cwd)? != active_cwd_key {
        return Err(ServiceError::conflict(
            "workspace",
            "pipeline workspace does not match the active workspace",
        )
        .into());
    }
    let task_summary = require_non_empty("task_summary", task_summary)?;
    let stages_snapshot_json = normalize_optional(stages_snapshot_json);
    if let Some(json) = &stages_snapshot_json {
        serde_json::from_str::<serde_json::Value>(json).map_err(|_| {
            ServiceError::validation(
                "stages_snapshot_json",
                "stages_snapshot_json must be valid JSON",
            )
        })?;
    }
    Ok(ValidatedPipelineCreate {
        cwd,
        active_cwd_key,
        task_summary,
        stages_snapshot_json,
    })
}

pub(crate) fn insert_pipeline(
    conn: &Connection,
    pipeline_id: &str,
    input: &ValidatedPipelineCreate<'_>,
    created_at: &str,
) -> Result<()> {
    conn.execute(
        "INSERT INTO pipeline_ledger (
            pipeline_id, cwd, cwd_key, task_summary, pipeline_status,
            stages_snapshot_json, created_at
        ) VALUES (?1, ?2, ?3, ?4, 'created', ?5, ?6)",
        params![
            pipeline_id,
            input.cwd,
            input.active_cwd_key,
            input.task_summary,
            input.stages_snapshot_json.as_deref(),
            created_at
        ],
    )
    .context("failed to insert pipeline_ledger row")?;
    Ok(())
}

pub(crate) fn start_pipeline_in_scope(
    conn: &Connection,
    active_cwd_key: &str,
    pipeline_id: &str,
) -> Result<()> {
    let current_status = query_pipeline_status(conn, active_cwd_key, pipeline_id)?;
    ensure_allowed("pipeline_status", &current_status, ALL_PIPELINE_STATUSES)?;
    if matches!(current_status.as_str(), "dispatched" | "running") {
        return Ok(());
    }
    if current_status != "created" {
        return Err(ServiceError::conflict(
            "pipeline",
            format!("pipeline is already terminal: {current_status}"),
        )
        .into());
    }

    let updated = conn
        .execute(
            "UPDATE pipeline_ledger
             SET pipeline_status = 'dispatched', finished_at = NULL
             WHERE pipeline_id = ?1 AND cwd_key = ?2",
            params![pipeline_id, active_cwd_key],
        )
        .context("failed to update pipeline status to dispatched")?;
    if updated == 0 {
        return Err(ServiceError::not_found(
            "pipeline",
            format!("pipeline not found: {pipeline_id}"),
        )
        .into());
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn append_stage_entry_in_scope(
    conn: &Connection,
    active_cwd_key: &str,
    pipeline_id: &str,
    stage_id: &str,
    subagent_run_id: Option<&str>,
    provider_id: Option<&str>,
    model: Option<&str>,
    started_at: &str,
) -> Result<i64> {
    let current_status = query_pipeline_status(conn, active_cwd_key, pipeline_id)?;
    ensure_active_pipeline_status(&current_status)?;
    conn.execute(
        "INSERT INTO pipeline_ledger_entry (
            pipeline_id, stage_id, subagent_run_id, provider_id, model, started_at, outcome
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            pipeline_id,
            stage_id,
            subagent_run_id,
            provider_id,
            model,
            started_at,
            RUNNING_STAGE_OUTCOME
        ],
    )
    .context("failed to insert pipeline_ledger_entry row")?;
    let entry_id = conn.last_insert_rowid();
    let updated = conn
        .execute(
            "UPDATE pipeline_ledger
             SET pipeline_status = 'running', finished_at = NULL
             WHERE pipeline_id = ?1 AND cwd_key = ?2",
            params![pipeline_id, active_cwd_key],
        )
        .context("failed to update pipeline status to running")?;
    if updated == 0 {
        return Err(ServiceError::not_found(
            "pipeline",
            format!("pipeline not found: {pipeline_id}"),
        )
        .into());
    }
    Ok(entry_id)
}

pub(crate) fn query_pipeline_summary(
    conn: &Connection,
    active_cwd_key: &str,
    pipeline_id: &str,
) -> Result<PipelineSummary> {
    conn.query_row(
        "SELECT
            p.pipeline_id,
            p.cwd,
            p.task_summary,
            p.pipeline_status,
            p.stages_snapshot_json,
            p.created_at,
            p.finished_at,
            (
                SELECT e.stage_id
                FROM pipeline_ledger_entry e
                WHERE e.pipeline_id = p.pipeline_id
                ORDER BY e.started_at DESC, e.id DESC
                LIMIT 1
            ) AS last_stage_id,
            (
                SELECT e.model
                FROM pipeline_ledger_entry e
                WHERE e.pipeline_id = p.pipeline_id
                ORDER BY e.started_at DESC, e.id DESC
                LIMIT 1
            ) AS last_model,
            (
                SELECT e.outcome
                FROM pipeline_ledger_entry e
                WHERE e.pipeline_id = p.pipeline_id
                ORDER BY e.started_at DESC, e.id DESC
                LIMIT 1
            ) AS last_outcome,
            (
                SELECT e.started_at
                FROM pipeline_ledger_entry e
                WHERE e.pipeline_id = p.pipeline_id
                ORDER BY e.started_at DESC, e.id DESC
                LIMIT 1
            ) AS last_started_at,
            (
                SELECT COUNT(*)
                FROM pipeline_ledger_entry e
                WHERE e.pipeline_id = p.pipeline_id
            ) AS entry_count
         FROM pipeline_ledger p
         WHERE p.pipeline_id = ?1 AND p.cwd_key = ?2",
        params![pipeline_id, active_cwd_key],
        read_pipeline_summary,
    )
    .optional()
    .context("failed to query pipeline summary")?
    .ok_or_else(|| {
        ServiceError::not_found("pipeline", format!("pipeline not found: {pipeline_id}")).into()
    })
}

pub(crate) fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

// ---------- Pipeline lifecycle (Task 6.4.1) ----------

/// Loads one pipeline's lifecycle row, seeding the initial phase from the
/// ledger when the row predates the lifecycle table (R5). The requested
/// workspace must equal the pipeline's recorded `cwd` (R4).
pub(crate) fn load_or_seed_lifecycle(
    conn: &Connection,
    active_cwd_key: &str,
    workspace_path: &str,
    pipeline_id: &str,
) -> Result<StoredPipelineLifecycle> {
    let pipeline = query_pipeline_record(conn, active_cwd_key, pipeline_id)?;
    if pipeline.cwd != workspace_path {
        return Err(ServiceError::validation(
            "workspacePath",
            "pipeline lifecycle belongs to another workspace",
        )
        .into());
    }
    if let Some(state) = load_lifecycle_row(conn, active_cwd_key, pipeline_id)? {
        return Ok(state);
    }
    let entries = query_pipeline_entries(conn, active_cwd_key, pipeline_id)?;
    let stage_sequence = stage_sequence_from_snapshot(pipeline.stages_snapshot_json.as_deref());
    let seeded = derive_seed_lifecycle(&pipeline, &entries, &stage_sequence);
    validate_lifecycle_state(&seeded)?;
    persist_lifecycle_row(conn, active_cwd_key, pipeline_id, &seeded)?;
    Ok(seeded)
}

/// Reads one workspace's lifecycle row. Returns `None` when the pipeline has
/// never been accessed through the lifecycle store.
pub(crate) fn load_lifecycle_row(
    conn: &Connection,
    active_cwd_key: &str,
    pipeline_id: &str,
) -> Result<Option<StoredPipelineLifecycle>> {
    conn.query_row(
        "SELECT phase, revision, active_stage_id, rejection_reason, applied_at
         FROM pipeline_lifecycle
         WHERE pipeline_id = ?1 AND cwd_key = ?2",
        params![pipeline_id, active_cwd_key],
        |row| {
            Ok(StoredPipelineLifecycle {
                phase: row.get(0)?,
                revision: row.get(1)?,
                active_stage_id: row.get(2)?,
                rejection_reason: row.get(3)?,
                applied_at: row.get(4)?,
            })
        },
    )
    .optional()
    .context("failed to query pipeline lifecycle row")
}

/// Persists one pipeline's lifecycle row with an upsert so a concurrent lazy
/// seed cannot corrupt an existing row.
pub(crate) fn persist_lifecycle_row(
    conn: &Connection,
    active_cwd_key: &str,
    pipeline_id: &str,
    lifecycle: &StoredPipelineLifecycle,
) -> Result<()> {
    conn.execute(
        "INSERT INTO pipeline_lifecycle (
            pipeline_id, cwd_key, phase, revision, active_stage_id, rejection_reason, applied_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(pipeline_id) DO UPDATE SET
            cwd_key = excluded.cwd_key,
            phase = excluded.phase,
            revision = excluded.revision,
            active_stage_id = excluded.active_stage_id,
            rejection_reason = excluded.rejection_reason,
            applied_at = excluded.applied_at",
        params![
            pipeline_id,
            active_cwd_key,
            lifecycle.phase,
            lifecycle.revision,
            lifecycle.active_stage_id,
            lifecycle.rejection_reason,
            lifecycle.applied_at,
        ],
    )
    .context("failed to persist pipeline lifecycle row")?;
    Ok(())
}

/// Derives the initial lifecycle for a pipeline that predates the lifecycle
/// table, projecting the ledger state without rewriting any ledger data.
pub(crate) fn derive_seed_lifecycle(
    pipeline: &PipelineRecord,
    entries: &[PipelineLedgerEntry],
    stage_sequence: &[String],
) -> StoredPipelineLifecycle {
    let Some(last) = entries.last() else {
        return StoredPipelineLifecycle {
            phase: "idle".to_owned(),
            revision: 1,
            active_stage_id: None,
            rejection_reason: None,
            applied_at: None,
        };
    };
    match last.outcome.as_str() {
        "running" => {
            let is_last_in_sequence =
                stage_sequence.last().map(String::as_str) == Some(last.stage_id.as_str());
            StoredPipelineLifecycle {
                phase: if is_last_in_sequence {
                    "reviewing"
                } else {
                    "executing"
                }
                .to_owned(),
                revision: 1,
                active_stage_id: Some(last.stage_id.clone()),
                rejection_reason: None,
                applied_at: None,
            }
        }
        "rejected" => {
            if last.ended_at.is_some() && last.summary.as_deref().is_some_and(canonical_text) {
                StoredPipelineLifecycle {
                    phase: "rejected".to_owned(),
                    revision: 1,
                    active_stage_id: Some(last.stage_id.clone()),
                    rejection_reason: last.summary.clone(),
                    applied_at: None,
                }
            } else {
                StoredPipelineLifecycle {
                    phase: "idle".to_owned(),
                    revision: 1,
                    active_stage_id: None,
                    rejection_reason: None,
                    applied_at: None,
                }
            }
        }
        "completed" => {
            if pipeline.pipeline_status == "completed" {
                StoredPipelineLifecycle {
                    phase: "completed".to_owned(),
                    revision: 1,
                    active_stage_id: None,
                    rejection_reason: None,
                    applied_at: None,
                }
            } else {
                match next_stage_in_sequence(stage_sequence, &last.stage_id) {
                    Some(next_stage) => {
                        let is_last =
                            stage_sequence.last().map(String::as_str) == Some(next_stage.as_str());
                        StoredPipelineLifecycle {
                            phase: if is_last { "reviewing" } else { "executing" }.to_owned(),
                            revision: 1,
                            active_stage_id: Some(next_stage),
                            rejection_reason: None,
                            applied_at: None,
                        }
                    }
                    None => StoredPipelineLifecycle {
                        phase: "idle".to_owned(),
                        revision: 1,
                        active_stage_id: None,
                        rejection_reason: None,
                        applied_at: None,
                    },
                }
            }
        }
        _ => StoredPipelineLifecycle {
            phase: "idle".to_owned(),
            revision: 1,
            active_stage_id: None,
            rejection_reason: None,
            applied_at: None,
        },
    }
}

/// Available actions for one phase. Mirrors `PIPELINE_LIFECYCLE_ACTIONS` in
/// `src/domain/pipeline.ts`.
pub(crate) fn lifecycle_actions_for_phase(phase: &str) -> &'static [&'static str] {
    match phase {
        "idle" => &[],
        "executing" => &["complete-stage"],
        "reviewing" => &["complete-stage", "reject-review"],
        "rejected" => &["retry-stage"],
        "retrying" => &["complete-stage"],
        "completed" => &["apply-result"],
        "applied" => &[],
        _ => &[],
    }
}

/// Validates the mutation request shape before any state is read or written.
/// Mirrors `pipelineLifecycleMutationInputValidationError` in
/// `src/domain/pipeline.ts`: a rejection reason is required, trimmed, and
/// bounded for `reject-review` and forbidden for every other action.
pub(crate) fn validate_lifecycle_mutation_input(input: &MutatePipelineLifecycleRequest) -> Result<()> {
    if !canonical_text(&input.workspace_path) {
        return lifecycle_validation("workspacePath");
    }
    if !canonical_text(&input.pipeline_id) {
        return lifecycle_validation("pipelineId");
    }
    if input.expected_revision < 1 {
        return lifecycle_validation("expectedRevision");
    }
    if !PIPELINE_LIFECYCLE_ACTIONS.contains(&input.action.as_str()) {
        return lifecycle_validation("action");
    }
    if input.action == "reject-review" {
        let reason = input.rejection_reason.as_deref().ok_or_else(|| {
            ServiceError::validation("rejectionReason", "pipeline rejection reason is required")
        })?;
        if !canonical_text(reason) || utf16_len(reason) > PIPELINE_REJECTION_REASON_MAX_UTF16 {
            return lifecycle_validation("rejectionReason");
        }
    } else if input.rejection_reason.is_some() {
        return lifecycle_validation("rejectionReason");
    }
    Ok(())
}

/// Validates the persisted lifecycle invariants: positive revision, known
/// phase, active Stage presence matching the phase, rejection reason rules,
/// and the applied timestamp rule. Mirrors
/// `pipelineLifecycleSnapshotValidationError` in `src/domain/pipeline.ts`.
pub(crate) fn validate_lifecycle_state(state: &StoredPipelineLifecycle) -> Result<()> {
    if state.revision < 1 || !PIPELINE_LIFECYCLE_PHASES.contains(&state.phase.as_str()) {
        return lifecycle_validation("snapshot");
    }
    let requires_active_stage = matches!(
        state.phase.as_str(),
        "executing" | "reviewing" | "rejected" | "retrying"
    );
    let has_active_stage = state.active_stage_id.as_deref().is_some_and(canonical_text);
    if requires_active_stage && !has_active_stage {
        return lifecycle_validation("snapshot");
    }
    if !requires_active_stage && state.active_stage_id.is_some() {
        return lifecycle_validation("snapshot");
    }
    if let Some(reason) = &state.rejection_reason {
        if !canonical_text(reason) || utf16_len(reason) > PIPELINE_REJECTION_REASON_MAX_UTF16 {
            return lifecycle_validation("snapshot");
        }
    }
    if state.phase == "rejected" && state.rejection_reason.is_none() {
        return lifecycle_validation("snapshot");
    }
    if state.phase == "applied" {
        if state
            .applied_at
            .as_deref()
            .map_or(true, |value| parse_timestamp_millis(value).is_none())
        {
            return lifecycle_validation("snapshot");
        }
    } else if state.applied_at.is_some() {
        return lifecycle_validation("snapshot");
    }
    Ok(())
}

/// Applies one lifecycle action to the cloned lifecycle plus its ledger rows.
pub(crate) fn apply_lifecycle_action(
    tx: &Transaction<'_>,
    lifecycle: &mut StoredPipelineLifecycle,
    pipeline: &PipelineRecord,
    input: &MutatePipelineLifecycleRequest,
    timestamp: &str,
    stage_sequence: &[String],
) -> Result<()> {
    match input.action.as_str() {
        "complete-stage" => apply_complete_stage(
            tx,
            lifecycle,
            &pipeline.pipeline_id,
            timestamp,
            stage_sequence,
        ),
        "reject-review" => {
            apply_reject_review(tx, lifecycle, &pipeline.pipeline_id, input, timestamp)
        }
        "retry-stage" => apply_retry_stage(tx, lifecycle, pipeline, timestamp, stage_sequence),
        "apply-result" => apply_apply_result(tx, lifecycle, pipeline, timestamp),
        _ => lifecycle_validation("action"),
    }
}




