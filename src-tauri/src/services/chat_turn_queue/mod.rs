//! Chat Turn Queue vertical slice (Task 5.2.1).
//!
//! Persisted, resumable FIFO queue of chat turns keyed by
//! (cwd_key, conversation_id). State machine:
//!
//! ```text
//! queued -> sending -> (complete = removed | block = blocked)
//! ```
//!
//! At most one `sending` turn is allowed per scope; `claim_next` enforces that
//! invariant atomically inside a single transaction. The `paused` flag lives in
//! a separate scope-keyed table so claim_next stops dispatching while a queue
//! is blocked, and `resume` both clears the flag and revives the first blocked
//! turn back to `queued`.
//!
//! Wire DTOs mirror `src/domain/chatTurnQueue.ts` (camelCase) and reuse the
//! Chat Composer context types (`src/domain/chatComposer.ts`) one-to-one.

mod store;

pub use store::ChatTurnQueueStore;

use serde::{Deserialize, Serialize};

use crate::services::chat_composer::ChatComposerContextDto;

/// Mock/domain parity limit (`src/domain/chatComposer.ts`): same ceiling the
/// chat composer enforces for an individual message body.
pub(crate) const MAX_CHAT_TURN_CONTENT_LENGTH: usize = 12_000;

/// Wire DTO mirroring `ChatQueuedTurnStatus` in `chatTurnQueue.ts`.
///
/// Serialized as the bare words `queued` / `sending` / `blocked` so it round
/// trips with the TS string-literal union without additional kebab/camel
/// transformation.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatQueuedTurnStatusDto {
    #[default]
    Queued,
    Sending,
    Blocked,
}

impl ChatQueuedTurnStatusDto {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Sending => "sending",
            Self::Blocked => "blocked",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "queued" => Some(Self::Queued),
            "sending" => Some(Self::Sending),
            "blocked" => Some(Self::Blocked),
            _ => None,
        }
    }
}

/// Wire DTO mirroring `ChatQueuedTurn` in `chatTurnQueue.ts`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatQueuedTurnDto {
    pub id: String,
    pub workspace_path: String,
    pub conversation_id: String,
    pub content: String,
    pub context: ChatComposerContextDto,
    pub estimated_tokens: i64,
    pub position: i64,
    pub status: ChatQueuedTurnStatusDto,
    pub error: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Wire DTO mirroring `ChatTurnQueueSnapshot` in `chatTurnQueue.ts`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurnQueueSnapshotDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub paused: bool,
    pub items: Vec<ChatQueuedTurnDto>,
}

/// Wire DTO mirroring `ChatComposerScopeInput` / `ChatTurnQueueScopeInput` in
/// `chatTurnQueue.ts`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurnQueueScopeRequest {
    pub workspace_path: String,
    pub conversation_id: String,
}

/// Wire DTO mirroring `SendChatMessageInput` (reused as the enqueue input) in
/// `chatComposer.ts`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurnQueueEnqueueRequest {
    pub workspace_path: String,
    pub conversation_id: String,
    pub content: String,
    pub context: ChatComposerContextDto,
}

/// Wire DTO mirroring `ChatTurnQueueActionInput` in `chatTurnQueue.ts`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurnQueueActionRequest {
    pub workspace_path: String,
    pub conversation_id: String,
    pub queue_item_id: String,
}

/// Wire DTO mirroring `ChatTurnQueueBlockInput` in `chatTurnQueue.ts`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurnQueueBlockRequest {
    pub workspace_path: String,
    pub conversation_id: String,
    pub queue_item_id: String,
    pub error: String,
}

/// Wire DTO mirroring `ChatTurnQueueEnqueueResult` in `chatTurnQueue.ts`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurnQueueEnqueueResultDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub item: ChatQueuedTurnDto,
    pub accepted_context: ChatComposerContextDto,
    pub snapshot: ChatTurnQueueSnapshotDto,
}

/// Wire DTO mirroring `ChatTurnQueueClaimResult` in `chatTurnQueue.ts`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurnQueueClaimResultDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub item: Option<ChatQueuedTurnDto>,
    pub snapshot: ChatTurnQueueSnapshotDto,
}
