use serde::Serialize;
use tauri::State;

use crate::{services::memory::store::MemoryLimits, AppState};

use self::error::{CommandError, CommandResult};

pub mod agent_settings;
pub mod app_settings;
pub mod chat_composer;
pub mod chat_context;
pub mod chat_streaming;
pub mod chat_turn_queue;
pub mod claw_hub;
pub mod conversation;
pub mod cron_run;
pub mod cron_task;
pub(crate) mod error;
pub mod execution_coordination;
pub mod execution_policy;
pub mod history_search;
pub mod keystore;
pub mod ledger;
pub mod mcp_hub;
pub mod mcp_server;
pub mod memory;
pub mod memory_organizer;
pub mod provider_model_settings;
pub mod scm;
pub mod skill_library;
pub mod stage_workflow;
pub mod system_tools;
pub mod terminal_jobs;
pub mod transcript;
pub mod tunnel;
pub mod workspace;
pub mod workspace_files;
mod workspace_scope;

#[derive(Debug, Serialize)]
pub struct HealthStatus {
    app: &'static str,
    data_dir: String,
    chat_history_db: String,
    config_db: String,
    memory_index_db: String,
    memory_root: String,
    memory_global_dir: String,
    memory_projects_dir: String,
    ledger_db: String,
    chat_history_user_version: i64,
    config_user_version: i64,
    memory_index_user_version: i64,
    chat_history_table_count: i64,
    memory_entry_count: i64,
    memory_limits: MemoryLimits,
}

/// Returns where this install keeps its data and how far its migrations have run.
///
/// **Privacy tradeoff, deliberate:** the payload contains absolute local paths
/// (data dir, the three database files, the Memory root and its scopes, the ledger
/// database). The reasoning for keeping them: a directory listing that support can
/// read beats asking a user to guess a path, and every value here belongs to the OS
/// account that already owns it — the app data directory is account-scoped, so the
/// response reveals no secret.
///
/// The surface that matters is not a UI: **no frontend code calls this command**
/// (there is no contract, service or view referencing `health_check`); it is
/// reachable because it is registered in `run()`'s `invoke_handler`, which means any
/// code running in the webview can request it. The cost is therefore that anything
/// able to execute script in the webview — or any screenshot or pasted diagnostic
/// report produced from it — learns the OS username and the layout of the machine.
///
/// If that cost stops being acceptable, keep the shape and drop only the values:
/// expose a stable hash or the last path segment instead of the absolute path, and
/// leave the migration versions and row counts alone so diagnostics keep working.
/// Removing the command outright is equally defensible today, since nothing consumes
/// it; the reason it stays is that the payload is the only in-app answer to "which
/// database is this build actually using".
#[tauri::command]
pub fn health_check(state: State<'_, AppState>) -> CommandResult<HealthStatus> {
    let chat_history_user_version = state
        .db
        .with_chat_history(query_user_version)
        .map_err(|error| CommandError::from_anyhow("health_check", error))?;
    let config_user_version = state
        .db
        .with_config(query_user_version)
        .map_err(|error| CommandError::from_anyhow("health_check", error))?;
    let memory_index_user_version = state
        .db
        .with_memory_index(query_user_version)
        .map_err(|error| CommandError::from_anyhow("health_check", error))?;
    let chat_history_table_count = state
        .db
        .with_chat_history(query_table_count)
        .map_err(|error| CommandError::from_anyhow("health_check", error))?;
    let memory_entry_count = state
        .db
        .with_memory_index(query_memory_entry_count)
        .map_err(|error| CommandError::from_anyhow("health_check", error))?;

    Ok(HealthStatus {
        app: "NonaCode",
        data_dir: state.db.data_dir().display().to_string(),
        chat_history_db: state.db.chat_history_path().display().to_string(),
        config_db: state.db.config_path().display().to_string(),
        memory_index_db: state.db.memory_index_path().display().to_string(),
        memory_root: state.memory_store.root_dir().display().to_string(),
        memory_global_dir: state.memory_store.global_scope_dir().display().to_string(),
        memory_projects_dir: state
            .memory_store
            .projects_scope_dir()
            .display()
            .to_string(),
        ledger_db: state.ledger_store.database_path().display().to_string(),
        chat_history_user_version,
        config_user_version,
        memory_index_user_version,
        chat_history_table_count,
        memory_entry_count,
        memory_limits: state.memory_store.limits(),
    })
}

fn query_user_version(conn: &rusqlite::Connection) -> anyhow::Result<i64> {
    Ok(conn.query_row("PRAGMA user_version", [], |row| row.get(0))?)
}

fn query_table_count(conn: &rusqlite::Connection) -> anyhow::Result<i64> {
    Ok(conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type IN ('table', 'view')",
        [],
        |row| row.get(0),
    )?)
}

fn query_memory_entry_count(conn: &rusqlite::Connection) -> anyhow::Result<i64> {
    Ok(conn.query_row("SELECT COUNT(*) FROM memory_meta", [], |row| row.get(0))?)
}
