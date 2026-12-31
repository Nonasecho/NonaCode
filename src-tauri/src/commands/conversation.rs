use tauri::State;

use super::error::{CommandError, CommandResult};
use super::workspace_scope::authorize_active_workspace;
use crate::{
    services::conversation::{
        git_binding::ConversationGitBindingDto,
        store::{ConversationDeleteResultDto, ConversationPageDto, ConversationSummaryDto},
    },
    AppState,
};

#[tauri::command]
pub async fn conversation_list(
    workspace_path: String,
    cursor: Option<String>,
    limit: Option<i64>,
    state: State<'_, AppState>,
) -> CommandResult<ConversationPageDto> {
    let workspace_path = authorize_active_workspace("conversation_list", &workspace_path, &state)?;
    // Paged reads over the chat-history database can be long; run them on the blocking
    // pool so they cannot stall the async runtime (#23). Both handles are Arc-backed
    // clones that point at the same connection.
    let db = state.db.clone();
    let store = state.conversation_store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db.with_chat_history_read(|conn| store.list(conn, &workspace_path, cursor.as_deref(), limit))
    })
    .await
    .map_err(|error| CommandError::from_anyhow("conversation_list", error.into()))?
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

#[tauri::command]
pub async fn conversation_git_binding_get(
    workspace_path: String,
    conversation_id: String,
    state: State<'_, AppState>,
) -> CommandResult<ConversationGitBindingDto> {
    let workspace_path =
        authorize_active_workspace("conversation_git_binding_get", &workspace_path, &state)?;
    let db = state.db.clone();
    let store = state.conversation_store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db.with_chat_history_read(|conn| {
            store.get_git_binding(conn, &workspace_path, &conversation_id)
        })
    })
    .await
    .map_err(|error| CommandError::from_anyhow("conversation_git_binding_get", error.into()))?
    .map_err(|error| CommandError::from_anyhow("conversation_git_binding_get", error))
}

#[tauri::command]
pub async fn conversation_worktree_provision(
    workspace_path: String,
    conversation_id: String,
    branch_name: Option<String>,
    state: State<'_, AppState>,
) -> CommandResult<ConversationGitBindingDto> {
    let workspace_path =
        authorize_active_workspace("conversation_worktree_provision", &workspace_path, &state)?;
    let db = state.db.clone();
    let store = state.conversation_store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db.with_chat_history_mut(|conn| {
            store.provision_worktree(
                conn,
                &workspace_path,
                &conversation_id,
                branch_name.as_deref(),
            )
        })
    })
    .await
    .map_err(|error| CommandError::from_anyhow("conversation_worktree_provision", error.into()))?
    .map_err(|error| CommandError::from_anyhow("conversation_worktree_provision", error))
}

#[tauri::command]
pub async fn conversation_worktree_release(
    workspace_path: String,
    conversation_id: String,
    force: Option<bool>,
    state: State<'_, AppState>,
) -> CommandResult<ConversationGitBindingDto> {
    let workspace_path =
        authorize_active_workspace("conversation_worktree_release", &workspace_path, &state)?;
    let db = state.db.clone();
    let store = state.conversation_store.clone();
    let force = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        db.with_chat_history_mut(|conn| {
            store.release_worktree(conn, &workspace_path, &conversation_id, force)
        })
    })
    .await
    .map_err(|error| CommandError::from_anyhow("conversation_worktree_release", error.into()))?
    .map_err(|error| CommandError::from_anyhow("conversation_worktree_release", error))
}

#[tauri::command]
pub async fn conversation_worktree_merge(
    workspace_path: String,
    conversation_id: String,
    state: State<'_, AppState>,
) -> CommandResult<ConversationGitBindingDto> {
    let workspace_path =
        authorize_active_workspace("conversation_worktree_merge", &workspace_path, &state)?;
    let db = state.db.clone();
    let store = state.conversation_store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db.with_chat_history_mut(|conn| {
            store.merge_worktree(conn, &workspace_path, &conversation_id)
        })
    })
    .await
    .map_err(|error| CommandError::from_anyhow("conversation_worktree_merge", error.into()))?
    .map_err(|error| CommandError::from_anyhow("conversation_worktree_merge", error))
}

#[tauri::command]
pub fn conversation_reset_cli_session(
    workspace_path: String,
    conversation_id: String,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    let workspace_path = authorize_active_workspace(
        "conversation_reset_cli_session",
        &workspace_path,
        &state,
    )?;
    state
        .db
        .with_chat_history_mut(|conn| {
            state
                .conversation_store
                .reset_cli_session(conn, &workspace_path, &conversation_id)
        })
        .map_err(|error| CommandError::from_anyhow("conversation_reset_cli_session", error))
}



