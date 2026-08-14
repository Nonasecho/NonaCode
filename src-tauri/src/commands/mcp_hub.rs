use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::mcp_hub::store::{
        McpHubBrowseInputDto, McpHubBrowseResultDto, McpHubCapabilitiesDto, McpHubInstallInputDto,
        McpHubInstallResultDto,
    },
    AppState,
};

#[tauri::command]
pub fn mcp_hub_get_capabilities(
    state: State<'_, AppState>,
) -> CommandResult<McpHubCapabilitiesDto> {
    Ok(state.mcp_hub_store.get_capabilities())
}

#[tauri::command]
pub fn mcp_hub_browse(
    input: McpHubBrowseInputDto,
    state: State<'_, AppState>,
) -> CommandResult<McpHubBrowseResultDto> {
    state
        .mcp_hub_store
        .browse(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mcp_hub_browse", error))
}

#[tauri::command]
pub fn mcp_hub_install(
    input: McpHubInstallInputDto,
    state: State<'_, AppState>,
) -> CommandResult<McpHubInstallResultDto> {
    state
        .mcp_hub_store
        .install(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mcp_hub_install", error))
}
