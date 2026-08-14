use tauri::State;
use uuid::Uuid;

use super::error::{CommandError, CommandResult};
use crate::{
    services::execution_coordination::{
        store::{load_messages, load_todos, mutate_todo, send_message},
        LoadMessageBusRequest, LoadTodosRequest, MessageBusSnapshotDto, SendMessageRequest,
        TodoMutationRequest, TodoSnapshotDto,
    },
    AppState,
};

fn iso_now() -> String {
    use chrono::{SecondsFormat, Utc};
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Loads (lazily seeding the fixture history on first access) the Message Bus
/// for one workspace.
#[tauri::command]
pub fn execution_coordination_message_load(
    input: LoadMessageBusRequest,
    state: State<'_, AppState>,
) -> CommandResult<MessageBusSnapshotDto> {
    load_messages(&state.db, &input.workspace_path)
        .map_err(|error| CommandError::from_anyhow("execution_coordination_message_load", error))
}

/// Appends one simulated message with the dual optimistic lock (Message Bus
/// revision + Agent catalog revision) and current-enabled Agent participant
/// validation.
#[tauri::command]
pub fn execution_coordination_message_send(
    input: SendMessageRequest,
    state: State<'_, AppState>,
) -> CommandResult<MessageBusSnapshotDto> {
    send_message(
        &state.db,
        input,
        format!("message-{}", Uuid::new_v4()),
        iso_now(),
    )
    .map_err(|error| CommandError::from_anyhow("execution_coordination_message_send", error))
}

/// Loads (lazily seeding the fixture items on first access) the Todo list for
/// one workspace.
#[tauri::command]
pub fn execution_coordination_todo_load(
    input: LoadTodosRequest,
    state: State<'_, AppState>,
) -> CommandResult<TodoSnapshotDto> {
    load_todos(&state.db, &input.workspace_path)
        .map_err(|error| CommandError::from_anyhow("execution_coordination_todo_load", error))
}

/// Applies one Todo mutation under a single config transaction with the
/// optimistic lock and domain status transitions.
#[tauri::command]
pub fn execution_coordination_todo_mutate(
    input: TodoMutationRequest,
    state: State<'_, AppState>,
) -> CommandResult<TodoSnapshotDto> {
    let new_item_id = match input {
        TodoMutationRequest::CreateTodo { .. } => Some(format!("todo-{}", Uuid::new_v4())),
        _ => None,
    };
    mutate_todo(&state.db, input, new_item_id, iso_now())
        .map_err(|error| CommandError::from_anyhow("execution_coordination_todo_mutate", error))
}
