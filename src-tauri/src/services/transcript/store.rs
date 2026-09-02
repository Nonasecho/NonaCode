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
mod tests {
    use std::path::Path;

    use rusqlite::{params, Connection};

    use super::{ChatTranscriptStore, PersistedAssistantStatus, PersistedChatRole};
    use crate::{db::migrations::chat_history_migrations, services::error::ServiceError};

    fn migrated_connection() -> anyhow::Result<Connection> {
        let mut conn = Connection::open_in_memory()?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        chat_history_migrations().to_latest(&mut conn)?;
        Ok(conn)
    }

    fn test_store() -> ChatTranscriptStore {
        ChatTranscriptStore::new(Path::new("chat-history.sqlite3"))
    }

    fn test_workspace(name: &str) -> String {
        std::env::temp_dir()
            .join("nonacode-transcript-tests")
            .join(name)
            .to_string_lossy()
            .into_owned()
    }

    fn insert_conversation(conn: &Connection, workspace: &str, conversation_id: &str) {
        let cwd_key = crate::services::workspace::path::workspace_path_key(workspace)
            .expect("workspace path key");
        conn.execute(
            "INSERT INTO chatHistory (
                id, title, provider_id, model, cwd, cwd_key, preview,
                unread_count, is_pinned, created_at, updated_at
            ) VALUES (?1, 'Title', '', '', ?2, ?3, '', 0, 0, ?4, ?4)",
            params![
                conversation_id,
                workspace,
                cwd_key,
                "2026-07-26T00:00:00+00:00"
            ],
        )
        .expect("insert conversation");
    }

    fn insert_segment(
        conn: &Connection,
        conversation_id: &str,
        segment_index: i64,
        messages_json: &str,
    ) {
        conn.execute(
            "INSERT INTO chatHistorySegment (
                conversation_id, segment_index, segment_id, messages_json,
                message_count, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5)",
            params![
                conversation_id,
                segment_index,
                format!("segment-{segment_index}"),
                messages_json,
                "2026-07-26T00:00:00+00:00"
            ],
        )
        .expect("insert segment");
    }

    fn user_message(id: &str, sequence: i64) -> String {
        format!(
            r#"{{"id":"{id}","role":"user","content":"content {sequence}","createdAt":"2026-07-2{sequence}T00:00:00+00:00","sequence":{sequence}}}"#
        )
    }

    const ASSISTANT_MESSAGE: &str = r#"{
        "id": "message-assistant",
        "role": "assistant",
        "content": "assistant markdown",
        "createdAt": "2026-07-26T00:00:05+00:00",
        "sequence": 5,
        "futureField": "ignored",
        "assistant": {
            "triggerMessageId": "message-4",
            "runId": "run-1",
            "attempt": 2,
            "status": "completed",
            "thinking": "thought",
            "modelId": "gpt-5-codex",
            "modeId": "agent",
            "usage": {"inputTokens": 10, "outputTokens": 20, "totalTokens": 30, "elapsedMs": 1200},
            "startedAt": "2026-07-26T00:00:04+00:00",
            "updatedAt": "2026-07-26T00:00:05+00:00",
            "endedAt": null,
            "error": null,
            "toolCalls": [{
                "id": "call-1",
                "assistantMessageId": "message-assistant",
                "runId": "run-1",
                "attempt": 2,
                "tool": {"id": "fs.read", "label": "Read", "description": "Read a file"},
                "inputFields": [{"name": "path", "label": "Path", "value": "README.md", "sensitive": false}],
                "approvalReason": "Reads workspace data",
                "status": "succeeded",
                "requestedAt": "2026-07-26T00:00:04+00:00",
                "decidedAt": "2026-07-26T00:00:04+00:00",
                "startedAt": "2026-07-26T00:00:04+00:00",
                "endedAt": "2026-07-26T00:00:05+00:00",
                "result": {"kind": "success", "summary": "ok", "output": null, "error": null, "durationMs": 40}
            }]
        }
    }"#;

    #[test]
    fn flattens_segments_in_order_with_strictly_increasing_sequence() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("flatten");
        insert_conversation(&conn, &workspace, "conversation-1");
        // Deliberately insert segment 1 before segment 0 to prove ordering
        // comes from segment_index and sequence, not insertion order.
        insert_segment(
            &conn,
            "conversation-1",
            1,
            &format!("[{},{}]", user_message("message-4", 4), ASSISTANT_MESSAGE),
        );
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!(
                "[{},{},{}]",
                user_message("message-3", 3),
                user_message("message-1", 1),
                user_message("message-2", 2)
            ),
        );

        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        assert_eq!(page.total, 5);
        assert_eq!(page.workspace_path, workspace);
        assert_eq!(page.conversation_id, "conversation-1");
        assert_eq!(page.older_cursor, None);
        let sequences: Vec<i64> = page.items.iter().map(|item| item.sequence).collect();
        assert_eq!(sequences, [1, 2, 3, 4, 5]);
        assert!(sequences.windows(2).all(|pair| pair[0] < pair[1]));
        let ids: Vec<&str> = page.items.iter().map(|item| item.id.as_str()).collect();
        assert_eq!(
            ids,
            [
                "message-1",
                "message-2",
                "message-3",
                "message-4",
                "message-assistant"
            ]
        );
        assert!(page.items.iter().all(
            |item| item.workspace_path == workspace && item.conversation_id == "conversation-1"
        ));
        Ok(())
    }

    #[test]
    fn round_trips_an_assistant_snapshot_with_usage_and_tool_calls() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("assistant");
        insert_conversation(&conn, &workspace, "conversation-1");
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!("[{},{}]", user_message("message-4", 4), ASSISTANT_MESSAGE),
        );

        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let assistant_message = page
            .items
            .iter()
            .find(|item| item.id == "message-assistant")
            .expect("assistant message");
        assert_eq!(assistant_message.role, PersistedChatRole::Assistant);
        let snapshot = assistant_message.assistant.as_ref().expect("snapshot");
        assert_eq!(snapshot.status, PersistedAssistantStatus::Completed);
        assert_eq!(snapshot.attempt, 2);
        assert_eq!(snapshot.ended_at, None);
        assert_eq!(snapshot.error, None);
        let usage = snapshot.usage.as_ref().expect("usage");
        assert_eq!(usage.total_tokens, 30);
        let calls = snapshot.tool_calls.as_ref().expect("tool calls");
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].tool.id, "fs.read");
        assert_eq!(calls[0].result.as_ref().expect("result").duration_ms, 40);

        // Serialization round trip stays camelCase and re-parses identically.
        let serialized = serde_json::to_string(&page.items)?;
        assert!(serialized.contains("\"triggerMessageId\""));
        assert!(serialized.contains("\"toolCalls\""));
        assert!(
            serialized.contains("\"awaitingApproval\"") || serialized.contains("\"completed\"")
        );
        let user = page
            .items
            .iter()
            .find(|item| item.id == "message-4")
            .expect("user");
        assert!(user.assistant.is_none());
        assert!(!serde_json::to_string(user)?.contains("\"assistant\""));
        Ok(())
    }

    #[test]
    fn paginates_with_the_mock_exclusive_end_cursor() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("cursor");
        insert_conversation(&conn, &workspace, "conversation-1");
        let messages: Vec<String> = (1..=10)
            .map(|n| user_message(&format!("message-{n}"), n))
            .collect();
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!("[{}]", messages.join(",")),
        );

        // No cursor: tail page, default limit 8, olderCursor = start.
        let tail = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        assert_eq!(tail.total, 10);
        assert_eq!(tail.items.len(), 8);
        assert_eq!(tail.items[0].sequence, 3);
        assert_eq!(tail.items[7].sequence, 10);
        assert_eq!(tail.older_cursor.as_deref(), Some("2"));

        // Middle page.
        let middle =
            store.list_messages(&conn, &workspace, "conversation-1", Some("6"), Some(3))?;
        assert_eq!(
            middle
                .items
                .iter()
                .map(|item| item.sequence)
                .collect::<Vec<_>>(),
            [4, 5, 6]
        );
        assert_eq!(middle.older_cursor.as_deref(), Some("3"));

        // start clamps to 0 and olderCursor becomes None.
        let head = store.list_messages(&conn, &workspace, "conversation-1", Some("2"), Some(5))?;
        assert_eq!(
            head.items
                .iter()
                .map(|item| item.sequence)
                .collect::<Vec<_>>(),
            [1, 2]
        );
        assert_eq!(head.older_cursor, None);

        // Exact-total cursor is valid; zero cursor yields an empty page.
        let exact =
            store.list_messages(&conn, &workspace, "conversation-1", Some("10"), Some(2))?;
        assert_eq!(
            exact
                .items
                .iter()
                .map(|item| item.sequence)
                .collect::<Vec<_>>(),
            [9, 10]
        );
        let zero = store.list_messages(&conn, &workspace, "conversation-1", Some("0"), None)?;
        assert!(zero.items.is_empty());
        assert_eq!(zero.older_cursor, None);
        assert_eq!(zero.total, 10);
        Ok(())
    }

    #[test]
    fn validates_input_limit_and_cursor_with_mock_messages() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("validation");
        insert_conversation(&conn, &workspace, "conversation-1");
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!("[{}]", user_message("message-1", 1)),
        );

        for (raw_workspace, raw_conversation, field, message) in [
            (
                "  ",
                "conversation-1",
                "workspace_path",
                "workspace path is required",
            ),
            (
                workspace.as_str(),
                "  ",
                "conversation_id",
                "conversation ID is required",
            ),
        ] {
            let err = store
                .list_messages(&conn, raw_workspace, raw_conversation, None, None)
                .expect_err("empty input must fail");
            assert!(matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field: f, .. }) if *f == field
            ));
            assert!(err.to_string().contains(message));
        }

        for valid_limit in [1, 50] {
            store.list_messages(&conn, &workspace, "conversation-1", None, Some(valid_limit))?;
        }
        for bad_limit in [0, 51, -1] {
            let err = store
                .list_messages(&conn, &workspace, "conversation-1", None, Some(bad_limit))
                .expect_err("limit outside 1..=50 must fail");
            assert!(err
                .to_string()
                .contains("Chat transcript limit must be between 1 and 50"));
        }

        for bad_cursor in ["abc", "-1", "1.5", ""] {
            let err = store
                .list_messages(&conn, &workspace, "conversation-1", Some(bad_cursor), None)
                .expect_err("non-numeric cursor must fail");
            assert!(err
                .to_string()
                .contains("Chat transcript cursor is invalid"));
        }
        for out_of_range in ["2", "99999999999999999999"] {
            let err = store
                .list_messages(
                    &conn,
                    &workspace,
                    "conversation-1",
                    Some(out_of_range),
                    None,
                )
                .expect_err("cursor beyond total must fail");
            assert!(err
                .to_string()
                .contains("Chat transcript cursor is outside the current conversation"));
            assert!(matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == "cursor"
            ));
        }
        Ok(())
    }

    #[test]
    fn unknown_and_empty_conversations_return_empty_pages() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("empty");
        insert_conversation(&conn, &workspace, "conversation-empty");

        // Conversation without segments and fully unknown conversation both
        // produce an empty page (Mock parity), not an error.
        for conversation in ["conversation-empty", "conversation-missing"] {
            let page = store.list_messages(&conn, &workspace, conversation, None, None)?;
            assert!(page.items.is_empty());
            assert_eq!(page.older_cursor, None);
            assert_eq!(page.total, 0);
        }
        Ok(())
    }

    #[test]
    fn isolates_workspaces_by_cwd_key() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let left = test_workspace("left");
        let right = test_workspace("right");
        insert_conversation(&conn, &left, "conversation-left");
        insert_conversation(&conn, &right, "conversation-right");
        insert_segment(
            &conn,
            "conversation-left",
            0,
            &format!("[{}]", user_message("message-1", 1)),
        );
        insert_segment(
            &conn,
            "conversation-right",
            0,
            &format!("[{}]", user_message("message-2", 1)),
        );

        let left_page = store.list_messages(&conn, &left, "conversation-left", None, None)?;
        assert_eq!(left_page.total, 1);
        assert_eq!(left_page.items[0].id, "message-1");

        // A conversation id from another workspace is invisible: empty page.
        let cross = store.list_messages(&conn, &right, "conversation-left", None, None)?;
        assert!(cross.items.is_empty());
        assert_eq!(cross.total, 0);

        #[cfg(windows)]
        {
            let variant = format!("{}/", left.to_lowercase().replace('\\', "/"));
            let variant_page =
                store.list_messages(&conn, &variant, "conversation-left", None, None)?;
            assert_eq!(variant_page.total, 1);
            assert_eq!(variant_page.items[0].id, "message-1");
        }
        Ok(())
    }

    #[test]
    fn corrupt_segments_fail_without_leaking_payload_content() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("corrupt");

        let cases = [
            ("conversation-not-json", "secret-not-json-payload"),
            (
                "conversation-missing-field",
                r#"[{"id":"secret-message-id","role":"user","content":"secret content","sequence":1}]"#,
            ),
            (
                "conversation-bad-enum",
                r#"[{"id":"m1","role":"secret-role","content":"secret content","createdAt":"2026-07-26T00:00:00+00:00","sequence":1}]"#,
            ),
        ];
        for (index, (conversation_id, payload)) in cases.iter().enumerate() {
            insert_conversation(&conn, &workspace, conversation_id);
            insert_segment(&conn, conversation_id, index as i64, payload);
            let err = store
                .list_messages(&conn, &workspace, conversation_id, None, None)
                .expect_err("corrupt segment must fail");
            let message = format!("{err:#}");
            assert!(message.contains("failed to parse chat transcript segment"));
            assert!(message.contains(*conversation_id));
            assert!(message.contains(&index.to_string()));
            assert!(!message.contains("secret"));
            // Not a typed business error: surfaces as UNKNOWN_ERROR over IPC.
            assert!(err.downcast_ref::<ServiceError>().is_none());
        }
        Ok(())
    }

    /// The request payload rides inside the assistant snapshot JSON (item 7a).
    /// This test proves a snapshot written with the field round-trips through
    /// the transcript read path (the same path the frontend consumes), and
    /// that a legacy snapshot without it still deserializes (`serde(default)`).
    #[test]
    fn round_trips_request_payload_through_assistant_snapshot() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("payload");
        insert_conversation(&conn, &workspace, "conversation-1");

        let with_payload = r#"{
            "id": "message-assistant",
            "role": "assistant",
            "content": "assistant markdown",
            "createdAt": "2026-07-26T00:00:05+00:00",
            "sequence": 5,
            "assistant": {
                "triggerMessageId": "message-4",
                "runId": "run-1",
                "attempt": 2,
                "status": "completed",
                "thinking": "thought",
                "modelId": "gpt-5-codex",
                "modeId": "plan",
                "usage": null,
                "startedAt": "2026-07-26T00:00:04+00:00",
                "updatedAt": "2026-07-26T00:00:05+00:00",
                "endedAt": "2026-07-26T00:00:05+00:00",
                "error": null,
                "toolCalls": [],
                "requestPayload": {
                    "system": "You are NonaCode",
                    "mode": "plan",
                    "tools": [
                        {"name": "filesystem.read", "description": "Read a file", "hasSchema": true},
                        {"name": "filesystem.write", "description": "Write a file", "hasSchema": true}
                    ],
                    "messages": [
                        {"role": "user", "contentExcerpt": "Compacted conversation context", "toolCallCount": 0},
                        {"role": "user", "contentExcerpt": "请帮我修这个 bug", "toolCallCount": 0}
                    ],
                    "triggerExcerpt": "请帮我修这个 bug"
                }
            }
        }"#;
        insert_segment(&conn, "conversation-1", 0, &format!("[{with_payload}]"));

        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let assistant = page
            .items
            .iter()
            .find(|m| m.id == "message-assistant")
            .expect("assistant message present");
        let snapshot = assistant.assistant.as_ref().expect("snapshot present");
        let payload = snapshot
            .request_payload
            .as_ref()
            .expect("request payload present");
        assert_eq!(payload.mode, "plan");
        assert_eq!(payload.system.as_deref(), Some("You are NonaCode"));
        assert_eq!(payload.tools.len(), 2);
        assert_eq!(payload.tools[0].name, "filesystem.read");
        assert!(payload.tools[0].has_schema);
        assert_eq!(payload.messages.len(), 2);
        assert_eq!(payload.messages[1].content_excerpt, "请帮我修这个 bug");
        assert_eq!(payload.messages[1].tool_call_count, 0);
        assert_eq!(payload.trigger_excerpt, "请帮我修这个 bug");
        Ok(())
    }

    /// A snapshot written before item 7 has no `requestPayload` key; it must
    /// still deserialize (the field defaults to `None`) rather than corrupting
    /// the whole segment.
    #[test]
    fn legacy_assistant_snapshot_without_request_payload_still_round_trips() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("legacy-payload");
        insert_conversation(&conn, &workspace, "conversation-1");
        // `ASSISTANT_MESSAGE` predates the requestPayload field.
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!("[{ASSISTANT_MESSAGE}]"),
        );
        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let assistant = page
            .items
            .iter()
            .find(|m| m.id == "message-assistant")
            .expect("assistant message present");
        let snapshot = assistant.assistant.as_ref().expect("snapshot present");
        assert!(snapshot.request_payload.is_none());
        Ok(())
    }

    #[test]
    fn auto_work_assistant_snapshot_without_legacy_mode_still_round_trips() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("auto-work-no-legacy-mode");
        insert_conversation(&conn, &workspace, "conversation-1");
        let auto_work = ASSISTANT_MESSAGE.replace(
            "\n            \"modeId\": \"agent\",",
            "\n            \"taskPolicy\": \"auto-work\",",
        );
        insert_segment(&conn, "conversation-1", 0, &format!("[{auto_work}]"));

        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let snapshot = page.items[0].assistant.as_ref().expect("snapshot present");
        assert_eq!(snapshot.mode_id, None);
        assert_eq!(snapshot.task_policy.as_deref(), Some("auto-work"));
        assert!(!serde_json::to_string(snapshot)?.contains("\"modeId\""));
        Ok(())
    }

    /// The provider's stop reason rides inside the assistant snapshot JSON
    /// (item 2). A snapshot written with the field round-trips through the
    /// transcript read path, and a legacy snapshot without it still
    /// deserializes (`serde(default)`).
    #[test]
    fn round_trips_stop_reason_through_assistant_snapshot() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("stop-reason");
        insert_conversation(&conn, &workspace, "conversation-1");

        let with_stop_reason = r#"{
            "id": "message-assistant",
            "role": "assistant",
            "content": "half a refactor",
            "createdAt": "2026-07-26T00:00:05+00:00",
            "sequence": 5,
            "assistant": {
                "triggerMessageId": "message-4",
                "runId": "run-1",
                "attempt": 2,
                "status": "completed",
                "thinking": "thought",
                "modelId": "gpt-5-codex",
                "modeId": "plan",
                "usage": null,
                "startedAt": "2026-07-26T00:00:04+00:00",
                "updatedAt": "2026-07-26T00:00:05+00:00",
                "endedAt": "2026-07-26T00:00:05+00:00",
                "error": null,
                "toolCalls": [],
                "stopReason": "max_output_tokens"
            }
        }"#;
        insert_segment(&conn, "conversation-1", 0, &format!("[{with_stop_reason}]"));

        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let assistant = page
            .items
            .iter()
            .find(|m| m.id == "message-assistant")
            .expect("assistant message present");
        let snapshot = assistant.assistant.as_ref().expect("snapshot present");
        assert_eq!(snapshot.stop_reason.as_deref(), Some("max_output_tokens"));
        Ok(())
    }

    /// The legacy `ASSISTANT_MESSAGE` has no `stopReason` key; it must still
    /// deserialize (`serde(default)`) rather than corrupting the segment.
    #[test]
    fn legacy_assistant_snapshot_without_stop_reason_still_round_trips() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("legacy-stop-reason");
        insert_conversation(&conn, &workspace, "conversation-1");
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!("[{ASSISTANT_MESSAGE}]"),
        );
        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let assistant = page
            .items
            .iter()
            .find(|m| m.id == "message-assistant")
            .expect("assistant message present");
        let snapshot = assistant.assistant.as_ref().expect("snapshot present");
        assert!(snapshot.stop_reason.is_none());
        Ok(())
    }
}
