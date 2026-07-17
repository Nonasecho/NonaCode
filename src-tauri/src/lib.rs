mod commands;
mod db;
mod services;

use std::sync::Mutex;

use commands::{health_check, ledger, workspace};
use db::AppDatabase;
use services::{
    ledger::store::PipelineLedgerStore, memory::store::MemoryStore,
    workspace::store::WorkspaceStore,
};
use tracing_subscriber::EnvFilter;

#[derive(Debug)]
pub struct AppState {
    pub db: AppDatabase,
    pub memory_store: MemoryStore,
    pub ledger_store: PipelineLedgerStore,
    pub workspace_store: WorkspaceStore,
    pub workspace_guard: Mutex<()>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_tracing();

    let db = AppDatabase::open().unwrap_or_else(|err| {
        panic!("failed to initialize NonaCode database: {err:#}");
    });
    let memory_store = MemoryStore::new(db.data_dir());
    let ledger_store = PipelineLedgerStore::new(db.chat_history_path());
    let workspace_store = WorkspaceStore::new(db.data_dir());
    workspace_store.initialize(&db).unwrap_or_else(|err| {
        panic!("failed to initialize NonaCode workspaces: {err:#}");
    });

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            db,
            memory_store,
            ledger_store,
            workspace_store,
            workspace_guard: Mutex::new(()),
        })
        .invoke_handler(tauri::generate_handler![
            health_check,
            ledger::create_pipeline,
            ledger::start_pipeline,
            ledger::append_stage_entry,
            ledger::finish_stage_entry,
            ledger::finish_pipeline,
            ledger::increment_retry,
            ledger::query_active_pipelines,
            ledger::query_pipeline_detail,
            workspace::list_workspace_projects,
            workspace::add_workspace_project,
            workspace::set_active_workspace_project,
            workspace::remove_workspace_project,
            workspace::refresh_workspace_projects
        ])
        .run(tauri::generate_context!())
        .unwrap_or_else(|err| panic!("error while running NonaCode: {err}"));
}

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let _ = tracing_subscriber::fmt().with_env_filter(filter).try_init();
}
