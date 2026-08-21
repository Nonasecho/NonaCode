//! Tauri commands for the Chat Context slice (Task 5.4.1).
//!
//! Three commands mirror the frontend `ChatContextService` contract:
//! - `chat_context_get_scope_state`: synchronous budget + source projection.
//! - `chat_context_compact`: async compaction flight streaming progress over a
//!   Tauri Channel.
//! - `chat_context_follow_scope`: returns the latest terminal checkpoint, or
//!   `null` when the scope is idle.

use tauri::{ipc::Channel, State};

use super::error::{CommandError, CommandResult};
use super::workspace_scope::authorize_active_workspace;
use crate::{
    services::chat_context::{
        ChatContextCompactionRequest, ChatContextCompactionResultDto,
        ChatContextCompactionUpdateDto, ChatContextScopeRequest, ChatContextScopeStateDto,
    },
    AppState,
};

/// Project the current context budget + sources for a scope.
#[tauri::command]
pub fn chat_context_get_scope_state(
    input: ChatContextScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatContextScopeStateDto> {
    let authorized_workspace = authorize_active_workspace(
        "chat_context_get_scope_state",
        &input.workspace_path,
        &state,
    )?;
    state
        .chat_context_store
        .get_scope_state(&state.db, &authorized_workspace, &input.conversation_id)
        .map_err(|error| CommandError::from_anyhow("chat_context_get_scope_state", error))
}

/// Run a compaction flight. Progress events stream over `on_event`; the command
/// resolves with the final compaction result once the checkpoint is terminal.
#[tauri::command]
pub async fn chat_context_compact(
    input: ChatContextCompactionRequest,
    on_event: Channel<ChatContextCompactionUpdateDto>,
    state: State<'_, AppState>,
) -> CommandResult<ChatContextCompactionResultDto> {
    let authorized_workspace =
        authorize_active_workspace("chat_context_compact", &input.workspace_path, &state)?;
    state
        .chat_context_store
        .compact(
            &state.db,
            &on_event,
            &authorized_workspace,
            &input.conversation_id,
            input.trigger,
        )
        .await
        .map_err(|error| CommandError::from_anyhow("chat_context_compact", error))
}

/// Follow an active or recently-finished compaction. Returns `null` when the
/// scope is idle.
#[tauri::command]
pub fn chat_context_follow_scope(
    input: ChatContextScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<Option<ChatContextCompactionResultDto>> {
    let authorized_workspace =
        authorize_active_workspace("chat_context_follow_scope", &input.workspace_path, &state)?;
    state
        .chat_context_store
        .follow_scope(&state.db, &authorized_workspace, &input.conversation_id)
        .map_err(|error| CommandError::from_anyhow("chat_context_follow_scope", error))
}
