use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::execution_policy::{
        store::{load_policy, restore_policy_defaults, update_stage_policy},
        ExecutionPolicySnapshotDto, LoadExecutionPolicyRequest, RestorePolicyDefaultsRequest,
        UpdateStagePolicyRequest,
    },
    AppState,
};

/// Loads (lazily seeding on first access) the Execution Policy for one
/// workspace.
#[tauri::command]
pub fn execution_policy_load(
    input: LoadExecutionPolicyRequest,
    state: State<'_, AppState>,
) -> CommandResult<ExecutionPolicySnapshotDto> {
    load_policy(&state.db, &state.skill_library_store, &input.workspace_path)
        .map_err(|error| CommandError::from_anyhow("execution_policy_load", error))
}

/// Applies one Stage execution policy preference with the dual
/// optimistic-lock (policy revision + Stage Workflow revision) and full
/// combination/path validation.
#[tauri::command]
pub fn execution_policy_update_stage(
    input: UpdateStagePolicyRequest,
    state: State<'_, AppState>,
) -> CommandResult<ExecutionPolicySnapshotDto> {
    update_stage_policy(&state.db, &state.skill_library_store, input)
        .map_err(|error| CommandError::from_anyhow("execution_policy_update_stage", error))
}

/// Resets the workspace Execution Policy to the default fixture preferences.
#[tauri::command]
pub fn execution_policy_restore_defaults(
    input: RestorePolicyDefaultsRequest,
    state: State<'_, AppState>,
) -> CommandResult<ExecutionPolicySnapshotDto> {
    restore_policy_defaults(&state.db, &state.skill_library_store, input)
        .map_err(|error| CommandError::from_anyhow("execution_policy_restore_defaults", error))
}
