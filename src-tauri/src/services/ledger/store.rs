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
/// Upper bound for one `query_pipeline_detail` read, so memory stops growing
/// with a pipeline's history.
///
/// The bound keeps the *newest* entries: the query filters and orders in SQL, so
/// it reads `MAX_PIPELINE_DETAIL_ENTRIES + 1` rows newest-first (the extra row
/// tells us the history was truncated without a second query) and the caller
/// order is restored by reversing in Rust. An ascending bound would instead drop
/// the newest entry, and every consumer derives the "latest Stage" from
/// `entries.last()` - `pipeline_summary_from_detail` here and
/// `pipelineLifecycleMutationResultValidationError` in `src/domain/pipeline.ts` -
/// so the newest entry must survive.
const MAX_PIPELINE_DETAIL_ENTRIES: usize = 50;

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
    /// True when the bounded entry read dropped older history. `entries` then
    /// holds the newest `MAX_PIPELINE_DETAIL_ENTRIES` rows, still oldest-first,
    /// and the summary derived from them counts only the returned entries.
    #[serde(default)]
    pub has_more: bool,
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
pub(crate) struct StoredPipelineLifecycle {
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
                 ORDER BY e.started_at DESC, e.id DESC
                 LIMIT ?3",
            )
            .context("failed to prepare pipeline entry query")?;
        let rows = stmt
            .query_map(
                params![
                    pipeline_id,
                    active_cwd_key,
                    MAX_PIPELINE_DETAIL_ENTRIES as i64 + 1
                ],
                read_pipeline_entry,
            )
            .context("failed to query pipeline entries")?;
        let mut entries = collect_rows(rows).context("failed to read pipeline entry rows")?;
        let has_more = entries.len() > MAX_PIPELINE_DETAIL_ENTRIES;
        if has_more {
            entries.truncate(MAX_PIPELINE_DETAIL_ENTRIES);
        }
        // The page was read newest-first so the bound drops the oldest history.
        // Every consumer expects the chronological order this read always
        // returned, and derives the latest Stage from `entries.last()`, so
        // restore it before returning.
        entries.reverse();

        Ok(PipelineDetail {
            pipeline,
            entries,
            has_more,
        })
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

#[path = "store_tail.rs"]
mod tail;
pub(crate) use self::tail::*;

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 


