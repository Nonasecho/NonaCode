use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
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

    use super::PipelineLedgerStore;
    use crate::{
        db::migrations::chat_history_migrations,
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
