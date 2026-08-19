use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::provider_model_settings::store::{
        ApplyProviderModelImportInput, ProviderModelDiscoveryInput, ProviderModelDiscoveryResult,
        ProviderModelImportInput, ProviderModelImportPreview, ProviderModelMutationInput,
        ProviderModelSettingsSnapshot,
    },
    AppState,
};

#[tauri::command]
pub fn provider_model_settings_load(
    state: State<'_, AppState>,
) -> CommandResult<ProviderModelSettingsSnapshot> {
    state
        .provider_model_settings_store
        .load_settings(&state.db)
        .map_err(|error| CommandError::from_anyhow("provider_model_settings_load", error))
}

#[tauri::command]
pub fn provider_model_settings_mutate(
    input: ProviderModelMutationInput,
    state: State<'_, AppState>,
) -> CommandResult<ProviderModelSettingsSnapshot> {
    state
        .provider_model_settings_store
        .mutate_settings(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("provider_model_settings_mutate", error))
}

#[tauri::command]
pub async fn provider_model_settings_discover_models(
    input: ProviderModelDiscoveryInput,
    state: State<'_, AppState>,
) -> CommandResult<ProviderModelDiscoveryResult> {
    state
        .provider_model_settings_store
        .discover_models(&state.db, input)
        .await
        .map_err(|error| {
            CommandError::from_anyhow("provider_model_settings_discover_models", error)
        })
}

#[tauri::command]
pub fn provider_model_settings_preview_import(
    input: ProviderModelImportInput,
    state: State<'_, AppState>,
) -> CommandResult<ProviderModelImportPreview> {
    state
        .provider_model_settings_store
        .preview_import(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("provider_model_settings_preview_import", error))
}

#[tauri::command]
pub fn provider_model_settings_apply_import(
    input: ApplyProviderModelImportInput,
    state: State<'_, AppState>,
) -> CommandResult<ProviderModelSettingsSnapshot> {
    state
        .provider_model_settings_store
        .apply_import(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("provider_model_settings_apply_import", error))
}
