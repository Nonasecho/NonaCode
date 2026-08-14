use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::stage_workflow::{
        store::{load_workflow, mutate_workflow, restore_defaults},
        LoadStageWorkflowRequest, RestoreStageWorkflowDefaultsRequest, StageWorkflowMutationDto,
        StageWorkflowSnapshotDto,
    },
    AppState,
};

/// Loads (lazily seeding on first access) the Stage Workflow for one workspace.
#[tauri::command]
pub fn stage_workflow_load(
    input: LoadStageWorkflowRequest,
    state: State<'_, AppState>,
) -> CommandResult<StageWorkflowSnapshotDto> {
    load_workflow(&state.db, &state.skill_library_store, &input.workspace_path)
        .map_err(|error| CommandError::from_anyhow("stage_workflow_load", error))
}

/// Applies one Stage Workflow mutation with full optimistic-lock and
/// Model/Skill reference validation.
#[tauri::command]
pub fn stage_workflow_mutate(
    input: StageWorkflowMutationDto,
    state: State<'_, AppState>,
) -> CommandResult<StageWorkflowSnapshotDto> {
    mutate_workflow(&state.db, &state.skill_library_store, input)
        .map_err(|error| CommandError::from_anyhow("stage_workflow_mutate", error))
}

/// Resets the workspace Stage Workflow to the default 4-stage fixture.
#[tauri::command]
pub fn stage_workflow_restore_defaults(
    input: RestoreStageWorkflowDefaultsRequest,
    state: State<'_, AppState>,
) -> CommandResult<StageWorkflowSnapshotDto> {
    restore_defaults(&state.db, &state.skill_library_store, input)
        .map_err(|error| CommandError::from_anyhow("stage_workflow_restore_defaults", error))
}
