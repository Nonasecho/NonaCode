use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
use uuid::Uuid;

use crate::services::{error::ServiceError, workspace::path::workspace_path_key};

const ACTIVE_PIPELINE_STATUSES: &[&str] = &["created", "dispatched", "running"];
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
        task_summary: &str,
        stages_snapshot_json: Option<&str>,
    ) -> Result<String> {
        let cwd = require_non_empty("cwd", cwd)?;
        let cwd_key = workspace_path_key(cwd)?;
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

        let pipeline_id = Uuid::new_v4().to_string();
        let now = now_iso();
        let tx = conn
            .transaction()
            .context("failed to start create_pipeline transaction")?;
        tx.execute(
            "INSERT INTO pipeline_ledger (
                pipeline_id, cwd, cwd_key, task_summary, pipeline_status,
                stages_snapshot_json, created_at
            ) VALUES (?1, ?2, ?3, ?4, 'created', ?5, ?6)",
            params![
                pipeline_id,
                cwd,
                cwd_key,
                task_summary,
                stages_snapshot_json.as_deref(),
                now
            ],
        )
        .context("failed to insert pipeline_ledger row")?;
        tx.commit()
            .context("failed to commit create_pipeline transaction")?;

        Ok(pipeline_id)
    }

    pub fn start_pipeline(&self, conn: &mut Connection, pipeline_id: &str) -> Result<()> {
        let pipeline_id = require_non_empty("pipeline_id", pipeline_id)?;
        let tx = conn
            .transaction()
            .context("failed to start start_pipeline transaction")?;
        let current_status = query_pipeline_status(&tx, pipeline_id)?;
        ensure_active_pipeline_status(&current_status)?;
        tx.execute(
            "UPDATE pipeline_ledger
             SET pipeline_status = 'dispatched', finished_at = NULL
             WHERE pipeline_id = ?1",
            params![pipeline_id],
        )
        .context("failed to update pipeline status to dispatched")?;
        tx.commit()
            .context("failed to commit start_pipeline transaction")?;
        Ok(())
    }

    pub fn append_stage_entry(
        &self,
        conn: &mut Connection,
        pipeline_id: &str,
        stage_id: &str,
        subagent_run_id: Option<&str>,
        provider_id: Option<&str>,
        model: Option<&str>,
    ) -> Result<i64> {
        let pipeline_id = require_non_empty("pipeline_id", pipeline_id)?;
        let stage_id = require_non_empty("stage_id", stage_id)?;
        let subagent_run_id = normalize_optional(subagent_run_id);
        let provider_id = normalize_optional(provider_id);
        let model = normalize_optional(model);
        let now = now_iso();

        let tx = conn
            .transaction()
            .context("failed to start append_stage_entry transaction")?;
        let current_status = query_pipeline_status(&tx, pipeline_id)?;
        ensure_active_pipeline_status(&current_status)?;
        tx.execute(
            "INSERT INTO pipeline_ledger_entry (
                pipeline_id, stage_id, subagent_run_id, provider_id, model, started_at, outcome
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                pipeline_id,
                stage_id,
                subagent_run_id.as_deref(),
                provider_id.as_deref(),
                model.as_deref(),
                now,
                RUNNING_STAGE_OUTCOME
            ],
        )
        .context("failed to insert pipeline_ledger_entry row")?;
        let entry_id = tx.last_insert_rowid();
        tx.execute(
            "UPDATE pipeline_ledger
             SET pipeline_status = 'running', finished_at = NULL
             WHERE pipeline_id = ?1",
            params![pipeline_id],
        )
        .context("failed to update pipeline status to running")?;
        tx.commit()
            .context("failed to commit append_stage_entry transaction")?;

        Ok(entry_id)
    }

    pub fn finish_stage_entry(
        &self,
        conn: &mut Connection,
        entry_id: i64,
        outcome: &str,
        summary: Option<&str>,
    ) -> Result<()> {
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
                 WHERE id = ?1",
                params![entry_id, outcome, now, summary.as_deref()],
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
        pipeline_id: &str,
        final_status: &str,
    ) -> Result<()> {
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
                 WHERE pipeline_id = ?1",
                params![pipeline_id, final_status, now],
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
        pipeline_id: &str,
        stage_id: &str,
    ) -> Result<i64> {
        let pipeline_id = require_non_empty("pipeline_id", pipeline_id)?;
        let stage_id = require_non_empty("stage_id", stage_id)?;

        let tx = conn
            .transaction()
            .context("failed to start increment_retry transaction")?;
        let entry_id = tx
            .query_row(
                "SELECT id
                 FROM pipeline_ledger_entry
                 WHERE pipeline_id = ?1 AND stage_id = ?2
                 ORDER BY started_at DESC, id DESC
                 LIMIT 1",
                params![pipeline_id, stage_id],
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
        cwd: Option<&str>,
    ) -> Result<Vec<PipelineSummary>> {
        let cwd_key = normalize_optional(cwd)
            .map(|value| workspace_path_key(&value))
            .transpose()?;
        let cwd_filter = if cwd_key.is_some() {
            " AND p.cwd_key = ?1"
        } else {
            ""
        };
        let sql = format!(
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
             WHERE p.pipeline_status IN ('created', 'dispatched', 'running'){cwd_filter}
             ORDER BY p.created_at DESC
             LIMIT 50"
        );
        let mut stmt = conn
            .prepare(&sql)
            .context("failed to prepare active pipeline query")?;

        match cwd_key.as_deref() {
            Some(cwd_key) => {
                let rows = stmt
                    .query_map(params![cwd_key], read_pipeline_summary)
                    .context("failed to query workspace active pipelines")?;
                collect_rows(rows).context("failed to read workspace active pipeline rows")
            }
            None => {
                let rows = stmt
                    .query_map([], read_pipeline_summary)
                    .context("failed to query active pipelines")?;
                collect_rows(rows).context("failed to read active pipeline rows")
            }
        }
    }

    pub fn query_pipeline_detail(
        &self,
        conn: &Connection,
        pipeline_id: &str,
    ) -> Result<PipelineDetail> {
        let pipeline_id = require_non_empty("pipeline_id", pipeline_id)?;
        let pipeline = conn
            .query_row(
                "SELECT
                    pipeline_id, cwd, task_summary, pipeline_status,
                    stages_snapshot_json, created_at, finished_at
                 FROM pipeline_ledger
                 WHERE pipeline_id = ?1",
                params![pipeline_id],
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
                    id, pipeline_id, stage_id, subagent_run_id, provider_id, model,
                    started_at, ended_at, outcome, summary, retry_count
                 FROM pipeline_ledger_entry
                 WHERE pipeline_id = ?1
                 ORDER BY started_at ASC, id ASC",
            )
            .context("failed to prepare pipeline entry query")?;
        let rows = stmt
            .query_map(params![pipeline_id], read_pipeline_entry)
            .context("failed to query pipeline entries")?;
        let entries = collect_rows(rows).context("failed to read pipeline entry rows")?;

        Ok(PipelineDetail { pipeline, entries })
    }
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

fn query_pipeline_status(conn: &Connection, pipeline_id: &str) -> Result<String> {
    conn.query_row(
        "SELECT pipeline_status FROM pipeline_ledger WHERE pipeline_id = ?1",
        params![pipeline_id],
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
    use crate::{db::migrations::chat_history_migrations, services::error::ServiceError};

    #[test]
    fn pipeline_lifecycle_round_trips() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("lifecycle");

        let pipeline_id = store.create_pipeline(
            &mut conn,
            &workspace,
            "Implement Pipeline Ledger",
            Some(r#"[{"id":"intake","label":"需求整理"}]"#),
        )?;
        let active = store.query_active_pipelines(&conn, None)?;
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].pipeline_status, "created");
        assert_eq!(active[0].entry_count, 0);

        store.start_pipeline(&mut conn, &pipeline_id)?;
        let entry_id = store.append_stage_entry(
            &mut conn,
            &pipeline_id,
            "intake",
            Some("run-1"),
            Some("local"),
            Some("codex"),
        )?;
        let retry_count = store.increment_retry(&mut conn, &pipeline_id, "intake")?;
        assert_eq!(retry_count, 1);

        let active = store.query_active_pipelines(&conn, None)?;
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].pipeline_status, "running");
        assert_eq!(active[0].last_stage_id.as_deref(), Some("intake"));
        assert_eq!(active[0].last_outcome.as_deref(), Some("running"));
        assert_eq!(active[0].entry_count, 1);

        store.finish_stage_entry(&mut conn, entry_id, "completed", Some("Ready for coding"))?;
        let detail = store.query_pipeline_detail(&conn, &pipeline_id)?;
        assert_eq!(detail.pipeline.pipeline_id, pipeline_id);
        assert_eq!(detail.entries.len(), 1);
        assert_eq!(detail.entries[0].outcome, "completed");
        assert_eq!(
            detail.entries[0].summary.as_deref(),
            Some("Ready for coding")
        );
        assert_eq!(detail.entries[0].retry_count, 1);

        store.finish_pipeline(&mut conn, &pipeline_id, "completed")?;
        assert!(store.query_active_pipelines(&conn, None)?.is_empty());

        Ok(())
    }

    #[test]
    fn terminal_pipeline_rejects_new_stage() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));
        let workspace = test_workspace("terminal");
        let pipeline_id = store.create_pipeline(&mut conn, &workspace, "Done task", None)?;

        store.finish_pipeline(&mut conn, &pipeline_id, "completed")?;
        let err = store
            .append_stage_entry(&mut conn, &pipeline_id, "coding", None, None, None)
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

        let nonacode_id =
            store.create_pipeline(&mut conn, &nonacode_path, "NonaCode task", None)?;
        let lab_id = store.create_pipeline(&mut conn, &lab_path, "Lab task", None)?;
        store.start_pipeline(&mut conn, &nonacode_id)?;
        store.start_pipeline(&mut conn, &lab_id)?;

        let all = store.query_active_pipelines(&conn, None)?;
        assert_eq!(all.len(), 2);

        let nonacode = store.query_active_pipelines(&conn, Some(&nonacode_path))?;
        assert_eq!(nonacode.len(), 1);
        assert_eq!(nonacode[0].task_summary, "NonaCode task");
        assert_eq!(nonacode[0].cwd, nonacode_path);

        #[cfg(windows)]
        {
            let variant_path = format!("{}/", nonacode_path.to_lowercase().replace('\\', "/"));
            let variant = store.query_active_pipelines(&conn, Some(&variant_path))?;
            assert_eq!(variant.len(), 1);
            assert_eq!(variant[0].task_summary, "NonaCode task");
        }

        let empty_path = test_workspace("missing");
        let empty = store.query_active_pipelines(&conn, Some(&empty_path))?;
        assert!(empty.is_empty());

        Ok(())
    }

    #[test]
    fn invalid_inputs_return_actionable_errors() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = PipelineLedgerStore::new(Path::new("chat-history.sqlite3"));

        let workspace = test_workspace("invalid-inputs");
        let err = store
            .create_pipeline(&mut conn, &workspace, "", None)
            .expect_err("empty summary should fail");
        assert!(err.to_string().contains("task_summary"));
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "task_summary"
        ));

        let pipeline_id = store.create_pipeline(&mut conn, &workspace, "Task", None)?;
        let err = store
            .finish_pipeline(&mut conn, &pipeline_id, "paused")
            .expect_err("unknown status should fail");
        assert!(err.to_string().contains("final_status must be one of"));
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "final_status"
        ));

        let err = store
            .create_pipeline(&mut conn, &workspace, "Task", Some("not-json"))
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

        let pipeline_error = store
            .start_pipeline(&mut conn, "missing-pipeline")
            .expect_err("missing pipeline should fail");
        assert!(matches!(
            pipeline_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "pipeline"
        ));

        let entry_error = store
            .finish_stage_entry(&mut conn, 999, "completed", None)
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
