use std::{
    fs,
    path::{Path, PathBuf},
};

use anyhow::{bail, Context, Result};
use rusqlite::{params, Connection, DatabaseName, OpenFlags};

use super::{migrations, AppDatabase};
use crate::services::{
    history_search::store::HistorySearchStore,
    workspace::{
        path::{normalize_observed_path, validate_selected_directory, WorkspacePathIdentity},
        store::WorkspaceStore,
    },
};

const CHAT_HISTORY_PATH: &str = "chat-history.sqlite3";
const CONFIG_PATH: &str = "config.sqlite3";
const MEMORY_INDEX_PATH: &str = "memory/memory-index.sqlite3";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct DatabaseVersions {
    chat_history: i64,
    config: i64,
    memory_index: i64,
}

#[derive(Clone, Copy)]
struct DatabaseDescriptor {
    id: &'static str,
    relative_path: &'static str,
}

const DATABASES: [DatabaseDescriptor; 3] = [
    DatabaseDescriptor {
        id: "chat_history",
        relative_path: CHAT_HISTORY_PATH,
    },
    DatabaseDescriptor {
        id: "config",
        relative_path: CONFIG_PATH,
    },
    DatabaseDescriptor {
        id: "memory_index",
        relative_path: MEMORY_INDEX_PATH,
    },
];

fn create_supported_fixture(data_dir: &Path) -> Result<DatabaseVersions> {
    fs::create_dir_all(data_dir.join("memory")).context("create fixture database layout")?;
    let workspace_dir = data_dir.join("fixture-workspace");
    fs::create_dir_all(&workspace_dir).context("create fixture workspace directory")?;
    let workspace_dir =
        fs::canonicalize(workspace_dir).context("canonicalize fixture workspace directory")?;
    let fixture_workspace = validate_selected_directory(
        workspace_dir
            .to_str()
            .context("fixture workspace path must be valid UTF-8")?,
    )?;

    let mut chat_history =
        Connection::open(data_dir.join(CHAT_HISTORY_PATH)).context("open chat history fixture")?;
    chat_history
        .pragma_update(None, "foreign_keys", "ON")
        .context("enable chat history fixture foreign keys")?;
    migrations::chat_history_migrations()
        .to_version(&mut chat_history, 11)
        .context("create chat history v11 fixture")?;
    chat_history
        .execute(
            "INSERT INTO chatHistory (
                id, title, provider_id, model, cwd, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![
                "fixture-conversation",
                "Fixture conversation",
                "fixture-provider",
                "fixture-model",
                fixture_workspace.path.as_str(),
                "2026-07-26T00:00:00Z"
            ],
        )
        .context("seed chat history fixture")?;
    chat_history
        .execute(
            "INSERT INTO pipeline_ledger (
                pipeline_id, cwd, task_summary, pipeline_status, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                "fixture-pipeline",
                fixture_workspace.path.as_str(),
                "Fixture pipeline",
                "running",
                "2026-07-26T00:00:00Z"
            ],
        )
        .context("seed pipeline ledger fixture")?;
    chat_history
        .execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index, message_id,
                role, title, cwd, body, created_at, updated_at
             ) VALUES (?1, 0, 'fixture-segment', 0, 'fixture-message', 'user', ?2, ?3,
                       'chat recovery sentinel', ?4, ?4)",
            params![
                "fixture-conversation",
                "Fixture conversation",
                fixture_workspace.path.as_str(),
                "2026-07-26T00:00:00Z"
            ],
        )
        .context("seed chat history FTS fixture")?;

    let mut config =
        Connection::open(data_dir.join(CONFIG_PATH)).context("open config v1 fixture")?;
    config
        .pragma_update(None, "foreign_keys", "ON")
        .context("enable config fixture foreign keys")?;
    migrations::config_migrations()
        .to_version(&mut config, 1)
        .context("create config v1 fixture")?;
    config
        .execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, 'managed', ?5, ?5)",
            params![
                "fixture-workspace",
                "Fixture workspace",
                fixture_workspace.path.as_str(),
                fixture_workspace.path_key.as_str(),
                "2026-07-26T00:00:00Z"
            ],
        )
        .context("seed config workspace fixture")?;
    config
        .execute(
            "INSERT INTO workspace_state (singleton_id, active_workspace_id, updated_at)
             VALUES (1, ?1, ?2)",
            params!["fixture-workspace", "2026-07-26T00:00:00Z"],
        )
        .context("seed config state fixture")?;

    let mut memory_index =
        Connection::open(data_dir.join(MEMORY_INDEX_PATH)).context("open memory index fixture")?;
    migrations::memory_migrations()
        .to_version(&mut memory_index, 2)
        .context("create memory index v2 fixture")?;
    memory_index
        .execute(
            "INSERT INTO memory_meta (
                slug, type, scope, description, confidence, body_path, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![
                "fixture-memory",
                "fact",
                "workspace",
                "Fixture memory",
                "high",
                "fixture-memory.md",
                "2026-07-26T00:00:00Z"
            ],
        )
        .context("seed memory metadata fixture")?;
    memory_index
        .execute(
            "INSERT INTO memory_fts (slug, description, body, aliases)
             VALUES (?1, ?2, ?3, ?4)",
            params![
                "fixture-memory",
                "Fixture memory",
                "alpha recovery sentinel",
                "fixture"
            ],
        )
        .context("seed memory FTS fixture")?;

    drop(chat_history);
    drop(config);
    drop(memory_index);
    assert_snapshot_integrity(data_dir)
}

fn create_backup_set(source_dir: &Path, backup_dir: &Path) -> Result<DatabaseVersions> {
    create_backup_set_with_failpoint(source_dir, backup_dir, None)
}

fn create_backup_set_with_failpoint(
    source_dir: &Path,
    backup_dir: &Path,
    fail_before_database: Option<usize>,
) -> Result<DatabaseVersions> {
    materialize_database_set(source_dir, backup_dir, fail_before_database, "backup")
}

fn restore_backup_set(backup_dir: &Path, restore_dir: &Path) -> Result<DatabaseVersions> {
    restore_backup_set_with_failpoint(backup_dir, restore_dir, None)
}

fn restore_backup_set_with_failpoint(
    backup_dir: &Path,
    restore_dir: &Path,
    fail_before_database: Option<usize>,
) -> Result<DatabaseVersions> {
    assert_snapshot_integrity(backup_dir).context("validate recovery source")?;
    materialize_database_set(backup_dir, restore_dir, fail_before_database, "restore")
}

fn materialize_database_set(
    source_dir: &Path,
    target_dir: &Path,
    fail_before_database: Option<usize>,
    operation: &'static str,
) -> Result<DatabaseVersions> {
    if target_dir.exists() {
        bail!("recovery {operation} target already exists");
    }
    let staging_dir = staging_path(target_dir)?;
    if staging_dir.exists() {
        bail!("recovery {operation} staging already exists");
    }
    fs::create_dir(&staging_dir).context("create recovery staging directory")?;

    let result = (|| {
        for (index, database) in DATABASES.iter().enumerate() {
            if fail_before_database == Some(index) {
                bail!("injected recovery {operation} failure");
            }
            let destination = staging_dir.join(database.relative_path);
            if let Some(parent) = destination.parent() {
                fs::create_dir_all(parent).context("create recovery database layout")?;
            }
            online_copy(
                &source_dir.join(database.relative_path),
                &destination,
                database.id,
            )?;
        }
        assert_snapshot_integrity(&staging_dir)
    })();

    let versions = match result {
        Ok(versions) => versions,
        Err(error) => {
            fs::remove_dir_all(&staging_dir).context("clean failed recovery staging")?;
            return Err(error);
        }
    };

    if let Err(error) = fs::rename(&staging_dir, target_dir) {
        fs::remove_dir_all(&staging_dir).context("clean unpublished recovery staging")?;
        return Err(anyhow::Error::new(error).context("publish recovery database set"));
    }
    Ok(versions)
}

fn online_copy(source: &Path, destination: &Path, database_id: &'static str) -> Result<()> {
    let source = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .with_context(|| format!("open {database_id} recovery source"))?;
    source
        .backup(DatabaseName::Main, destination, None)
        .with_context(|| format!("copy {database_id} recovery snapshot"))
}

fn assert_snapshot_integrity(data_dir: &Path) -> Result<DatabaseVersions> {
    let mut versions = DatabaseVersions {
        chat_history: 0,
        config: 0,
        memory_index: 0,
    };
    for database in DATABASES {
        let connection = Connection::open_with_flags(
            data_dir.join(database.relative_path),
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .with_context(|| format!("open {} recovery evidence", database.id))?;
        let integrity: String = connection
            .query_row("PRAGMA quick_check", [], |row| row.get(0))
            .with_context(|| format!("check {} snapshot integrity", database.id))?;
        if integrity != "ok" {
            bail!("{} recovery snapshot failed integrity check", database.id);
        }
        let version: i64 = connection
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .with_context(|| format!("read {} snapshot version", database.id))?;
        match database.id {
            "chat_history" => versions.chat_history = version,
            "config" => versions.config = version,
            "memory_index" => versions.memory_index = version,
            _ => unreachable!("database descriptors are closed and code-owned"),
        }
    }
    Ok(versions)
}

fn snapshot_main_file_bytes(data_dir: &Path) -> Result<Vec<Vec<u8>>> {
    DATABASES
        .iter()
        .map(|database| {
            fs::read(data_dir.join(database.relative_path))
                .with_context(|| format!("read {} recovery evidence", database.id))
        })
        .collect()
}

fn staging_path(target_dir: &Path) -> Result<PathBuf> {
    let file_name = target_dir
        .file_name()
        .and_then(|value| value.to_str())
        .context("recovery target must have a UTF-8 directory name")?;
    Ok(target_dir.with_file_name(format!("{file_name}.partial")))
}

fn sqlite_sidecar_path(database_path: &Path, suffix: &str) -> PathBuf {
    let mut value = database_path.as_os_str().to_os_string();
    value.push(suffix);
    value.into()
}

fn assert_upgraded_data(database: &AppDatabase) -> Result<()> {
    let fixture_workspace = fixture_workspace_identity(database)?;
    let active_before_workspace_reconciliation: String = database.with_config(|connection| {
        connection
            .query_row(
                "SELECT active_workspace_id FROM workspace_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .context("read pre-reconciliation active workspace")
    })?;
    if active_before_workspace_reconciliation != "fixture-workspace" {
        bail!("config migration did not preserve the active workspace selection");
    }
    WorkspaceStore::new(database.data_dir()).initialize(database)?;

    database.with_chat_history(|connection| {
        let conversation_count: i64 = connection.query_row(
            "SELECT COUNT(*) FROM chatHistory WHERE id = 'fixture-conversation'",
            [],
            |row| row.get(0),
        )?;
        let pipeline_count: i64 = connection.query_row(
            "SELECT COUNT(*) FROM pipeline_ledger WHERE pipeline_id = 'fixture-pipeline'",
            [],
            |row| row.get(0),
        )?;
        let fts_count: i64 = connection.query_row(
            "SELECT COUNT(*) FROM chatHistoryMessageFts
             WHERE message_id = 'fixture-message' AND body MATCH 'recovery'",
            [],
            |row| row.get(0),
        )?;
        if conversation_count != 1 || pipeline_count != 1 || fts_count != 1 {
            bail!("chat history upgrade did not preserve fixture rows");
        }
        if !column_exists(connection, "chatHistoryMessageFts", "cwd_key")? {
            bail!("chat history upgrade did not create the message FTS workspace key");
        }
        let conversation_key: String = connection.query_row(
            "SELECT cwd_key FROM chatHistory WHERE id = 'fixture-conversation'",
            [],
            |row| row.get(0),
        )?;
        let pipeline_key: String = connection.query_row(
            "SELECT cwd_key FROM pipeline_ledger WHERE pipeline_id = 'fixture-pipeline'",
            [],
            |row| row.get(0),
        )?;
        let message_key: String = connection.query_row(
            "SELECT cwd_key FROM chatHistoryMessageFts WHERE message_id = 'fixture-message'",
            [],
            |row| row.get(0),
        )?;
        if conversation_key != fixture_workspace.path_key
            || pipeline_key != fixture_workspace.path_key
            || message_key != fixture_workspace.path_key
        {
            bail!("workspace initialization did not reconcile fixture workspace keys");
        }
        for index in [
            "idx_chatHistory_cwd_key_updated_at",
            "idx_pipeline_ledger_cwd_key_status_created_at",
            "idx_pipeline_ledger_pipeline_status",
        ] {
            if !index_exists(connection, index)? {
                bail!("chat history upgrade did not create required index");
            }
        }
        Ok(())
    })?;

    let search = HistorySearchStore::new(database.chat_history_conn()).search(
        &fixture_workspace.path,
        "recovery",
        None,
        None,
        None,
    )?;
    if search.total != 1
        || search.items.len() != 1
        || search.items[0].message_id != "fixture-message"
    {
        bail!("history search did not find the reconciled fixture message");
    }

    database.with_memory_index(|connection| {
        let metadata_count: i64 = connection.query_row(
            "SELECT COUNT(*) FROM memory_meta WHERE slug = 'fixture-memory'",
            [],
            |row| row.get(0),
        )?;
        let fts_count: i64 = connection.query_row(
            "SELECT COUNT(*) FROM memory_fts WHERE slug = 'fixture-memory' AND body MATCH 'recovery'",
            [],
            |row| row.get(0),
        )?;
        if metadata_count != 1 || fts_count != 1 {
            bail!("memory upgrade did not preserve fixture rows");
        }
        connection.execute(
            "INSERT INTO memory_fts_tri (slug, text) VALUES (?1, ?2)",
            params!["fixture-memory", "alphabet recovery"],
        )?;
        let trigram_count: i64 = connection.query_row(
            "SELECT COUNT(*) FROM memory_fts_tri WHERE text MATCH 'pha'",
            [],
            |row| row.get(0),
        )?;
        if trigram_count != 1 {
            bail!("memory trigram index is not queryable after upgrade");
        }
        Ok(())
    })?;

    database.with_config_mut(|connection| {
        for table in [
            "workspace_project",
            "workspace_state",
            "provider_model_provider",
            "provider_model_model",
            "provider_model_settings_state",
            "agent_settings_template",
            "agent_settings_route",
            "agent_settings_state",
            "skill_library_state",
            "skill_library_entry_state",
            "cron_run_history_state",
            "cron_run",
        ] {
            if !table_exists(connection, table)? {
                bail!("config upgrade did not create required table");
            }
        }
        let history_revision: i64 = connection.query_row(
            "SELECT history_revision FROM cron_run_history_state WHERE singleton_id = 1",
            [],
            |row| row.get(0),
        )?;
        if history_revision != 1 {
            bail!("config upgrade did not seed the cron run history revision");
        }
        if !column_exists(connection, "skill_library_entry_state", "source")? {
            bail!("config upgrade did not add the Skill source column");
        }
        for column in [
            "validation_fingerprint",
            "validation_status",
            "validation_checked_at",
        ] {
            if !column_exists(connection, "skill_library_entry_state", column)? {
                bail!("config upgrade did not add Skill validation state");
            }
        }
        if !index_exists(connection, "idx_workspace_project_visible_recent")? {
            bail!("config upgrade did not create required index");
        }
        let invalid = connection.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
            ) VALUES ('invalid', '', 'fixture', 'invalid', 'managed', ?1, ?1)",
            params!["2026-07-26T00:00:00Z"],
        );
        if invalid.is_ok() {
            bail!("config constraints accepted an empty workspace name");
        }
        let invalid = connection.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
            ) VALUES ('invalid-path', 'Invalid path', '', 'invalid-path', 'managed', ?1, ?1)",
            params!["2026-07-26T00:00:00Z"],
        );
        if invalid.is_ok() {
            bail!("config constraints accepted an empty workspace path");
        }
        let workspace_count: i64 = connection.query_row(
            "SELECT COUNT(*) FROM workspace_project WHERE id = 'fixture-workspace'",
            [],
            |row| row.get(0),
        )?;
        let active_workspace_id: String = connection.query_row(
            "SELECT active_workspace_id FROM workspace_state WHERE singleton_id = 1",
            [],
            |row| row.get(0),
        )?;
        let (revision, default_model_id): (i64, String) = connection.query_row(
            "SELECT revision, default_model_id
             FROM provider_model_settings_state WHERE singleton_id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let default_enabled: i64 = connection.query_row(
            "SELECT COUNT(*)
             FROM provider_model_settings_state state
             JOIN provider_model_model model ON model.id = state.default_model_id
             JOIN provider_model_provider provider ON provider.id = model.provider_id
             WHERE state.singleton_id = 1 AND model.enabled = 1 AND provider.enabled = 1",
            [],
            |row| row.get(0),
        )?;
        let (agent_revision, default_orchestrator_id): (i64, String) = connection.query_row(
            "SELECT revision, default_orchestrator_id
             FROM agent_settings_state WHERE singleton_id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let template_ids = connection
            .prepare("SELECT id FROM agent_settings_template ORDER BY sort_order ASC")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let route_ids = connection
            .prepare("SELECT id FROM agent_settings_route ORDER BY sort_order ASC")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let default_orchestrator_valid: i64 = connection.query_row(
            "SELECT COUNT(*)
             FROM agent_settings_state state
             JOIN agent_settings_template template
               ON template.id = state.default_orchestrator_id
             WHERE state.singleton_id = 1
               AND template.kind = 'orchestrator'
               AND template.enabled = 1",
            [],
            |row| row.get(0),
        )?;
        let invalid = connection.execute(
            "INSERT INTO skill_library_entry_state (
                skill_id, revision, content_fingerprint, enabled, installed_at, updated_at
            ) VALUES ('invalid-skill', 0, '0123456789abcdef', 1, ?1, ?1)",
            params!["2026-07-26T00:00:00Z"],
        );
        if invalid.is_ok() {
            bail!("config constraints accepted a non-positive Skill revision");
        }
        let (skill_catalog_revision, skill_entry_count): (i64, i64) = connection.query_row(
            "SELECT state.catalog_revision,
                    (SELECT COUNT(*) FROM skill_library_entry_state)
             FROM skill_library_state state WHERE state.singleton_id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let expected_active_workspace_id = if Path::new(&fixture_workspace.path).is_dir() {
            "fixture-workspace"
        } else {
            "default-project"
        };
        if workspace_count != 1
            || active_workspace_id != expected_active_workspace_id
            || revision != 1
            || default_model_id != "claude-sonnet"
            || default_enabled != 1
            || agent_revision != 1
            || default_orchestrator_id != "orchestrator-main"
            || default_orchestrator_valid != 1
            || template_ids.len() != 5
            || template_ids.first().map(String::as_str) != Some("orchestrator-main")
            || route_ids != ["route-research", "route-implementation", "route-review"]
            || skill_catalog_revision != 1
            || skill_entry_count != 0
        {
            bail!("config upgrade did not preserve rows and seed valid settings aggregates");
        }
        Ok(())
    })
}

fn fixture_workspace_identity(database: &AppDatabase) -> Result<WorkspacePathIdentity> {
    let path = database.with_config(|connection| {
        connection
            .query_row(
                "SELECT path FROM workspace_project WHERE id = 'fixture-workspace'",
                [],
                |row| row.get::<_, String>(0),
            )
            .context("read fixture workspace path")
    })?;
    normalize_observed_path(&path)
}

fn index_exists(connection: &Connection, index: &str) -> Result<bool> {
    connection
        .query_row(
            "SELECT EXISTS(
                SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1
            )",
            params![index],
            |row| row.get::<_, i64>(0),
        )
        .map(|exists| exists == 1)
        .context("inspect migration index evidence")
}

fn table_exists(connection: &Connection, table: &str) -> Result<bool> {
    connection
        .query_row(
            "SELECT EXISTS(
                SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?1
            )",
            params![table],
            |row| row.get::<_, i64>(0),
        )
        .map(|exists| exists == 1)
        .context("inspect migration table evidence")
}

fn column_exists(connection: &Connection, table: &str, column: &str) -> Result<bool> {
    let sql = format!("SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name = ?1");
    connection
        .query_row(&sql, params![column], |row| row.get::<_, i64>(0))
        .map(|count| count == 1)
        .context("inspect migration column evidence")
}

#[cfg(test)]
mod tests {
    use std::fs;

    use anyhow::Result;
    use rusqlite::{params, Connection};
    use tempfile::tempdir;

    use super::{
        assert_snapshot_integrity, assert_upgraded_data, create_backup_set,
        create_backup_set_with_failpoint, create_supported_fixture, restore_backup_set,
        restore_backup_set_with_failpoint, snapshot_main_file_bytes, sqlite_sidecar_path,
        staging_path, AppDatabase, DatabaseVersions, CHAT_HISTORY_PATH, MEMORY_INDEX_PATH,
    };

    const SUPPORTED: DatabaseVersions = DatabaseVersions {
        chat_history: 11,
        config: 1,
        memory_index: 2,
    };
    const LATEST: DatabaseVersions = DatabaseVersions {
        chat_history: 18,
        config: 22,
        memory_index: 4,
    };

    #[test]
    fn upgrades_supported_fixtures_and_preserves_data() -> Result<()> {
        let root = tempdir()?;
        let data_dir = root.path().join("data");
        assert_eq!(create_supported_fixture(&data_dir)?, SUPPORTED);

        let database = AppDatabase::open_at(data_dir.clone())?;
        assert_upgraded_data(&database)?;
        drop(database);

        assert_eq!(assert_snapshot_integrity(&data_dir)?, LATEST);
        Ok(())
    }

    #[test]
    fn online_backup_and_restore_include_wal_resident_rows() -> Result<()> {
        let root = tempdir()?;
        let data_dir = root.path().join("data");
        let backup_dir = root.path().join("backup");
        let restore_dir = root.path().join("restore");
        create_supported_fixture(&data_dir)?;

        let chat_path = data_dir.join(CHAT_HISTORY_PATH);
        let fixture_workspace = fs::canonicalize(data_dir.join("fixture-workspace"))?
            .to_string_lossy()
            .into_owned();
        let writer = Connection::open(&chat_path)?;
        writer.pragma_update(None, "journal_mode", "WAL")?;
        writer.pragma_update(None, "wal_autocheckpoint", 0)?;
        writer.execute(
            "INSERT INTO chatHistory (
                id, title, provider_id, model, cwd, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![
                "wal-resident-sentinel",
                "WAL sentinel",
                "fixture-provider",
                "fixture-model",
                fixture_workspace,
                "2026-07-26T00:00:00Z"
            ],
        )?;
        let wal_path = sqlite_sidecar_path(&chat_path, "-wal");
        assert!(
            fs::metadata(&wal_path)?.len() > 0,
            "WAL fixture must contain committed pages"
        );

        assert_eq!(create_backup_set(&data_dir, &backup_dir)?, SUPPORTED);
        assert_eq!(restore_backup_set(&backup_dir, &restore_dir)?, SUPPORTED);
        let restored = Connection::open(restore_dir.join(CHAT_HISTORY_PATH))?;
        let sentinel_count: i64 = restored.query_row(
            "SELECT COUNT(*) FROM chatHistory WHERE id = 'wal-resident-sentinel'",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(sentinel_count, 1);
        drop(restored);
        drop(writer);
        fs::remove_dir_all(&data_dir)?;

        let database = AppDatabase::open_at(restore_dir.clone())?;
        assert_upgraded_data(&database)?;
        drop(database);
        assert_eq!(assert_snapshot_integrity(&restore_dir)?, LATEST);
        Ok(())
    }

    #[test]
    fn refuses_existing_targets_and_cleans_failpoint_staging() -> Result<()> {
        let root = tempdir()?;
        let data_dir = root.path().join("data");
        let backup_dir = root.path().join("backup");
        create_supported_fixture(&data_dir)?;

        fs::create_dir(&backup_dir)?;
        fs::write(backup_dir.join("sentinel"), "keep")?;
        assert!(create_backup_set(&data_dir, &backup_dir).is_err());
        assert_eq!(fs::read_to_string(backup_dir.join("sentinel"))?, "keep");
        fs::remove_dir_all(&backup_dir)?;

        let backup_staging = staging_path(&backup_dir)?;
        fs::create_dir(&backup_staging)?;
        fs::write(backup_staging.join("sentinel"), "keep")?;
        assert!(create_backup_set(&data_dir, &backup_dir).is_err());
        assert_eq!(fs::read_to_string(backup_staging.join("sentinel"))?, "keep");
        fs::remove_dir_all(&backup_staging)?;

        assert!(create_backup_set_with_failpoint(&data_dir, &backup_dir, Some(1)).is_err());
        assert!(!backup_dir.exists());
        assert!(!backup_staging.exists());

        create_backup_set(&data_dir, &backup_dir)?;
        let restore_dir = root.path().join("restore");
        let restore_staging = staging_path(&restore_dir)?;

        fs::create_dir(&restore_dir)?;
        fs::write(restore_dir.join("sentinel"), "keep")?;
        assert!(restore_backup_set(&backup_dir, &restore_dir).is_err());
        assert_eq!(fs::read_to_string(restore_dir.join("sentinel"))?, "keep");
        fs::remove_dir_all(&restore_dir)?;

        fs::create_dir(&restore_staging)?;
        fs::write(restore_staging.join("sentinel"), "keep")?;
        assert!(restore_backup_set(&backup_dir, &restore_dir).is_err());
        assert_eq!(
            fs::read_to_string(restore_staging.join("sentinel"))?,
            "keep"
        );
        fs::remove_dir_all(&restore_staging)?;

        assert!(restore_backup_set_with_failpoint(&backup_dir, &restore_dir, Some(1)).is_err());
        assert!(!restore_dir.exists());
        assert!(!restore_staging.exists());
        Ok(())
    }

    #[test]
    fn restores_after_cross_database_partial_upgrade_failure() -> Result<()> {
        let root = tempdir()?;
        let data_dir = root.path().join("data");
        let backup_dir = root.path().join("backup");
        let restore_dir = root.path().join("restore");
        create_supported_fixture(&data_dir)?;
        assert_eq!(create_backup_set(&data_dir, &backup_dir)?, SUPPORTED);
        let backup_bytes = snapshot_main_file_bytes(&backup_dir)?;

        let memory = Connection::open(data_dir.join(MEMORY_INDEX_PATH))?;
        memory.pragma_update(None, "user_version", 5)?;
        drop(memory);

        let failure = AppDatabase::open_at(data_dir.clone())
            .expect_err("future memory version must reject startup migration");
        assert!(failure
            .to_string()
            .contains("failed to migrate memory index database"));
        assert_eq!(
            assert_snapshot_integrity(&data_dir)?,
            DatabaseVersions {
                chat_history: 18,
                config: 22,
                memory_index: 5,
            }
        );
        assert_eq!(assert_snapshot_integrity(&backup_dir)?, SUPPORTED);
        assert_eq!(snapshot_main_file_bytes(&backup_dir)?, backup_bytes);

        assert_eq!(restore_backup_set(&backup_dir, &restore_dir)?, SUPPORTED);
        fs::remove_dir_all(&data_dir)?;
        let restored = AppDatabase::open_at(restore_dir.clone())?;
        assert_upgraded_data(&restored)?;
        drop(restored);
        assert_eq!(assert_snapshot_integrity(&restore_dir)?, LATEST);
        Ok(())
    }
}
