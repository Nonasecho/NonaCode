use crate::commands::{
    error::CommandError, workspace_scope::authorize_active_workspace, CommandResult,
};
use crate::services::history_search::store::{HistoryMessageSegmentDto, HistorySearchPageDto};
use crate::AppState;

#[tauri::command]
pub async fn history_search_search(
    workspace_path: String,
    query: String,
    conversation_id: Option<String>,
    cursor: Option<String>,
    limit: Option<i64>,
    state: tauri::State<'_, AppState>,
) -> CommandResult<HistorySearchPageDto> {
    let workspace_path =
        authorize_active_workspace("history_search_search", &workspace_path, &state)?;
    // FTS over the chat history is the canonical long read: run it on the blocking
    // pool so it cannot stall the async runtime (#23). The store only holds a
    // read-only handle, so cloning it hands the closure the same pool.
    let store = state.history_search_store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.search(
            &workspace_path,
            &query,
            conversation_id.as_deref(),
            cursor.as_deref(),
            limit,
        )
    })
    .await
    .map_err(|error| CommandError::from_anyhow("history_search_search", error.into()))?
    .map_err(|e| CommandError::from_anyhow("history_search_search", e))
}

#[tauri::command]
pub async fn history_search_load_segment(
    workspace_path: String,
    conversation_id: String,
    message_id: String,
    sequence: i64,
    radius: Option<i64>,
    state: tauri::State<'_, AppState>,
) -> CommandResult<HistoryMessageSegmentDto> {
    let workspace_path =
        authorize_active_workspace("history_search_load_segment", &workspace_path, &state)?;
    let store = state.history_search_store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.load_segment(&workspace_path, &conversation_id, &message_id, sequence, radius)
    })
    .await
    .map_err(|error| CommandError::from_anyhow("history_search_load_segment", error.into()))?
    .map_err(|e| CommandError::from_anyhow("history_search_load_segment", e))
}
