use anyhow::{anyhow, Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::sync::{Arc, Mutex};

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

#[derive(Debug)]
pub struct HistorySearchStore {
    conn: Arc<Mutex<Connection>>,
}

impl HistorySearchStore {
    pub fn new(conn: Arc<Mutex<Connection>>) -> Self {
        Self { conn }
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
        let conn = self.conn.lock().unwrap();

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
        let conn = self.conn.lock().unwrap();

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
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn test_workspace(name: &str) -> String {
        std::env::temp_dir()
            .join("nonacode-history-search-tests")
            .join(name)
            .to_string_lossy()
            .into_owned()
    }

    fn test_cwd_key(workspace: &str) -> String {
        workspace_path_key(workspace).unwrap()
    }

    fn setup_test_db() -> Arc<Mutex<Connection>> {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign_keys pragma on test db");
        crate::db::migrations::chat_history_migrations()
            .to_latest(&mut conn)
            .expect("apply chat_history migrations on in-memory test db");
        Arc::new(Mutex::new(conn))
    }

    /// Inserts a chatHistory row with all NOT NULL production columns populated.
    /// `provider_id` and `model` use test defaults since history_search queries
    /// do not exercise them.
    #[allow(clippy::too_many_arguments)]
    fn seed_conversation(
        conn: &Connection,
        id: &str,
        cwd: &str,
        cwd_key: &str,
        title: &str,
        created_at: &str,
        updated_at: &str,
    ) {
        conn.execute(
            "INSERT INTO chatHistory \
             (id, title, provider_id, model, session_id, cwd, cwd_key, \
              context_meta_json, active_segment_index, total_segment_count, \
              total_message_count, is_pinned, pinned_at, created_at, updated_at) \
             VALUES (?1, ?2, 'test-provider', 'test-model', NULL, ?3, ?4, \
                     NULL, 0, 0, 0, 0, NULL, ?5, ?6)",
            params![id, title, cwd, cwd_key, created_at, updated_at],
        )
        .expect("insert chatHistory row");
    }

    /// Inserts a chatHistorySegment row matching the production schema
    /// (no `id`, no `cwd` — those columns do not exist in `002_chathistory_segment.sql`).
    fn seed_segment(conn: &Connection, row: &SegmentSeed<'_>) {
        conn.execute(
            "INSERT INTO chatHistorySegment \
             (conversation_id, segment_index, segment_id, summary_json, \
              messages_json, message_count, created_at, updated_at) \
             VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7)",
            params![
                row.conversation_id,
                row.segment_index,
                row.segment_id,
                row.messages_json,
                row.message_count,
                row.created_at,
                row.updated_at
            ],
        )
        .expect("insert chatHistorySegment row");
    }

    /// Bundle of SegmentSeed fields, kept short to keep `seed_segment` arg-list
    /// under clippy's `too_many_arguments` threshold.
    struct SegmentSeed<'a> {
        conversation_id: &'a str,
        segment_index: i64,
        segment_id: &'a str,
        messages_json: &'a str,
        message_count: i64,
        created_at: &'a str,
        updated_at: &'a str,
    }

    #[test]
    fn snippet_offsets_use_tag_free_utf16_code_units() {
        for (raw, text, match_start, match_end) in [
            ("Hello <mark>world</mark>", "Hello world", 6, 11),
            ("前缀<mark>世界</mark>后", "前缀世界后", 2, 4),
            ("A😀<mark>rocket</mark>", "A😀rocket", 3, 9),
            ("A <mark>😀</mark> B", "A 😀 B", 2, 4),
        ] {
            let snippet = parse_snippet(raw);
            assert_eq!(snippet.text, text);
            assert_eq!(snippet.match_start, match_start);
            assert_eq!(snippet.match_end, match_end);
        }
    }

    #[test]
    fn test_search_happy_path() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = test_workspace("search-happy");
        let cwd_key = test_cwd_key(&workspace);

        // Insert test data
        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace,
                &cwd_key,
                "Test Conversation",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            c.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index,
                    message_id, role, title, cwd, cwd_key, body, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    "conv1",
                    0,
                    "seg1",
                    0,
                    "msg1",
                    "user",
                    "Test Conversation",
                    &workspace,
                    &cwd_key,
                    "Hello world",
                    "2024-01-01T00:00:00Z",
                    "2024-01-01T00:00:00Z"
                ],
            )
            .unwrap();
            seed_segment(
                &c,
                &SegmentSeed {
                    conversation_id: "conv1",
                    segment_index: 0,
                    segment_id: "seg1",
                    messages_json: r#"[{"id":"msg1","role":"user","content":"Hello world","createdAt":"2024-01-01T00:00:00Z","sequence":7}]"#,
                    message_count: 1,
                    created_at: "2024-01-01T00:00:00Z",
                    updated_at: "2024-01-01T00:00:00Z",
                },
            );
        }

        let result = store.search(&workspace, "world", None, None, None).unwrap();

        assert_eq!(result.workspace_path, workspace);
        assert_eq!(result.query, "world");
        assert_eq!(result.total, 1);
        assert_eq!(result.items.len(), 1);
        assert_eq!(result.items[0].message_id, "msg1");
        assert_eq!(result.items[0].conversation_title, "Test Conversation");
        assert_eq!(result.items[0].role, "user");
        assert_eq!(result.items[0].locator.sequence, 7);
        assert!(result.items[0].snippet.text.contains("world"));
        assert_eq!(result.next_cursor, None);
    }

    #[test]
    fn test_search_validation_workspace_required() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn);

        let result = store.search("", "query", None, None, None);
        assert!(result.is_err());
        assert_eq!(
            result.unwrap_err().to_string(),
            "workspace path is required"
        );
    }

    #[test]
    fn test_search_validation_query_required() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn);

        let result = store.search(&test_workspace("test"), "", None, None, None);
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().to_string(), "search query is required");
    }

    #[test]
    fn test_search_validation_limit_bounds() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn);

        let result = store.search(&test_workspace("test"), "query", None, None, Some(0));
        assert!(result.is_err());
        assert_eq!(
            result.unwrap_err().to_string(),
            "History search limit must be between 1 and 50"
        );

        let result = store.search(&test_workspace("test"), "query", None, None, Some(51));
        assert!(result.is_err());
        assert_eq!(
            result.unwrap_err().to_string(),
            "History search limit must be between 1 and 50"
        );
    }

    #[test]
    fn test_search_validation_cursor_invalid() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn);

        let result = store.search(&test_workspace("test"), "query", None, Some("abc"), None);
        assert!(result.is_err());
        assert_eq!(
            result.unwrap_err().to_string(),
            "History search cursor is invalid"
        );
    }

    #[test]
    fn test_search_validation_cursor_out_of_range() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = test_workspace("test");
        let cwd_key = test_cwd_key(&workspace);

        // Insert one result
        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace,
                &cwd_key,
                "Test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );
            c.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index,
                    message_id, role, title, cwd, cwd_key, body, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    "conv1",
                    0,
                    "seg1",
                    0,
                    "msg1",
                    "user",
                    "Test",
                    &workspace,
                    &cwd_key,
                    "test",
                    "2024-01-01T00:00:00Z",
                    "2024-01-01T00:00:00Z"
                ],
            )
            .unwrap();
        }

        let result = store.search(&workspace, "test", None, Some("10"), None);
        assert!(result.is_err());
        assert_eq!(
            result.unwrap_err().to_string(),
            "History search cursor is outside the current result set"
        );
    }

    #[test]
    fn test_search_empty_fts() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn);

        let result = store
            .search(&test_workspace("test"), "query", None, None, None)
            .unwrap();
        assert_eq!(result.items.len(), 0);
        assert_eq!(result.total, 0);
        assert_eq!(result.next_cursor, None);
    }

    #[test]
    fn test_search_pagination() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = test_workspace("test");
        let cwd_key = test_cwd_key(&workspace);

        // Insert multiple results
        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace,
                &cwd_key,
                "Test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            for i in 0..5 {
                c.execute(
                    "INSERT INTO chatHistoryMessageFts (
                        conversation_id, segment_index, segment_id, message_index,
                        message_id, role, title, cwd, cwd_key, body, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    params![
                        "conv1",
                        0,
                        "seg1",
                        i,
                        format!("msg{}", i),
                        "user",
                        "Test",
                        &workspace,
                        &cwd_key,
                        "test query",
                        "2024-01-01T00:00:00Z",
                        "2024-01-01T00:00:00Z"
                    ],
                )
                .unwrap();
            }
        }

        // First page
        let page1 = store
            .search(&workspace, "query", None, None, Some(2))
            .unwrap();
        assert_eq!(page1.items.len(), 2);
        assert_eq!(page1.total, 5);
        assert_eq!(page1.next_cursor, Some("2".to_string()));

        // Second page
        let page2 = store
            .search(
                &workspace,
                "query",
                None,
                page1.next_cursor.as_deref(),
                Some(2),
            )
            .unwrap();
        assert_eq!(page2.items.len(), 2);
        assert_eq!(page2.total, 5);
        assert_eq!(page2.next_cursor, Some("4".to_string()));

        // Last page
        let page3 = store
            .search(
                &workspace,
                "query",
                None,
                page2.next_cursor.as_deref(),
                Some(2),
            )
            .unwrap();
        assert_eq!(page3.items.len(), 1);
        assert_eq!(page3.total, 5);
        assert_eq!(page3.next_cursor, None);
        assert_eq!(
            page1
                .items
                .iter()
                .chain(page2.items.iter())
                .chain(page3.items.iter())
                .map(|item| item.message_id.as_str())
                .collect::<Vec<_>>(),
            ["msg0", "msg1", "msg2", "msg3", "msg4"],
        );
    }

    #[test]
    fn test_search_workspace_isolation() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace1 = test_workspace("workspace1");
        let workspace2 = test_workspace("workspace2");
        let cwd_key1 = test_cwd_key(&workspace1);
        let cwd_key2 = test_cwd_key(&workspace2);

        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace1,
                &cwd_key1,
                "Test1",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );
            seed_conversation(
                &c,
                "conv2",
                &workspace2,
                &cwd_key2,
                "Test2",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            c.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index,
                    message_id, role, title, cwd, cwd_key, body, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    "conv1",
                    0,
                    "seg1",
                    0,
                    "msg1",
                    "user",
                    "Test1",
                    &workspace1,
                    &cwd_key1,
                    "test",
                    "2024-01-01T00:00:00Z",
                    "2024-01-01T00:00:00Z"
                ],
            )
            .unwrap();

            c.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index,
                    message_id, role, title, cwd, cwd_key, body, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    "conv2",
                    0,
                    "seg1",
                    0,
                    "msg2",
                    "user",
                    "Test2",
                    &workspace2,
                    &cwd_key2,
                    "test",
                    "2024-01-01T00:00:00Z",
                    "2024-01-01T00:00:00Z"
                ],
            )
            .unwrap();
        }

        let result = store.search(&workspace1, "test", None, None, None).unwrap();
        assert_eq!(result.total, 1);
        assert_eq!(result.items[0].message_id, "msg1");
    }

    #[test]
    fn test_search_workspace_isolation_windows_paths() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = "C:/Users/Test";
        let cwd_key = test_cwd_key(workspace);

        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                workspace,
                &cwd_key,
                "Test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            // Insert with forward slash path (matches workspace normalization)
            c.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index,
                    message_id, role, title, cwd, cwd_key, body, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    "conv1",
                    0,
                    "seg1",
                    0,
                    "msg1",
                    "user",
                    "Test",
                    workspace,
                    &cwd_key,
                    "test",
                    "2024-01-01T00:00:00Z",
                    "2024-01-01T00:00:00Z"
                ],
            )
            .unwrap();
        }

        // Query with backslash path should match (Windows normalization)
        #[cfg(target_os = "windows")]
        {
            let result = store
                .search("C:\\Users\\Test", "test", None, None, None)
                .unwrap();
            assert_eq!(result.total, 1);
            assert_eq!(result.items[0].message_id, "msg1");
        }
    }

    #[test]
    fn test_search_role_filter() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = test_workspace("test");
        let cwd_key = test_cwd_key(&workspace);

        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace,
                &cwd_key,
                "Test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            c.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index,
                    message_id, role, title, cwd, cwd_key, body, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    "conv1",
                    0,
                    "seg1",
                    0,
                    "msg1",
                    "user",
                    "Test",
                    &workspace,
                    &cwd_key,
                    "test",
                    "2024-01-01T00:00:00Z",
                    "2024-01-01T00:00:00Z"
                ],
            )
            .unwrap();

            c.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index,
                    message_id, role, title, cwd, cwd_key, body, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    "conv1",
                    0,
                    "seg1",
                    1,
                    "msg2",
                    "assistant",
                    "Test",
                    &workspace,
                    &cwd_key,
                    "test",
                    "2024-01-01T00:00:00Z",
                    "2024-01-01T00:00:00Z"
                ],
            )
            .unwrap();
        }

        let result = store.search(&workspace, "test", None, None, None).unwrap();
        assert_eq!(result.total, 1);
        assert_eq!(result.items[0].role, "user");
    }

    #[test]
    fn test_search_conversation_scoping() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = test_workspace("test");
        let cwd_key = test_cwd_key(&workspace);

        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace,
                &cwd_key,
                "Test1",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );
            seed_conversation(
                &c,
                "conv2",
                &workspace,
                &cwd_key,
                "Test2",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            c.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index,
                    message_id, role, title, cwd, cwd_key, body, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    "conv1",
                    0,
                    "seg1",
                    0,
                    "msg1",
                    "user",
                    "Test1",
                    &workspace,
                    &cwd_key,
                    "test",
                    "2024-01-01T00:00:00Z",
                    "2024-01-01T00:00:00Z"
                ],
            )
            .unwrap();

            c.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index,
                    message_id, role, title, cwd, cwd_key, body, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    "conv2",
                    0,
                    "seg1",
                    0,
                    "msg2",
                    "user",
                    "Test2",
                    &workspace,
                    &cwd_key,
                    "test",
                    "2024-01-01T00:00:00Z",
                    "2024-01-01T00:00:00Z"
                ],
            )
            .unwrap();
        }

        let result = store
            .search(&workspace, "test", Some("conv1"), None, None)
            .unwrap();
        assert_eq!(result.total, 1);
        assert_eq!(result.items[0].conversation_id, "conv1");
    }

    #[test]
    fn test_load_segment_happy_path() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = test_workspace("test");
        let cwd_key = test_cwd_key(&workspace);

        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace,
                &cwd_key,
                "Test Conversation",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            let messages_json = r#"[
                {"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0},
                {"id":"msg2","role":"assistant","content":"Hi","createdAt":"2024-01-01T00:01:00Z","sequence":1},
                {"id":"msg3","role":"user","content":"How are you?","createdAt":"2024-01-01T00:02:00Z","sequence":2}
            ]"#;

            seed_segment(
                &c,
                &SegmentSeed {
                    conversation_id: "conv1",
                    segment_index: 0,
                    segment_id: "seg1",
                    messages_json,
                    message_count: 3,
                    created_at: "2024-01-01T00:00:00Z",
                    updated_at: "2024-01-01T00:00:00Z",
                },
            );
        }

        let result = store
            .load_segment(&test_workspace("test"), "conv1", "msg2", 1, Some(1))
            .unwrap();
        assert_eq!(result.conversation_title, "Test Conversation");
        assert_eq!(result.target_message_id, "msg2");
        assert_eq!(result.messages.len(), 3); // radius 1: msg1, msg2, msg3
        assert_eq!(result.messages[0].id, "msg1");
        assert_eq!(result.messages[1].id, "msg2");
        assert_eq!(result.messages[2].id, "msg3");
    }

    #[test]
    fn test_load_segment_validation_workspace_required() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn);

        let result = store.load_segment("", "conv1", "msg1", 0, None);
        assert!(result.is_err());
        assert_eq!(
            result.unwrap_err().to_string(),
            "workspace path is required"
        );
    }

    #[test]
    fn test_load_segment_validation_conversation_required() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn);

        let result = store.load_segment(&test_workspace("test"), "", "msg1", 0, None);
        assert!(result.is_err());
        assert_eq!(
            result.unwrap_err().to_string(),
            "conversation ID is required"
        );
    }

    #[test]
    fn test_load_segment_validation_message_required() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn);

        let result = store.load_segment(&test_workspace("test"), "conv1", "", 0, None);
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().to_string(), "message ID is required");
    }

    #[test]
    fn test_load_segment_validation_radius_bounds() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn);

        let result = store.load_segment(&test_workspace("test"), "conv1", "msg1", 0, Some(-1));
        assert!(result.is_err());
        assert_eq!(
            result.unwrap_err().to_string(),
            "History segment radius must be between 0 and 10"
        );

        let result = store.load_segment(&test_workspace("test"), "conv1", "msg1", 0, Some(11));
        assert!(result.is_err());
        assert_eq!(
            result.unwrap_err().to_string(),
            "History segment radius must be between 0 and 10"
        );
    }

    #[test]
    fn test_load_segment_not_found() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = test_workspace("test");
        let cwd_key = test_cwd_key(&workspace);

        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace,
                &cwd_key,
                "Test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            let messages_json = r#"[{"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0}]"#;
            seed_segment(
                &c,
                &SegmentSeed {
                    conversation_id: "conv1",
                    segment_index: 0,
                    segment_id: "seg1",
                    messages_json,
                    message_count: 1,
                    created_at: "2024-01-01T00:00:00Z",
                    updated_at: "2024-01-01T00:00:00Z",
                },
            );
        }

        let result = store.load_segment(&workspace, "conv1", "nonexistent", 99, None);
        assert!(result.is_err());
        assert_eq!(
            result.unwrap_err().to_string(),
            "History message not found: nonexistent"
        );
    }

    #[test]
    fn test_load_segment_radius_zero() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = test_workspace("test");
        let cwd_key = test_cwd_key(&workspace);

        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace,
                &cwd_key,
                "Test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            let messages_json = r#"[
                {"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0},
                {"id":"msg2","role":"assistant","content":"Hi","createdAt":"2024-01-01T00:01:00Z","sequence":1},
                {"id":"msg3","role":"user","content":"How are you?","createdAt":"2024-01-01T00:02:00Z","sequence":2}
            ]"#;

            seed_segment(
                &c,
                &SegmentSeed {
                    conversation_id: "conv1",
                    segment_index: 0,
                    segment_id: "seg1",
                    messages_json,
                    message_count: 3,
                    created_at: "2024-01-01T00:00:00Z",
                    updated_at: "2024-01-01T00:00:00Z",
                },
            );
        }

        let result = store
            .load_segment(&workspace, "conv1", "msg2", 1, Some(0))
            .unwrap();
        assert_eq!(result.messages.len(), 1); // Only the target message
        assert_eq!(result.messages[0].id, "msg2");
    }

    #[test]
    fn test_load_segment_radius_clamp_start() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = test_workspace("test");
        let cwd_key = test_cwd_key(&workspace);

        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace,
                &cwd_key,
                "Test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            let messages_json = r#"[
                {"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0},
                {"id":"msg2","role":"assistant","content":"Hi","createdAt":"2024-01-01T00:01:00Z","sequence":1}
            ]"#;

            seed_segment(
                &c,
                &SegmentSeed {
                    conversation_id: "conv1",
                    segment_index: 0,
                    segment_id: "seg1",
                    messages_json,
                    message_count: 2,
                    created_at: "2024-01-01T00:00:00Z",
                    updated_at: "2024-01-01T00:00:00Z",
                },
            );
        }

        let result = store
            .load_segment(&workspace, "conv1", "msg1", 0, Some(5))
            .unwrap();
        assert_eq!(result.messages.len(), 2); // Clamped to available messages
        assert_eq!(result.messages[0].id, "msg1");
    }

    #[test]
    fn test_load_segment_radius_clamp_end() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = test_workspace("test");
        let cwd_key = test_cwd_key(&workspace);

        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace,
                &cwd_key,
                "Test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            let messages_json = r#"[
                {"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0},
                {"id":"msg2","role":"assistant","content":"Hi","createdAt":"2024-01-01T00:01:00Z","sequence":1}
            ]"#;

            seed_segment(
                &c,
                &SegmentSeed {
                    conversation_id: "conv1",
                    segment_index: 0,
                    segment_id: "seg1",
                    messages_json,
                    message_count: 2,
                    created_at: "2024-01-01T00:00:00Z",
                    updated_at: "2024-01-01T00:00:00Z",
                },
            );
        }

        let result = store
            .load_segment(&workspace, "conv1", "msg2", 1, Some(5))
            .unwrap();
        assert_eq!(result.messages.len(), 2); // Clamped to available messages
    }

    #[test]
    fn test_load_segment_radius_max() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace = test_workspace("test");
        let cwd_key = test_cwd_key(&workspace);

        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace,
                &cwd_key,
                "Test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            let messages_json = r#"[
                {"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0},
                {"id":"msg2","role":"assistant","content":"Hi","createdAt":"2024-01-01T00:01:00Z","sequence":1}
            ]"#;

            seed_segment(
                &c,
                &SegmentSeed {
                    conversation_id: "conv1",
                    segment_index: 0,
                    segment_id: "seg1",
                    messages_json,
                    message_count: 2,
                    created_at: "2024-01-01T00:00:00Z",
                    updated_at: "2024-01-01T00:00:00Z",
                },
            );
        }

        let result = store
            .load_segment(&workspace, "conv1", "msg2", 1, Some(10))
            .unwrap();
        assert_eq!(result.messages.len(), 2);
    }

    #[test]
    fn test_load_segment_workspace_isolation() {
        let conn = setup_test_db();
        let store = HistorySearchStore::new(conn.clone());
        let workspace1 = test_workspace("workspace1");
        let cwd_key1 = test_cwd_key(&workspace1);
        let workspace2 = test_workspace("workspace2");
        let cwd_key2 = test_cwd_key(&workspace2);

        {
            let c = conn.lock().unwrap();
            seed_conversation(
                &c,
                "conv1",
                &workspace1,
                &cwd_key1,
                "Test1",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );
            seed_conversation(
                &c,
                "conv2",
                &workspace2,
                &cwd_key2,
                "Test2",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z",
            );

            let messages_json1 = r#"[{"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0}]"#;
            seed_segment(
                &c,
                &SegmentSeed {
                    conversation_id: "conv1",
                    segment_index: 0,
                    segment_id: "seg1",
                    messages_json: messages_json1,
                    message_count: 1,
                    created_at: "2024-01-01T00:00:00Z",
                    updated_at: "2024-01-01T00:00:00Z",
                },
            );

            let messages_json2 = r#"[{"id":"msg2","role":"user","content":"Hi","createdAt":"2024-01-01T00:00:00Z","sequence":0}]"#;
            seed_segment(
                &c,
                &SegmentSeed {
                    conversation_id: "conv2",
                    segment_index: 0,
                    segment_id: "seg2",
                    messages_json: messages_json2,
                    message_count: 1,
                    created_at: "2024-01-01T00:00:00Z",
                    updated_at: "2024-01-01T00:00:00Z",
                },
            );
        }

        // Should only find msg1 in workspace1
        let result = store
            .load_segment(&workspace1, "conv1", "msg1", 0, None)
            .unwrap();
        assert_eq!(result.messages.len(), 1);
        assert_eq!(result.messages[0].id, "msg1");

        // Should not find msg1 when querying wrong workspace
        let result = store.load_segment(&workspace2, "conv1", "msg1", 0, None);
        assert!(result.is_err());
    }

    #[test]
    fn setup_uses_real_migration_schema() {
        // Sentinel: prevent drift back to the hand-crafted divergent schema.
        // chatHistorySegment must mirror `002_chathistory_segment.sql`: composite
        // PK on (conversation_id, segment_index), UNIQUE (conversation_id, segment_id),
        // FK to chatHistory(id), and NO legacy `id TEXT PRIMARY KEY` / `cwd TEXT NOT NULL`.
        let conn = setup_test_db();
        let c = conn.lock().unwrap();

        let segment_sql: String = c
            .query_row(
                "SELECT sql FROM sqlite_master \
                 WHERE type = 'table' AND name = 'chatHistorySegment'",
                [],
                |row| row.get(0),
            )
            .expect("query chatHistorySegment schema");

        assert!(
            segment_sql.contains("PRIMARY KEY (conversation_id, segment_index)"),
            "chatHistorySegment must have composite PK; got: {segment_sql}"
        );
        assert!(
            segment_sql.contains("UNIQUE (conversation_id, segment_id)"),
            "chatHistorySegment must have UNIQUE on (conversation_id, segment_id); got: {segment_sql}"
        );
        assert!(
            segment_sql.contains("REFERENCES chatHistory(id)"),
            "chatHistorySegment must have FK to chatHistory; got: {segment_sql}"
        );
        assert!(
            !segment_sql.contains("id TEXT PRIMARY KEY"),
            "chatHistorySegment must NOT have legacy `id TEXT PRIMARY KEY` column; got: {segment_sql}"
        );
        assert!(
            !segment_sql.contains("cwd TEXT NOT NULL"),
            "chatHistorySegment must NOT have legacy `cwd TEXT NOT NULL` column; got: {segment_sql}"
        );
        assert!(
            segment_sql.contains("summary_json TEXT"),
            "chatHistorySegment must expose nullable summary_json; got: {segment_sql}"
        );

        // Sanity: chatHistory must carry production NOT NULL columns that the old
        // hand-crafted schema omitted.
        let history_sql: String = c
            .query_row(
                "SELECT sql FROM sqlite_master \
                 WHERE type = 'table' AND name = 'chatHistory'",
                [],
                |row| row.get(0),
            )
            .expect("query chatHistory schema");
        for required in [
            "provider_id TEXT NOT NULL",
            "model TEXT NOT NULL",
            "created_at TEXT NOT NULL",
            "updated_at TEXT NOT NULL",
        ] {
            assert!(
                history_sql.contains(required),
                "chatHistory must include `{required}`; got: {history_sql}"
            );
        }
    }
}
