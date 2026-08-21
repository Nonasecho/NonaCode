use tauri::State;

use super::error::{CommandError, CommandResult};
use super::workspace_scope::authorize_active_workspace;
use crate::{
    services::conversation::store::{
        ConversationDeleteResultDto, ConversationPageDto, ConversationSummaryDto,
    },
    AppState,
};

#[tauri::command]
pub fn conversation_list(
    workspace_path: String,
    cursor: Option<String>,
    limit: Option<i64>,
    state: State<'_, AppState>,
) -> CommandResult<ConversationPageDto> {
    let workspace_path = authorize_active_workspace("conversation_list", &workspace_path, &state)?;
    state
        .db
        .with_chat_history(|conn| {
            state
                .conversation_store
                .list(conn, &workspace_path, cursor.as_deref(), limit)
        })
        .map_err(|error| CommandError::from_anyhow("conversation_list", error))
}

#[tauri::command]
pub fn conversation_select(
    workspace_path: String,
    conversation_id: String,
    state: State<'_, AppState>,
) -> CommandResult<ConversationSummaryDto> {
    let workspace_path =
        authorize_active_workspace("conversation_select", &workspace_path, &state)?;
    state
        .db
        .with_chat_history_mut(|conn| {
            state
                .conversation_store
                .select(conn, &workspace_path, &conversation_id)
        })
        .map_err(|error| CommandError::from_anyhow("conversation_select", error))
}

#[tauri::command]
pub fn conversation_create(
    workspace_path: String,
    title: Option<String>,
    state: State<'_, AppState>,
) -> CommandResult<ConversationSummaryDto> {
    let workspace_path =
        authorize_active_workspace("conversation_create", &workspace_path, &state)?;
    state
        .db
        .with_chat_history_mut(|conn| {
            state
                .conversation_store
                .create(conn, &workspace_path, title.as_deref())
        })
        .map_err(|error| CommandError::from_anyhow("conversation_create", error))
}

#[tauri::command]
pub fn conversation_rename(
    workspace_path: String,
    conversation_id: String,
    title: String,
    state: State<'_, AppState>,
) -> CommandResult<ConversationSummaryDto> {
    let workspace_path =
        authorize_active_workspace("conversation_rename", &workspace_path, &state)?;
    state
        .db
        .with_chat_history_mut(|conn| {
            state
                .conversation_store
                .rename(conn, &workspace_path, &conversation_id, &title)
        })
        .map_err(|error| CommandError::from_anyhow("conversation_rename", error))
}

#[tauri::command]
pub fn conversation_delete(
    workspace_path: String,
    conversation_id: String,
    state: State<'_, AppState>,
) -> CommandResult<ConversationDeleteResultDto> {
    let workspace_path =
        authorize_active_workspace("conversation_delete", &workspace_path, &state)?;
    state
        .db
        .with_chat_history_mut(|conn| {
            state
                .conversation_store
                .delete(conn, &workspace_path, &conversation_id)
        })
        .map_err(|error| CommandError::from_anyhow("conversation_delete", error))
}

#[tauri::command]
pub fn conversation_set_pinned(
    workspace_path: String,
    conversation_id: String,
    pinned: bool,
    state: State<'_, AppState>,
) -> CommandResult<ConversationSummaryDto> {
    let workspace_path =
        authorize_active_workspace("conversation_set_pinned", &workspace_path, &state)?;
    state
        .db
        .with_chat_history_mut(|conn| {
            state
                .conversation_store
                .set_pinned(conn, &workspace_path, &conversation_id, pinned)
        })
        .map_err(|error| CommandError::from_anyhow("conversation_set_pinned", error))
}

#[tauri::command]
pub fn conversation_set_shared(
    workspace_path: String,
    conversation_id: String,
    shared: bool,
    state: State<'_, AppState>,
) -> CommandResult<ConversationSummaryDto> {
    let workspace_path =
        authorize_active_workspace("conversation_set_shared", &workspace_path, &state)?;
    state
        .db
        .with_chat_history_mut(|conn| {
            state
                .conversation_store
                .set_shared(conn, &workspace_path, &conversation_id, shared)
        })
        .map_err(|error| CommandError::from_anyhow("conversation_set_shared", error))
}
