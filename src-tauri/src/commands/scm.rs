use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::scm::{
        DiscardGitChangeRequest, GitDiffRequest, GitFileDiffDto, GitHistoryRequest,
        GitHistorySnapshotDto, GitRemoteOpRequest, GitRemoteOpResultDto, GitReviewScopeRequest,
        GitReviewStateDto, ScmScopeRequest, ScmWorkspaceSnapshotDto, SetGitChangeViewedRequest,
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
    // Read the workspace generation synchronously (lightweight config DB query)
    // before offloading the blocking gix work, so the store stays stateless and
    // does not need an `AppDatabase` reference inside `spawn_blocking`.
    let generation = crate::services::scm::store::read_workspace_generation(&state.db, &authorized)
        .map_err(|error| CommandError::from_anyhow("scm_load", error))?;
    let store = state.scm_store;
    tauri::async_runtime::spawn_blocking(move || store.load(generation, &authorized, &input))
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

/// `git pull` the active workspace (fetch + merge). May update the worktree;
/// callers gate this behind a confirmation dialog.
#[tauri::command]
pub async fn scm_remote_pull(
    input: GitRemoteOpRequest,
    state: State<'_, AppState>,
) -> CommandResult<GitRemoteOpResultDto> {
    run_remote_op("scm_remote_pull", "pull", input, state).await
}

/// `git push` the active workspace. May update the remote; callers gate this
/// behind a confirmation dialog.
#[tauri::command]
pub async fn scm_remote_push(
    input: GitRemoteOpRequest,
    state: State<'_, AppState>,
) -> CommandResult<GitRemoteOpResultDto> {
    run_remote_op("scm_remote_push", "push", input, state).await
}

/// Shared wrapper resolving the authorized workspace and offloading a single
/// remote op to the store's blocking thread pool.
async fn run_remote_op(
    operation: &'static str,
    kind: &'static str,
    input: GitRemoteOpRequest,
    state: State<'_, AppState>,
) -> CommandResult<GitRemoteOpResultDto> {
    let authorized = active_workspace_path(&state)?;
    let store = state.scm_store;
    tauri::async_runtime::spawn_blocking(move || match kind {
        "pull" => store.pull_remote(&authorized, &input),
        _ => store.push_remote(&authorized, &input),
    })
    .await
    .map_err(|error| CommandError::from_anyhow(operation, error.into()))?
    .map_err(|error| CommandError::from_anyhow(operation, error))
}

/// Read the workspace generation (config DB query reused by GitReview commands).
fn workspace_generation(state: &State<'_, AppState>, authorized: &str) -> CommandResult<i64> {
    crate::services::scm::store::read_workspace_generation(&state.db, authorized)
        .map_err(|error| CommandError::from_anyhow("git_review", error))
}

/// Project the per-file diff for a single change. See
/// `services::scm::GitReviewStore::diff`.
#[tauri::command]
pub async fn git_review_diff(
    input: GitDiffRequest,
    state: State<'_, AppState>,
) -> CommandResult<GitFileDiffDto> {
    let authorized = active_workspace_path(&state)?;
    let generation = workspace_generation(&state, &authorized)?;
    let store = state.git_review_store.clone();
    tauri::async_runtime::spawn_blocking(move || store.diff(generation, &authorized, &input))
        .await
        .map_err(|error| CommandError::from_anyhow("git_review_diff", error.into()))?
        .map_err(|error| CommandError::from_anyhow("git_review_diff", error))
}

/// Project the review state for a target. See
/// `services::scm::GitReviewStore::review`.
#[tauri::command]
pub async fn git_review_review(
    input: GitReviewScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<GitReviewStateDto> {
    let authorized = active_workspace_path(&state)?;
    let generation = workspace_generation(&state, &authorized)?;
    let store = state.git_review_store.clone();
    tauri::async_runtime::spawn_blocking(move || store.review(generation, &authorized, &input))
        .await
        .map_err(|error| CommandError::from_anyhow("git_review_review", error.into()))?
        .map_err(|error| CommandError::from_anyhow("git_review_review", error))
}

/// Mark a change as viewed/unviewed. See
/// `services::scm::GitReviewStore::set_viewed`.
#[tauri::command]
pub async fn git_review_set_viewed(
    input: SetGitChangeViewedRequest,
    state: State<'_, AppState>,
) -> CommandResult<GitReviewStateDto> {
    let authorized = active_workspace_path(&state)?;
    let generation = workspace_generation(&state, &authorized)?;
    let store = state.git_review_store.clone();
    tauri::async_runtime::spawn_blocking(move || store.set_viewed(generation, &authorized, &input))
        .await
        .map_err(|error| CommandError::from_anyhow("git_review_set_viewed", error.into()))?
        .map_err(|error| CommandError::from_anyhow("git_review_set_viewed", error))
}

/// Discard one working-tree change (restore modified/deleted, remove
/// untracked). See `services::scm::ScmStore::discard_change`.
#[tauri::command]
pub async fn git_review_discard_change(
    input: DiscardGitChangeRequest,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    let authorized = active_workspace_path(&state)?;
    let generation = workspace_generation(&state, &authorized)?;
    let store = state.scm_store;
    let workspace_path = authorized.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.discard_change(generation, &authorized, &input)
    })
    .await
    .map_err(|error| CommandError::from_anyhow("git_review_discard_change", error.into()))?
    .map_err(|error| CommandError::from_anyhow("git_review_discard_change", error))?;
    crate::services::scm::store::bump_workspace_generation(&state.db, &workspace_path)
        .map_err(|error| CommandError::from_anyhow("git_review_discard_change", error))?;
    Ok(())
}
