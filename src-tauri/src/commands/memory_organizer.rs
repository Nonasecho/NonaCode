use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::memory_organizer::store::{
        MemoryOrganizerApplyInputDto, MemoryOrganizerClearMemoryInputDto,
        MemoryOrganizerHistoryClearInputDto, MemoryOrganizerHistoryInputDto,
        MemoryOrganizerRunInputDto, MemoryOrganizerRunReadInputDto,
        MemoryOrganizerSettingsUpdateInputDto, MemoryQuotaReadInputDto,
    },
    AppState,
};

#[tauri::command]
pub fn memory_organizer_list_models(
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_organizer_store
        .list_models(&state.db)
        .map_err(|error| CommandError::from_anyhow("memory_organizer_list_models", error))
        .and_then(|models| {
            serde_json::to_value(&models)
                .map_err(|_| CommandError::internal("memory_organizer_list_models"))
        })
}

#[tauri::command]
pub fn memory_organizer_read_settings(
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_organizer_store
        .read_settings(&state.db)
        .map_err(|error| CommandError::from_anyhow("memory_organizer_read_settings", error))
        .and_then(|settings| {
            serde_json::to_value(&settings)
                .map_err(|_| CommandError::internal("memory_organizer_read_settings"))
        })
}

#[tauri::command]
pub fn memory_organizer_update_settings(
    input: MemoryOrganizerSettingsUpdateInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_organizer_store
        .update_settings(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("memory_organizer_update_settings", error))
        .and_then(|settings| {
            serde_json::to_value(&settings)
                .map_err(|_| CommandError::internal("memory_organizer_update_settings"))
        })
}

#[tauri::command]
pub fn memory_organizer_read_quota(
    input: MemoryQuotaReadInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_organizer_store
        .read_quota(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("memory_organizer_read_quota", error))
        .and_then(|quota| {
            serde_json::to_value(&quota)
                .map_err(|_| CommandError::internal("memory_organizer_read_quota"))
        })
}

#[tauri::command]
pub fn memory_organizer_list_history(
    input: MemoryOrganizerHistoryInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_organizer_store
        .list_history(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("memory_organizer_list_history", error))
        .and_then(|snapshot| {
            serde_json::to_value(&snapshot)
                .map_err(|_| CommandError::internal("memory_organizer_list_history"))
        })
}

#[tauri::command]
pub fn memory_organizer_read_run(
    input: MemoryOrganizerRunReadInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_organizer_store
        .read_run(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("memory_organizer_read_run", error))
        .and_then(|run| {
            serde_json::to_value(&run)
                .map_err(|_| CommandError::internal("memory_organizer_read_run"))
        })
}

#[tauri::command]
pub fn memory_organizer_run_now(
    input: MemoryOrganizerRunInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_organizer_store
        .run_now(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("memory_organizer_run_now", error))
        .and_then(|run| {
            serde_json::to_value(&run)
                .map_err(|_| CommandError::internal("memory_organizer_run_now"))
        })
}

#[tauri::command]
pub fn memory_organizer_apply(
    input: MemoryOrganizerApplyInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_organizer_store
        .apply(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("memory_organizer_apply", error))
        .and_then(|result| {
            serde_json::to_value(&result)
                .map_err(|_| CommandError::internal("memory_organizer_apply"))
        })
}

#[tauri::command]
pub fn memory_organizer_clear_history(
    input: MemoryOrganizerHistoryClearInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_organizer_store
        .clear_history(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("memory_organizer_clear_history", error))
        .and_then(|result| {
            serde_json::to_value(&result)
                .map_err(|_| CommandError::internal("memory_organizer_clear_history"))
        })
}

#[tauri::command]
pub fn memory_organizer_clear_memory(
    input: MemoryOrganizerClearMemoryInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_organizer_store
        .clear_memory(&state.db, input)
        .map_err(|error| CommandError::from_anyhow("memory_organizer_clear_memory", error))
        .and_then(|result| {
            serde_json::to_value(&result)
                .map_err(|_| CommandError::internal("memory_organizer_clear_memory"))
        })
}
