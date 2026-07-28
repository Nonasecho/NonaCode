use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::skill_library::store::{
        SkillLibraryEnablementInput, SkillLibraryEnablementResult, SkillLibraryImportInput,
        SkillLibraryImportResult, SkillLibraryPreview, SkillLibraryPreviewInput,
        SkillLibrarySnapshot,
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

#[tauri::command]
pub fn skill_library_load_preview(
    input: SkillLibraryPreviewInput,
    state: State<'_, AppState>,
) -> CommandResult<SkillLibraryPreview> {
    state
        .skill_library_store
        .load_preview(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("skill_library_load_preview", error))
}

#[tauri::command]
pub fn skill_library_import_skill(
    input: SkillLibraryImportInput,
    state: State<'_, AppState>,
) -> CommandResult<SkillLibraryImportResult> {
    state
        .skill_library_store
        .import_skill(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("skill_library_import_skill", error))
}
