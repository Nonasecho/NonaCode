use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::cron_run::store::{
        CronRunMutationInputDto, CronRunMutationResultDto, CronRunSnapshotDto,
    },
    AppState,
};

#[tauri::command]
pub fn cron_run_load(
    state: State<'_, AppState>,
    task_id: Option<String>,
    status: Option<String>,
) -> CommandResult<CronRunSnapshotDto> {
    state
        .cron_run_store
        .load(&state.db, task_id, status)
        .map_err(|error| CommandError::from_anyhow("cron_run_load", error))
}

#[tauri::command]
pub fn cron_run_run(
    input: CronRunMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<CronRunMutationResultDto> {
    state
        .cron_run_store
        .run(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("cron_run_run", error))
}

#[tauri::command]
pub fn cron_run_retry(
    input: CronRunMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<CronRunMutationResultDto> {
    state
        .cron_run_store
        .retry(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("cron_run_retry", error))
}
