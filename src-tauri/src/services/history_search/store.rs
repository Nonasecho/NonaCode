use anyhow::{anyhow, Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
#[cfg(test)]
use std::sync::{Arc, Mutex};

use crate::db::ReadHandle;
use crate::services::{error::ServiceError, workspace::path::workspace_path_key};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorySearchSnippetDto {
    pub text: String,
    pub match_start: i64,
    pub match_end: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryMessageLocatorDto {
    pub conversation_id: String,
    pub message_id: String,
    pub sequence: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorySearchResultDto {
    pub message_id: String,
    pub conversation_id: String,
    pub conversation_title: String,
    pub role: String,
    pub created_at: String,
    pub snippet: HistorySearchSnippetDto,
    pub locator: HistoryMessageLocatorDto,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorySearchPageDto {
    pub workspace_path: String,
    pub query: String,
    pub conversation_id: Option<String>,
    pub items: Vec<HistorySearchResultDto>,
    pub next_cursor: Option<String>,
    pub total: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryMessageDto {
    pub id: String,
    pub workspace_path: String,
    pub conversation_id: String,
    pub role: String,
    pub content: String,
    pub created_at: String,
    pub sequence: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryMessageSegmentDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub conversation_title: String,
    pub target_message_id: String,
    pub messages: Vec<HistoryMessageDto>,
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedChatMessage {
    pub id: String,
    pub role: String,
    pub content: String,
    pub created_at: String,
    pub sequence: i64,
}

#[derive(Debug, Clone)]
pub struct HistorySearchStore {
    reader: ReadHandle,
}

impl HistorySearchStore {
    /// `reader` is the database's pooled read-only handle in production. Tests
    /// hand in a shared in-memory connection, which has no file to open a second
    /// reader against.
    pub fn new(reader: impl Into<ReadHandle>) -> Self {
        Self {
            reader: reader.into(),
        }
    }

    pub fn search(
        &self,
        workspace_path: &str,
        query: &str,
        conversation_id: Option<&str>,
        cursor: Option<&str>,
        limit: Option<i64>,
    ) -> Result<HistorySearchPageDto> {
        // Validation
        let workspace_path = workspace_path.trim();
        if workspace_path.is_empty() {
            return Err(
                ServiceError::validation("workspace_path", "workspace path is required").into(),
            );
        }

        let query = query.trim();
        if query.is_empty() {
            return Err(ServiceError::validation("query", "search query is required").into());
        }

        let limit = limit.unwrap_or(3);
        if !(1..=50).contains(&limit) {
            return Err(ServiceError::validation(
                "limit",
                "History search limit must be between 1 and 50",
            )
            .into());
        }

        let offset = if let Some(cursor_str) = cursor {
            let cursor_str = cursor_str.trim();
            if !cursor_str.chars().all(|c| c.is_ascii_digit()) {
                return Err(
                    ServiceError::validation("cursor", "History search cursor is invalid").into(),
                );
            }
            cursor_str.parse::<i64>().map_err(|_| {
                ServiceError::validation("cursor", "History search cursor is invalid")
            })?
        } else {
            0
        };

        let cwd_key = workspace_path_key(workspace_path)?;
        // Reads run on a pooled read-only connection: a long FTS query no longer
        // holds the writer's mutex.
        let conn = self.reader.lock()?;

        // Get total count - FTS uses cwd_key for workspace scoping
        let total: i64 = {
            let count_sql = if conversation_id.is_some() {
                "SELECT COUNT(*) FROM chatHistoryMessageFts \
                 WHERE chatHistoryMessageFts MATCH ? \
                 AND cwd_key = ? AND role = 'user' AND conversation_id = ?"
            } else {
                "SELECT COUNT(*) FROM chatHistoryMessageFts \
                 WHERE chatHistoryMessageFts MATCH ? \
                 AND cwd_key = ? AND role = 'user'"
            };

            let mut stmt = conn.prepare(count_sql)?;
            let count: i64 = if let Some(conv_id) = conversation_id {
                stmt.query_row(params![query, cwd_key, conv_id], |row| row.get(0))?
            } else {
                stmt.query_row(params![query, cwd_key], |row| row.get(0))?
            };
            count
        };

        // Validate cursor is within range
        if offset >= total && total > 0 {
            return Err(ServiceError::validation(
                "cursor",
                "History search cursor is outside the current result set",
            )
            .into());
        }

        // Return empty page if no results
        if total == 0 {
            return Ok(HistorySearchPageDto {
                workspace_path: workspace_path.to_string(),
                query: query.to_string(),
                conversation_id: conversation_id.map(|s| s.to_string()),
                items: vec![],
                next_cursor: None,
                total: 0,
            });
        }

        // Query results with snippet and conversationTitle JOIN - use cwd_key for workspace scoping
        let search_sql = if conversation_id.is_some() {
            "SELECT \
                 chatHistoryMessageFts.message_id, \
                 chatHistoryMessageFts.conversation_id, \
                 chatHistoryMessageFts.role, \
                 chatHistoryMessageFts.created_at, \
                 chatHistoryMessageFts.segment_index, \
                 chatHistoryMessageFts.message_index, \
                 COALESCE(chatHistory.title, chatHistoryMessageFts.title) AS conversation_title, \
                 snippet(chatHistoryMessageFts, -1, '<mark>', '</mark>', '...', 28) AS snippet_text \
             FROM chatHistoryMessageFts \
             LEFT JOIN chatHistory ON chatHistory.id = chatHistoryMessageFts.conversation_id \
             WHERE chatHistoryMessageFts MATCH ? \
             AND chatHistoryMessageFts.cwd_key = ? \
             AND chatHistoryMessageFts.role = 'user' \
             AND chatHistoryMessageFts.conversation_id = ? \
             ORDER BY rank, \
                      chatHistoryMessageFts.created_at DESC, \
                      chatHistoryMessageFts.conversation_id ASC, \
                      chatHistoryMessageFts.segment_index ASC, \
                      chatHistoryMessageFts.message_index ASC, \
                      chatHistoryMessageFts.message_id ASC \
             LIMIT ? OFFSET ?"
        } else {
            "SELECT \
                 chatHistoryMessageFts.message_id, \
                 chatHistoryMessageFts.conversation_id, \
                 chatHistoryMessageFts.role, \
                 chatHistoryMessageFts.created_at, \
                 chatHistoryMessageFts.segment_index, \
                 chatHistoryMessageFts.message_index, \
                 COALESCE(chatHistory.title, chatHistoryMessageFts.title) AS conversation_title, \
                 snippet(chatHistoryMessageFts, -1, '<mark>', '</mark>', '...', 28) AS snippet_text \
             FROM chatHistoryMessageFts \
             LEFT JOIN chatHistory ON chatHistory.id = chatHistoryMessageFts.conversation_id \
             WHERE chatHistoryMessageFts MATCH ? \
             AND chatHistoryMessageFts.cwd_key = ? \
             AND chatHistoryMessageFts.role = 'user' \
             ORDER BY rank, \
                      chatHistoryMessageFts.created_at DESC, \
                      chatHistoryMessageFts.conversation_id ASC, \
                      chatHistoryMessageFts.segment_index ASC, \
                      chatHistoryMessageFts.message_index ASC, \
                      chatHistoryMessageFts.message_id ASC \
             LIMIT ? OFFSET ?"
        };

        let mut stmt = conn.prepare(search_sql)?;

        let mut items = Vec::new();
        let mut rows = if let Some(conv_id) = conversation_id {
            stmt.query(params![query, cwd_key, conv_id, limit, offset])?
        } else {
            stmt.query(params![query, cwd_key, limit, offset])?
        };

        while let Some(row) = rows.next()? {
            let message_id: String = row.get("message_id")?;
            let conversation_id: String = row.get("conversation_id")?;
            let role: String = row.get("role")?;
            let created_at: String = row.get("created_at")?;
            let segment_index: i64 = row.get("segment_index")?;
            let message_index: i64 = row.get("message_index")?;
            let conversation_title: String = row.get("conversation_title")?;
            let snippet_text: String = row.get("snippet_text")?;
            let sequence =
                persisted_message_sequence(&conn, &conversation_id, segment_index, &message_id)?
                    // Early/stale FTS rows may predate their segment projection. Keep
                    // their legacy locator until a segment exists; once it does, the
                    // persisted message sequence is authoritative.
                    .unwrap_or(segment_index * 1000 + message_index);

            let snippet = parse_snippet(&snippet_text);

            items.push(HistorySearchResultDto {
                message_id: message_id.clone(),
                conversation_id: conversation_id.clone(),
                conversation_title,
                role,
                created_at,
                snippet,
                locator: HistoryMessageLocatorDto {
                    conversation_id,
                    message_id,
                    sequence,
                },
            });
        }

        let next_cursor = if offset + (items.len() as i64) < total {
            Some((offset + items.len() as i64).to_string())
        } else {
            None
        };

        Ok(HistorySearchPageDto {
            workspace_path: workspace_path.to_string(),
            query: query.to_string(),
            conversation_id: conversation_id.map(|s| s.to_string()),
            items,
            next_cursor,
            total,
        })
    }

    pub fn load_segment(
        &self,
        workspace_path: &str,
        conversation_id: &str,
        message_id: &str,
        sequence: i64,
        radius: Option<i64>,
    ) -> Result<HistoryMessageSegmentDto> {
        // Validation
        let workspace_path = workspace_path.trim();
        if workspace_path.is_empty() {
            return Err(
                ServiceError::validation("workspace_path", "workspace path is required").into(),
            );
        }

        let conversation_id = conversation_id.trim();
        if conversation_id.is_empty() {
            return Err(
                ServiceError::validation("conversation_id", "conversation ID is required").into(),
            );
        }

        let message_id = message_id.trim();
        if message_id.is_empty() {
            return Err(ServiceError::validation("message_id", "message ID is required").into());
        }

        let radius = radius.unwrap_or(2);
        if !(0..=10).contains(&radius) {
            return Err(ServiceError::validation(
                "radius",
                "History segment radius must be between 0 and 10",
            )
            .into());
        }

        let cwd_key = workspace_path_key(workspace_path)?;
        let conn = self.reader.lock()?;

        // Verify conversation exists and belongs to workspace
        let conversation_exists: bool = conn
            .query_row(
                "SELECT 1 FROM chatHistory WHERE id = ? AND cwd_key = ?",
                params![conversation_id, cwd_key],
                |_| Ok(true),
            )
            .unwrap_or(false);

        if !conversation_exists {
            return Err(ServiceError::not_found(
                "message",
                format!("History message not found: {}", message_id),
            )
            .into());
        }

        // Fetch conversation title
        let conversation_title: String = {
            let title_sql = "SELECT title FROM chatHistory WHERE id = ?";
            let mut stmt = conn.prepare(title_sql)?;
            stmt.query_row(params![conversation_id], |row| row.get(0))
                .unwrap_or_else(|_| "Untitled Conversation".to_string())
        };

        // Fetch all segments for the conversation (no cwd filter needed, conversation already verified)
        let segment_sql = "SELECT segment_index, messages_json FROM chatHistorySegment \
             WHERE conversation_id = ? \
             ORDER BY segment_index ASC";

        let mut stmt = conn.prepare(segment_sql)?;
        let rows = stmt.query_map(params![conversation_id], |row| {
            Ok((
                row.get::<_, i64>("segment_index")?,
                row.get::<_, String>("messages_json")?,
            ))
        })?;

        // Flatten all messages
        let mut all_messages = Vec::new();
        for row_result in rows {
            let (_segment_index, messages_json) = row_result?;
            let messages: Vec<PersistedChatMessage> =
                serde_json::from_str(&messages_json).context("Failed to parse messages_json")?;
            all_messages.extend(messages);
        }

        // Find target message by id AND sequence
        let target_index = all_messages
            .iter()
            .position(|m| m.id == message_id && m.sequence == sequence)
            .ok_or_else(|| {
                ServiceError::not_found(
                    "message",
                    format!("History message not found: {}", message_id),
                )
            })?;

        // Compute window [target - radius, target + radius + 1]
        let start = ((target_index as i64) - radius).max(0) as usize;
        let end = (((target_index as i64) + radius + 1).min(all_messages.len() as i64)) as usize;
        let window = &all_messages[start..end];

        let messages: Vec<HistoryMessageDto> = window
            .iter()
            .map(|m| HistoryMessageDto {
                id: m.id.clone(),
                workspace_path: workspace_path.to_string(),
                conversation_id: conversation_id.to_string(),
                role: m.role.clone(),
                content: m.content.clone(),
                created_at: m.created_at.clone(),
                sequence: m.sequence,
            })
            .collect();

        Ok(HistoryMessageSegmentDto {
            workspace_path: workspace_path.to_string(),
            conversation_id: conversation_id.to_string(),
            conversation_title,
            target_message_id: message_id.to_string(),
            messages,
        })
    }
}

fn persisted_message_sequence(
    conn: &Connection,
    conversation_id: &str,
    segment_index: i64,
    message_id: &str,
) -> Result<Option<i64>> {
    let messages_json: Option<String> = conn
        .query_row(
            "SELECT messages_json FROM chatHistorySegment
             WHERE conversation_id = ?1 AND segment_index = ?2",
            params![conversation_id, segment_index],
            |row| row.get(0),
        )
        .optional()
        .context("failed to load history search segment")?;
    let Some(messages_json) = messages_json else {
        return Ok(None);
    };

    let messages: Vec<PersistedChatMessage> = serde_json::from_str(&messages_json).map_err(|_| {
        anyhow!(
            "failed to parse history search segment {segment_index} of conversation {conversation_id}"
        )
    })?;
    messages
        .into_iter()
        .find(|message| message.id == message_id)
        .map(|message| Some(message.sequence))
        .ok_or_else(|| {
            ServiceError::not_found(
                "message",
                format!("History message not found: {message_id}"),
            )
            .into()
        })
}

fn parse_snippet(raw: &str) -> HistorySearchSnippetDto {
    let start_tag = "<mark>";
    let end_tag = "</mark>";
    let text = strip_snippet_tags(raw);
    let Some(start_pos) = raw.find(start_tag) else {
        return HistorySearchSnippetDto {
            text,
            match_start: 0,
            match_end: 0,
        };
    };
    let after_start = start_pos + start_tag.len();
    let end_pos = raw[after_start..]
        .find(end_tag)
        .map(|relative| after_start + relative)
        .unwrap_or(raw.len());
    let prefix = strip_snippet_tags(&raw[..start_pos]);
    let matched = strip_snippet_tags(&raw[after_start..end_pos]);
    let match_start = prefix.encode_utf16().count() as i64;
    let match_end = match_start + matched.encode_utf16().count() as i64;

    HistorySearchSnippetDto {
        text,
        match_start,
        match_end,
    }
}

fn strip_snippet_tags(value: &str) -> String {
    value.replace("<mark>", "").replace("</mark>", "")
}

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;

