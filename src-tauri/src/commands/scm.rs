use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::scm::{
        GitHistoryRequest, GitHistorySnapshotDto, ScmScopeRequest, ScmWorkspaceSnapshotDto,
    },
    AppState,
};

/// Resolves the active workspace path SCM commands are authorized to serve.
/// Every SCM operation is bound to this single workspace; a request naming any
/// other workspace is rejected by the store.
fn active_workspace_path(state: &State<'_, AppState>) -> CommandResult<String> {
    let project = state
        .workspace_store
        .resolve_active_workspace(&state.db)
        .map_err(|error| CommandError::from_anyhow("scm", error))?;
    Ok(project.path)
}

/// Project the working-tree snapshot (branches + changes + counts) for the
/// active workspace. See `services::scm::ScmStore::load`.
#[tauri::command]
pub async fn scm_load(
    input: ScmScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<ScmWorkspaceSnapshotDto> {
    let authorized = active_workspace_path(&state)?;
    let store = state.scm_store;
    tauri::async_runtime::spawn_blocking(move || store.load(&authorized, &input))
        .await
        .map_err(|error| CommandError::from_anyhow("scm_load", error.into()))?
        .map_err(|error| CommandError::from_anyhow("scm_load", error))
}

/// List the commit history of a branch, newest first. See
/// `services::scm::ScmStore::history`.
#[tauri::command]
pub async fn scm_history(
    input: GitHistoryRequest,
    state: State<'_, AppState>,
) -> CommandResult<GitHistorySnapshotDto> {
    let authorized = active_workspace_path(&state)?;
    let store = state.scm_store;
    tauri::async_runtime::spawn_blocking(move || store.history(&authorized, &input))
        .await
        .map_err(|error| CommandError::from_anyhow("scm_history", error.into()))?
        .map_err(|error| CommandError::from_anyhow("scm_history", error))
}
