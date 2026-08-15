use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::tunnel::store::{
        TunnelCapabilitiesDto, TunnelLoadInputDto, TunnelMutationInputDto,
        TunnelWorkspaceSnapshotDto,
    },
    AppState,
};

#[tauri::command]
pub fn tunnel_get_capabilities(state: State<'_, AppState>) -> CommandResult<TunnelCapabilitiesDto> {
    Ok(state.tunnel_store.get_capabilities())
}

#[tauri::command]
pub fn tunnel_load(
    input: TunnelLoadInputDto,
    state: State<'_, AppState>,
) -> CommandResult<TunnelWorkspaceSnapshotDto> {
    state
        .tunnel_store
        .load(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("tunnel_load", error))
}

#[tauri::command]
pub fn tunnel_create(
    input: TunnelMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<TunnelWorkspaceSnapshotDto> {
    state
        .tunnel_store
        .create(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("tunnel_create", error))
}

#[tauri::command]
pub fn tunnel_stop(
    input: TunnelMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<TunnelWorkspaceSnapshotDto> {
    state
        .tunnel_store
        .stop(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("tunnel_stop", error))
}
