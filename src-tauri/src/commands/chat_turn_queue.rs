//! Tauri commands for the Chat Turn Queue slice (Task 5.2.1).
//!
//! The commands are synchronous and mirror the `chat_composer` commands: each
//! accepts a request DTO and delegates to the stateless store, which threads
//! the `AppDatabase` connection through per call.

use tauri::State;

use super::error::{CommandError, CommandResult};
use super::workspace_scope::authorize_active_workspace;
use crate::{
    services::chat_turn_queue::{
        ChatTurnQueueActionRequest, ChatTurnQueueBlockRequest, ChatTurnQueueClaimResultDto,
        ChatTurnQueueEnqueueRequest, ChatTurnQueueEnqueueResultDto, ChatTurnQueueScopeRequest,
        ChatTurnQueueSnapshotDto,
    },
    AppState,
};

#[tauri::command]
pub fn chat_turn_queue_list(
    input: ChatTurnQueueScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatTurnQueueSnapshotDto> {
    let workspace_path =
        authorize_active_workspace("chat_turn_queue_list", &input.workspace_path, &state)?;
    state
        .chat_turn_queue_store
        .list(&state.db, &workspace_path, &input.conversation_id)
        .map_err(|error| CommandError::from_anyhow("chat_turn_queue_list", error))
}

#[tauri::command]
pub fn chat_turn_queue_enqueue(
    input: ChatTurnQueueEnqueueRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatTurnQueueEnqueueResultDto> {
    let workspace_path =
        authorize_active_workspace("chat_turn_queue_enqueue", &input.workspace_path, &state)?;
    state
        .chat_turn_queue_store
        .enqueue(
            &state.db,
            &workspace_path,
            &input.conversation_id,
            &input.content,
            &input.context,
        )
        .map_err(|error| CommandError::from_anyhow("chat_turn_queue_enqueue", error))
}

#[tauri::command]
pub fn chat_turn_queue_remove(
    input: ChatTurnQueueActionRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatTurnQueueSnapshotDto> {
    let workspace_path =
        authorize_active_workspace("chat_turn_queue_remove", &input.workspace_path, &state)?;
    state
        .chat_turn_queue_store
        .remove(
            &state.db,
            &workspace_path,
            &input.conversation_id,
            &input.queue_item_id,
        )
        .map_err(|error| CommandError::from_anyhow("chat_turn_queue_remove", error))
}

#[tauri::command]
pub fn chat_turn_queue_pause(
    input: ChatTurnQueueScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatTurnQueueSnapshotDto> {
    let workspace_path =
        authorize_active_workspace("chat_turn_queue_pause", &input.workspace_path, &state)?;
    state
        .chat_turn_queue_store
        .pause(&state.db, &workspace_path, &input.conversation_id)
        .map_err(|error| CommandError::from_anyhow("chat_turn_queue_pause", error))
}

#[tauri::command]
pub fn chat_turn_queue_resume(
    input: ChatTurnQueueScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatTurnQueueSnapshotDto> {
    let workspace_path =
        authorize_active_workspace("chat_turn_queue_resume", &input.workspace_path, &state)?;
    state
        .chat_turn_queue_store
        .resume(&state.db, &workspace_path, &input.conversation_id)
        .map_err(|error| CommandError::from_anyhow("chat_turn_queue_resume", error))
}

#[tauri::command]
pub fn chat_turn_queue_claim_next(
    input: ChatTurnQueueScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatTurnQueueClaimResultDto> {
    let workspace_path =
        authorize_active_workspace("chat_turn_queue_claim_next", &input.workspace_path, &state)?;
    state
        .chat_turn_queue_store
        .claim_next(&state.db, &workspace_path, &input.conversation_id)
        .map_err(|error| CommandError::from_anyhow("chat_turn_queue_claim_next", error))
}

#[tauri::command]
pub fn chat_turn_queue_complete(
    input: ChatTurnQueueActionRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatTurnQueueSnapshotDto> {
    let workspace_path =
        authorize_active_workspace("chat_turn_queue_complete", &input.workspace_path, &state)?;
    state
        .chat_turn_queue_store
        .complete(
            &state.db,
            &workspace_path,
            &input.conversation_id,
            &input.queue_item_id,
        )
        .map_err(|error| CommandError::from_anyhow("chat_turn_queue_complete", error))
}

#[tauri::command]
pub fn chat_turn_queue_block(
    input: ChatTurnQueueBlockRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatTurnQueueSnapshotDto> {
    let workspace_path =
        authorize_active_workspace("chat_turn_queue_block", &input.workspace_path, &state)?;
    state
        .chat_turn_queue_store
        .block(
            &state.db,
            &workspace_path,
            &input.conversation_id,
            &input.queue_item_id,
            &input.error,
        )
        .map_err(|error| CommandError::from_anyhow("chat_turn_queue_block", error))
}
