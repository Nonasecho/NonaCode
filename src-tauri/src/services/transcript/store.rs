use std::path::{Path, PathBuf};

use anyhow::{anyhow, Context, Result};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::services::auto_work_contract::{AcceptedTaskConstraint, WorkPath};
use crate::services::{error::ServiceError, workspace::path::workspace_path_key};

// Mock parity: MockChatTranscriptService uses default page size 8 and max 50.
const DEFAULT_PAGE_SIZE: i64 = 8;
const MAX_PAGE_SIZE: i64 = 50;

/// Persisted message schema for `chatHistorySegment.messages_json`.
///
/// The contract lives in the chat-history data spec. Task
/// 5.1.1 owns the first real writer and must conform to these structures.
/// Unknown JSON fields are tolerated (serde default); missing required fields
/// or invalid enums make the whole segment corrupt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PersistedChatRole {
    User,
    Assistant,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PersistedAssistantStatus {
    Pending,
    Thinking,
    Streaming,
    AwaitingApproval,
    ToolRunning,
    Completed,
    Stopped,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PersistedComposerModeId {
    Agent,
    Plan,
    Ask,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PersistedToolCallStatus {
    AwaitingApproval,
    Approved,
    Rejected,
    Running,
    Succeeded,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PersistedToolResultKind {
    Success,
    Error,
    Denied,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedAssistantUsage {
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub total_tokens: i64,
    pub elapsed_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedToolDefinition {
    pub id: String,
    pub label: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedToolInputField {
    pub name: String,
    pub label: String,
    pub value: String,
    pub sensitive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedToolResult {
    pub kind: PersistedToolResultKind,
    pub summary: String,
    pub output: Option<String>,
    pub error: Option<String>,
    pub duration_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedToolCall {
    pub id: String,
    pub assistant_message_id: String,
    pub run_id: String,
    pub attempt: i64,
    pub tool: PersistedToolDefinition,
    pub input_fields: Vec<PersistedToolInputField>,
    pub approval_reason: String,
    pub status: PersistedToolCallStatus,
    pub requested_at: String,
    pub decided_at: Option<String>,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub result: Option<PersistedToolResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedAssistantSnapshot {
    pub trigger_message_id: String,
    pub run_id: String,
    pub attempt: i64,
    pub status: PersistedAssistantStatus,
    pub thinking: String,
    pub model_id: String,
    /// Deprecated legacy dispatcher mode. Stage A still writes this for
    /// production runs, while future Auto Work records may omit it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode_id: Option<PersistedComposerModeId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_policy: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_constraint: Option<AcceptedTaskConstraint>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_model_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_path: Option<WorkPath>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_log: Option<Vec<PersistedPhaseEntry>>,
    pub usage: Option<PersistedAssistantUsage>,
    pub started_at: String,
    pub updated_at: String,
    pub ended_at: Option<String>,
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<PersistedToolCall>>,
    /// Read-only snapshot of the actual request surface sent to the provider
    /// for this run (item 7). Written once per turn at the top of the agent
    /// loop, so it reflects the final assembled request of the last turn.
    /// `serde(default)` keeps transcripts written before this field existed
    /// deserializable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_payload: Option<PersistedRequestPayload>,
    /// The provider's termination reason for the final turn (item 2): a
    /// code-owned label such as `max_tokens` / `length` / `max_output_tokens`
    /// when the turn was truncated, `stop` / `tool_calls` on a normal end, or
    /// absent when the provider never reported one. `serde(default)` keeps old
    /// transcripts deserializable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stop_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedPhaseEntry {
    pub attempt: i64,
    pub turn_index: i64,
    pub phase: String,
    pub provider_id: String,
    pub model_id: String,
    pub route_source: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub status: String,
    pub usage: Option<PersistedAssistantUsage>,
    pub work_path: Option<String>,
    pub review_depth: Option<String>,
    pub decision_source: Option<String>,
    pub warning_code: Option<String>,
}

/// One tool as it appeared in the request surface sent to the provider.
///
/// The full JSON Schema is deliberately not persisted: it is large and the
/// request inspector only needs to show which tools were available. Keeping
/// the payload small also avoids amplifying the streaming write path (item 3).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedRequestTool {
    pub name: String,
    pub description: String,
    pub has_schema: bool,
}

/// One message as it appeared in the request surface sent to the provider.
///
/// `content_excerpt` is a short prefix so the inspector can identify which
/// message this was without duplicating the full transcript.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedRequestMessage {
    pub role: String,
    pub content_excerpt: String,
    pub tool_call_count: i64,
}

/// A read-only description of the actual request surface sent to the provider
/// for one assistant run (item 7a). Produced at the request-assembly seam and
/// persisted on the assistant snapshot, so both the dev inspector (7b) and the
/// user-facing summary (7c) read the same source of truth.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedRequestPayload {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attempt: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_index: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
    /// The system prompt sent (may be `None` for protocols without one).
    pub system: Option<String>,
    /// Composer mode sent in the request (`agent` / `plan` / `ask`).
    pub mode: String,
    pub tools: Vec<PersistedRequestTool>,
    pub messages: Vec<PersistedRequestMessage>,
    /// Short excerpt of the trigger (user) message that started this run.
    pub trigger_excerpt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedChatMessage {
    pub id: String,
    pub role: PersistedChatRole,
    pub content: String,
    pub created_at: String,
    pub sequence: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assistant: Option<PersistedAssistantSnapshot>,
    /// Attachments persisted with a user message (item 5b). `None` for
    /// messages written before the field existed (old transcripts parse, with
    /// no attachments).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attachments: Option<Vec<PersistedChatAttachment>>,
}

impl Default for PersistedChatMessage {
    fn default() -> Self {
        Self {
            id: String::new(),
            role: PersistedChatRole::User,
            content: String::new(),
            created_at: String::new(),
            sequence: 0,
            assistant: None,
            attachments: None,
        }
    }
}

/// A persisted attachment on a user message: a content-addressed image ref
/// (points into the attachment store) plus the display name the user attached.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedChatAttachment {
    /// `sha256:<hex64>` content address of the normalized image object.
    pub sha256: String,
    /// Display name from the attachment candidate (kept for future UI).
    pub name: String,
    /// Canonical media type of the object (`image/png` etc).
    pub media_type: String,
}

impl PersistedChatAttachment {
    /// The pure content-address part stripped of the `sha256:` scheme.
    pub fn content_address(&self) -> &str {
        self.sha256.strip_prefix("sha256:").unwrap_or(&self.sha256)
    }
}

/// Wire DTO: a persisted message plus the row-derived scope, matching the
/// domain `ChatMessage` shape on the wire in camelCase.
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTranscriptPageDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub items: Vec<ChatMessageDto>,
    pub older_cursor: Option<String>,
    pub total: i64,
}

/// Read-only projection over `chatHistorySegment.messages_json`.
#[derive(Debug, Clone)]
pub struct ChatTranscriptStore {
    database_path: PathBuf,
}

impl ChatTranscriptStore {
    pub fn new(database_path: &Path) -> Self {
        Self {
            database_path: database_path.to_path_buf(),
        }
    }

    #[allow(dead_code)]
    pub fn database_path(&self) -> &Path {
        &self.database_path
    }

    pub fn list_messages(
        &self,
        conn: &Connection,
        workspace_path: &str,
        conversation_id: &str,
        cursor: Option<&str>,
        limit: Option<i64>,
    ) -> Result<ChatTranscriptPageDto> {
        // Mock parity validation messages (MockChatTranscriptService).
        let workspace_path = require_text(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id = require_text(conversation_id, "conversation_id", "conversation ID")?;
        let limit = match limit {
            None => DEFAULT_PAGE_SIZE,
            Some(value) if (1..=MAX_PAGE_SIZE).contains(&value) => value,
            Some(_) => {
                return Err(ServiceError::validation(
                    "limit",
                    format!("Chat transcript limit must be between 1 and {MAX_PAGE_SIZE}"),
                )
                .into())
            }
        };
        let cwd_key = workspace_path_key(workspace_path)?;

        // The JOIN enforces workspace isolation: a conversation id from another
        // workspace yields no rows, which is an empty page (Mock parity), not
        // an error.
        let mut stmt = conn
            .prepare(
                "SELECT s.segment_index, s.messages_json
                 FROM chatHistorySegment s
                 JOIN chatHistory c ON c.id = s.conversation_id
                 WHERE c.cwd_key = ?1 AND s.conversation_id = ?2
                 ORDER BY s.segment_index ASC",
            )
            .context("failed to prepare chat transcript segment query")?;
        let rows = stmt
            .query_map(params![cwd_key, conversation_id], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })
            .context("failed to query chat transcript segments")?;
        let segments = rows
            .collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to read chat transcript segment rows")?;

        let mut messages: Vec<PersistedChatMessage> = Vec::new();
        for (segment_index, messages_json) in segments {
            // The serde error detail is intentionally discarded: it can embed
            // payload values (for example unknown enum variants). Only
            // code-owned labels plus conversation id and segment index remain.
            let mut parsed: Vec<PersistedChatMessage> = serde_json::from_str(&messages_json)
                .map_err(|_| {
                    anyhow!(
                        "failed to parse chat transcript segment {segment_index} of conversation {conversation_id}"
                    )
                })?;
            messages.append(&mut parsed);
        }
        messages.sort_by(|left, right| {
            left.sequence
                .cmp(&right.sequence)
                .then_with(|| left.created_at.cmp(&right.created_at))
        });

        let total = messages.len() as i64;
        let end = parse_cursor(cursor, total)?;
        let start = (end - limit).max(0);
        let items = messages
            .into_iter()
            .skip(start as usize)
            .take((end - start) as usize)
            .map(|message| ChatMessageDto {
                id: message.id,
                workspace_path: workspace_path.to_string(),
                conversation_id: conversation_id.to_string(),
                role: message.role,
                content: message.content,
                created_at: message.created_at,
                sequence: message.sequence,
                assistant: message.assistant,
                attachments: message.attachments,
            })
            .collect();

        Ok(ChatTranscriptPageDto {
            workspace_path: workspace_path.to_string(),
            conversation_id: conversation_id.to_string(),
            items,
            older_cursor: (start > 0).then(|| start.to_string()),
            total,
        })
    }
}

fn require_text<'a>(value: &'a str, field: &'static str, label: &str) -> Result<&'a str> {
    let value = value.trim();
    if value.is_empty() {
        return Err(ServiceError::validation(field, format!("{label} is required")).into());
    }
    Ok(value)
}

/// Mock parity cursor: an exclusive-end numeric offset over the flattened
/// per-conversation sequence (backward pagination).
fn parse_cursor(cursor: Option<&str>, total: i64) -> Result<i64> {
    let Some(cursor) = cursor else {
        return Ok(total);
    };
    if cursor.is_empty() || !cursor.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(ServiceError::validation("cursor", "Chat transcript cursor is invalid").into());
    }
    // A numeric cursor too large for i64 is necessarily beyond the
    // conversation; report the same out-of-range failure as the Mock.
    let end = cursor.parse::<i64>().map_err(|_| {
        ServiceError::validation(
            "cursor",
            "Chat transcript cursor is outside the current conversation",
        )
    })?;
    if end > total {
        return Err(ServiceError::validation(
            "cursor",
            "Chat transcript cursor is outside the current conversation",
        )
        .into());
    }
    Ok(end)
}

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 
