use std::{collections::HashSet, fs, path::PathBuf};

use anyhow::{bail, Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::Serialize;
use uuid::Uuid;

use crate::{db::AppDatabase, services::error::ServiceError};

use super::path::{normalize_observed_path, validate_selected_directory, WorkspacePathIdentity};

const DEFAULT_WORKSPACE_ID: &str = "default-project";
const DEFAULT_WORKSPACE_NAME: &str = "Default Project";

#[derive(Debug, Clone)]
pub struct WorkspaceStore {
    default_path: PathBuf,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceProject {
    pub id: String,
    pub name: String,
    pub path: String,
    pub kind: String,
    pub status: String,
    pub last_opened_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCatalog {
    pub projects: Vec<WorkspaceProject>,
    pub active_path: String,
}

#[derive(Debug, Clone)]
struct WorkspaceRow {
    id: String,
    name: String,
    path: String,
    kind: String,
    hidden: bool,
    missing: bool,
    last_opened_at: Option<String>,
}

#[derive(Debug, Clone)]
struct HistoryWorkspace {
    identity: WorkspacePathIdentity,
    updated_at: String,
}

impl WorkspaceStore {
    pub fn new(data_dir: &std::path::Path) -> Self {
        Self {
            default_path: data_dir.join("default-project"),
        }
    }

    pub fn initialize(&self, db: &AppDatabase) -> Result<()> {
        self.list_projects(db, true)?;
        Ok(())
    }

    fn ensure_default_project(&self, db: &AppDatabase) -> Result<()> {
        fs::create_dir_all(&self.default_path).with_context(|| {
            format!(
                "failed to create default workspace directory {}",
                self.default_path.display()
            )
        })?;
        let default = validate_selected_directory(
            self.default_path
                .to_str()
                .context("default workspace path must be valid UTF-8")?,
        )?;
        db.with_config_mut(|conn| ensure_default_workspace(conn, &default))
    }

    pub fn list_projects(
        &self,
        db: &AppDatabase,
        refresh_missing: bool,
    ) -> Result<WorkspaceCatalog> {
        self.ensure_default_project(db)?;
        db.with_chat_history_mut(reconcile_fact_path_keys)?;
        let history = db.with_chat_history(query_history_workspaces)?;
        db.with_config_mut(|conn| sync_history_projects(conn, &history))?;
        self.catalog_snapshot(db, refresh_missing)
    }

    fn catalog_snapshot(
        &self,
        db: &AppDatabase,
        refresh_missing: bool,
    ) -> Result<WorkspaceCatalog> {
        let (mut rows, active_id) = db.with_config(load_workspace_snapshot)?;
        if refresh_missing {
            let missing_updates = rows
                .iter()
                .filter(|row| !row.hidden)
                .map(|row| (row.id.clone(), !is_accessible_directory(&row.path)))
                .collect::<Vec<_>>();
            db.with_config_mut(|conn| update_missing_states(conn, &missing_updates))?;
            for row in &mut rows {
                if let Some((_, missing)) = missing_updates.iter().find(|(id, _)| id == &row.id) {
                    row.missing = *missing;
                }
            }
        }

        let resolved_active_id = resolve_active_id(&rows, active_id.as_deref());
        if active_id.as_deref() != Some(resolved_active_id.as_str()) {
            db.with_config_mut(|conn| persist_active_id(conn, &resolved_active_id))?;
        }

        catalog_from_rows(rows, &resolved_active_id)
    }

    pub fn add_project(&self, db: &AppDatabase, path: &str) -> Result<WorkspaceCatalog> {
        let identity = validate_selected_directory(path)?;
        let now = now_iso();
        db.with_config_mut(|conn| {
            let tx = conn
                .transaction()
                .context("failed to start add workspace transaction")?;
            let existing_id = tx
                .query_row(
                    "SELECT id FROM workspace_project WHERE path_key = ?1",
                    params![identity.path_key],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .context("failed to query existing workspace")?;
            let workspace_id = existing_id.unwrap_or_else(|| Uuid::new_v4().to_string());

            tx.execute(
                "INSERT INTO workspace_project (
                    id, name, path, path_key, kind, hidden, missing,
                    created_at, updated_at, last_opened_at
                 ) VALUES (?1, ?2, ?3, ?4, 'managed', 0, 0, ?5, ?5, ?5)
                 ON CONFLICT(path_key) DO UPDATE SET
                    name = excluded.name,
                    path = excluded.path,
                    kind = CASE
                        WHEN workspace_project.kind = 'default' THEN 'default'
                        ELSE 'managed'
                    END,
                    hidden = 0,
                    missing = 0,
                    updated_at = excluded.updated_at,
                    last_opened_at = excluded.last_opened_at",
                params![
                    workspace_id,
                    identity.name,
                    identity.path,
                    identity.path_key,
                    now
                ],
            )
            .context("failed to upsert workspace project")?;
            let active_id = tx
                .query_row(
                    "SELECT id FROM workspace_project WHERE path_key = ?1",
                    params![identity.path_key],
                    |row| row.get::<_, String>(0),
                )
                .context("failed to resolve added workspace id")?;
            persist_active_id_tx(&tx, &active_id, &now)?;
            tx.commit()
                .context("failed to commit add workspace transaction")?;
            Ok(())
        })?;

        self.catalog_snapshot(db, false)
    }

    pub fn set_active_project(&self, db: &AppDatabase, path: &str) -> Result<WorkspaceCatalog> {
        let observed = normalize_observed_path(path)?;
        let row = db.with_config(|conn| query_workspace_by_key(conn, &observed.path_key))?;
        let row = row.ok_or_else(|| {
            ServiceError::not_found("workspace_project", "workspace project not found")
        })?;
        if row.hidden {
            return Err(ServiceError::conflict(
                "workspace_project",
                format!("workspace project is hidden: {}", row.path),
            )
            .into());
        }
        validate_selected_directory(&row.path)?;

        let now = now_iso();
        db.with_config_mut(|conn| {
            let tx = conn
                .transaction()
                .context("failed to start select workspace transaction")?;
            tx.execute(
                "UPDATE workspace_project
                 SET missing = 0, updated_at = ?2, last_opened_at = ?2
                 WHERE id = ?1",
                params![row.id, now],
            )
            .context("failed to update selected workspace")?;
            persist_active_id_tx(&tx, &row.id, &now)?;
            tx.commit()
                .context("failed to commit select workspace transaction")?;
            Ok(())
        })?;

        self.catalog_snapshot(db, false)
    }

    pub fn remove_project(&self, db: &AppDatabase, path: &str) -> Result<WorkspaceCatalog> {
        let observed = normalize_observed_path(path)?;
        let row = db.with_config(|conn| query_workspace_by_key(conn, &observed.path_key))?;
        let row = row.ok_or_else(|| {
            ServiceError::not_found("workspace_project", "workspace project not found")
        })?;
        if row.kind == "default" {
            return Err(ServiceError::conflict(
                "workspace_project",
                "default workspace cannot be removed",
            )
            .into());
        }

        let now = now_iso();
        db.with_config_mut(|conn| {
            let tx = conn
                .transaction()
                .context("failed to start remove workspace transaction")?;
            tx.execute(
                "UPDATE workspace_project
                 SET kind = 'history', hidden = 1, missing = ?2, updated_at = ?3
                 WHERE id = ?1",
                params![row.id, i64::from(row.missing), now],
            )
            .context("failed to hide workspace project")?;

            let active_id = tx
                .query_row(
                    "SELECT active_workspace_id FROM workspace_state WHERE singleton_id = 1",
                    [],
                    |result| result.get::<_, String>(0),
                )
                .optional()
                .context("failed to query active workspace")?;
            if active_id.as_deref() == Some(row.id.as_str()) {
                persist_active_id_tx(&tx, DEFAULT_WORKSPACE_ID, &now)?;
            }
            tx.commit()
                .context("failed to commit remove workspace transaction")?;
            Ok(())
        })?;

        self.catalog_snapshot(db, false)
    }

    pub fn resolve_active_workspace(&self, db: &AppDatabase) -> Result<WorkspaceProject> {
        self.ensure_default_project(db)?;
        let (rows, active_id) = db.with_config(load_workspace_snapshot)?;
        let active_id = resolve_active_id(&rows, active_id.as_deref());
        let active = rows
            .iter()
            .find(|row| row.id == active_id)
            .context("active workspace project not found")?;
        if !active.hidden && is_accessible_directory(&active.path) {
            return Ok(active.to_project());
        }

        let now = now_iso();
        db.with_config_mut(|conn| {
            let tx = conn
                .transaction()
                .context("failed to start missing active workspace fallback transaction")?;
            tx.execute(
                "UPDATE workspace_project SET missing = 1, updated_at = ?2 WHERE id = ?1",
                params![active.id, now],
            )
            .context("failed to mark active workspace missing")?;
            persist_active_id_tx(&tx, DEFAULT_WORKSPACE_ID, &now)?;
            tx.commit()
                .context("failed to commit active workspace fallback transaction")?;
            Ok(())
        })?;

        let default = rows
            .iter()
            .find(|row| row.id == DEFAULT_WORKSPACE_ID)
            .context("default workspace project not found")?;
        if !is_accessible_directory(&default.path) {
            bail!(
                "default workspace directory is unavailable: {}",
                default.path
            );
        }
        Ok(default.to_project())
    }

    /// Reads the persisted active workspace without repairing catalog state or
    /// falling back to the default project. Authorization checks use this
    /// method so a rejected IPC request cannot mutate workspace selection.
    pub fn read_active_workspace(&self, db: &AppDatabase) -> Result<WorkspaceProject> {
        let (rows, active_id) = db.with_config(load_workspace_snapshot)?;
        let active_id = active_id
            .ok_or_else(|| ServiceError::not_found("workspace", "Active workspace is not set"))?;
        let active = rows
            .iter()
            .find(|row| row.id == active_id && !row.hidden && !row.missing)
            .ok_or_else(|| {
                ServiceError::not_found("workspace", "Active workspace is unavailable")
            })?;
        if !is_accessible_directory(&active.path) {
            return Err(ServiceError::unavailable(
                "workspace",
                "Active workspace directory is unavailable",
            )
            .into());
        }
        Ok(active.to_project())
    }
}

impl WorkspaceRow {
    fn to_project(&self) -> WorkspaceProject {
        WorkspaceProject {
            id: self.id.clone(),
            name: self.name.clone(),
            path: self.path.clone(),
            kind: self.kind.clone(),
            status: if self.missing {
                "missing".to_owned()
            } else {
                "available".to_owned()
            },
            last_opened_at: self.last_opened_at.clone(),
        }
    }
}

fn ensure_default_workspace(conn: &mut Connection, identity: &WorkspacePathIdentity) -> Result<()> {
    let now = now_iso();
    let tx = conn
        .transaction()
        .context("failed to start default workspace transaction")?;
    tx.execute(
        "INSERT INTO workspace_project (
            id, name, path, path_key, kind, hidden, missing,
            created_at, updated_at, last_opened_at
         ) VALUES (?1, ?2, ?3, ?4, 'default', 0, 0, ?5, ?5, ?5)
         ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            path = excluded.path,
            path_key = excluded.path_key,
            kind = 'default',
            hidden = 0,
            missing = 0,
            updated_at = excluded.updated_at",
        params![
            DEFAULT_WORKSPACE_ID,
            DEFAULT_WORKSPACE_NAME,
            identity.path,
            identity.path_key,
            now
        ],
    )
    .context("failed to ensure default workspace")?;
    tx.execute(
        "INSERT INTO workspace_state (singleton_id, active_workspace_id, updated_at)
         VALUES (1, ?1, ?2)
         ON CONFLICT(singleton_id) DO NOTHING",
        params![DEFAULT_WORKSPACE_ID, now],
    )
    .context("failed to ensure workspace state")?;
    tx.commit()
        .context("failed to commit default workspace transaction")?;
    Ok(())
}

fn reconcile_fact_path_keys(conn: &mut Connection) -> Result<()> {
    let chat_rows = {
        let mut stmt = conn
            .prepare(
                "SELECT id, cwd, cwd_key
                 FROM chatHistory
                 WHERE cwd IS NOT NULL AND trim(cwd) <> ''",
            )
            .context("failed to prepare chat cwd reconciliation")?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                ))
            })
            .context("failed to query chat cwd reconciliation")?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let message_rows = {
        let mut stmt = conn
            .prepare(
                "SELECT rowid, cwd, cwd_key
                 FROM chatHistoryMessageFts
                 WHERE cwd IS NOT NULL AND trim(cwd) <> ''",
            )
            .context("failed to prepare message FTS cwd reconciliation")?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                ))
            })
            .context("failed to query message FTS cwd reconciliation")?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let pipeline_rows = {
        let mut stmt = conn
            .prepare(
                "SELECT pipeline_id, cwd, cwd_key
                 FROM pipeline_ledger
                 WHERE trim(cwd) <> ''",
            )
            .context("failed to prepare pipeline cwd reconciliation")?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                ))
            })
            .context("failed to query pipeline cwd reconciliation")?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let tx = conn
        .transaction()
        .context("failed to start cwd reconciliation transaction")?;
    for (id, cwd, stored_key) in chat_rows {
        if let Ok(identity) = normalize_observed_path(&cwd) {
            if stored_key.as_deref() == Some(identity.path_key.as_str()) {
                continue;
            }
            tx.execute(
                "UPDATE chatHistory SET cwd_key = ?2 WHERE id = ?1",
                params![id, identity.path_key],
            )
            .context("failed to update chat cwd_key")?;
        }
    }
    for (rowid, cwd, stored_key) in message_rows {
        if let Ok(identity) = normalize_observed_path(&cwd) {
            if stored_key.as_deref() == Some(identity.path_key.as_str()) {
                continue;
            }
            tx.execute(
                "UPDATE chatHistoryMessageFts SET cwd_key = ?2 WHERE rowid = ?1",
                params![rowid, identity.path_key],
            )
            .context("failed to update message FTS cwd_key")?;
        }
    }
    for (id, cwd, stored_key) in pipeline_rows {
        if let Ok(identity) = normalize_observed_path(&cwd) {
            if stored_key.as_deref() == Some(identity.path_key.as_str()) {
                continue;
            }
            tx.execute(
                "UPDATE pipeline_ledger SET cwd_key = ?2 WHERE pipeline_id = ?1",
                params![id, identity.path_key],
            )
            .context("failed to update pipeline cwd_key")?;
        }
    }
    tx.commit()
        .context("failed to commit cwd reconciliation transaction")?;
    Ok(())
}

fn query_history_workspaces(conn: &Connection) -> Result<Vec<HistoryWorkspace>> {
    let mut stmt = conn
        .prepare(
            "SELECT cwd_key, cwd, updated_at
             FROM chatHistory
             WHERE cwd_key IS NOT NULL AND cwd IS NOT NULL AND trim(cwd) <> ''
             ORDER BY updated_at DESC",
        )
        .context("failed to prepare history workspace query")?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .context("failed to query history workspaces")?;

    let mut seen = HashSet::new();
    let mut history = Vec::new();
    for row in rows {
        let (_, path, updated_at) = row?;
        if let Ok(identity) = normalize_observed_path(&path) {
            if !seen.insert(identity.path_key.clone()) {
                continue;
            }
            history.push(HistoryWorkspace {
                identity,
                updated_at,
            });
        }
    }
    Ok(history)
}

fn sync_history_projects(conn: &mut Connection, history: &[HistoryWorkspace]) -> Result<()> {
    if history.is_empty() {
        return Ok(());
    }
    let now = now_iso();
    let tx = conn
        .transaction()
        .context("failed to start history workspace sync transaction")?;
    for item in history {
        tx.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, hidden, missing,
                created_at, updated_at, history_updated_at
             ) VALUES (?1, ?2, ?3, ?4, 'history', 0, 0, ?5, ?5, ?6)
             ON CONFLICT(path_key) DO UPDATE SET
                name = CASE WHEN workspace_project.kind = 'history' THEN excluded.name ELSE workspace_project.name END,
                path = CASE WHEN workspace_project.kind = 'history' THEN excluded.path ELSE workspace_project.path END,
                history_updated_at = excluded.history_updated_at,
                updated_at = excluded.updated_at",
            params![
                Uuid::new_v4().to_string(),
                item.identity.name,
                item.identity.path,
                item.identity.path_key,
                now,
                item.updated_at
            ],
        )
        .context("failed to sync history workspace")?;
    }
    tx.commit()
        .context("failed to commit history workspace sync transaction")?;
    Ok(())
}

fn load_workspace_snapshot(conn: &Connection) -> Result<(Vec<WorkspaceRow>, Option<String>)> {
    let mut stmt = conn
        .prepare(
            "SELECT id, name, path, kind, hidden, missing, last_opened_at
             FROM workspace_project
             ORDER BY
                CASE WHEN kind = 'default' THEN 0 ELSE 1 END,
                COALESCE(last_opened_at, history_updated_at, updated_at) DESC,
                name COLLATE NOCASE ASC",
        )
        .context("failed to prepare workspace project list")?;
    let rows = stmt
        .query_map([], read_workspace_row)
        .context("failed to query workspace projects")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let active_id = conn
        .query_row(
            "SELECT active_workspace_id FROM workspace_state WHERE singleton_id = 1",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .context("failed to query workspace state")?;
    Ok((rows, active_id))
}

fn query_workspace_by_key(conn: &Connection, path_key: &str) -> Result<Option<WorkspaceRow>> {
    conn.query_row(
        "SELECT id, name, path, kind, hidden, missing, last_opened_at
         FROM workspace_project
         WHERE path_key = ?1",
        params![path_key],
        read_workspace_row,
    )
    .optional()
    .context("failed to query workspace project")
}

fn read_workspace_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<WorkspaceRow> {
    Ok(WorkspaceRow {
        id: row.get(0)?,
        name: row.get(1)?,
        path: row.get(2)?,
        kind: row.get(3)?,
        hidden: row.get::<_, i64>(4)? != 0,
        missing: row.get::<_, i64>(5)? != 0,
        last_opened_at: row.get(6)?,
    })
}

fn update_missing_states(conn: &mut Connection, updates: &[(String, bool)]) -> Result<()> {
    if updates.is_empty() {
        return Ok(());
    }
    let now = now_iso();
    let tx = conn
        .transaction()
        .context("failed to start missing workspace update transaction")?;
    for (id, missing) in updates {
        tx.execute(
            "UPDATE workspace_project SET missing = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, i64::from(*missing), now],
        )
        .context("failed to update workspace missing state")?;
    }
    tx.commit()
        .context("failed to commit missing workspace update transaction")?;
    Ok(())
}

fn resolve_active_id(rows: &[WorkspaceRow], requested_id: Option<&str>) -> String {
    if let Some(requested_id) = requested_id {
        if rows
            .iter()
            .any(|row| row.id == requested_id && !row.hidden && !row.missing)
        {
            return requested_id.to_owned();
        }
    }
    DEFAULT_WORKSPACE_ID.to_owned()
}

fn persist_active_id(conn: &mut Connection, active_id: &str) -> Result<()> {
    let now = now_iso();
    let tx = conn
        .transaction()
        .context("failed to start active workspace fallback transaction")?;
    persist_active_id_tx(&tx, active_id, &now)?;
    tx.commit()
        .context("failed to commit active workspace fallback transaction")?;
    Ok(())
}

fn persist_active_id_tx(tx: &Transaction<'_>, active_id: &str, now: &str) -> Result<()> {
    tx.execute(
        "INSERT INTO workspace_state (singleton_id, active_workspace_id, updated_at)
         VALUES (1, ?1, ?2)
         ON CONFLICT(singleton_id) DO UPDATE SET
            active_workspace_id = excluded.active_workspace_id,
            updated_at = excluded.updated_at",
        params![active_id, now],
    )
    .context("failed to persist active workspace")?;
    Ok(())
}

fn catalog_from_rows(rows: Vec<WorkspaceRow>, active_id: &str) -> Result<WorkspaceCatalog> {
    let active_path = rows
        .iter()
        .find(|row| row.id == active_id)
        .map(|row| row.path.clone())
        .context("resolved active workspace is missing from catalog")?;
    let projects = rows
        .into_iter()
        .filter(|row| !row.hidden)
        .map(|row| row.to_project())
        .collect();
    Ok(WorkspaceCatalog {
        projects,
        active_path,
    })
}

fn is_accessible_directory(path: &str) -> bool {
    fs::metadata(path)
        .map(|metadata| metadata.is_dir())
        .unwrap_or(false)
        && fs::read_dir(path).is_ok()
}

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::TempDir;

    use super::WorkspaceStore;
    use crate::{
        db::AppDatabase,
        services::{
            error::ServiceError, history_search::store::HistorySearchStore,
            workspace::path::validate_selected_directory,
        },
    };

    #[test]
    fn default_workspace_is_created_and_selected() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let catalog = fixture.store.list_projects(&fixture.db, true)?;
        assert_eq!(catalog.projects.len(), 1);
        assert_eq!(catalog.projects[0].id, "default-project");
        assert_eq!(catalog.active_path, catalog.projects[0].path);
        Ok(())
    }

    #[test]
    fn add_deduplicates_and_persists_selection() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("Project");
        fs::create_dir_all(&project)?;

        let first = fixture
            .store
            .add_project(&fixture.db, project.to_string_lossy().as_ref())?;
        let second = fixture
            .store
            .add_project(&fixture.db, project.to_string_lossy().as_ref())?;
        assert_eq!(first.projects.len(), 2);
        assert_eq!(second.projects.len(), 2);
        let expected_path = validate_selected_directory(project.to_string_lossy().as_ref())?.path;
        assert_eq!(second.active_path, expected_path);

        let reopened = WorkspaceStore::new(fixture.db.data_dir());
        let catalog = reopened.list_projects(&fixture.db, false)?;
        assert_eq!(catalog.active_path, second.active_path);
        Ok(())
    }

    #[test]
    fn history_workspace_can_be_hidden_and_restored() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("HistoryProject");
        fs::create_dir_all(&project)?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "INSERT INTO chatHistory (
                    id, title, provider_id, model, cwd, cwd_key, created_at, updated_at
                 ) VALUES ('history-1', 'Task', 'local', 'model', ?1, ?2, ?3, ?3)",
                rusqlite::params![
                    project.to_string_lossy().as_ref(),
                    crate::services::workspace::path::workspace_path_key(
                        project.to_string_lossy().as_ref()
                    )?,
                    "2026-07-17T00:00:00Z"
                ],
            )?;
            Ok(())
        })?;

        let catalog = fixture.store.list_projects(&fixture.db, true)?;
        assert_eq!(catalog.projects.len(), 2);
        let history_path = catalog
            .projects
            .iter()
            .find(|item| item.kind == "history")
            .expect("history workspace")
            .path
            .clone();

        let removed = fixture.store.remove_project(&fixture.db, &history_path)?;
        assert_eq!(removed.projects.len(), 1);
        let still_hidden = fixture.store.list_projects(&fixture.db, true)?;
        assert_eq!(still_hidden.projects.len(), 1);

        let restored = fixture.store.add_project(&fixture.db, &history_path)?;
        assert_eq!(restored.projects.len(), 2);
        assert!(restored.projects.iter().any(|item| item.kind == "managed"));
        Ok(())
    }

    #[test]
    fn missing_active_workspace_falls_back_to_default() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("Disposable");
        fs::create_dir_all(&project)?;
        let catalog = fixture
            .store
            .add_project(&fixture.db, project.to_string_lossy().as_ref())?;
        let expected_path = validate_selected_directory(project.to_string_lossy().as_ref())?.path;
        assert_eq!(catalog.active_path, expected_path);
        fs::remove_dir_all(&project)?;

        let refreshed = fixture.store.list_projects(&fixture.db, true)?;
        assert_ne!(refreshed.active_path, catalog.active_path);
        let missing = refreshed
            .projects
            .iter()
            .find(|item| item.name == "Disposable")
            .expect("missing workspace retained");
        assert_eq!(missing.status, "missing");
        Ok(())
    }

    #[test]
    fn default_workspace_is_recreated_after_runtime_deletion() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let default_path = fixture.db.data_dir().join("default-project");
        fs::remove_dir_all(&default_path)?;

        let catalog = fixture.store.list_projects(&fixture.db, true)?;
        assert!(default_path.is_dir());
        assert_eq!(catalog.active_path, catalog.projects[0].path);
        assert_eq!(catalog.projects[0].status, "available");
        Ok(())
    }

    #[test]
    fn default_workspace_cannot_be_removed() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let catalog = fixture.store.list_projects(&fixture.db, false)?;
        let err = fixture
            .store
            .remove_project(&fixture.db, &catalog.active_path)
            .expect_err("default workspace removal must fail");
        assert!(err.to_string().contains("cannot be removed"));
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Conflict { resource, .. }) if *resource == "workspace_project"
        ));
        Ok(())
    }

    #[test]
    fn missing_workspace_cannot_be_selected() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("MissingSelection");
        fs::create_dir_all(&project)?;
        let added = fixture
            .store
            .add_project(&fixture.db, project.to_string_lossy().as_ref())?;
        let selected_path = added.active_path;
        fs::remove_dir_all(&project)?;
        let refreshed = fixture.store.list_projects(&fixture.db, true)?;
        assert_ne!(refreshed.active_path, selected_path);

        let err = fixture
            .store
            .set_active_project(&fixture.db, &selected_path)
            .expect_err("missing workspace selection must fail");
        assert!(err
            .to_string()
            .contains("workspace directory is not accessible"));
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "workspace_directory"
        ));
        Ok(())
    }

    #[test]
    fn unknown_and_hidden_workspaces_return_typed_errors() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        fixture.store.list_projects(&fixture.db, false)?;

        let unknown_path = fixture.root.path().join("NeverAdded");
        let unknown = fixture
            .store
            .set_active_project(&fixture.db, unknown_path.to_string_lossy().as_ref())
            .expect_err("unknown workspace should fail");
        assert!(matches!(
            unknown.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "workspace_project"
        ));

        let hidden_path = fixture.root.path().join("HiddenProject");
        fs::create_dir_all(&hidden_path)?;
        let added = fixture
            .store
            .add_project(&fixture.db, hidden_path.to_string_lossy().as_ref())?;
        fixture
            .store
            .remove_project(&fixture.db, &added.active_path)?;
        let hidden = fixture
            .store
            .set_active_project(&fixture.db, &added.active_path)
            .expect_err("hidden workspace should fail");
        assert!(matches!(
            hidden.downcast_ref::<ServiceError>(),
            Some(ServiceError::Conflict { resource, .. }) if *resource == "workspace_project"
        ));

        Ok(())
    }

    #[test]
    fn remove_preserves_directory_and_history() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("PreservedProject");
        fs::create_dir_all(&project)?;
        let added = fixture
            .store
            .add_project(&fixture.db, project.to_string_lossy().as_ref())?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "INSERT INTO chatHistory (
                    id, title, provider_id, model, cwd, cwd_key, created_at, updated_at
                 ) VALUES ('preserved-history', 'Task', 'local', 'model', ?1, NULL, ?2, ?2)",
                rusqlite::params![project.to_string_lossy().as_ref(), "2026-07-17T00:00:00Z"],
            )?;
            Ok(())
        })?;

        let removed = fixture
            .store
            .remove_project(&fixture.db, &added.active_path)?;
        assert!(project.is_dir());
        assert!(!removed
            .projects
            .iter()
            .any(|item| item.path == added.active_path));
        let history_count = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM chatHistory WHERE id = 'preserved-history'",
                [],
                |row| row.get::<_, i64>(0),
            )?)
        })?;
        assert_eq!(history_count, 1);
        Ok(())
    }

    #[test]
    fn late_history_rows_are_reconciled_without_restart() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("LateHistory");
        fs::create_dir_all(&project)?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "INSERT INTO chatHistory (
                    id, title, provider_id, model, cwd, cwd_key, created_at, updated_at
                 ) VALUES ('late-history', 'Task', 'local', 'model', ?1, NULL, ?2, ?2)",
                rusqlite::params![project.to_string_lossy().as_ref(), "2026-07-17T01:00:00Z"],
            )?;
            conn.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index, message_id,
                    role, title, cwd, cwd_key, body, created_at, updated_at
                 ) VALUES (
                    'late-history', 0, 'late-segment', 0, 'late-message',
                    'user', 'Task', ?1, NULL, 'late searchable message', ?2, ?2
                 )",
                rusqlite::params![project.to_string_lossy().as_ref(), "2026-07-17T01:00:00Z"],
            )?;
            Ok(())
        })?;

        let catalog = fixture.store.list_projects(&fixture.db, true)?;
        let expected = validate_selected_directory(project.to_string_lossy().as_ref())?;
        assert!(catalog
            .projects
            .iter()
            .any(|item| item.path == expected.path));
        let stored_keys = fixture.db.with_chat_history(|conn| {
            Ok((
                conn.query_row(
                    "SELECT cwd_key FROM chatHistory WHERE id = 'late-history'",
                    [],
                    |row| row.get::<_, String>(0),
                )?,
                conn.query_row(
                    "SELECT cwd_key FROM chatHistoryMessageFts WHERE message_id = 'late-message'",
                    [],
                    |row| row.get::<_, String>(0),
                )?,
            ))
        })?;
        assert_eq!(stored_keys.0, expected.path_key);
        assert_eq!(stored_keys.1, expected.path_key);
        let search = HistorySearchStore::new(fixture.db.chat_history_conn()).search(
            &expected.path,
            "searchable",
            None,
            None,
            None,
        )?;
        assert_eq!(search.total, 1);
        assert_eq!(search.items[0].message_id, "late-message");
        Ok(())
    }

    #[test]
    fn v11_and_v12_history_fts_is_migrated_repaired_and_searchable() -> anyhow::Result<()> {
        for version in [11, 12] {
            let root = tempfile::tempdir()?;
            let data_dir = root.path().join("data");
            fs::create_dir_all(&data_dir)?;
            let project = root.path().join(format!("MigratedHistoryV{version}"));
            fs::create_dir_all(&project)?;
            let conversation_id = format!("v{version}-history");
            let message_id = format!("v{version}-message");
            let chat_history_path = data_dir.join("chat-history.sqlite3");
            {
                let mut conn = rusqlite::Connection::open(&chat_history_path)?;
                crate::db::migrations::chat_history_migrations().to_version(&mut conn, version)?;
                conn.execute(
                    "INSERT INTO chatHistory (
                        id, title, provider_id, model, cwd, created_at, updated_at
                     ) VALUES (?1, 'Task', 'local', 'model', ?2, ?3, ?3)",
                    rusqlite::params![
                        conversation_id,
                        project.to_string_lossy().as_ref(),
                        "2026-07-17T02:00:00Z"
                    ],
                )?;
                conn.execute(
                    "INSERT INTO chatHistoryMessageFts (
                        conversation_id, segment_index, segment_id, message_index, message_id,
                        role, title, cwd, body, created_at, updated_at
                     ) VALUES (?1, 0, 'migrated-segment', 0, ?2, 'user', 'Task', ?3,
                               'upgradedsearch message', ?4, ?4)",
                    rusqlite::params![
                        conversation_id,
                        message_id,
                        project.to_string_lossy().as_ref(),
                        "2026-07-17T02:00:00Z"
                    ],
                )?;
            }

            let db = AppDatabase::open_at(data_dir)?;
            let store = WorkspaceStore::new(db.data_dir());
            store.initialize(&db)?;
            let catalog = store.list_projects(&db, true)?;
            let expected = validate_selected_directory(project.to_string_lossy().as_ref())?;
            assert!(catalog
                .projects
                .iter()
                .any(|item| item.path == expected.path));
            db.with_chat_history(|conn| {
                let conversation_key = conn.query_row(
                    "SELECT cwd_key FROM chatHistory WHERE id = ?1",
                    rusqlite::params![conversation_id],
                    |row| row.get::<_, String>(0),
                )?;
                let message_key = conn.query_row(
                    "SELECT cwd_key FROM chatHistoryMessageFts WHERE message_id = ?1",
                    rusqlite::params![message_id],
                    |row| row.get::<_, String>(0),
                )?;
                assert_eq!(conversation_key, expected.path_key);
                assert_eq!(message_key, expected.path_key);
                for index in [
                    "idx_chatHistory_cwd_key_updated_at",
                    "idx_pipeline_ledger_cwd_key_status_created_at",
                ] {
                    let exists = conn.query_row(
                        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1)",
                        rusqlite::params![index],
                        |row| row.get::<_, i64>(0),
                    )?;
                    assert_eq!(exists, 1, "missing migrated index {index}");
                }
                Ok(())
            })?;
            let search = HistorySearchStore::new(db.chat_history_conn()).search(
                &expected.path,
                "upgradedsearch",
                None,
                None,
                None,
            )?;
            assert_eq!(search.total, 1, "version {version} FTS row was hidden");
            assert_eq!(search.items[0].message_id, message_id);
        }
        Ok(())
    }

    #[test]
    fn legacy_v13_history_fts_is_migrated_repaired_and_searchable() -> anyhow::Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        fs::create_dir_all(&data_dir)?;
        let project = root.path().join("LegacyV13History");
        fs::create_dir_all(&project)?;
        let chat_history_path = data_dir.join("chat-history.sqlite3");
        {
            let mut conn = rusqlite::Connection::open(&chat_history_path)?;
            crate::db::migrations::chat_history_migrations().to_version(&mut conn, 13)?;
            conn.execute(
                "INSERT INTO chatHistory (
                    id, title, provider_id, model, cwd, created_at, updated_at
                 ) VALUES ('legacy-v13-history', 'Task', 'local', 'model', ?1, ?2, ?2)",
                rusqlite::params![project.to_string_lossy().as_ref(), "2026-07-27T02:00:00Z"],
            )?;
            crate::db::migrations::replace_message_fts_with_legacy_v13_shape(&conn)?;
            conn.execute(
                "INSERT INTO chatHistoryMessageFts (
                    rowid, conversation_id, segment_index, segment_id, message_index, message_id,
                    role, title, cwd, body, created_at, updated_at
                 ) VALUES (73, 'legacy-v13-history', 0, 'legacy-segment', 0,
                           'legacy-v13-message', 'user', 'Task', ?1,
                           'legacysearch message', ?2, ?2)",
                rusqlite::params![project.to_string_lossy().as_ref(), "2026-07-27T02:00:00Z"],
            )?;
        }

        let db = AppDatabase::open_at(data_dir)?;
        let store = WorkspaceStore::new(db.data_dir());
        store.initialize(&db)?;
        let expected = validate_selected_directory(project.to_string_lossy().as_ref())?;
        db.with_chat_history(|conn| {
            let (version, rowid, message_key): (i64, i64, String) = conn.query_row(
                "SELECT (SELECT user_version FROM pragma_user_version), rowid, cwd_key
                 FROM chatHistoryMessageFts
                 WHERE message_id = 'legacy-v13-message'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )?;
            assert_eq!(version, 18);
            assert_eq!(rowid, 73);
            assert_eq!(message_key, expected.path_key);
            Ok(())
        })?;
        let search = HistorySearchStore::new(db.chat_history_conn()).search(
            &expected.path,
            "legacysearch",
            None,
            None,
            None,
        )?;
        assert_eq!(search.total, 1);
        assert_eq!(search.items[0].message_id, "legacy-v13-message");
        Ok(())
    }

    #[test]
    fn catalog_selection_persists_after_database_reopen() -> anyhow::Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        let project = root.path().join("ReopenedProject");
        fs::create_dir_all(&project)?;
        let expected_path = {
            let db = AppDatabase::open_at(data_dir.clone())?;
            let store = WorkspaceStore::new(db.data_dir());
            store.initialize(&db)?;
            store
                .add_project(&db, project.to_string_lossy().as_ref())?
                .active_path
        };

        let reopened_db = AppDatabase::open_at(data_dir)?;
        let reopened_store = WorkspaceStore::new(reopened_db.data_dir());
        reopened_store.initialize(&reopened_db)?;
        let catalog = reopened_store.list_projects(&reopened_db, false)?;
        assert_eq!(catalog.active_path, expected_path);
        Ok(())
    }

    struct Fixture {
        root: TempDir,
        db: AppDatabase,
        store: WorkspaceStore,
    }

    impl Fixture {
        fn new() -> anyhow::Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            let store = WorkspaceStore::new(db.data_dir());
            store.initialize(&db)?;
            Ok(Self { root, db, store })
        }
    }
}
