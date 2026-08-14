use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::mcp_server::store::{
        McpServerCapabilitiesDto, McpServerCreateInputDto, McpServerCreateResultDto,
        McpServerDeleteInputDto, McpServerDeleteResultDto, McpServerSnapshotDto,
        McpServerUpdateInputDto, McpServerUpdateResultDto,
    },
    AppState,
};

#[tauri::command]
pub fn mcp_server_get_capabilities(
    state: State<'_, AppState>,
) -> CommandResult<McpServerCapabilitiesDto> {
    Ok(state.mcp_server_store.get_capabilities())
}

#[tauri::command]
pub fn mcp_server_load(state: State<'_, AppState>) -> CommandResult<McpServerSnapshotDto> {
    state
        .mcp_server_store
        .load(&state.db)
        .map_err(|error| CommandError::from_anyhow("mcp_server_load", error))
}

#[tauri::command]
pub fn mcp_server_create(
    input: McpServerCreateInputDto,
    state: State<'_, AppState>,
) -> CommandResult<McpServerCreateResultDto> {
    state
        .mcp_server_store
        .create(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mcp_server_create", error))
}

#[tauri::command]
pub fn mcp_server_update(
    input: McpServerUpdateInputDto,
    state: State<'_, AppState>,
) -> CommandResult<McpServerUpdateResultDto> {
    state
        .mcp_server_store
        .update(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mcp_server_update", error))
}

#[tauri::command]
pub fn mcp_server_delete(
    input: McpServerDeleteInputDto,
    state: State<'_, AppState>,
) -> CommandResult<McpServerDeleteResultDto> {
    state
        .mcp_server_store
        .delete(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mcp_server_delete", error))
}
