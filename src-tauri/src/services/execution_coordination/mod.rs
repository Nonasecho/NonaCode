// Task 6.3.1: Message Bus and Todo share one per-workspace execution
// coordination aggregate persisted in the config database. The Mock
// implementation keeps one shared in-memory store for Execution Policy,
// Message Bus, and Todo; the real backend splits Message Bus and Todo into
// their own store/commands while Execution Policy (Task 6.2.1) stays as-is.

pub mod store;

use serde::{Deserialize, Serialize};

/// Maximum workspace path length. Matches
/// `MAX_MESSAGE_BUS_WORKSPACE_PATH_LENGTH` and `MAX_TODO_WORKSPACE_PATH_LENGTH`
/// in `src/domain/messageBus.ts` / `src/domain/todo.ts`.
pub(crate) const MAX_WORKSPACE_PATH_LENGTH: usize = 4_096;
/// Maximum Agent id length. Matches `MAX_MESSAGE_BUS_AGENT_ID_LENGTH`.
pub(crate) const MAX_AGENT_ID_LENGTH: usize = 64;
/// Maximum message id length. Matches `MAX_MESSAGE_BUS_ID_LENGTH`.
pub(crate) const MAX_MESSAGE_ID_LENGTH: usize = 128;
/// Maximum display name length. Matches `MAX_MESSAGE_BUS_DISPLAY_NAME_LENGTH`.
pub(crate) const MAX_DISPLAY_NAME_LENGTH: usize = 80;
/// Maximum role length. Matches `MAX_MESSAGE_BUS_ROLE_LENGTH`.
pub(crate) const MAX_ROLE_LENGTH: usize = 100;
/// Maximum message body length. Matches `MAX_MESSAGE_BUS_BODY_LENGTH`.
pub(crate) const MAX_MESSAGE_BODY_LENGTH: usize = 4_000;
/// Maximum participants projected per snapshot. Matches
/// `MAX_MESSAGE_BUS_PARTICIPANTS`.
pub(crate) const MAX_MESSAGE_PARTICIPANTS: usize = 64;
/// Maximum messages kept per workspace. Matches `MAX_MESSAGE_BUS_MESSAGES`.
pub(crate) const MAX_MESSAGES: usize = 500;
/// Maximum Todo id length. Matches `MAX_TODO_ID_LENGTH`.
pub(crate) const MAX_TODO_ID_LENGTH: usize = 128;
/// Maximum Todo title length. Matches `MAX_TODO_TITLE_LENGTH`.
pub(crate) const MAX_TODO_TITLE_LENGTH: usize = 160;
/// Maximum Todo description length. Matches `MAX_TODO_DESCRIPTION_LENGTH`.
pub(crate) const MAX_TODO_DESCRIPTION_LENGTH: usize = 2_000;
/// Maximum Todo items kept per workspace. Matches `MAX_TODO_ITEMS`.
pub(crate) const MAX_TODO_ITEMS: usize = 200;

/// Agent identity embedded in messages and projected as participants.
/// Mirrors `MessageBusParticipant` from `src/domain/messageBus.ts`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentIdentityDto {
    pub id: String,
    pub kind: String,
    pub display_name: String,
    pub role: String,
}

/// Message Bus capabilities projected on every snapshot. Mirrors
/// `MessageBusCapabilities` from `src/domain/messageBus.ts` except
/// `persistence`, which is `"config"` here because the state is persisted in
/// the config database instead of session memory.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MessageBusCapabilitiesDto {
    pub delivery: &'static str,
    pub execution: &'static str,
    pub persistence: &'static str,
    pub scope: &'static str,
}

impl Default for MessageBusCapabilitiesDto {
    fn default() -> Self {
        Self {
            delivery: "simulated",
            execution: "unavailable",
            persistence: "config",
            scope: "workspace",
        }
    }
}

/// One simulated message. Mirrors `MessageBusMessage` from
/// `src/domain/messageBus.ts`. The source/target identities are frozen at send
/// time, matching the Mock store.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MessageBusMessageDto {
    pub id: String,
    pub sent_at: String,
    pub outcome: &'static str,
    pub source: AgentIdentityDto,
    pub target: AgentIdentityDto,
    pub body: String,
}

/// Public Message Bus snapshot returned by every command. Mirrors
/// `MessageBusSnapshot` from `src/domain/messageBus.ts`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MessageBusSnapshotDto {
    pub workspace_path: String,
    pub revision: i64,
    pub agent_catalog_revision: i64,
    pub capabilities: MessageBusCapabilitiesDto,
    pub participants: Vec<AgentIdentityDto>,
    pub messages: Vec<MessageBusMessageDto>,
    /// True when the bounded page dropped older messages. `messages` stays
    /// oldest-first, so the dropped rows are always the oldest ones. Defaults to
    /// `false` so a payload without the field means "not truncated".
    #[serde(default)]
    pub has_more: bool,
}

/// Request payload for `execution_coordination_message_load`. Mirrors
/// `LoadMessageBusInput`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadMessageBusRequest {
    pub workspace_path: String,
}

/// Request payload for `execution_coordination_message_send`. Mirrors
/// `SendMessageInput`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMessageRequest {
    pub workspace_path: String,
    pub expected_revision: i64,
    pub expected_agent_catalog_revision: i64,
    pub source_agent_id: String,
    pub target_agent_id: String,
    pub body: String,
}

/// Todo status enum. Mirrors `TodoStatus` from `src/domain/todo.ts`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum TodoStatusDto {
    Pending,
    InProgress,
    Completed,
    Cancelled,
}

/// Todo capabilities projected on every snapshot. Mirrors
/// `TodoCapabilities` from `src/domain/todo.ts` except `persistence`, which is
/// `"config"` here because the state is persisted in the config database.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TodoCapabilitiesDto {
    pub mutations: &'static str,
    pub execution: &'static str,
    pub persistence: &'static str,
    pub scope: &'static str,
}

impl Default for TodoCapabilitiesDto {
    fn default() -> Self {
        Self {
            mutations: "simulated",
            execution: "unavailable",
            persistence: "config",
            scope: "workspace",
        }
    }
}

/// One Todo item. Mirrors `TodoItem` from `src/domain/todo.ts`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TodoItemDto {
    pub id: String,
    pub title: String,
    pub description: String,
    pub status: TodoStatusDto,
    pub created_at: String,
    pub updated_at: String,
}

/// Public Todo snapshot returned by every command. Mirrors `TodoSnapshot`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TodoSnapshotDto {
    pub workspace_path: String,
    pub revision: i64,
    pub capabilities: TodoCapabilitiesDto,
    pub items: Vec<TodoItemDto>,
}

/// Request payload for `execution_coordination_todo_load`. Mirrors
/// `LoadTodosInput`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadTodosRequest {
    pub workspace_path: String,
}

/// Request payload for `execution_coordination_todo_mutate`. Internally tagged
/// enum mirroring the `TodoMutationInput` discriminated union. Field names are
/// camelCase on the wire.
#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum TodoMutationRequest {
    #[serde(rename = "create-todo")]
    CreateTodo {
        workspace_path: String,
        expected_revision: i64,
        title: String,
        description: String,
    },
    #[serde(rename = "update-todo")]
    UpdateTodo {
        workspace_path: String,
        expected_revision: i64,
        todo_id: String,
        title: String,
        description: String,
    },
    #[serde(rename = "set-status")]
    SetStatus {
        workspace_path: String,
        expected_revision: i64,
        todo_id: String,
        status: TodoStatusDto,
    },
    #[serde(rename = "remove-todo")]
    RemoveTodo {
        workspace_path: String,
        expected_revision: i64,
        todo_id: String,
    },
}
