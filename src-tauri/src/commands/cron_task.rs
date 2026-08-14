use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::cron_task::store::{
        CronTaskMutationInputDto, CronTaskMutationResultDto, CronTaskSnapshotDto,
    },
    AppState,
};

#[tauri::command]
pub fn cron_task_load(state: State<'_, AppState>) -> CommandResult<CronTaskSnapshotDto> {
    state
        .cron_task_store
        .load(&state.db)
        .map_err(|error| CommandError::from_anyhow("cron_task_load", error))
}

#[tauri::command]
pub fn cron_task_create(
    input: CronTaskMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<CronTaskMutationResultDto> {
    state
        .cron_task_store
        .create(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("cron_task_create", error))
}

#[tauri::command]
pub fn cron_task_update(
    input: CronTaskMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<CronTaskMutationResultDto> {
    state
        .cron_task_store
        .update(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("cron_task_update", error))
}

#[tauri::command]
pub fn cron_task_delete(
    input: CronTaskMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<CronTaskMutationResultDto> {
    state
        .cron_task_store
        .delete(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("cron_task_delete", error))
}

#[tauri::command]
pub fn cron_task_enable(
    input: CronTaskMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<CronTaskMutationResultDto> {
    state
        .cron_task_store
        .enable(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("cron_task_enable", error))
}

#[tauri::command]
pub fn cron_task_disable(
    input: CronTaskMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<CronTaskMutationResultDto> {
    state
        .cron_task_store
        .disable(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("cron_task_disable", error))
}
