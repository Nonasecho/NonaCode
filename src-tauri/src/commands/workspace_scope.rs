use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{services::workspace::path::workspace_path_key, AppState};

/// Resolves the only workspace an IPC command may serve and verifies that the
/// client request names that same normalized path. Callers pass the returned
/// trusted path to stores instead of forwarding the client-provided spelling.
pub(super) fn authorize_active_workspace(
    operation: &'static str,
    requested_workspace_path: &str,
    state: &State<'_, AppState>,
) -> CommandResult<String> {
    let active = state
        .workspace_store
        .read_active_workspace(&state.db)
        .map_err(|error| CommandError::from_anyhow(operation, error))?;
    let active_key = workspace_path_key(&active.path)
        .map_err(|error| CommandError::from_anyhow(operation, error))?;
    let requested_key = workspace_path_key(requested_workspace_path)
        .map_err(|_| CommandError::validation(operation, "workspacePath"))?;
    if requested_key != active_key {
        return Err(CommandError::validation(operation, "workspacePath"));
    }
    Ok(active.path)
}
