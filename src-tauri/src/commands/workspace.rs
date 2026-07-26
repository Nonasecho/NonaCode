use std::sync::MutexGuard;

use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{services::workspace::store::WorkspaceCatalog, AppState};

#[tauri::command]
pub fn list_workspace_projects(state: State<'_, AppState>) -> CommandResult<WorkspaceCatalog> {
    let _guard = lock_workspace(&state, "list_workspace_projects")?;
    state
        .workspace_store
        .list_projects(&state.db, true)
        .map_err(|error| CommandError::from_anyhow("list_workspace_projects", error))
}

#[tauri::command]
pub fn add_workspace_project(
    path: String,
    state: State<'_, AppState>,
) -> CommandResult<WorkspaceCatalog> {
    let _guard = lock_workspace(&state, "add_workspace_project")?;
    state
        .workspace_store
        .add_project(&state.db, &path)
        .map_err(|error| CommandError::from_anyhow("add_workspace_project", error))
}

#[tauri::command]
pub fn set_active_workspace_project(
    path: String,
    state: State<'_, AppState>,
) -> CommandResult<WorkspaceCatalog> {
    let _guard = lock_workspace(&state, "set_active_workspace_project")?;
    state
        .workspace_store
        .set_active_project(&state.db, &path)
        .map_err(|error| CommandError::from_anyhow("set_active_workspace_project", error))
}

#[tauri::command]
pub fn remove_workspace_project(
    path: String,
    state: State<'_, AppState>,
) -> CommandResult<WorkspaceCatalog> {
    let _guard = lock_workspace(&state, "remove_workspace_project")?;
    state
        .workspace_store
        .remove_project(&state.db, &path)
        .map_err(|error| CommandError::from_anyhow("remove_workspace_project", error))
}

#[tauri::command]
pub fn refresh_workspace_projects(state: State<'_, AppState>) -> CommandResult<WorkspaceCatalog> {
    let _guard = lock_workspace(&state, "refresh_workspace_projects")?;
    state
        .workspace_store
        .list_projects(&state.db, true)
        .map_err(|error| CommandError::from_anyhow("refresh_workspace_projects", error))
}

fn lock_workspace<'a>(
    state: &'a State<'_, AppState>,
    operation: &'static str,
) -> CommandResult<MutexGuard<'a, ()>> {
    state
        .workspace_guard
        .lock()
        .map_err(|_| CommandError::conflict(operation, "workspace_lock"))
}
