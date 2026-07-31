use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::workspace_files::store::{
        CreateFileTreeNodeRequest, DeleteFileTreeNodeRequest, FileTreeMutationResult,
        FileTreeScopeRequest, FileTreeSnapshot, RenameFileTreeNodeRequest,
        SaveWorkspaceDocumentRequest, SaveWorkspaceDocumentResult, WorkspaceDocument,
        WorkspaceDocumentScopeRequest,
    },
    AppState,
};

/// Resolves the active workspace path the file tree is authorized to serve.
/// Every file-tree/document operation is bound to this single workspace; a
/// request naming any other workspace is rejected by the store instead of
/// being served from the active root.
fn active_workspace_path(state: &State<'_, AppState>) -> CommandResult<String> {
    let project = state
        .workspace_store
        .resolve_active_workspace(&state.db)
        .map_err(|error| CommandError::from_anyhow("file_tree", error))?;
    Ok(project.path)
}

#[tauri::command]
pub fn file_tree_load(
    input: FileTreeScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<FileTreeSnapshot> {
    let authorized = active_workspace_path(&state)?;
    state
        .workspace_file_store
        .load_tree(&state.db, &authorized, &input)
        .map_err(|error| CommandError::from_anyhow("file_tree_load", error))
}

#[tauri::command]
pub fn file_tree_refresh(
    input: FileTreeScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<FileTreeSnapshot> {
    let authorized = active_workspace_path(&state)?;
    state
        .workspace_file_store
        .load_tree(&state.db, &authorized, &input)
        .map_err(|error| CommandError::from_anyhow("file_tree_refresh", error))
}

#[tauri::command]
pub fn file_tree_create(
    input: CreateFileTreeNodeRequest,
    state: State<'_, AppState>,
) -> CommandResult<FileTreeMutationResult> {
    let authorized = active_workspace_path(&state)?;
    state
        .workspace_file_store
        .create_node(&state.db, &authorized, &input)
        .map_err(|error| CommandError::from_anyhow("file_tree_create", error))
}

#[tauri::command]
pub fn file_tree_rename(
    input: RenameFileTreeNodeRequest,
    state: State<'_, AppState>,
) -> CommandResult<FileTreeMutationResult> {
    let authorized = active_workspace_path(&state)?;
    state
        .workspace_file_store
        .rename_node(&state.db, &authorized, &input)
        .map_err(|error| CommandError::from_anyhow("file_tree_rename", error))
}

#[tauri::command]
pub fn file_tree_delete(
    input: DeleteFileTreeNodeRequest,
    state: State<'_, AppState>,
) -> CommandResult<FileTreeMutationResult> {
    let authorized = active_workspace_path(&state)?;
    state
        .workspace_file_store
        .delete_node(&state.db, &authorized, &input)
        .map_err(|error| CommandError::from_anyhow("file_tree_delete", error))
}

#[tauri::command]
pub fn workspace_document_load(
    input: WorkspaceDocumentScopeRequest,
    state: State<'_, AppState>,
) -> CommandResult<WorkspaceDocument> {
    let authorized = active_workspace_path(&state)?;
    state
        .workspace_file_store
        .load_document(&state.db, &authorized, &input)
        .map_err(|error| CommandError::from_anyhow("workspace_document_load", error))
}

#[tauri::command]
pub fn workspace_document_save(
    input: SaveWorkspaceDocumentRequest,
    state: State<'_, AppState>,
) -> CommandResult<SaveWorkspaceDocumentResult> {
    let authorized = active_workspace_path(&state)?;
    state
        .workspace_file_store
        .save_document(&state.db, &authorized, &input)
        .map_err(|error| CommandError::from_anyhow("workspace_document_save", error))
}
