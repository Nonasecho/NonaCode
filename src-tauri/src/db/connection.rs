use std::{
    fmt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use anyhow::{Context, Result};
use rusqlite::Connection;
use rusqlite_migration::Migrations;
use std::time::Instant;

use super::migrations;

const APP_DATA_DIR: &str = ".nonacode";
const CHAT_HISTORY_DB: &str = "chat-history.sqlite3";
const CONFIG_DB: &str = "config.sqlite3";
const MEMORY_INDEX_DB: &str = "memory-index.sqlite3";

pub struct AppDatabase {
    data_dir: PathBuf,
    chat_history_path: PathBuf,
    config_path: PathBuf,
    memory_index_path: PathBuf,
    chat_history: Arc<Mutex<Connection>>,
    config: Mutex<Connection>,
    memory_index: Mutex<Connection>,
}

impl AppDatabase {
    pub fn open() -> Result<Self> {
        Self::open_at(app_data_dir()?)
    }

    pub(crate) fn open_at(data_dir: PathBuf) -> Result<Self> {
        let memory_dir = data_dir.join("memory");
        std::fs::create_dir_all(&memory_dir)
            .with_context(|| format!("failed to create {}", memory_dir.display()))?;

        let chat_history_path = data_dir.join(CHAT_HISTORY_DB);
        let config_path = data_dir.join(CONFIG_DB);
        let memory_index_path = memory_dir.join(MEMORY_INDEX_DB);

        let mut chat_history = open_configured_connection(&chat_history_path)?;
        let mut config = open_configured_connection(&config_path)?;
        let mut memory_index = open_configured_connection(&memory_index_path)?;

        migrate_database(
            "chat_history",
            "chat history",
            &mut chat_history,
            &migrations::chat_history_migrations(),
        )?;
        migrate_database(
            "config",
            "config",
            &mut config,
            &migrations::config_migrations(),
        )?;
        migrate_database(
            "memory_index",
            "memory index",
            &mut memory_index,
            &migrations::memory_migrations(),
        )?;

        Ok(Self {
            data_dir,
            chat_history_path,
            config_path,
            memory_index_path,
            chat_history: Arc::new(Mutex::new(chat_history)),
            config: Mutex::new(config),
            memory_index: Mutex::new(memory_index),
        })
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn chat_history_path(&self) -> &Path {
        &self.chat_history_path
    }

    pub fn config_path(&self) -> &Path {
        &self.config_path
    }

    pub fn memory_index_path(&self) -> &Path {
        &self.memory_index_path
    }

    pub fn chat_history_conn(&self) -> Arc<Mutex<Connection>> {
        Arc::clone(&self.chat_history)
    }

    pub fn with_chat_history<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let conn = self
            .chat_history
            .lock()
            .map_err(|err| anyhow::anyhow!("chat history database lock poisoned: {err}"))?;
        f(&conn)
    }

    pub fn with_chat_history_mut<T>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T>,
    ) -> Result<T> {
        let mut conn = self
            .chat_history
            .lock()
            .map_err(|err| anyhow::anyhow!("chat history database lock poisoned: {err}"))?;
        f(&mut conn)
    }

    pub fn with_config<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let conn = self
            .config
            .lock()
            .map_err(|err| anyhow::anyhow!("config database lock poisoned: {err}"))?;
        f(&conn)
    }

    pub fn with_config_mut<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T>) -> Result<T> {
        let mut conn = self
            .config
            .lock()
            .map_err(|err| anyhow::anyhow!("config database lock poisoned: {err}"))?;
        f(&mut conn)
    }

    pub fn with_memory_index<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let conn = self
            .memory_index
            .lock()
            .map_err(|err| anyhow::anyhow!("memory index database lock poisoned: {err}"))?;
        f(&conn)
    }

    pub fn with_memory_index_mut<T>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T>,
    ) -> Result<T> {
        let mut conn = self
            .memory_index
            .lock()
            .map_err(|err| anyhow::anyhow!("memory index database lock poisoned: {err}"))?;
        f(&mut conn)
    }
}

impl fmt::Debug for AppDatabase {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AppDatabase")
            .field("data_dir", &self.data_dir)
            .field("chat_history_path", &self.chat_history_path)
            .field("config_path", &self.config_path)
            .field("memory_index_path", &self.memory_index_path)
            .finish_non_exhaustive()
    }
}

fn app_data_dir() -> Result<PathBuf> {
    let home_dir = dirs::home_dir().context("failed to resolve user home directory")?;
    Ok(home_dir.join(APP_DATA_DIR))
}

/// Runs one database's migrations with structured lifecycle events. Fields are
/// limited to the code-owned db label, versions, elapsed time, and status; the
/// filesystem path and error chain never enter the events.
fn migrate_database(
    db: &'static str,
    context_label: &'static str,
    conn: &mut Connection,
    migrations: &Migrations<'static>,
) -> Result<()> {
    let from_version = read_user_version(conn)?;
    tracing::info!(
        target: "migration",
        operation = "to_latest",
        resource = db,
        from_version,
        status = "started",
    );
    let started = Instant::now();
    match migrations.to_latest(conn) {
        Ok(()) => {
            let to_version = read_user_version(conn)?;
            tracing::info!(
                target: "migration",
                operation = "to_latest",
                resource = db,
                from_version,
                to_version,
                elapsed_ms = started.elapsed().as_millis() as u64,
                status = "completed",
            );
            Ok(())
        }
        Err(error) => {
            tracing::warn!(
                target: "migration",
                operation = "to_latest",
                resource = db,
                from_version,
                status = "failed",
            );
            Err(anyhow::Error::new(error))
                .with_context(|| format!("failed to migrate {context_label} database"))
        }
    }
}

fn read_user_version(conn: &Connection) -> Result<i64> {
    conn.query_row("PRAGMA user_version", [], |row| row.get(0))
        .context("failed to read SQLite user_version")
}

fn open_configured_connection(path: &Path) -> Result<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("failed to create {}", parent.display()))?;
    }

    let conn = Connection::open(path)
        .with_context(|| format!("failed to open SQLite database {}", path.display()))?;
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    Ok(conn)
}
