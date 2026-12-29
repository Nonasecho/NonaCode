use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    model_protocol_catalog::ModelProtocolSuggestion,
    services::provider_model_settings::store::{
        ApplyProviderModelImportInput, ApplyProviderModelImportResult, ProviderModelDiscoveryInput,
        ProviderModelDiscoveryResult, ProviderModelImportInput, ProviderModelImportPreview,
        ProviderModelMutationInput, ProviderModelSettingsSnapshot,
    },
    AppState,
};

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelProtocolSuggestionInput {
    pub provider_id: String,
    pub model_id: String,
}

#[tauri::command]
pub fn provider_model_settings_suggest_model_protocol(
    input: ModelProtocolSuggestionInput,
    state: State<'_, AppState>,
) -> CommandResult<Option<ModelProtocolSuggestion>> {
    state
        .provider_model_settings_store
        .suggest_model_protocol_for(&input.provider_id, &input.model_id)
        .map_err(|error| {
            CommandError::from_anyhow("provider_model_settings_suggest_model_protocol", error)
        })
}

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
) -> CommandResult<ApplyProviderModelImportResult> {
    state
        .provider_model_settings_store
        .apply_import(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("provider_model_settings_apply_import", error))
}

#[tauri::command]
pub async fn provider_model_settings_detect_cli_agents(
    state: State<'_, AppState>,
) -> CommandResult<Vec<crate::services::cli_harness::CliAgentDetectionDto>> {
    use crate::{
        model_protocol_catalog::ModelProtocol,
        services::cli_harness::{custom_executable_from_base_url, detect_cli_agents},
    };

    let (claude_override, codex_override) = state
        .provider_model_settings_store
        .load_settings(&state.db)
        .ok()
        .map(|snapshot| {
            let mut claude_bin = None;
            let mut codex_bin = None;
            for provider in &snapshot.providers {
                if provider
                    .models
                    .iter()
                    .any(|m| m.protocol == ModelProtocol::ClaudeCodeCli)
                {
                    claude_bin = custom_executable_from_base_url(&provider.base_url);
                }
                if provider
                    .models
                    .iter()
                    .any(|m| m.protocol == ModelProtocol::CodexCli)
                {
                    codex_bin = custom_executable_from_base_url(&provider.base_url);
                }
            }
            (claude_bin, codex_bin)
        })
        .unwrap_or((None, None));

    Ok(detect_cli_agents(claude_override.as_deref(), codex_override.as_deref()).await)
}

#[tauri::command]
pub async fn provider_model_settings_probe_remote_daemon(
    endpoint_url: String,
    token: String,
    state: State<'_, AppState>,
) -> CommandResult<crate::services::cli_harness::remote_daemon::RemoteDaemonHealthDto> {
    use crate::services::{
        cli_harness::remote_daemon::probe_remote_daemon,
        keystore::Keystore,
    };

    // Allow probing with either an unsaved token typed in the UI or the saved keystore token.
    let effective_token = if !token.trim().is_empty() {
        token
    } else {
        Keystore::load_credential(&state.db, "claude-cli")
            .ok()
            .flatten()
            .or_else(|| Keystore::load_credential(&state.db, "codex-cli").ok().flatten())
            .unwrap_or_default()
    };

    probe_remote_daemon(&endpoint_url, &effective_token)
        .await
        .map_err(|error| CommandError::from_anyhow("provider_model_settings_probe_remote_daemon", error))
}

