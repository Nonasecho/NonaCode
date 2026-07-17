use std::sync::MutexGuard;

use tauri::State;

use crate::{services::workspace::store::WorkspaceCatalog, AppState};

#[tauri::command]
pub fn list_workspace_projects(state: State<'_, AppState>) -> Result<WorkspaceCatalog, String> {
    let _guard = lock_workspace(&state)?;
    state
        .workspace_store
        .list_projects(&state.db, true)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn add_workspace_project(
    path: String,
    state: State<'_, AppState>,
) -> Result<WorkspaceCatalog, String> {
    let _guard = lock_workspace(&state)?;
    state
        .workspace_store
        .add_project(&state.db, &path)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn set_active_workspace_project(
    path: String,
    state: State<'_, AppState>,
) -> Result<WorkspaceCatalog, String> {
    let _guard = lock_workspace(&state)?;
    state
        .workspace_store
        .set_active_project(&state.db, &path)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn remove_workspace_project(
    path: String,
    state: State<'_, AppState>,
) -> Result<WorkspaceCatalog, String> {
    let _guard = lock_workspace(&state)?;
    state
        .workspace_store
        .remove_project(&state.db, &path)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn refresh_workspace_projects(state: State<'_, AppState>) -> Result<WorkspaceCatalog, String> {
    let _guard = lock_workspace(&state)?;
    state
        .workspace_store
        .list_projects(&state.db, true)
        .map_err(|err| err.to_string())
}

fn lock_workspace<'a>(state: &'a State<'_, AppState>) -> Result<MutexGuard<'a, ()>, String> {
    state
        .workspace_guard
        .lock()
        .map_err(|err| format!("workspace operation lock poisoned: {err}"))
}
