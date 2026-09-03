//! Chat Streaming vertical slice (Task 5.3.1).
//!
//! Real LLM streaming core: run-state management and the assistant-message
//! write-back path around the shared provider adapters in
//! `services::provider_api` (OpenAI Completions, OpenAI Responses, Anthropic
//! Messages — selected by each Model's own protocol). All persisted message
//! JSON conforms to `PersistedChatMessage` (`services::transcript::store`)
//! and its chat-history data contract so the transcript reader decodes what
//! this slice produces.
//!
//! Wire DTOs mirror `src/domain/chatStreaming.ts` and `src/domain/chatTools.ts`
//! (camelCase) one-to-one. Tool approval gates (`decide_tool_call`,
//! `follow_scope`, `get_scope_state`) are stubbed to a sensible idle state in
//! this first version — the provider stream only emits text deltas, no tool
//! calls — and marked `TODO` for the follow-up that adds the streaming-loop
//! tool-request + oneshot gate.

pub(crate) mod store;

pub use store::ChatStreamingStore;

use serde::{Deserialize, Serialize};

use crate::services::transcript::store::PersistedChatMessage;

/// Re-export the per-conversation message DTO so commands and the store share
/// one serialization shape. This is byte-compatible with the transcript store
/// `ChatMessageDto` and `PersistedChatMessage`.
pub(crate) type ChatMessageDto = crate::services::chat_composer::ChatMessageDto;

/// The 15 streaming event kinds, mirroring `ChatStreamingUpdateKind` in
/// `src/domain/chatStreaming.ts`. Serialized camelCase to match the TS union.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChatStreamingUpdateKindDto {
    Started,
    RetryStarted,
    ThinkingDelta,
    ContentDelta,
    Usage,
    ToolRequested,
    ToolApproved,
    ToolRejected,
    ToolStarted,
    ToolSucceeded,
    ToolFailed,
    ToolCancelled,
    Completed,
    Stopped,
    Failed,
}

/// Assistant response lifecycle status, mirroring
/// `ChatAssistantResponseStatus` in `src/domain/chatStreaming.ts`.
#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChatAssistantResponseStatusDto {
    Pending,
    Thinking,
    Streaming,
    AwaitingApproval,
    ToolRunning,
    Completed,
    Stopped,
    Failed,
}

/// A single event pushed to the frontend over the Tauri Channel. Mirrors
/// `ChatStreamingUpdate` in `src/domain/chatStreaming.ts`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamEventDto {
    pub kind: ChatStreamingUpdateKindDto,
    pub message: ChatMessageDto,
}

/// Final result of a streaming operation. Mirrors `ChatStreamingResult`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatStreamingResultDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub message: ChatMessageDto,
}

/// Request DTO mirroring `StartChatResponseInput`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartChatResponseRequest {
    pub workspace_path: String,
    pub conversation_id: String,
    pub trigger_message_id: String,
    pub model_id: String,
    #[serde(default)]
    pub mode_id: String,
    #[serde(default)]
    pub task_constraint: Option<crate::services::auto_work_contract::TaskConstraint>,
}

/// Request DTO mirroring `ChatResponseActionInput` (stop / retry).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatResponseActionRequest {
    pub workspace_path: String,
    pub conversation_id: String,
    pub assistant_message_id: String,
}

/// Request DTO mirroring `ChatToolScopeInput`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatToolScopeRequest {
    pub workspace_path: String,
    pub conversation_id: String,
}

/// Request DTO mirroring `ChatToolDecisionInput`.
#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatToolDecisionRequest {
    pub workspace_path: String,
    pub conversation_id: String,
    pub assistant_message_id: String,
    pub run_id: String,
    pub attempt: i64,
    pub call_id: String,
    pub decision: ChatToolDecisionDto,
}

/// Request DTO mirroring `ChatToolFollowInput`.
#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatToolFollowRequest {
    pub workspace_path: String,
    pub conversation_id: String,
    pub assistant_message_id: String,
}

/// Tool decision value, mirroring `ChatToolDecision`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatToolDecisionDto {
    Approve,
    Reject,
}

/// Result DTO mirroring `ChatToolScopeState` (`message` is null when idle).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatToolScopeStateDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub message: Option<ChatMessageDto>,
}

/// Result DTO mirroring `ChatToolDecisionResult`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatToolDecisionResultDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub message: ChatMessageDto,
}

/// Build a `ChatMessageDto` from a persisted message plus its scope. The role
/// and assistant snapshot are forwarded as-is so the wire shape matches
/// `PersistedChatMessage` byte-for-byte.
pub(super) fn to_message_dto(
    workspace_path: &str,
    conversation_id: &str,
    message: &PersistedChatMessage,
) -> ChatMessageDto {
    ChatMessageDto {
        id: message.id.clone(),
        workspace_path: workspace_path.to_string(),
        conversation_id: conversation_id.to_string(),
        role: message.role,
        content: message.content.clone(),
        created_at: message.created_at.clone(),
        sequence: message.sequence,
        assistant: message.assistant.clone(),
        attachments: message.attachments.clone(),
    }
}

/// In-memory run state shared between the IPC layer and the supervised stream
/// task. Reserved for the tool-approval follow-up; today the store keys runs
/// by assistant message id internally.
#[allow(dead_code)]
#[derive(Debug)]
pub(super) struct ActiveRun {
    pub(super) workspace_path: String,
    pub(super) conversation_id: String,
    pub(super) assistant_message_id: String,
}

#[cfg(test)]
mod dto_shape_tests {
    use super::*;
    use crate::services::transcript::store::{
        PersistedAssistantSnapshot, PersistedAssistantStatus, PersistedChatRole,
        PersistedComposerModeId,
    };

    #[test]
    fn status_dto_round_trips_to_camel_case() {
        let json = serde_json::to_string(&ChatAssistantResponseStatusDto::AwaitingApproval)
            .expect("serialize");
        assert_eq!(json, r#""awaitingApproval""#);
    }

    #[test]
    fn decision_dto_round_trips_to_lowercase() {
        let json = serde_json::to_string(&ChatToolDecisionDto::Reject).expect("serialize");
        assert_eq!(json, r#""reject""#);
    }

    #[test]
    fn update_kind_dto_emits_camel_case() {
        let json =
            serde_json::to_string(&ChatStreamingUpdateKindDto::ToolRequested).expect("serialize");
        assert_eq!(json, r#""toolRequested""#);
    }

    #[test]
    fn chat_role_alias_matches_transcript_shape() {
        // Ensures the module-level re-export stays aligned with the transcript enum.
        let user = PersistedChatRole::User;
        let json = serde_json::to_string(&user).expect("serialize");
        assert_eq!(json, r#""user""#);
    }

    #[test]
    fn stream_event_dto_serializes_camel_case() {
        let message = ChatMessageDto {
            id: "m1".to_string(),
            workspace_path: "/ws".to_string(),
            conversation_id: "c1".to_string(),
            role: PersistedChatRole::Assistant,
            content: "hi".to_string(),
            created_at: "2026-08-13T00:00:00+00:00".to_string(),
            sequence: 1,
            assistant: None,
            attachments: None,
        };
        let event = StreamEventDto {
            kind: ChatStreamingUpdateKindDto::ContentDelta,
            message,
        };
        let value = serde_json::to_value(&event).expect("serialize");
        assert_eq!(value["kind"], "contentDelta");
        assert_eq!(value["message"]["workspacePath"], "/ws");
        assert_eq!(value["message"]["conversationId"], "c1");
    }

    #[test]
    fn assistant_snapshot_serializes_camel_case() {
        let snapshot = PersistedAssistantSnapshot {
            trigger_message_id: "t".to_string(),
            run_id: "r".to_string(),
            attempt: 1,
            status: PersistedAssistantStatus::Pending,
            thinking: String::new(),
            model_id: "m".to_string(),
            mode_id: Some(PersistedComposerModeId::Agent),
            task_policy: None,
            task_constraint: None,
            start_model_id: None,
            work_path: None,
            phase_log: None,
            usage: None,
            started_at: "2026-08-13T00:00:00+00:00".to_string(),
            updated_at: "2026-08-13T00:00:00+00:00".to_string(),
            ended_at: None,
            error: None,
            tool_calls: None,
            request_payload: None,
            stop_reason: None,
        };
        let json = serde_json::to_string(&snapshot).expect("serialize");
        assert!(json.contains("\"triggerMessageId\""));
        assert!(json.contains("\"modeId\""));
    }
}
