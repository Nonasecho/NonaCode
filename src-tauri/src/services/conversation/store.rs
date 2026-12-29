use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
use uuid::Uuid;

use crate::services::{error::ServiceError, workspace::path::workspace_path_key};

const DEFAULT_PAGE_SIZE: i64 = 4;
const MAX_PAGE_SIZE: i64 = 50;
const DEFAULT_CONVERSATION_TITLE: &str = "新建会话";
const DEFAULT_CONVERSATION_PREVIEW: &str = "从这里开始新的工作记录";
const CONVERSATION_TITLE_MAX_CHARS: usize = 40;

pub(crate) fn conversation_title_from_first_message(content: &str) -> String {
    let normalized = content.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.is_empty() {
        return DEFAULT_CONVERSATION_TITLE.to_string();
    }
    let mut chars = normalized.chars();
    let title: String = chars.by_ref().take(CONVERSATION_TITLE_MAX_CHARS).collect();
    if chars.next().is_some() {
        format!("{title}…")
    } else {
        title
    }
}

/// Mock parity ordering: pinned first, most recently updated first, id as the
/// stable tiebreak. Ids are ASCII UUIDs, so BINARY collation matches the
/// Mock's localeCompare tiebreak in practice.
const SUMMARY_ORDER: &str = "ORDER BY c.is_pinned DESC, c.updated_at DESC, c.id ASC";

const SUMMARY_COLUMNS: &str = "c.id, c.cwd, c.title, c.preview, c.created_at, c.updated_at, \
     c.is_pinned, c.unread_count, \
     EXISTS(SELECT 1 FROM chatHistoryShare s WHERE s.conversation_id = c.id)";

#[derive(Debug, Clone)]
pub struct ConversationCatalogStore {
    database_path: PathBuf,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSummaryDto {
    pub id: String,
    pub workspace_path: String,
    pub title: String,
    pub preview: String,
    pub created_at: String,
    pub updated_at: String,
    pub pinned: bool,
    pub unread_count: i64,
    pub share_state: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationPageDto {
    pub workspace_path: String,
    pub items: Vec<ConversationSummaryDto>,
    pub active_conversation_id: Option<String>,
    pub next_cursor: Option<String>,
    pub total: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationDeleteResultDto {
    pub removed_conversation_id: String,
    pub active_conversation_id: Option<String>,
}

impl ConversationCatalogStore {
    pub fn new(database_path: &Path) -> Self {
        Self {
            database_path: database_path.to_path_buf(),
        }
    }

    #[allow(dead_code)]
    pub fn database_path(&self) -> &Path {
        &self.database_path
    }

    pub fn list(
        &self,
        conn: &Connection,
        workspace_path: &str,
        cursor: Option<&str>,
        limit: Option<i64>,
    ) -> Result<ConversationPageDto> {
        let workspace_path = require_workspace_path(workspace_path)?;
        let limit = match limit {
            None => DEFAULT_PAGE_SIZE,
            Some(value) if (1..=MAX_PAGE_SIZE).contains(&value) => value,
            Some(_) => {
                return Err(ServiceError::validation(
                    "limit",
                    format!("Conversation page limit must be between 1 and {MAX_PAGE_SIZE}"),
                )
                .into())
            }
        };
        let cwd_key = workspace_path_key(workspace_path)?;

        let total: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM chatHistory c WHERE c.cwd_key = ?1",
                params![cwd_key],
                |row| row.get(0),
            )
            .context("failed to count workspace conversations")?;
        let offset = parse_cursor(cursor)?;
        if offset > total {
            return Err(ServiceError::validation(
                "cursor",
                "Conversation cursor is outside the current catalog",
            )
            .into());
        }

        let sql = format!(
            "SELECT {SUMMARY_COLUMNS} FROM chatHistory c
             WHERE c.cwd_key = ?1
             {SUMMARY_ORDER}
             LIMIT ?2 OFFSET ?3"
        );
        let mut stmt = conn
            .prepare(&sql)
            .context("failed to prepare conversation list query")?;
        let rows = stmt
            .query_map(params![cwd_key, limit, offset], read_conversation_summary)
            .context("failed to query workspace conversations")?;
        let items: Vec<ConversationSummaryDto> = rows
            .collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to read workspace conversation rows")?
            .into_iter()
            .map(|summary| project_conversation_summary(summary, workspace_path))
            .collect();

        let active_conversation_id = query_active_conversation(conn, &cwd_key)?;
        let next_offset = offset + items.len() as i64;
        let next_cursor = if next_offset < total {
            Some(next_offset.to_string())
        } else {
            None
        };

        Ok(ConversationPageDto {
            workspace_path: workspace_path.to_string(),
            items,
            active_conversation_id,
            next_cursor,
            total,
        })
    }

    pub fn select(
        &self,
        conn: &mut Connection,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<ConversationSummaryDto> {
        let workspace_path = require_workspace_path(workspace_path)?;
        let conversation_id = require_conversation_id(conversation_id)?;
        let cwd_key = workspace_path_key(workspace_path)?;

        let tx = conn
            .transaction()
            .context("failed to start conversation select transaction")?;
        ensure_conversation_exists(&tx, &cwd_key, conversation_id)?;
        tx.execute(
            "UPDATE chatHistory SET unread_count = 0 WHERE id = ?1",
            params![conversation_id],
        )
        .context("failed to reset conversation unread count")?;
        upsert_active_conversation(&tx, &cwd_key, conversation_id)?;
        let summary = load_conversation_summary(&tx, conversation_id)?;
        tx.commit()
            .context("failed to commit conversation select transaction")?;
        Ok(project_conversation_summary(summary, workspace_path))
    }

    pub fn create(
        &self,
        conn: &mut Connection,
        workspace_path: &str,
        title: Option<&str>,
    ) -> Result<ConversationSummaryDto> {
        let tx = conn
            .transaction()
            .context("failed to start conversation create transaction")?;
        let summary = create_conversation_in_transaction(&tx, workspace_path, title)?;
        tx.commit()
            .context("failed to commit conversation create transaction")?;
        Ok(summary)
    }

    pub fn rename(
        &self,
        conn: &mut Connection,
        workspace_path: &str,
        conversation_id: &str,
        title: &str,
    ) -> Result<ConversationSummaryDto> {
        let workspace_path = require_workspace_path(workspace_path)?;
        let conversation_id = require_conversation_id(conversation_id)?;
        let title = title.trim();
        if title.is_empty() {
            return Err(ServiceError::validation("title", "conversation title is required").into());
        }
        let cwd_key = workspace_path_key(workspace_path)?;
        let now = now_iso();

        let tx = conn
            .transaction()
            .context("failed to start conversation rename transaction")?;
        let updated = tx
            .execute(
                "UPDATE chatHistory SET title = ?3, updated_at = ?4
                 WHERE id = ?1 AND cwd_key = ?2",
                params![conversation_id, cwd_key, title, now],
            )
            .context("failed to rename conversation")?;
        if updated == 0 {
            return Err(conversation_not_found(conversation_id).into());
        }
        let summary = load_conversation_summary(&tx, conversation_id)?;
        tx.commit()
            .context("failed to commit conversation rename transaction")?;
        Ok(project_conversation_summary(summary, workspace_path))
    }

    pub fn set_pinned(
        &self,
        conn: &mut Connection,
        workspace_path: &str,
        conversation_id: &str,
        pinned: bool,
    ) -> Result<ConversationSummaryDto> {
        let workspace_path = require_workspace_path(workspace_path)?;
        let conversation_id = require_conversation_id(conversation_id)?;
        let cwd_key = workspace_path_key(workspace_path)?;
        let now = now_iso();
        let pinned_at = pinned.then(|| now.clone());

        let tx = conn
            .transaction()
            .context("failed to start conversation pin transaction")?;
        let updated = tx
            .execute(
                "UPDATE chatHistory SET is_pinned = ?3, pinned_at = ?4, updated_at = ?5
                 WHERE id = ?1 AND cwd_key = ?2",
                params![conversation_id, cwd_key, i64::from(pinned), pinned_at, now],
            )
            .context("failed to update conversation pin state")?;
        if updated == 0 {
            return Err(conversation_not_found(conversation_id).into());
        }
        let summary = load_conversation_summary(&tx, conversation_id)?;
        tx.commit()
            .context("failed to commit conversation pin transaction")?;
        Ok(project_conversation_summary(summary, workspace_path))
    }

    pub fn set_shared(
        &self,
        conn: &mut Connection,
        workspace_path: &str,
        conversation_id: &str,
        shared: bool,
    ) -> Result<ConversationSummaryDto> {
        let workspace_path = require_workspace_path(workspace_path)?;
        let conversation_id = require_conversation_id(conversation_id)?;
        let cwd_key = workspace_path_key(workspace_path)?;
        let now = now_iso();

        let tx = conn
            .transaction()
            .context("failed to start conversation share transaction")?;
        let updated = tx
            .execute(
                "UPDATE chatHistory SET updated_at = ?3 WHERE id = ?1 AND cwd_key = ?2",
                params![conversation_id, cwd_key, now],
            )
            .context("failed to touch conversation share state")?;
        if updated == 0 {
            return Err(conversation_not_found(conversation_id).into());
        }
        if shared {
            tx.execute(
                "INSERT INTO chatHistoryShare (conversation_id, share_token, shared_at)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(conversation_id) DO UPDATE SET shared_at = excluded.shared_at",
                params![conversation_id, Uuid::new_v4().to_string(), now],
            )
            .context("failed to upsert conversation share row")?;
        } else {
            tx.execute(
                "DELETE FROM chatHistoryShare WHERE conversation_id = ?1",
                params![conversation_id],
            )
            .context("failed to delete conversation share row")?;
        }
        let summary = load_conversation_summary(&tx, conversation_id)?;
        tx.commit()
            .context("failed to commit conversation share transaction")?;
        Ok(project_conversation_summary(summary, workspace_path))
    }

    pub fn delete(
        &self,
        conn: &mut Connection,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<ConversationDeleteResultDto> {
        let workspace_path = require_workspace_path(workspace_path)?;
        let conversation_id = require_conversation_id(conversation_id)?;
        let cwd_key = workspace_path_key(workspace_path)?;

        let tx = conn
            .transaction()
            .context("failed to start conversation delete transaction")?;
        ensure_conversation_exists(&tx, &cwd_key, conversation_id)?;
        let bound_worktree_path =
            super::git_binding::query_bound_worktree_path(&tx, conversation_id);
        let was_active =
            query_active_conversation(&tx, &cwd_key)?.as_deref() == Some(conversation_id);

        // AppDatabase connections enable PRAGMA foreign_keys = ON
        // (db/connection.rs), so segment/share/active rows would already
        // cascade. The deletes below stay explicit so cleanup does not depend
        // on connection configuration, and because the FTS virtual tables have
        // no foreign keys at all.
        for sql in [
            "DELETE FROM conversation_git_binding WHERE conversation_id = ?1",
            "DELETE FROM cli_conversation_session WHERE conversation_id = ?1",
            "DELETE FROM chatHistorySegment WHERE conversation_id = ?1",
            "DELETE FROM chatHistoryMessageFts WHERE conversation_id = ?1",
            "DELETE FROM chatHistorySegmentFts WHERE conversation_id = ?1",
            "DELETE FROM chatHistoryFtsSegmentIndex WHERE conversation_id = ?1",
            "DELETE FROM chatHistoryShare WHERE conversation_id = ?1",
            "DELETE FROM chatHistoryActiveConversation WHERE conversation_id = ?1",
            "DELETE FROM chatHistory WHERE id = ?1",
        ] {
            tx.execute(sql, params![conversation_id])
                .context("failed to delete conversation data")?;
        }

        let active_conversation_id = if was_active {
            let sql = format!(
                "SELECT c.id FROM chatHistory c WHERE c.cwd_key = ?1 {SUMMARY_ORDER} LIMIT 1"
            );
            let next: Option<String> = tx
                .query_row(&sql, params![cwd_key], |row| row.get(0))
                .optional()
                .context("failed to query next active conversation")?;
            if let Some(next_id) = next.as_deref() {
                upsert_active_conversation(&tx, &cwd_key, next_id)?;
            }
            next
        } else {
            query_active_conversation(&tx, &cwd_key)?
        };
        tx.commit()
            .context("failed to commit conversation delete transaction")?;

        if let Some(wt_path) = bound_worktree_path {
            super::git_binding::cleanup_worktree_on_conversation_delete(
                &self.worktrees_root(),
                Path::new(workspace_path),
                Path::new(&wt_path),
            );
        }

        Ok(ConversationDeleteResultDto {
            removed_conversation_id: conversation_id.to_string(),
            active_conversation_id,
        })
    }
}

/// Inserts a conversation and selects it using the caller's transaction.
/// Chat Composer uses this to keep lazy conversation creation and the first
/// message in one SQLite commit; catalog creation wraps the same helper in its
/// own transaction.
pub(crate) fn create_conversation_in_transaction(
    conn: &Connection,
    workspace_path: &str,
    title: Option<&str>,
) -> Result<ConversationSummaryDto> {
    let workspace_path = require_workspace_path(workspace_path)?;
    let title = match title {
        None => DEFAULT_CONVERSATION_TITLE.to_string(),
        Some(value) => {
            let value = value.trim();
            if value.is_empty() {
                return Err(
                    ServiceError::validation("title", "conversation title is required").into(),
                );
            }
            value.to_string()
        }
    };
    let cwd_key = workspace_path_key(workspace_path)?;
    let conversation_id = Uuid::new_v4().to_string();
    let now = now_iso();

    // provider_id/model are NOT NULL in the v1 schema but a catalog-created
    // conversation has no first message yet, so both are recorded as empty
    // placeholders until the first chat turn assigns real values.
    conn.execute(
        "INSERT INTO chatHistory (
            id, title, provider_id, model, cwd, cwd_key, preview,
            unread_count, is_pinned, created_at, updated_at
        ) VALUES (?1, ?2, '', '', ?3, ?4, ?5, 0, 0, ?6, ?6)",
        params![
            conversation_id,
            title,
            workspace_path,
            cwd_key,
            DEFAULT_CONVERSATION_PREVIEW,
            now
        ],
    )
    .context("failed to insert conversation row")?;
    upsert_active_conversation(conn, &cwd_key, &conversation_id)?;
    load_projected_conversation_summary(conn, &conversation_id, workspace_path)
}

pub(crate) fn load_projected_conversation_summary(
    conn: &Connection,
    conversation_id: &str,
    workspace_path: &str,
) -> Result<ConversationSummaryDto> {
    load_conversation_summary(conn, conversation_id)
        .map(|summary| project_conversation_summary(summary, workspace_path))
}

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

fn require_workspace_path(value: &str) -> Result<&str> {
    let value = value.trim();
    if value.is_empty() {
        return Err(
            ServiceError::validation("workspace_path", "workspace path is required").into(),
        );
    }
    Ok(value)
}

fn require_conversation_id(value: &str) -> Result<&str> {
    let value = value.trim();
    if value.is_empty() {
        return Err(
            ServiceError::validation("conversation_id", "conversation ID is required").into(),
        );
    }
    Ok(value)
}

fn parse_cursor(cursor: Option<&str>) -> Result<i64> {
    let Some(cursor) = cursor else {
        return Ok(0);
    };
    if cursor.is_empty() || !cursor.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(ServiceError::validation("cursor", "Conversation cursor is invalid").into());
    }
    // A numeric cursor too large for i64 is necessarily beyond the catalog;
    // report the same out-of-range failure as the Mock.
    cursor.parse::<i64>().map_err(|_| {
        ServiceError::validation(
            "cursor",
            "Conversation cursor is outside the current catalog",
        )
        .into()
    })
}

fn conversation_not_found(conversation_id: &str) -> ServiceError {
    ServiceError::not_found(
        "conversation",
        format!("Conversation not found: {conversation_id}"),
    )
}

pub(crate) fn ensure_conversation_exists(
    conn: &Connection,
    cwd_key: &str,
    conversation_id: &str,
) -> Result<()> {
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM chatHistory WHERE id = ?1 AND cwd_key = ?2",
            params![conversation_id, cwd_key],
            |row| row.get(0),
        )
        .optional()
        .context("failed to query conversation existence")?;
    if exists.is_none() {
        return Err(conversation_not_found(conversation_id).into());
    }
    Ok(())
}

fn query_active_conversation(conn: &Connection, cwd_key: &str) -> Result<Option<String>> {
    conn.query_row(
        "SELECT conversation_id FROM chatHistoryActiveConversation WHERE cwd_key = ?1",
        params![cwd_key],
        |row| row.get(0),
    )
    .optional()
    .context("failed to query active conversation")
}

fn upsert_active_conversation(
    conn: &Connection,
    cwd_key: &str,
    conversation_id: &str,
) -> Result<()> {
    conn.execute(
        "INSERT INTO chatHistoryActiveConversation (cwd_key, conversation_id)
         VALUES (?1, ?2)
         ON CONFLICT(cwd_key) DO UPDATE SET conversation_id = excluded.conversation_id",
        params![cwd_key, conversation_id],
    )
    .context("failed to upsert active conversation")?;
    Ok(())
}

fn load_conversation_summary(
    conn: &Connection,
    conversation_id: &str,
) -> Result<ConversationSummaryDto> {
    let sql = format!("SELECT {SUMMARY_COLUMNS} FROM chatHistory c WHERE c.id = ?1");
    conn.query_row(&sql, params![conversation_id], read_conversation_summary)
        .optional()
        .context("failed to load conversation summary")?
        .ok_or_else(|| conversation_not_found(conversation_id).into())
}

fn project_conversation_summary(
    mut summary: ConversationSummaryDto,
    workspace_path: &str,
) -> ConversationSummaryDto {
    summary.workspace_path = workspace_path.to_string();
    summary
}

fn read_conversation_summary(row: &Row<'_>) -> rusqlite::Result<ConversationSummaryDto> {
    let pinned: i64 = row.get(6)?;
    let shared: i64 = row.get(8)?;
    Ok(ConversationSummaryDto {
        id: row.get(0)?,
        workspace_path: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
        title: row.get(2)?,
        preview: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
        pinned: pinned != 0,
        unread_count: row.get(7)?,
        share_state: if shared != 0 {
            "shared".to_string()
        } else {
            "private".to_string()
        },
    })
}

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 
