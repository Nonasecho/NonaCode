use tauri::State;

use super::error::{CommandError, CommandResult};
use super::workspace_scope::authorize_active_workspace;
use crate::{services::transcript::store::ChatTranscriptPageDto, AppState};

#[tauri::command]
pub async fn chat_transcript_list_messages(
    workspace_path: String,
    conversation_id: String,
    cursor: Option<String>,
    limit: Option<i64>,
    state: State<'_, AppState>,
) -> CommandResult<ChatTranscriptPageDto> {
    let workspace_path =
        authorize_active_workspace("chat_transcript_list_messages", &workspace_path, &state)?;
    // Paged reads over the chat-history database can be long; run them on the blocking
    // pool so they cannot stall the async runtime (#23). Both handles are Arc-backed
    // clones that point at the same connection.
    let db = state.db.clone();
    let store = state.transcript_store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db.with_chat_history_read(|conn| {
            store.list_messages(conn, &workspace_path, &conversation_id, cursor.as_deref(), limit)
        })
    })
    .await
    .map_err(|error| CommandError::from_anyhow("chat_transcript_list_messages", error.into()))?
    .map_err(|error| CommandError::from_anyhow("chat_transcript_list_messages", error))
}

