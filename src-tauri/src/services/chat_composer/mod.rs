//! Chat Composer vertical slice (Task 5.1.1).
//!
//! This is the first real writer of `chatHistorySegment.messages_json`. The
//! persisted message JSON conforms to `PersistedChatMessage`
//! (`services::transcript::store`) and its chat-history data contract so the
//! Task 1.2.1 transcript reader can decode what this slice produces.
//!
//! Wire DTOs mirror `src/domain/chatComposer.ts` (camelCase) and the TS
//! `ChatMessage`/`ChatComposer*` types one-to-one.

mod store;

pub use store::ChatComposerStore;

use serde::{Deserialize, Serialize};

use crate::services::auto_work_contract::TaskConstraint;
use crate::services::conversation::store::ConversationSummaryDto;
use crate::services::transcript::store::{
    PersistedAssistantSnapshot, PersistedChatAttachment, PersistedChatRole,
};

/// Mock/domain parity limits (`src/domain/chatComposer.ts`).
pub const MAX_CHAT_MESSAGE_LENGTH: usize = 12_000;
pub const MAX_COMPOSER_ATTACHMENTS: usize = 4;
pub const MAX_COMPOSER_ATTACHMENT_BYTES: u64 = 25 * 1024 * 1024;

/// Wire DTO mirroring `ChatComposerModelOption` in `chatComposer.ts`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatComposerModelOptionDto {
    pub id: String,
    pub provider_id: String,
    pub label: String,
    pub description: String,
    /// Whether the provider has a keystore credential so the model can
    /// actually serve a response. Models without one are listed but the
    /// composer guides the user to provider settings.
    pub credential_ready: bool,
}

/// Wire DTO mirroring `ChatComposerModelCatalog` in `chatComposer.ts`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatComposerModelCatalogDto {
    pub models: Vec<ChatComposerModelOptionDto>,
    pub default_model_id: String,
}

/// Wire DTO mirroring `ChatComposerModeOption` in `chatComposer.ts`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatComposerModeOptionDto {
    pub id: String,
    pub label: String,
    pub description: String,
}

/// Wire DTO mirroring `ChatComposerWorkingDirectoryOption` in `chatComposer.ts`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatComposerWorkingDirectoryOptionDto {
    pub path: String,
    pub label: String,
}

/// Wire DTO mirroring `ChatComposerAttachment` in `chatComposer.ts`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatComposerAttachmentDto {
    pub id: String,
    pub name: String,
    pub path: String,
    pub mime_type: String,
    pub size_bytes: i64,
}

/// Wire DTO mirroring `ChatComposerContext` in `chatComposer.ts`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatComposerContextDto {
    pub working_directory: String,
    pub model_id: String,
    /// Deprecated legacy field. New Auto Work requests may omit it.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub mode_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_constraint: Option<TaskConstraint>,
    pub attachments: Vec<ChatComposerAttachmentDto>,
}

/// Wire DTO mirroring `ChatComposerConfiguration` in `chatComposer.ts`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatComposerConfigurationDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub models: Vec<ChatComposerModelOptionDto>,
    pub default_model_id: String,
    /// Deprecated legacy catalog; omitted for new Auto Work clients.
    pub modes: Vec<ChatComposerModeOptionDto>,
    pub working_directories: Vec<ChatComposerWorkingDirectoryOptionDto>,
    pub attachment_candidates: Vec<ChatComposerAttachmentDto>,
    pub default_context: ChatComposerContextDto,
}

/// Wire DTO mirroring `ChatMessage` (`chatTranscript.ts`) and the transcript
/// store `ChatMessageDto`. `assistant` is `None` for user messages written by
/// this slice. The role/assistant shapes reuse the transcript store types so
/// the serialized JSON stays byte-compatible with `PersistedChatMessage`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessageDto {
    pub id: String,
    pub workspace_path: String,
    pub conversation_id: String,
    pub role: PersistedChatRole,
    pub content: String,
    pub created_at: String,
    pub sequence: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assistant: Option<PersistedAssistantSnapshot>,
    /// Image attachments persisted with a user message (item 5b).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attachments: Option<Vec<PersistedChatAttachment>>,
}

/// Wire DTO mirroring `ChatComposerScopeInput` in `chatComposer.ts`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatComposerScopeRequest {
    pub workspace_path: String,
    pub conversation_id: String,
}

/// Wire DTO mirroring `SendChatMessageInput` in `chatComposer.ts`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMessageRequest {
    pub workspace_path: String,
    pub conversation_id: String,
    pub content: String,
    pub context: ChatComposerContextDto,
}

/// Wire DTO mirroring `SendChatMessageResult` in `chatComposer.ts`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMessageResultDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub message: ChatMessageDto,
    pub accepted_context: ChatComposerContextDto,
}

/// Wire DTO for the lazy first-turn operation. The conversation summary and
/// persisted user message are returned together so the UI never has to guess
/// the newly allocated conversation id.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAndSendMessageResultDto {
    pub conversation: ConversationSummaryDto,
    pub send_result: SendMessageResultDto,
}

/// Wire DTO mirroring `CreateAndSendChatMessageInput`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAndSendMessageRequest {
    pub workspace_path: String,
    pub content: String,
    pub context: ChatComposerContextDto,
}

/// Wire DTO mirroring `StageClipboardImageInput` for `Ctrl+V` screenshot paste.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageClipboardImageRequest {
    pub workspace_path: String,
    pub mime_type: String,
    pub data_base64: String,
    #[serde(default)]
    pub file_name: Option<String>,
}
