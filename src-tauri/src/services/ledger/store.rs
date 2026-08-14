use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::services::{error::ServiceError, workspace::path::workspace_path_key};

pub(crate) const ACTIVE_PIPELINE_STATUSES: &[&str] = &["created", "dispatched", "running"];
const TERMINAL_PIPELINE_STATUSES: &[&str] = &["completed", "failed", "cancelled"];
const ALL_PIPELINE_STATUSES: &[&str] = &[
    "created",
    "dispatched",
    "running",
    "completed",
    "failed",
    "cancelled",
];
const RUNNING_STAGE_OUTCOME: &str = "running";
const FINISHED_STAGE_OUTCOMES: &[&str] = &["completed", "failed", "rejected"];

/// Task 6.4.1 lifecycle phase machine. Mirrors `PIPELINE_LIFECYCLE_ACTIONS` in
/// `src/domain/pipeline.ts`.
const PIPELINE_LIFECYCLE_PHASES: &[&str] = &[
    "idle",
    "executing",
    "reviewing",
    "rejected",
    "retrying",
    "completed",
    "applied",
];
const PIPELINE_LIFECYCLE_ACTIONS: &[&str] = &[
    "complete-stage",
    "reject-review",
    "retry-stage",
    "apply-result",
];
/// Mirrors `PIPELINE_REJECTION_REASON_MAX_LENGTH` in `src/domain/pipeline.ts`
/// (UTF-16 code-unit length to match JavaScript).
const PIPELINE_REJECTION_REASON_MAX_UTF16: usize = 500;
/// Fallback Stage order for pipelines whose ledger has no stages snapshot.
/// Mirrors `STANDARD_STAGE_SEQUENCE` in
/// `src/mocks/fixtures/pipelineFixture.ts`.
const DEFAULT_STAGE_SEQUENCE: &[&str] = &["intake", "design", "coding", "review"];
/// Code-owned Apply receipt summary: lifecycle mutations never touch the
/// workspace, Git, or a real worktree while execution stays unavailable.
const PIPELINE_APPLY_SUMMARY: &str =
    "Apply receipt 已记录到 ledger；执行引擎未启用，未写入工作空间、Git 或真实 worktree。";

#[derive(Debug, Clone)]
pub struct PipelineLedgerStore {
    database_path: PathBuf,
}

#[derive(Debug, Clone, Serialize)]
pub struct PipelineRecord {
    pub pipeline_id: String,
    pub cwd: String,
    pub task_summary: String,
    pub pipeline_status: String,
    pub stages_snapshot_json: Option<String>,
    pub created_at: String,
    pub finished_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PipelineLedgerEntry {
    pub id: i64,
    pub pipeline_id: String,
    pub stage_id: String,
    pub subagent_run_id: Option<String>,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub outcome: String,
    pub summary: Option<String>,
    pub retry_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct PipelineSummary {
    pub pipeline_id: String,
    pub cwd: String,
    pub task_summary: String,
    pub pipeline_status: String,
    pub stages_snapshot_json: Option<String>,
    pub created_at: String,
    pub finished_at: Option<String>,
    pub last_stage_id: Option<String>,
    pub last_model: Option<String>,
    pub last_outcome: Option<String>,
    pub last_started_at: Option<String>,
    pub entry_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct PipelineDetail {
    pub pipeline: PipelineRecord,
    pub entries: Vec<PipelineLedgerEntry>,
}

/// Lifecycle snapshot returned by `query_pipeline_lifecycle` and embedded in
/// every `mutate_pipeline_lifecycle` result. Mirrors
/// `PipelineLifecycleSnapshot` from `src/domain/pipeline.ts`; new commands use
/// explicit camelCase wire casing.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PipelineLifecycleSnapshotDto {
    pub workspace_path: String,
    pub pipeline_id: String,
    pub phase: String,
    pub revision: i64,
    pub active_stage_id: Option<String>,
    pub available_actions: Vec<String>,
    pub rejection_reason: Option<String>,
    pub applied_at: Option<String>,
}

/// Atomic lifecycle mutation result. Mirrors
/// `PipelineLifecycleMutationResult` from `src/domain/pipeline.ts`. The nested
/// ledger `summary`/`detail` keep their legacy snake_case wire shape (frozen
/// Pipeline/Ledger compatibility); the lifecycle fields are camelCase.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PipelineLifecycleMutationResultDto {
    pub workspace_path: String,
    pub summary: PipelineSummary,
    pub detail: PipelineDetail,
    pub lifecycle: PipelineLifecycleSnapshotDto,
}

/// Request payload for `query_pipeline_lifecycle`. Mirrors
/// `PipelineLifecycleScopeInput` from `src/domain/pipeline.ts`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryPipelineLifecycleRequest {
    pub workspace_path: String,
    pub pipeline_id: String,
}

/// Request payload for `mutate_pipeline_lifecycle`. Mirrors
/// `PipelineLifecycleMutationInput` from `src/domain/pipeline.ts`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MutatePipelineLifecycleRequest {
    pub workspace_path: String,
    pub pipeline_id: String,
    pub expected_revision: i64,
    pub action: String,
    pub rejection_reason: Option<String>,
}

/// One persisted lifecycle row (Task 6.4.1). The ledger remains the source of
/// truth; this row only adds the domain phase projection and optimistic
/// revision on top of it.
#[derive(Debug, Clone)]
struct StoredPipelineLifecycle {
    phase: String,
    revision: i64,
    active_stage_id: Option<String>,
    rejection_reason: Option<String>,
    applied_at: Option<String>,
}

impl PipelineLedgerStore {
    pub fn new(database_path: &Path) -> Self {
        Self {
            database_path: database_path.to_path_buf(),
        }
    }

    pub fn database_path(&self) -> &Path {
        &self.database_path
    }

    pub fn create_pipeline(
        &self,
        conn: &mut Connection,
        cwd: &str,
        active_cwd_key: &str,
        task_summary: &str,
        stages_snapshot_json: Option<&str>,
    ) -> Result<String> {
        let input = validate_create_input(cwd, active_cwd_key, task_summary, stages_snapshot_json)?;
        let pipeline_id = Uuid::new_v4().to_string();
        let now = now_iso();
        let tx = conn
            .transaction()
            .context("failed to start create_pipeline transaction")?;
        insert_pipeline(&tx, &pipeline_id, &input, &now)?;
        tx.commit()
            .context("failed to commit create_pipeline transaction")?;

        Ok(pipeline_id)
    }

    pub fn create_pipeline_with_intake(
        &self,
        conn: &mut Connection,
        cwd: &str,
        active_cwd_key: &str,
        task_summary: &str,
        stages_snapshot_json: Option<&str>,
    ) -> Result<PipelineSummary> {
        let input = validate_create_input(cwd, active_cwd_key, task_summary, stages_snapshot_json)?;
        let pipeline_id = Uuid::new_v4().to_string();
        let created_at = now_iso();
        let tx = conn
            .transaction()
            .context("failed to start create_pipeline_with_intake transaction")?;
        insert_pipeline(&tx, &pipeline_id, &input, &created_at)?;
        start_pipeline_in_scope(&tx, input.active_cwd_key, &pipeline_id)?;
        append_stage_entry_in_scope(
            &tx,
            input.active_cwd_key,
            &pipeline_id,
            "intake",
            None,
            None,
            None,
            &now_iso(),
        )?;
        let summary = query_pipeline_summary(&tx, input.active_cwd_key, &pipeline_id)?;
        tx.commit()
            .context("failed to commit create_pipeline_with_intake transaction")?;
        Ok(summary)
    }

    pub fn start_pipeline(
        &self,
        conn: &mut Connection,
        active_cwd_key: &str,
        pipeline_id: &str,
    ) -> Result<()> {
        let active_cwd_key = require_non_empty("cwd_key", active_cwd_key)?;
        let pipeline_id = require_non_empty("pipeline_id", pipeline_id)?;
        let tx = conn
            .transaction()
            .context("failed to start start_pipeline transaction")?;
        start_pipeline_in_scope(&tx, active_cwd_key, pipeline_id)?;
        tx.commit()
            .context("failed to commit start_pipeline transaction")?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn append_stage_entry(
        &self,
        conn: &mut Connection,
        active_cwd_key: &str,
        pipeline_id: &str,
        stage_id: &str,
        subagent_run_id: Option<&str>,
        provider_id: Option<&str>,
        model: Option<&str>,
    ) -> Result<i64> {
        let active_cwd_key = require_non_empty("cwd_key", active_cwd_key)?;
        let pipeline_id = require_non_empty("pipeline_id", pipeline_id)?;
        let stage_id = require_non_empty("stage_id", stage_id)?;
        let subagent_run_id = normalize_optional(subagent_run_id);
        let provider_id = normalize_optional(provider_id);
        let model = normalize_optional(model);
        let now = now_iso();

        let tx = conn
            .transaction()
            .context("failed to start append_stage_entry transaction")?;
        let entry_id = append_stage_entry_in_scope(
            &tx,
            active_cwd_key,
            pipeline_id,
            stage_id,
            subagent_run_id.as_deref(),
            provider_id.as_deref(),
            model.as_deref(),
            &now,
        )?;
        tx.commit()
            .context("failed to commit append_stage_entry transaction")?;

        Ok(entry_id)
    }

    pub fn finish_stage_entry(
        &self,
        conn: &mut Connection,
        active_cwd_key: &str,
        entry_id: i64,
        outcome: &str,
        summary: Option<&str>,
    ) -> Result<()> {
        let active_cwd_key = require_non_empty("cwd_key", active_cwd_key)?;
        if entry_id <= 0 {
            return Err(ServiceError::validation("entry_id", "entry_id must be positive").into());
        }
        let outcome = require_non_empty("outcome", outcome)?;
        ensure_allowed("outcome", outcome, FINISHED_STAGE_OUTCOMES)?;
        let summary = normalize_optional(summary);
        let now = now_iso();

        let tx = conn
            .transaction()
            .context("failed to start finish_stage_entry transaction")?;
        let updated = tx
            .execute(
                "UPDATE pipeline_ledger_entry
                 SET outcome = ?2, ended_at = ?3, summary = ?4
                 WHERE id = ?1
                   AND EXISTS (
                       SELECT 1
                       FROM pipeline_ledger p
                       WHERE p.pipeline_id = pipeline_ledger_entry.pipeline_id
                         AND p.cwd_key = ?5
                   )",
                params![entry_id, outcome, now, summary.as_deref(), active_cwd_key],
            )
            .context("failed to update pipeline stage entry")?;
        if updated == 0 {
            return Err(ServiceError::not_found(
                "pipeline_stage_entry",
                format!("pipeline stage entry not found: {entry_id}"),
            )
            .into());
        }
        tx.commit()
            .context("failed to commit finish_stage_entry transaction")?;
        Ok(())
    }

    pub fn finish_pipeline(
        &self,
        conn: &mut Connection,
        active_cwd_key: &str,
        pipeline_id: &str,
        final_status: &str,
    ) -> Result<()> {
        let active_cwd_key = require_non_empty("cwd_key", active_cwd_key)?;
        let pipeline_id = require_non_empty("pipeline_id", pipeline_id)?;
        let final_status = require_non_empty("final_status", final_status)?;
        ensure_allowed("final_status", final_status, TERMINAL_PIPELINE_STATUSES)?;
        let now = now_iso();

        let tx = conn
            .transaction()
            .context("failed to start finish_pipeline transaction")?;
        let updated = tx
            .execute(
                "UPDATE pipeline_ledger
                 SET pipeline_status = ?2, finished_at = ?3
                 WHERE pipeline_id = ?1 AND cwd_key = ?4",
                params![pipeline_id, final_status, now, active_cwd_key],
            )
            .context("failed to update pipeline final status")?;
        if updated == 0 {
            return Err(ServiceError::not_found(
                "pipeline",
                format!("pipeline not found: {pipeline_id}"),
            )
            .into());
        }
        tx.commit()
            .context("failed to commit finish_pipeline transaction")?;
        Ok(())
    }

    pub fn increment_retry(
        &self,
        conn: &mut Connection,
        active_cwd_key: &str,
        pipeline_id: &str,
        stage_id: &str,
    ) -> Result<i64> {
        let active_cwd_key = require_non_empty("cwd_key", active_cwd_key)?;
        let pipeline_id = require_non_empty("pipeline_id", pipeline_id)?;
        let stage_id = require_non_empty("stage_id", stage_id)?;

        let tx = conn
            .transaction()
            .context("failed to start increment_retry transaction")?;
        let entry_id = tx
            .query_row(
                "SELECT id
                 FROM pipeline_ledger_entry e
                 JOIN pipeline_ledger p ON p.pipeline_id = e.pipeline_id
                 WHERE e.pipeline_id = ?1 AND e.stage_id = ?2 AND p.cwd_key = ?3
                 ORDER BY e.started_at DESC, e.id DESC
                 LIMIT 1",
                params![pipeline_id, stage_id, active_cwd_key],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .context("failed to query latest retry target")?
            .ok_or_else(|| {
                ServiceError::not_found(
                    "pipeline_stage_entry",
                    format!("pipeline stage entry not found: {pipeline_id} / {stage_id}"),
                )
            })?;
        tx.execute(
            "UPDATE pipeline_ledger_entry
             SET retry_count = retry_count + 1
             WHERE id = ?1",
            params![entry_id],
        )
        .context("failed to increment retry count")?;
        let retry_count = tx
            .query_row(
                "SELECT retry_count FROM pipeline_ledger_entry WHERE id = ?1",
                params![entry_id],
                |row| row.get::<_, i64>(0),
            )
            .context("failed to read incremented retry count")?;
        tx.commit()
            .context("failed to commit increment_retry transaction")?;

        Ok(retry_count)
    }

    pub fn query_active_pipelines(
        &self,
        conn: &Connection,
        active_cwd_key: &str,
    ) -> Result<Vec<PipelineSummary>> {
        let active_cwd_key = require_non_empty("cwd_key", active_cwd_key)?;
        let mut stmt = conn
            .prepare(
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
             WHERE p.pipeline_status IN ('created', 'dispatched', 'running')
               AND p.cwd_key = ?1
             ORDER BY p.created_at DESC, p.pipeline_id ASC
             LIMIT 50",
            )
            .context("failed to prepare active pipeline query")?;
        let rows = stmt
            .query_map(params![active_cwd_key], read_pipeline_summary)
            .context("failed to query workspace active pipelines")?;
        collect_rows(rows).context("failed to read workspace active pipeline rows")
    }

    pub fn query_pipeline_detail(
        &self,
        conn: &Connection,
        active_cwd_key: &str,
        pipeline_id: &str,
    ) -> Result<PipelineDetail> {
        let active_cwd_key = require_non_empty("cwd_key", active_cwd_key)?;
        let pipeline_id = require_non_empty("pipeline_id", pipeline_id)?;
        let pipeline = conn
            .query_row(
                "SELECT
                    pipeline_id, cwd, task_summary, pipeline_status,
                    stages_snapshot_json, created_at, finished_at
                 FROM pipeline_ledger
                 WHERE pipeline_id = ?1 AND cwd_key = ?2",
                params![pipeline_id, active_cwd_key],
                read_pipeline_record,
            )
            .optional()
            .context("failed to query pipeline detail")?
            .ok_or_else(|| {
                ServiceError::not_found("pipeline", format!("pipeline not found: {pipeline_id}"))
            })?;

        let mut stmt = conn
            .prepare(
                "SELECT
                    e.id, e.pipeline_id, e.stage_id, e.subagent_run_id, e.provider_id, e.model,
                    e.started_at, e.ended_at, e.outcome, e.summary, e.retry_count
                 FROM pipeline_ledger_entry e
                 JOIN pipeline_ledger p ON p.pipeline_id = e.pipeline_id
                 WHERE e.pipeline_id = ?1 AND p.cwd_key = ?2
                 ORDER BY e.started_at ASC, e.id ASC",
            )
            .context("failed to prepare pipeline entry query")?;
        let rows = stmt
            .query_map(params![pipeline_id, active_cwd_key], read_pipeline_entry)
            .context("failed to query pipeline entries")?;
        let entries = collect_rows(rows).context("failed to read pipeline entry rows")?;

        Ok(PipelineDetail { pipeline, entries })
    }

    /// Loads (lazily seeding the initial phase from the ledger on first access)
    /// the lifecycle snapshot for one pipeline. The requested workspace must
    /// equal the pipeline's recorded `cwd` (active workspace guard, R4), and
    /// the row is persisted so restart recovery and single-flight mutation
    /// semantics hold (R5).
    pub fn query_lifecycle(
        &self,
        conn: &mut Connection,
        active_cwd_key: &str,
        workspace_path: &str,
        pipeline_id: &str,
    ) -> Result<PipelineLifecycleSnapshotDto> {
        let active_cwd_key = require_non_empty("cwd_key", active_cwd_key)?;
        let workspace_path = require_non_empty("workspace_path", workspace_path)?;
        let pipeline_id = require_non_empty("pipeline_id", pipeline_id)?;
        let tx = conn
            .transaction()
            .context("failed to start query_pipeline_lifecycle transaction")?;
        let lifecycle = load_or_seed_lifecycle(&tx, active_cwd_key, workspace_path, pipeline_id)?;
        tx.commit()
            .context("failed to commit query_pipeline_lifecycle transaction")?;
        Ok(project_lifecycle_snapshot(
            workspace_path,
            pipeline_id,
            &lifecycle,
        ))
    }

    /// Applies one lifecycle action (complete-stage / reject-review /
    /// retry-stage / apply-result) atomically with its ledger mutations under
    /// one chat-history transaction. Enforces the optimistic revision, the
    /// phase's available actions, the active workspace guard, and rejection
    /// reason rules before any write lands; a failure rolls back everything.
    pub fn mutate_lifecycle(
        &self,
        conn: &mut Connection,
        active_cwd_key: &str,
        workspace_path: &str,
        input: &MutatePipelineLifecycleRequest,
    ) -> Result<PipelineLifecycleMutationResultDto> {
        let active_cwd_key = require_non_empty("cwd_key", active_cwd_key)?;
        let workspace_path = require_non_empty("workspace_path", workspace_path)?;
        let pipeline_id = require_non_empty("pipeline_id", &input.pipeline_id)?;
        validate_lifecycle_mutation_input(input)?;

        let tx = conn
            .transaction()
            .context("failed to start mutate_pipeline_lifecycle transaction")?;
        let pipeline = query_pipeline_record(&tx, active_cwd_key, pipeline_id)?;
        if pipeline.cwd != workspace_path {
            return Err(ServiceError::validation(
                "workspacePath",
                "pipeline lifecycle belongs to another workspace",
            )
            .into());
        }
        let stage_sequence = stage_sequence_from_snapshot(pipeline.stages_snapshot_json.as_deref());
        let current = match load_lifecycle_row(&tx, active_cwd_key, pipeline_id)? {
            Some(state) => state,
            None => {
                let entries = query_pipeline_entries(&tx, active_cwd_key, pipeline_id)?;
                let seeded = derive_seed_lifecycle(&pipeline, &entries, &stage_sequence);
                validate_lifecycle_state(&seeded)?;
                persist_lifecycle_row(&tx, active_cwd_key, pipeline_id, &seeded)?;
                seeded
            }
        };
        if current.revision != input.expected_revision {
            return lifecycle_validation("expectedRevision");
        }
        if !lifecycle_actions_for_phase(&current.phase).contains(&input.action.as_str()) {
            return lifecycle_validation("action");
        }
        let timestamp = next_lifecycle_timestamp(&tx, &pipeline)?;
        let mut next = current.clone();
        apply_lifecycle_action(
            &tx,
            &mut next,
            &pipeline,
            input,
            &timestamp,
            &stage_sequence,
        )?;
        next.revision = current.revision + 1;
        validate_lifecycle_state(&next)?;
        persist_lifecycle_row(&tx, active_cwd_key, pipeline_id, &next)?;
        tx.commit()
            .context("failed to commit mutate_pipeline_lifecycle transaction")?;

        let detail = self.query_pipeline_detail(conn, active_cwd_key, pipeline_id)?;
        let lifecycle = project_lifecycle_snapshot(workspace_path, pipeline_id, &next);
        Ok(PipelineLifecycleMutationResultDto {
            workspace_path: workspace_path.to_owned(),
            summary: pipeline_summary_from_detail(&detail),
            detail,
            lifecycle,
        })
    }
}

struct ValidatedPipelineCreate<'a> {
    cwd: &'a str,
    active_cwd_key: &'a str,
    task_summary: &'a str,
    stages_snapshot_json: Option<String>,
}

fn validate_create_input<'a>(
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

fn insert_pipeline(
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

fn start_pipeline_in_scope(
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
fn append_stage_entry_in_scope(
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

fn query_pipeline_summary(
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

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

// ---------- Pipeline lifecycle (Task 6.4.1) ----------

/// Loads one pipeline's lifecycle row, seeding the initial phase from the
/// ledger when the row predates the lifecycle table (R5). The requested
/// workspace must equal the pipeline's recorded `cwd` (R4).
fn load_or_seed_lifecycle(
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
fn load_lifecycle_row(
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
fn persist_lifecycle_row(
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
fn derive_seed_lifecycle(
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
fn lifecycle_actions_for_phase(phase: &str) -> &'static [&'static str] {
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
fn validate_lifecycle_mutation_input(input: &MutatePipelineLifecycleRequest) -> Result<()> {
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
fn validate_lifecycle_state(state: &StoredPipelineLifecycle) -> Result<()> {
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
fn apply_lifecycle_action(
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

/// Finishes the active running Stage and either advances to the next Stage or
/// completes the pipeline from the reviewing phase.
fn apply_complete_stage(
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
fn apply_reject_review(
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
fn apply_retry_stage(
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
fn apply_apply_result(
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
fn require_active_running_entry(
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
fn next_retry_count(conn: &Connection, pipeline_id: &str, stage_id: &str) -> Result<i64> {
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
fn stage_sequence_from_snapshot(snapshot: Option<&str>) -> Vec<String> {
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
fn next_stage_in_sequence(sequence: &[String], stage_id: &str) -> Option<String> {
    let index = sequence.iter().position(|stage| stage == stage_id)?;
    sequence.get(index + 1).cloned()
}

/// Monotonic lifecycle timestamp: at least one second past the latest ledger
/// timestamp, never behind the current clock (mirrors the Mock's
/// `nextLifecycleTimestamp`).
fn next_lifecycle_timestamp(conn: &Connection, pipeline: &PipelineRecord) -> Result<String> {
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
fn query_pipeline_record(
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

/// Reads all ledger entries of one pipeline in chronological order.
fn query_pipeline_entries(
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
             ORDER BY e.started_at ASC, e.id ASC",
        )
        .context("failed to prepare pipeline lifecycle entry query")?;
    let rows = stmt
        .query_map(params![pipeline_id, active_cwd_key], read_pipeline_entry)
        .context("failed to query pipeline lifecycle entries")?;
    collect_rows(rows).context("failed to read pipeline lifecycle entry rows")
}

/// Projects a persisted lifecycle into the public snapshot shape with the
/// phase's available actions.
fn project_lifecycle_snapshot(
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
fn pipeline_summary_from_detail(detail: &PipelineDetail) -> PipelineSummary {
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

fn parse_timestamp_millis(value: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|timestamp| timestamp.timestamp_millis())
}

fn format_timestamp_millis(millis: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(millis)
        .map(|timestamp| timestamp.to_rfc3339_opts(SecondsFormat::Millis, true))
        .unwrap_or_else(now_iso)
}

fn canonical_text(value: &str) -> bool {
    !value.trim().is_empty() && value == value.trim()
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn lifecycle_validation<T>(field: &'static str) -> Result<T> {
    Err(ServiceError::validation(field, "pipeline lifecycle input is invalid").into())
}

fn require_non_empty<'a>(field: &'static str, value: &'a str) -> Result<&'a str> {
    let value = value.trim();
    if value.is_empty() {
        return Err(ServiceError::validation(field, format!("{field} cannot be empty")).into());
    }
    Ok(value)
}

fn normalize_optional(value: Option<&str>) -> Option<String> {
    value.and_then(|text| {
        let text = text.trim();
        if text.is_empty() {
            None
        } else {
            Some(text.to_string())
        }
    })
}

fn ensure_allowed(field: &'static str, value: &str, allowed: &[&str]) -> Result<()> {
    if allowed.contains(&value) {
        return Ok(());
    }

    Err(ServiceError::validation(
        field,
        format!("{field} must be one of: {}", allowed.join(", ")),
    )
    .into())
}

fn ensure_active_pipeline_status(status: &str) -> Result<()> {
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

fn query_pipeline_status(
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

fn read_pipeline_record(row: &Row<'_>) -> rusqlite::Result<PipelineRecord> {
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

fn read_pipeline_entry(row: &Row<'_>) -> rusqlite::Result<PipelineLedgerEntry> {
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

fn read_pipeline_summary(row: &Row<'_>) -> rusqlite::Result<PipelineSummary> {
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

fn collect_rows<T>(
    rows: rusqlite::MappedRows<'_, impl FnMut(&Row<'_>) -> rusqlite::Result<T>>,
) -> Result<Vec<T>> {
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use rusqlite::Connection;

    use super::{MutatePipelineLifecycleRequest, PipelineLedgerStore};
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
}
