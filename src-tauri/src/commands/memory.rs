use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::services::memory::store::{
    MemoryAcceptInputDto, MemoryBrowseInputDto, MemoryCreateInputDto, MemoryDeleteInputDto,
    MemoryReadInputDto, MemoryUpdateInputDto,
};
use crate::AppState;

#[tauri::command]
pub fn memory_browse(
    input: MemoryBrowseInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_store
        .browse(&state.db, &input)
        .map_err(|error| CommandError::from_anyhow("memory_browse", error))
        .and_then(|page| {
            serde_json::to_value(&page).map_err(|_| CommandError::internal("memory_browse"))
        })
}

#[tauri::command]
pub fn memory_read(
    input: MemoryReadInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_store
        .read(&state.db, &input)
        .map_err(|error| CommandError::from_anyhow("memory_read", error))
        .and_then(|detail| {
            serde_json::to_value(&detail).map_err(|_| CommandError::internal("memory_read"))
        })
}

#[tauri::command]
pub fn memory_create(
    input: MemoryCreateInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_store
        .create(&state.db, &input)
        .map_err(|error| CommandError::from_anyhow("memory_create", error))
        .and_then(|result| {
            serde_json::to_value(&result).map_err(|_| CommandError::internal("memory_create"))
        })
}

#[tauri::command]
pub fn memory_update(
    input: MemoryUpdateInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_store
        .update(&state.db, &input)
        .map_err(|error| CommandError::from_anyhow("memory_update", error))
        .and_then(|result| {
            serde_json::to_value(&result).map_err(|_| CommandError::internal("memory_update"))
        })
}

#[tauri::command]
pub fn memory_delete(
    input: MemoryDeleteInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_store
        .delete(&state.db, &input)
        .map_err(|error| CommandError::from_anyhow("memory_delete", error))
        .and_then(|result| {
            serde_json::to_value(&result).map_err(|_| CommandError::internal("memory_delete"))
        })
}

#[tauri::command]
pub fn memory_accept(
    input: MemoryAcceptInputDto,
    state: State<'_, AppState>,
) -> CommandResult<serde_json::Value> {
    state
        .memory_store
        .accept(&state.db, &input)
        .map_err(|error| CommandError::from_anyhow("memory_accept", error))
        .and_then(|result| {
            serde_json::to_value(&result).map_err(|_| CommandError::internal("memory_accept"))
        })
}
