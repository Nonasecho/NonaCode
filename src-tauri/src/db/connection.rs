use std::{
    fmt,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex, MutexGuard,
    },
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

/// How many read-only connections each pooled database keeps. WAL admits any
/// number of readers next to the single writer, so a couple of extra handles are
/// enough to keep concurrent reads off the writer's mutex.
const READ_POOL_SIZE: usize = 3;

/// A cheap, cloneable handle to a database's pooled read-only connections.
///
/// `AppDatabase` keeps exactly one write connection per database behind a mutex.
/// Reading through it too means a long FTS or catalog read blocks *every* other
/// command, including writes, which is what WAL exists to avoid. Read handles
/// route such reads to dedicated `query_only` connections instead, so they run
/// concurrently with each other and with the writer.
///
/// Readers therefore observe committed state only: a write that is still inside
/// an open transaction is not visible to them.
#[derive(Clone)]
pub struct ReadHandle {
    source: Arc<ReadSource>,
}

enum ReadSource {
    /// Pooled read-only connections to one database file.
    Pool {
        label: &'static str,
        readers: Vec<Mutex<Connection>>,
        next: AtomicUsize,
    },
    /// A single shared connection. In-memory test databases have no file for a
    /// second reader to open, so tests keep reading the connection they seeded.
    #[cfg(test)]
    Shared(Arc<Mutex<Connection>>),
}

impl ReadHandle {
    /// Opens `size` extra connections to `path`, each of them read-only.
    fn open(path: &Path, label: &'static str) -> Result<Self> {
        debug_assert!(READ_POOL_SIZE > 0);
        let mut readers = Vec::with_capacity(READ_POOL_SIZE);
        for _ in 0..READ_POOL_SIZE {
            let conn = open_configured_connection(path)?;
            // `query_only` keeps a read path that accidentally writes from
            // racing the writer connection: it fails loudly instead.
            conn.pragma_update(None, "query_only", "ON")?;
            readers.push(Mutex::new(conn));
        }
        Ok(Self {
            source: Arc::new(ReadSource::Pool {
                label,
                readers,
                next: AtomicUsize::new(0),
            }),
        })
    }

    /// Locks one reader, round-robin, so concurrent reads spread across the pool.
    pub fn lock(&self) -> Result<MutexGuard<'_, Connection>> {
        match self.source.as_ref() {
            ReadSource::Pool {
                label,
                readers,
                next,
            } => {
                let index = next.fetch_add(1, Ordering::Relaxed) % readers.len();
                readers[index]
                    .lock()
                    .map_err(|err| anyhow::anyhow!("{label} database read lock poisoned: {err}"))
            }
            #[cfg(test)]
            ReadSource::Shared(conn) => conn
                .lock()
                .map_err(|err| anyhow::anyhow!("test database read lock poisoned: {err}")),
        }
    }

    pub fn with<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let conn = self.lock()?;
        f(&conn)
    }
}

impl fmt::Debug for ReadHandle {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.source.as_ref() {
            ReadSource::Pool { label, readers, .. } => f
                .debug_struct("ReadHandle")
                .field("label", label)
                .field("readers", &readers.len())
                .finish(),
            #[cfg(test)]
            ReadSource::Shared(_) => f
                .debug_struct("ReadHandle")
                .field("label", &"shared")
                .finish(),
        }
    }
}

#[cfg(test)]
impl From<Arc<Mutex<Connection>>> for ReadHandle {
    fn from(conn: Arc<Mutex<Connection>>) -> Self {
        Self {
            source: Arc::new(ReadSource::Shared(conn)),
        }
    }
}

/// Every field is either a path or an `Arc`-backed handle, so cloning an
/// `AppDatabase` hands out another reference to the *same* connections rather than
/// opening new ones. That is what lets a command move a handle into
/// `spawn_blocking` and run its SQL off the async runtime (#23).
#[derive(Clone)]
pub struct AppDatabase {
    data_dir: PathBuf,
    chat_history_path: PathBuf,
    config_path: PathBuf,
    memory_index_path: PathBuf,
    chat_history: Arc<Mutex<Connection>>,
    config: Arc<Mutex<Connection>>,
    memory_index: Arc<Mutex<Connection>>,
    chat_history_reads: ReadHandle,
    config_reads: ReadHandle,
    memory_index_reads: ReadHandle,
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

        // Readers open after the migrations: the schema has to exist, and the
        // read-only connections must never run a migration themselves.
        let chat_history_reads = ReadHandle::open(&chat_history_path, "chat history")?;
        let config_reads = ReadHandle::open(&config_path, "config")?;
        let memory_index_reads = ReadHandle::open(&memory_index_path, "memory index")?;

        Ok(Self {
            data_dir,
            chat_history_path,
            config_path,
            memory_index_path,
            chat_history: Arc::new(Mutex::new(chat_history)),
            config: Arc::new(Mutex::new(config)),
            memory_index: Arc::new(Mutex::new(memory_index)),
            chat_history_reads,
            config_reads,
            memory_index_reads,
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

    /// Clonable read-only handle for a store that keeps reading after
    /// `AppDatabase` has been moved into the application state.
    pub fn chat_history_read_handle(&self) -> ReadHandle {
        self.chat_history_reads.clone()
    }

    /// Runs a read against a pooled read-only connection, so it does not hold the
    /// writer's mutex. Use this for long reads (FTS searches, catalog loads);
    /// callers that may write through a shared reference must keep using
    /// `with_chat_history`.
    pub fn with_chat_history_read<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        self.chat_history_reads.with(f)
    }

    /// See `with_chat_history_read`.
    pub fn with_config_read<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        self.config_reads.with(f)
    }

    /// See `with_chat_history_read`.
    pub fn with_memory_index_read<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        self.memory_index_reads.with(f)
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

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn open_test_database() -> (TempDir, AppDatabase) {
        let root = TempDir::new().expect("create temp data dir");
        let database = AppDatabase::open_at(root.path().to_path_buf()).expect("open test database");
        (root, database)
    }

    #[test]
    fn readers_run_concurrently_on_distinct_connections() {
        let (_root, database) = open_test_database();
        let readers = database.chat_history_read_handle();

        // Holding two guards at once is only possible if the pool actually has
        // more than one reader: a single mutex would deadlock right here.
        let first = readers.lock().expect("lock first reader");
        let second = readers.lock().expect("lock second reader");

        assert_ne!(
            &*first as *const Connection, &*second as *const Connection,
            "the read pool must hand out distinct connections"
        );
    }

    #[test]
    fn readers_observe_committed_writer_state() {
        let (_root, database) = open_test_database();

        database
            .with_chat_history_mut(|conn| {
                conn.execute("CREATE TABLE read_probe (value TEXT NOT NULL)", [])?;
                Ok(())
            })
            .expect("create probe table on the writer connection");
        database
            .with_chat_history_mut(|conn| {
                conn.execute("INSERT INTO read_probe (value) VALUES ('committed')", [])?;
                Ok(())
            })
            .expect("insert probe row on the writer connection");

        let value = database
            .with_chat_history_read(|conn| {
                Ok(conn.query_row("SELECT value FROM read_probe", [], |row| {
                    row.get::<_, String>(0)
                })?)
            })
            .expect("read the committed row through a pooled reader");

        assert_eq!(value, "committed");
    }

    #[test]
    fn readers_reject_writes_so_a_read_path_cannot_race_the_writer() {
        let (_root, database) = open_test_database();

        let outcome = database.with_config_read(|conn| {
            conn.execute("CREATE TABLE should_not_exist (value TEXT)", [])?;
            Ok(())
        });

        let error = outcome.expect_err("a read-only connection must reject writes");
        assert!(
            error.to_string().to_lowercase().contains("readonly")
                || error.to_string().to_lowercase().contains("read-only"),
            "unexpected error for a write on a reader connection: {error}"
        );
    }
}
