//! Tauri commands for the Chat Composer slice (Task 5.1.1).
//!
//! The commands are synchronous: the underlying store does a bounded amount of
//! SQLite I/O (one settings read for configuration, one segment upsert + one
//! optional back-fill for send). This mirrors the `conversation` commands.

use tauri::State;

use super::error::{CommandError, CommandResult};
use super::workspace_scope::authorize_active_workspace;
use crate::{
    services::chat_composer::{
        ChatComposerAttachmentDto, ChatComposerConfigurationDto, ChatComposerScopeRequest,
        CreateAndSendMessageRequest, CreateAndSendMessageResultDto, SendMessageRequest,
        SendMessageResultDto, StageClipboardImageRequest,
    },
    AppState,
};

#[tauri::command]
pub fn chat_composer_load_configuration(
    input: ChatComposerScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatComposerConfigurationDto> {
    let authorized = authorize_active_workspace(
        "chat_composer_load_configuration",
        &input.workspace_path,
        &state,
    )?;
    state
        .chat_composer_store
        .load_configuration(&state.db, &authorized, &input)
        .map_err(|error| CommandError::from_anyhow("chat_composer_load_configuration", error))
}

#[tauri::command]
pub fn chat_composer_send_message(
    input: SendMessageRequest,
    state: State<'_, AppState>,
) -> CommandResult<SendMessageResultDto> {
    let authorized =
        authorize_active_workspace("chat_composer_send_message", &input.workspace_path, &state)?;
    state
        .chat_composer_store
        .send_message(&state.db, &authorized, &input)
        .map_err(|error| CommandError::from_anyhow("chat_composer_send_message", error))
}

#[tauri::command]
pub fn chat_composer_create_and_send_message(
    input: CreateAndSendMessageRequest,
    state: State<'_, AppState>,
) -> CommandResult<CreateAndSendMessageResultDto> {
    let authorized = authorize_active_workspace(
        "chat_composer_create_and_send_message",
        &input.workspace_path,
        &state,
    )?;
    state
        .chat_composer_store
        .create_and_send_message(&state.db, &authorized, &input)
        .map_err(|error| CommandError::from_anyhow("chat_composer_create_and_send_message", error))
}

#[tauri::command]
pub fn chat_composer_stage_clipboard_image(
    input: StageClipboardImageRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatComposerAttachmentDto> {
    let authorized = authorize_active_workspace(
        "chat_composer_stage_clipboard_image",
        &input.workspace_path,
        &state,
    )?;
    state
        .chat_composer_store
        .stage_clipboard_image(&state.db, &authorized, &input)
        .map_err(|error| CommandError::from_anyhow("chat_composer_stage_clipboard_image", error))
}
