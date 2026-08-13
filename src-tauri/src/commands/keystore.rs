use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{services::keystore::Keystore, AppState};

/// Store an encrypted API key for a provider in the config DB.
#[tauri::command]
pub fn provider_set_credential(
    provider_id: String,
    api_key: String,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    Keystore::store_credential(&state.db, &provider_id, &api_key)
        .map_err(|error| CommandError::from_anyhow("provider_set_credential", error))
}

/// Remove a provider's stored API key from the config DB.
#[tauri::command]
pub fn provider_clear_credential(
    provider_id: String,
    state: State<'_, AppState>,
) -> CommandResult<()> {
    Keystore::clear_credential(&state.db, &provider_id)
        .map_err(|error| CommandError::from_anyhow("provider_clear_credential", error))
}
