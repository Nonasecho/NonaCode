use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::app_settings::store::{
        AppSettingsMutationInputDto, AppSettingsSnapshotDto, AppUpdateCommandInputDto,
        AppUpdateSnapshotDto,
    },
    AppState,
};

#[tauri::command]
pub fn app_settings_load(state: State<'_, AppState>) -> CommandResult<AppSettingsSnapshotDto> {
    state
        .app_settings_store
        .load_settings(&state.db)
        .map_err(|error| CommandError::from_anyhow("app_settings_load", error))
}

#[tauri::command]
pub fn mutate_settings(
    input: AppSettingsMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<AppSettingsSnapshotDto> {
    state
        .app_settings_store
        .mutate_settings(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("mutate_settings", error))
}

#[tauri::command]
pub fn app_update_load(state: State<'_, AppState>) -> CommandResult<AppUpdateSnapshotDto> {
    state
        .app_settings_store
        .load_update(&state.db)
        .map_err(|error| CommandError::from_anyhow("app_update_load", error))
}

#[tauri::command]
pub fn check_for_updates(
    input: AppUpdateCommandInputDto,
    state: State<'_, AppState>,
) -> CommandResult<AppUpdateSnapshotDto> {
    state
        .app_settings_store
        .check_for_updates(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("check_for_updates", error))
}

#[tauri::command]
pub fn download_update(
    input: AppUpdateCommandInputDto,
    state: State<'_, AppState>,
) -> CommandResult<AppUpdateSnapshotDto> {
    state
        .app_settings_store
        .download_update(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("download_update", error))
}
