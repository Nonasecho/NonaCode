use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::app_settings::store::{AppSettingsMutationInputDto, AppSettingsSnapshotDto},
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
