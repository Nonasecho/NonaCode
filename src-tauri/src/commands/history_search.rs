use crate::commands::{error::CommandError, CommandResult};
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
    state
        .history_search_store
        .search(
            &workspace_path,
            &query,
            conversation_id.as_deref(),
            cursor.as_deref(),
            limit,
        )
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
    state
        .history_search_store
        .load_segment(
            &workspace_path,
            &conversation_id,
            &message_id,
            sequence,
            radius,
        )
        .map_err(|e| CommandError::from_anyhow("history_search_load_segment", e))
}
