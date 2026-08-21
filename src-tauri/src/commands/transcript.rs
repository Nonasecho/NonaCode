use tauri::State;

use super::error::{CommandError, CommandResult};
use super::workspace_scope::authorize_active_workspace;
use crate::{services::transcript::store::ChatTranscriptPageDto, AppState};

#[tauri::command]
pub fn chat_transcript_list_messages(
    workspace_path: String,
    conversation_id: String,
    cursor: Option<String>,
    limit: Option<i64>,
    state: State<'_, AppState>,
) -> CommandResult<ChatTranscriptPageDto> {
    let workspace_path =
        authorize_active_workspace("chat_transcript_list_messages", &workspace_path, &state)?;
    state
        .db
        .with_chat_history(|conn| {
            state.transcript_store.list_messages(
                conn,
                &workspace_path,
                &conversation_id,
                cursor.as_deref(),
                limit,
            )
        })
        .map_err(|error| CommandError::from_anyhow("chat_transcript_list_messages", error))
}
