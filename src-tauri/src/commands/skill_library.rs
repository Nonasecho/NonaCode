use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::skill_library::store::{
        SkillLibraryEnablementInput, SkillLibraryEnablementResult, SkillLibrarySnapshot,
    },
    AppState,
};

#[tauri::command]
pub fn skill_library_load(state: State<'_, AppState>) -> CommandResult<SkillLibrarySnapshot> {
    state
        .skill_library_store
        .load(&state.db)
        .map_err(|error| CommandError::from_anyhow("skill_library_load", error))
}

#[tauri::command]
pub fn skill_library_set_enablement(
    input: SkillLibraryEnablementInput,
    state: State<'_, AppState>,
) -> CommandResult<SkillLibraryEnablementResult> {
    state
        .skill_library_store
        .set_enablement(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("skill_library_set_enablement", error))
}
