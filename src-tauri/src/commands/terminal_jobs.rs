use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::terminal_jobs::store::{
        BackgroundJobCapabilitiesDto, BackgroundJobLoadInputDto, BackgroundJobMutationInputDto,
        BackgroundJobSnapshotDto, TerminalCapabilitiesDto, TerminalLoadInputDto,
        TerminalMutationInputDto, TerminalSnapshotDto,
    },
    AppState,
};

#[tauri::command]
pub fn terminal_get_capabilities(
    state: State<'_, AppState>,
) -> CommandResult<TerminalCapabilitiesDto> {
    Ok(state.terminal_jobs_store.get_capabilities())
}

#[tauri::command]
pub fn terminal_load_sessions(
    input: TerminalLoadInputDto,
    state: State<'_, AppState>,
) -> CommandResult<TerminalSnapshotDto> {
    state
        .terminal_jobs_store
        .load_sessions(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("terminal_load_sessions", error))
}

#[tauri::command]
pub fn terminal_create_session(
    input: TerminalMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<TerminalSnapshotDto> {
    state
        .terminal_jobs_store
        .create_session(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("terminal_create_session", error))
}

#[tauri::command]
pub fn terminal_submit_input(
    input: TerminalMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<TerminalSnapshotDto> {
    state
        .terminal_jobs_store
        .submit_input(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("terminal_submit_input", error))
}

#[tauri::command]
pub fn terminal_resize_session(
    input: TerminalMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<TerminalSnapshotDto> {
    state
        .terminal_jobs_store
        .resize_session(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("terminal_resize_session", error))
}

#[tauri::command]
pub fn terminal_stop_session(
    input: TerminalMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<TerminalSnapshotDto> {
    state
        .terminal_jobs_store
        .stop_session(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("terminal_stop_session", error))
}

#[tauri::command]
pub fn terminal_close_session(
    input: TerminalMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<TerminalSnapshotDto> {
    state
        .terminal_jobs_store
        .close_session(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("terminal_close_session", error))
}

#[tauri::command]
pub fn background_job_get_capabilities(
    state: State<'_, AppState>,
) -> CommandResult<BackgroundJobCapabilitiesDto> {
    Ok(state.terminal_jobs_store.get_background_job_capabilities())
}

#[tauri::command]
pub fn background_job_load_jobs(
    input: BackgroundJobLoadInputDto,
    state: State<'_, AppState>,
) -> CommandResult<BackgroundJobSnapshotDto> {
    state
        .terminal_jobs_store
        .load_jobs(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("background_job_load_jobs", error))
}

#[tauri::command]
pub fn background_job_start_job(
    input: BackgroundJobMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<BackgroundJobSnapshotDto> {
    state
        .terminal_jobs_store
        .start_job(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("background_job_start_job", error))
}

#[tauri::command]
pub fn background_job_stop_job(
    input: BackgroundJobMutationInputDto,
    state: State<'_, AppState>,
) -> CommandResult<BackgroundJobSnapshotDto> {
    state
        .terminal_jobs_store
        .stop_job(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("background_job_stop_job", error))
}
