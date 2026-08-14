use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::mcp_server::store::{
        McpServerCapabilitiesDto, McpServerCreateInputDto, McpServerCreateResultDto,
        McpServerDeleteInputDto, McpServerDeleteResultDto, McpServerDiagnoseResultDto,
        McpServerDisableResultDto, McpServerEnableResultDto, McpServerRestartResultDto,
        McpServerSnapshotDto, McpServerTargetInputDto, McpServerTestResultDto,
        McpServerToolsResultDto, McpServerUpdateInputDto, McpServerUpdateResultDto,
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

#[tauri::command]
pub fn mcp_server_enable(
    input: McpServerTargetInputDto,
    state: State<'_, AppState>,
) -> CommandResult<McpServerEnableResultDto> {
    state
        .mcp_server_store
        .enable(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mcp_server_enable", error))
}

#[tauri::command]
pub fn mcp_server_disable(
    input: McpServerTargetInputDto,
    state: State<'_, AppState>,
) -> CommandResult<McpServerDisableResultDto> {
    state
        .mcp_server_store
        .disable(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mcp_server_disable", error))
}

#[tauri::command]
pub fn mcp_server_restart(
    input: McpServerTargetInputDto,
    state: State<'_, AppState>,
) -> CommandResult<McpServerRestartResultDto> {
    state
        .mcp_server_store
        .restart(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mcp_server_restart", error))
}

#[tauri::command]
pub fn mcp_server_test_connection(
    input: McpServerTargetInputDto,
    state: State<'_, AppState>,
) -> CommandResult<McpServerTestResultDto> {
    state
        .mcp_server_store
        .test_connection(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mcp_server_test_connection", error))
}

#[tauri::command]
pub fn mcp_server_diagnose(
    input: McpServerTargetInputDto,
    state: State<'_, AppState>,
) -> CommandResult<McpServerDiagnoseResultDto> {
    state
        .mcp_server_store
        .run_diagnostics(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mcp_server_diagnose", error))
}

#[tauri::command]
pub fn mcp_server_list_tools(
    input: McpServerTargetInputDto,
    state: State<'_, AppState>,
) -> CommandResult<McpServerToolsResultDto> {
    state
        .mcp_server_store
        .list_tools(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mcp_server_list_tools", error))
}
