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
fn active_workspace_and_inspect_root(
    state: &State<'_, AppState>,
) -> CommandResult<(String, Option<String>)> {
    let project = state
        .workspace_store
        .resolve_active_workspace(&state.db)
        .map_err(|error| CommandError::from_anyhow("scm", error))?;
    let inspect_root =
        crate::services::conversation::git_binding::resolve_active_workspace_inspect_root(
            &state.db,
            &project.path,
        );
    Ok((project.path, inspect_root))
}

/// Project the working-tree snapshot (branches + changes + counts) for the
/// active workspace (or its active conversation's isolated worktree).
#[tauri::command]
pub async fn scm_load(
    input: ScmScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<ScmWorkspaceSnapshotDto> {
    let (authorized, inspect_root) = active_workspace_and_inspect_root(&state)?;
    let generation = crate::services::scm::store::read_workspace_generation(&state.db, &authorized)
        .map_err(|error| CommandError::from_anyhow("scm_load", error))?;
    let store = state.scm_store;
    tauri::async_runtime::spawn_blocking(move || {
        store.load_with_inspect_root(generation, &authorized, inspect_root.as_deref(), &input)
    })
    .await
    .map_err(|error| CommandError::from_anyhow("scm_load", error.into()))?
    .map_err(|error| CommandError::from_anyhow("scm_load", error))
}

/// List the commit history of a branch, newest first.
#[tauri::command]
pub async fn scm_history(
    input: GitHistoryRequest,
    state: State<'_, AppState>,
) -> CommandResult<GitHistorySnapshotDto> {
    let (authorized, inspect_root) = active_workspace_and_inspect_root(&state)?;
    let store = state.scm_store;
    tauri::async_runtime::spawn_blocking(move || {
        store.history_with_inspect_root(&authorized, inspect_root.as_deref(), &input)
    })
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
    let (authorized, inspect_root) = active_workspace_and_inspect_root(&state)?;
    let store = state.scm_store;
    tauri::async_runtime::spawn_blocking(move || match kind {
        "pull" => store.pull_remote_with_inspect_root(&authorized, inspect_root.as_deref(), &input),
        _ => store.push_remote_with_inspect_root(&authorized, inspect_root.as_deref(), &input),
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

/// Project the per-file diff for a single change.
#[tauri::command]
pub async fn git_review_diff(
    input: GitDiffRequest,
    state: State<'_, AppState>,
) -> CommandResult<GitFileDiffDto> {
    let (authorized, inspect_root) = active_workspace_and_inspect_root(&state)?;
    let generation = workspace_generation(&state, &authorized)?;
    let store = state.git_review_store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.diff_with_inspect_root(generation, &authorized, inspect_root.as_deref(), &input)
    })
    .await
    .map_err(|error| CommandError::from_anyhow("git_review_diff", error.into()))?
    .map_err(|error| CommandError::from_anyhow("git_review_diff", error))
}

/// Project the review state for a target.
#[tauri::command]
pub async fn git_review_review(
    input: GitReviewScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<GitReviewStateDto> {
    let (authorized, inspect_root) = active_workspace_and_inspect_root(&state)?;
    let generation = workspace_generation(&state, &authorized)?;
    let store = state.git_review_store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.review_with_inspect_root(generation, &authorized, inspect_root.as_deref(), &input)
    })
    .await
    .map_err(|error| CommandError::from_anyhow("git_review_review", error.into()))?
    .map_err(|error| CommandError::from_anyhow("git_review_review", error))
}

/// Mark a change as viewed/unviewed.
#[tauri::command]
pub async fn git_review_set_viewed(
    input: SetGitChangeViewedRequest,
    state: State<'_, AppState>,
) -> CommandResult<GitReviewStateDto> {
    let (authorized, inspect_root) = active_workspace_and_inspect_root(&state)?;
    let generation = workspace_generation(&state, &authorized)?;
    let store = state.git_review_store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.set_viewed_with_inspect_root(generation, &authorized, inspect_root.as_deref(), &input)
    })
    .await
    .map_err(|error| CommandError::from_anyhow("git_review_set_viewed", error.into()))?
    .map_err(|error| CommandError::from_anyhow("git_review_set_viewed", error))
}

/// Discard one working-tree change (restore modified/deleted, remove
/// untracked).
#[tauri::command]
pub async fn git_review_discard_change(
    input: DiscardGitChangeRequest,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    let (authorized, inspect_root) = active_workspace_and_inspect_root(&state)?;
    let generation = workspace_generation(&state, &authorized)?;
    let store = state.scm_store;
    let workspace_path = authorized.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.discard_change_with_inspect_root(
            generation,
            &authorized,
            inspect_root.as_deref(),
            &input,
        )
    })
    .await
    .map_err(|error| CommandError::from_anyhow("git_review_discard_change", error.into()))?
    .map_err(|error| CommandError::from_anyhow("git_review_discard_change", error))?;
    crate::services::scm::store::bump_workspace_generation(&state.db, &workspace_path)
        .map_err(|error| CommandError::from_anyhow("git_review_discard_change", error))?;
    Ok(())
}
