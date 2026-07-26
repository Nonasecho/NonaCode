use tauri::State;

use super::error::{CommandError, CommandResult};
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
) -> CommandResult<String> {
    let _workspace_guard = state
        .workspace_guard
        .lock()
        .map_err(|_| CommandError::conflict("create_pipeline", "workspace_lock"))?;
    let workspace = state
        .workspace_store
        .resolve_active_workspace(&state.db)
        .map_err(|error| CommandError::from_anyhow("create_pipeline", error))?;
    let expected_key = workspace_path_key(&expected_workspace_path)
        .map_err(|_| CommandError::validation("create_pipeline", "expected_workspace_path"))?;
    let active_key = workspace_path_key(&workspace.path)
        .map_err(|_| CommandError::internal("create_pipeline"))?;
    if expected_key != active_key {
        return Err(CommandError::conflict(
            "create_pipeline",
            "active_workspace",
        ));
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
    .map_err(|error| CommandError::from_anyhow("create_pipeline", error))
}

#[tauri::command]
pub fn start_pipeline(state: State<'_, AppState>, pipeline_id: String) -> CommandResult<()> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| store.start_pipeline(conn, &pipeline_id))
        .map_err(|error| CommandError::from_anyhow("start_pipeline", error))
}

#[tauri::command]
pub fn append_stage_entry(
    state: State<'_, AppState>,
    pipeline_id: String,
    stage_id: String,
    subagent_run_id: Option<String>,
    provider_id: Option<String>,
    model: Option<String>,
) -> CommandResult<i64> {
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
    .map_err(|error| CommandError::from_anyhow("append_stage_entry", error))
}

#[tauri::command]
pub fn finish_stage_entry(
    state: State<'_, AppState>,
    entry_id: i64,
    outcome: String,
    summary: Option<String>,
) -> CommandResult<()> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| {
        store.finish_stage_entry(conn, entry_id, &outcome, summary.as_deref())
    })
    .map_err(|error| CommandError::from_anyhow("finish_stage_entry", error))
}

#[tauri::command]
pub fn finish_pipeline(
    state: State<'_, AppState>,
    pipeline_id: String,
    final_status: String,
) -> CommandResult<()> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| store.finish_pipeline(conn, &pipeline_id, &final_status))
        .map_err(|error| CommandError::from_anyhow("finish_pipeline", error))
}

#[tauri::command]
pub fn increment_retry(
    state: State<'_, AppState>,
    pipeline_id: String,
    stage_id: String,
) -> CommandResult<i64> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| store.increment_retry(conn, &pipeline_id, &stage_id))
        .map_err(|error| CommandError::from_anyhow("increment_retry", error))
}

#[tauri::command]
pub fn query_active_pipelines(
    state: State<'_, AppState>,
    cwd: Option<String>,
) -> CommandResult<Vec<PipelineSummary>> {
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history(|conn| store.query_active_pipelines(conn, cwd.as_deref()))
        .map_err(|error| CommandError::from_anyhow("query_active_pipelines", error))
}

#[tauri::command]
pub fn query_pipeline_detail(
    state: State<'_, AppState>,
    pipeline_id: String,
) -> CommandResult<PipelineDetail> {
    if pipeline_id.trim().is_empty() {
        return Err(CommandError::validation(
            "query_pipeline_detail",
            "pipeline_id",
        ));
    }
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history(|conn| store.query_pipeline_detail(conn, &pipeline_id))
        .map_err(|error| CommandError::from_anyhow("query_pipeline_detail", error))
}
