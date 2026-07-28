use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::agent_settings::store::{
        AgentSettingsMutationInput, AgentSettingsSnapshot, DelegationReceipt,
        DelegationRequestInput,
    },
    AppState,
};

#[tauri::command]
pub fn agent_catalog_load(state: State<'_, AppState>) -> CommandResult<AgentSettingsSnapshot> {
    state
        .agent_settings_store
        .load_catalog(&state.db)
        .map_err(|error| CommandError::from_anyhow("agent_catalog_load", error))
}

#[tauri::command]
pub fn agent_catalog_mutate(
    input: AgentSettingsMutationInput,
    state: State<'_, AppState>,
) -> CommandResult<AgentSettingsSnapshot> {
    state
        .agent_settings_store
        .mutate_catalog(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("agent_catalog_mutate", error))
}

#[tauri::command]
pub fn delegation_test(
    input: DelegationRequestInput,
    state: State<'_, AppState>,
) -> CommandResult<DelegationReceipt> {
    state
        .agent_settings_store
        .test_delegation(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("delegation_test", error))
}
