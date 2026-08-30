//! Tauri commands for the Chat Streaming slice (Task 5.3.1).
//!
//! Six async commands drive real LLM streaming:
//! - `chat_streaming_start` / `chat_streaming_retry` spawn a supervised provider
//!   stream and push `StreamEventDto` updates over a Tauri Channel.
//! - `chat_streaming_stop` requests cooperative cancellation.
//! - `chat_tool_approval_get_scope_state` / `chat_tool_approval_follow` /
//!   `chat_tool_approval_decide` cover the tool-approval surface (stubbed to an
//!   idle state in this first version; see the store TODO).
//!
//! The Tauri `Channel::send` is synchronous and non-blocking, so the supervised
//! task can emit events without an async runtime context.

use tauri::{ipc::Channel, State};

use super::error::{CommandError, CommandResult};
use super::workspace_scope::authorize_active_workspace;
use crate::{
    services::chat_streaming::{
        ChatResponseActionRequest, ChatStreamingResultDto, ChatToolDecisionResultDto,
        ChatToolFollowRequest, ChatToolScopeRequest, ChatToolScopeStateDto,
        StartChatResponseRequest, StreamEventDto,
    },
    AppState,
};

/// Start a new assistant response. Events stream over `on_event`; the command
/// resolves once the run reaches a terminal state (completed / stopped /
/// failed) with the finalized message.
#[tauri::command]
pub async fn chat_streaming_start(
    input: StartChatResponseRequest,
    on_event: Channel<StreamEventDto>,
    state: State<'_, AppState>,
) -> CommandResult<ChatStreamingResultDto> {
    let authorized_workspace =
        authorize_active_workspace("chat_streaming_start", &input.workspace_path, &state)?;
    state
        .chat_streaming_store
        .inner()
        .start_response(&state.db, &authorized_workspace, input, on_event)
        .await
        .map_err(|error| CommandError::from_anyhow("chat_streaming_start", error))
}

/// Request cooperative cancellation of an active assistant response.
#[tauri::command]
pub async fn chat_streaming_stop(
    input: ChatResponseActionRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatStreamingResultDto> {
    let authorized_workspace =
        authorize_active_workspace("chat_streaming_stop", &input.workspace_path, &state)?;
    state
        .chat_streaming_store
        .inner()
        .stop_response(
            &state.db,
            &authorized_workspace,
            &input.workspace_path,
            &input.conversation_id,
            &input.assistant_message_id,
        )
        .await
        .map_err(|error| CommandError::from_anyhow("chat_streaming_stop", error))
}

/// Retry a stopped or failed assistant response. Events stream over `on_event`.
#[tauri::command]
pub async fn chat_streaming_retry(
    input: ChatResponseActionRequest,
    on_event: Channel<StreamEventDto>,
    state: State<'_, AppState>,
) -> CommandResult<ChatStreamingResultDto> {
    let authorized_workspace =
        authorize_active_workspace("chat_streaming_retry", &input.workspace_path, &state)?;
    state
        .chat_streaming_store
        .inner()
        .retry_response(
            &state.db,
            &authorized_workspace,
            &input.workspace_path,
            &input.conversation_id,
            &input.assistant_message_id,
            on_event,
        )
        .await
        .map_err(|error| CommandError::from_anyhow("chat_streaming_retry", error))
}

/// Return the current assistant message for a scope (or null when idle).
#[tauri::command]
pub async fn chat_tool_approval_get_scope_state(
    input: ChatToolScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatToolScopeStateDto> {
    let authorized_workspace = authorize_active_workspace(
        "chat_tool_approval_get_scope_state",
        &input.workspace_path,
        &state,
    )?;
    state
        .chat_streaming_store
        .inner()
        .get_scope_state(
            &state.db,
            &authorized_workspace,
            &input.workspace_path,
            &input.conversation_id,
        )
        .map_err(|error| CommandError::from_anyhow("chat_tool_approval_get_scope_state", error))
}

/// Follow an active assistant response. In this first version the provider
/// stream emits only text deltas (no tool calls), so this resolves immediately
/// to the current scope state rather than awaiting a tool gate.
///
/// TODO(5.3.x): stream follower events over `on_event` once the tool-approval
/// loop is wired through the provider adapters.
#[tauri::command]
pub async fn chat_tool_approval_follow(
    input: ChatToolFollowRequest,
    on_event: Channel<StreamEventDto>,
    state: State<'_, AppState>,
) -> CommandResult<ChatToolScopeStateDto> {
    let authorized_workspace =
        authorize_active_workspace("chat_tool_approval_follow", &input.workspace_path, &state)?;
    // The channel is accepted for forward compatibility; today there is no
    // follower registration because no tool gate ever blocks the stream.
    let _ = on_event;
    state
        .chat_streaming_store
        .inner()
        .get_scope_state(
            &state.db,
            &authorized_workspace,
            &input.workspace_path,
            &input.conversation_id,
        )
        .map_err(|error| CommandError::from_anyhow("chat_tool_approval_follow", error))
}

/// Resolve a pending tool approval (1.3). The decision is written to the gate
/// the stream registered; the stream then resumes (executes or skips the
/// call) and finalizes the turn.
#[tauri::command]
pub async fn chat_tool_approval_decide(
    input: crate::services::chat_streaming::ChatToolDecisionRequest,
    state: State<'_, AppState>,
) -> CommandResult<ChatToolDecisionResultDto> {
    let authorized_workspace =
        authorize_active_workspace("chat_tool_approval_decide", &input.workspace_path, &state)?;
    // The decision is synchronous: it resolves the gate and reports the
    // current assistant message. The stream does the heavy lifting.
    state
        .chat_streaming_store
        .inner()
        .decide_tool_call(&state.db, &authorized_workspace, &input)
        .map_err(|error| CommandError::from_anyhow("chat_tool_approval_decide", error))
}
