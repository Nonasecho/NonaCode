use tauri::State;

use crate::{
    services::{
        ledger::store::{PipelineDetail, PipelineSummary},
        workspace::path::workspace_path_key,
    },
    AppState,
};

#[tauri::command]
pub fn create_pipeline(
    state: State<'_, AppState>,
    expected_workspace_path: String,
    task_summary: String,
    stages_snapshot_json: Option<String>,
) -> Result<String, String> {
    let _workspace_guard = state
        .workspace_guard
        .lock()
        .map_err(|err| format!("workspace operation lock poisoned: {err}"))?;
    let workspace = state
        .workspace_store
        .resolve_active_workspace(&state.db)
        .map_err(command_error)?;
    let expected_key = workspace_path_key(&expected_workspace_path).map_err(command_error)?;
    let active_key = workspace_path_key(&workspace.path).map_err(command_error)?;
    if expected_key != active_key {
        return Err(
            "active workspace changed before pipeline creation; retry the request".to_owned(),
        );
    }
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| {
        store.create_pipeline(
            conn,
            &workspace.path,
            &task_summary,
            stages_snapshot_json.as_deref(),
        )
    })
    .map_err(command_error)
}

#[tauri::command]
pub fn start_pipeline(state: State<'_, AppState>, pipeline_id: String) -> Result<(), String> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| store.start_pipeline(conn, &pipeline_id))
        .map_err(command_error)
}

#[tauri::command]
pub fn append_stage_entry(
    state: State<'_, AppState>,
    pipeline_id: String,
    stage_id: String,
    subagent_run_id: Option<String>,
    provider_id: Option<String>,
    model: Option<String>,
) -> Result<i64, String> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| {
        store.append_stage_entry(
            conn,
            &pipeline_id,
            &stage_id,
            subagent_run_id.as_deref(),
            provider_id.as_deref(),
            model.as_deref(),
        )
    })
    .map_err(command_error)
}

#[tauri::command]
pub fn finish_stage_entry(
    state: State<'_, AppState>,
    entry_id: i64,
    outcome: String,
    summary: Option<String>,
) -> Result<(), String> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| {
        store.finish_stage_entry(conn, entry_id, &outcome, summary.as_deref())
    })
    .map_err(command_error)
}

#[tauri::command]
pub fn finish_pipeline(
    state: State<'_, AppState>,
    pipeline_id: String,
    final_status: String,
) -> Result<(), String> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| store.finish_pipeline(conn, &pipeline_id, &final_status))
        .map_err(command_error)
}

#[tauri::command]
pub fn increment_retry(
    state: State<'_, AppState>,
    pipeline_id: String,
    stage_id: String,
) -> Result<i64, String> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| store.increment_retry(conn, &pipeline_id, &stage_id))
        .map_err(command_error)
}

#[tauri::command]
pub fn query_active_pipelines(
    state: State<'_, AppState>,
    cwd: Option<String>,
) -> Result<Vec<PipelineSummary>, String> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history(|conn| store.query_active_pipelines(conn, cwd.as_deref()))
        .map_err(command_error)
}

#[tauri::command]
pub fn query_pipeline_detail(
    state: State<'_, AppState>,
    pipeline_id: String,
) -> Result<PipelineDetail, String> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history(|conn| store.query_pipeline_detail(conn, &pipeline_id))
        .map_err(command_error)
}

fn command_error(err: anyhow::Error) -> String {
    err.to_string()
}
