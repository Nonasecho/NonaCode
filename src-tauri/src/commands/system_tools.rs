use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::system_tools::store::{
        HookSettingsMutationInputDto, HookSnapshotDto, SystemToolSettingsMutationInputDto,
        SystemToolSettingsSnapshotDto,
    },
    AppState,
};

#[tauri::command]
pub fn system_tool_settings_load(
    state: State<'_, AppState>,
) -> CommandResult<SystemToolSettingsSnapshotDto> {
    state
        .system_tools_store
        .load_system_tools(&state.db)
        .map_err(|error| CommandError::from_anyhow("system_tool_settings_load", error))
}

#[tauri::command]
pub fn system_tool_settings_set_permission(
    input: SystemToolSettingsMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<SystemToolSettingsSnapshotDto> {
    state
        .system_tools_store
        .set_permission(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("system_tool_settings_set_permission", error))
}

#[tauri::command]
pub fn system_tool_settings_reset(
    input: SystemToolSettingsMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<SystemToolSettingsSnapshotDto> {
    state
        .system_tools_store
        .reset_system_tools(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("system_tool_settings_reset", error))
}

#[tauri::command]
pub fn hook_settings_load(state: State<'_, AppState>) -> CommandResult<HookSnapshotDto> {
    state
        .system_tools_store
        .load_hooks(&state.db)
        .map_err(|error| CommandError::from_anyhow("hook_settings_load", error))
}

#[tauri::command]
pub fn hook_settings_set_enabled(
    input: HookSettingsMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<HookSnapshotDto> {
    state
        .system_tools_store
        .set_hook_enabled(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("hook_settings_set_enabled", error))
}

#[tauri::command]
pub fn hook_settings_reset(
    input: HookSettingsMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<HookSnapshotDto> {
    state
        .system_tools_store
        .reset_hooks(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("hook_settings_reset", error))
}
