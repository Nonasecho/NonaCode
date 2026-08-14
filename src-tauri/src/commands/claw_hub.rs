use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::claw_hub::store::{
        ClawHubBrowseInputDto, ClawHubBrowseResultDto, ClawHubCapabilitiesDto, ClawHubDetailDto,
        ClawHubDetailInputDto, ClawHubMutationInputDto, ClawHubMutationResultDto,
    },
    AppState,
};

#[tauri::command]
pub fn claw_hub_get_capabilities(
    state: State<'_, AppState>,
) -> CommandResult<ClawHubCapabilitiesDto> {
    Ok(state.claw_hub_store.get_capabilities())
}

#[tauri::command]
pub fn claw_hub_browse(
    input: ClawHubBrowseInputDto,
    state: State<'_, AppState>,
) -> CommandResult<ClawHubBrowseResultDto> {
    state
        .claw_hub_store
        .browse(&state.db, &state.skill_library_store, input)
        .map_err(|error| CommandError::from_anyhow("claw_hub_browse", error))
}

#[tauri::command]
pub fn claw_hub_load_detail(
    input: ClawHubDetailInputDto,
    state: State<'_, AppState>,
) -> CommandResult<ClawHubDetailDto> {
    state
        .claw_hub_store
        .load_detail(&state.db, &state.skill_library_store, input)
        .map_err(|error| CommandError::from_anyhow("claw_hub_load_detail", error))
}

#[tauri::command]
pub fn claw_hub_mutate(
    input: ClawHubMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<ClawHubMutationResultDto> {
    state
        .claw_hub_store
        .mutate(&state.db, &state.skill_library_store, input)
        .map_err(|error| CommandError::from_anyhow("claw_hub_mutate", error))
}
