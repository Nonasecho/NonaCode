//! Chat Turn Queue persistence store (Task 5.2.1).
//!
//! Stateless store over `chat-history.sqlite3`. All write paths execute inside
//! a single `AppDatabase::with_chat_history_mut` transaction; `claim_next`,
//! `complete`, and `block` rely on the transaction to keep the "at most one
//! sending item per scope" invariant atomic.

use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    services::{
        chat_composer::ChatComposerContextDto,
        chat_turn_queue::{
            ChatQueuedTurnDto, ChatQueuedTurnStatusDto, ChatTurnQueueClaimResultDto,
            ChatTurnQueueEnqueueResultDto, ChatTurnQueueSnapshotDto, MAX_CHAT_TURN_CONTENT_LENGTH,
        },
        conversation::store::ensure_conversation_exists,
        error::ServiceError,
        workspace::path::workspace_path_key,
    },
};

/// Stateless Chat Turn Queue store (same shape as `ChatComposerStore`).
#[derive(Debug, Default)]
pub struct ChatTurnQueueStore;

impl ChatTurnQueueStore {
    pub fn new() -> Self {
        Self
    }

    /// Recovers any `sending` turns left behind by a crash/restart back to
    /// `queued`. Called once at app startup so the queue can resume dispatch.
    pub fn recover_in_flight(db: &AppDatabase) -> Result<()> {
        db.with_chat_history_mut(|conn| {
            let now = now_iso();
            conn.execute(
                "UPDATE chat_turn_queue SET status = 'queued', updated_at = ?1
                 WHERE status = 'sending'",
                params![now],
            )
            .context("failed to recover in-flight chat turn queue items")?;
            Ok(())
        })
    }

    /// Lists the queue for a workspace+conversation scope in FIFO order.
    pub fn list(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<ChatTurnQueueSnapshotDto> {
        let workspace_path = normalize_workspace_path(workspace_path)?;
        let conversation_id = normalize_conversation_id(conversation_id)?;
        let cwd_key = workspace_path_key(&workspace_path)?;
        db.with_chat_history(|conn| {
            ensure_conversation_exists(conn, &cwd_key, &conversation_id)?;
            let items = load_scope_items(conn, &cwd_key, &conversation_id, &workspace_path)?;
            let paused = load_paused(conn, &cwd_key, &conversation_id)?;
            Ok(ChatTurnQueueSnapshotDto {
                workspace_path,
                conversation_id,
                paused,
                items,
            })
        })
    }

    /// Appends a new queued turn. Validates content length and persists the
    /// composer context verbatim; returns the created item plus the accepted
    /// context and the refreshed snapshot.
    pub fn enqueue(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
        conversation_id: &str,
        content: &str,
        context: &ChatComposerContextDto,
    ) -> Result<ChatTurnQueueEnqueueResultDto> {
        let workspace_path = normalize_workspace_path(workspace_path)?;
        let conversation_id = normalize_conversation_id(conversation_id)?;
        let content = normalize_content(content)?;
        let cwd_key = workspace_path_key(&workspace_path)?;
        let context_json =
            serde_json::to_string(context).context("failed to serialize queue context")?;

        db.with_chat_history_mut(|conn| {
            let id = Uuid::new_v4().to_string();
            let now = now_iso();
            let estimated_tokens = estimate_tokens(&content);

            let tx = conn
                .transaction()
                .context("failed to start chat turn queue enqueue transaction")?;
            ensure_conversation_exists(&tx, &cwd_key, &conversation_id)?;
            tx.execute(
                "INSERT INTO chat_turn_queue (
                    id, cwd_key, conversation_id, content, context_json,
                    estimated_tokens, status, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'queued', ?7, ?7)",
                params![
                    id,
                    cwd_key,
                    conversation_id,
                    content,
                    context_json,
                    estimated_tokens,
                    now
                ],
            )
            .context("failed to insert chat turn queue item")?;
            let items = load_scope_items(&tx, &cwd_key, &conversation_id, &workspace_path)?;
            let paused = load_paused(&tx, &cwd_key, &conversation_id)?;
            tx.commit()
                .context("failed to commit chat turn queue enqueue transaction")?;

            let item = items
                .iter()
                .find(|turn| turn.id == id)
                .cloned()
                .expect("enqueued item must appear in refreshed snapshot");
            Ok(ChatTurnQueueEnqueueResultDto {
                workspace_path: workspace_path.clone(),
                conversation_id: conversation_id.clone(),
                item,
                accepted_context: context.clone(),
                snapshot: ChatTurnQueueSnapshotDto {
                    workspace_path,
                    conversation_id,
                    paused,
                    items,
                },
            })
        })
    }

    /// Removes a queued or blocked turn. A `sending` turn cannot be removed
    /// because the in-flight dispatch still owns it.
    pub fn remove(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
        conversation_id: &str,
        item_id: &str,
    ) -> Result<ChatTurnQueueSnapshotDto> {
        let (cwd_key, workspace_path, conversation_id, item_id) =
            prepare_scope(workspace_path, conversation_id, item_id, "queue_item_id")?;
        db.with_chat_history_mut(|conn| {
            let tx = conn
                .transaction()
                .context("failed to start chat turn queue remove transaction")?;
            ensure_conversation_exists(&tx, &cwd_key, &conversation_id)?;
            let status: Option<String> = tx
                .query_row(
                    "SELECT status FROM chat_turn_queue
                     WHERE id = ?1 AND cwd_key = ?2 AND conversation_id = ?3",
                    params![item_id, cwd_key, conversation_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .context("failed to query chat turn queue item status")?;
            match status.as_deref() {
                None => Err(queue_item_not_found(&item_id).into()),
                Some("sending") => Err(ServiceError::validation(
                    "queue_item_id",
                    "A sending queued turn cannot be removed",
                )
                .into()),
                _ => {
                    tx.execute(
                        "DELETE FROM chat_turn_queue
                         WHERE id = ?1 AND cwd_key = ?2 AND conversation_id = ?3",
                        params![item_id, cwd_key, conversation_id],
                    )
                    .context("failed to delete chat turn queue item")?;
                    let items = load_scope_items(&tx, &cwd_key, &conversation_id, &workspace_path)?;
                    let paused = load_paused(&tx, &cwd_key, &conversation_id)?;
                    tx.commit()
                        .context("failed to commit chat turn queue remove transaction")?;
                    Ok(ChatTurnQueueSnapshotDto {
                        workspace_path,
                        conversation_id,
                        paused,
                        items,
                    })
                }
            }
        })
    }

    /// Pauses the scope. A paused queue stops `claim_next` from advancing the
    /// head until `resume` clears the flag.
    pub fn pause(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<ChatTurnQueueSnapshotDto> {
        let (cwd_key, workspace_path, conversation_id, _item_id) =
            prepare_scope(workspace_path, conversation_id, "", "")?;
        db.with_chat_history_mut(|conn| {
            let tx = conn
                .transaction()
                .context("failed to start chat turn queue pause transaction")?;
            ensure_conversation_exists(&tx, &cwd_key, &conversation_id)?;
            upsert_paused(&tx, &cwd_key, &conversation_id, true)?;
            let items = load_scope_items(&tx, &cwd_key, &conversation_id, &workspace_path)?;
            let paused = load_paused(&tx, &cwd_key, &conversation_id)?;
            tx.commit()
                .context("failed to commit chat turn queue pause transaction")?;
            Ok(ChatTurnQueueSnapshotDto {
                workspace_path,
                conversation_id,
                paused,
                items,
            })
        })
    }

    /// Clears the paused flag and revives the first retryable blocked turn back
    /// to `queued`. Rows with malformed or incompatible compatibility context
    /// remain blocked and keep the queue paused.
    pub fn resume(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<ChatTurnQueueSnapshotDto> {
        let (cwd_key, workspace_path, conversation_id, _item_id) =
            prepare_scope(workspace_path, conversation_id, "", "")?;
        db.with_chat_history_mut(|conn| {
            let tx = conn
                .transaction()
                .context("failed to start chat turn queue resume transaction")?;
            ensure_conversation_exists(&tx, &cwd_key, &conversation_id)?;
            let now = now_iso();
            let blocked: Option<(String, String)> = tx
                .query_row(
                    "SELECT id, context_json FROM chat_turn_queue
                     WHERE cwd_key = ?1 AND conversation_id = ?2 AND status = 'blocked'
                     ORDER BY created_at ASC
                     LIMIT 1",
                    params![cwd_key, conversation_id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                )
                .optional()
                .context("failed to query first blocked chat turn queue item")?;
            let retryable = match blocked.as_ref() {
                None => true,
                Some((_, context_json)) => serde_json::from_str::<ChatComposerContextDto>(context_json)
                    .ok()
                    .is_some_and(|context| validate_queue_context_compatibility(&context).is_ok()),
            };
            upsert_paused(&tx, &cwd_key, &conversation_id, !retryable)?;
            if let Some((blocked_id, _)) = blocked.filter(|_| retryable) {
                tx.execute(
                    "UPDATE chat_turn_queue
                     SET status = 'queued', error = NULL, updated_at = ?2
                     WHERE id = ?1",
                    params![blocked_id, now],
                )
                .context("failed to revive first blocked chat turn queue item")?;
            }
            let items = load_scope_items(&tx, &cwd_key, &conversation_id, &workspace_path)?;
            let paused = load_paused(&tx, &cwd_key, &conversation_id)?;
            tx.commit()
                .context("failed to commit chat turn queue resume transaction")?;
            Ok(ChatTurnQueueSnapshotDto {
                workspace_path,
                conversation_id,
                paused,
                items,
            })
        })
    }

    /// Atomically advances the FIFO head to `sending`. Returns `item: None`
    /// when the queue is paused, already dispatching, or empty.
    ///
    /// Enforcing "at most one sending item" inside the same transaction that
    /// flips the head is what makes concurrent claims fail closed: the second
    /// caller observes the first caller's `sending` row before it can act.
    pub fn claim_next(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<ChatTurnQueueClaimResultDto> {
        let (cwd_key, workspace_path, conversation_id, _item_id) =
            prepare_scope(workspace_path, conversation_id, "", "")?;
        db.with_chat_history_mut(|conn| {
            let tx = conn
                .transaction()
                .context("failed to start chat turn queue claim transaction")?;
            ensure_conversation_exists(&tx, &cwd_key, &conversation_id)?;

            // 1. Paused queues never dispatch.
            if load_paused(&tx, &cwd_key, &conversation_id)? {
                let paused = true;
                let items = load_scope_items(&tx, &cwd_key, &conversation_id, &workspace_path)?;
                tx.commit()
                    .context("failed to commit chat turn queue claim (paused) transaction")?;
                return Ok(ChatTurnQueueClaimResultDto {
                    workspace_path: workspace_path.clone(),
                    conversation_id: conversation_id.clone(),
                    item: None,
                    snapshot: ChatTurnQueueSnapshotDto {
                        workspace_path,
                        conversation_id,
                        paused,
                        items,
                    },
                });
            }

            // 2. Reject a second concurrent dispatch.
            let sending: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM chat_turn_queue
                     WHERE cwd_key = ?1 AND conversation_id = ?2 AND status = 'sending'",
                    params![cwd_key, conversation_id],
                    |row| row.get(0),
                )
                .context("failed to count in-flight chat turn queue items")?;
            if sending > 0 {
                return Err(ServiceError::validation(
                    "queue_item_id",
                    "A queued turn is already sending",
                )
                .into());
            }

            // 3. Find and claim the head (oldest queued item).
            let head: Option<(String, String)> = tx
                .query_row(
                    "SELECT id, context_json FROM chat_turn_queue
                     WHERE cwd_key = ?1 AND conversation_id = ?2 AND status = 'queued'
                     ORDER BY created_at ASC
                     LIMIT 1",
                    params![cwd_key, conversation_id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                )
                .optional()
                .context("failed to query chat turn queue head")?;

            if let Some((head_id, context_json)) = head {
                let decoded = serde_json::from_str::<ChatComposerContextDto>(&context_json);
                let context_error = decoded
                    .as_ref()
                    .map_err(|_| "Queued turn context is malformed".to_owned())
                    .and_then(validate_queue_context_compatibility)
                    .err();
                if let Some(error) = context_error {
                    let now = now_iso();
                    tx.execute(
                        "UPDATE chat_turn_queue
                         SET status = 'blocked', error = ?2, updated_at = ?3
                         WHERE id = ?1 AND cwd_key = ?4 AND conversation_id = ?5",
                        params![head_id, error, now, cwd_key, conversation_id],
                    )
                    .context("failed to block incompatible queued turn")?;
                    upsert_paused(&tx, &cwd_key, &conversation_id, true)?;

                    if decoded.is_err() {
                        // Persist the fail-closed state even though the corrupt
                        // context cannot be projected into the public DTO.
                        tx.commit()
                            .context("failed to commit malformed chat turn queue context block")?;
                        return Err(ServiceError::validation(
                            "context",
                            "Queued turn context is malformed and was blocked",
                        )
                        .into());
                    }

                    let items = load_scope_items(&tx, &cwd_key, &conversation_id, &workspace_path)?;
                    tx.commit()
                        .context("failed to commit incompatible queued turn block")?;
                    return Ok(ChatTurnQueueClaimResultDto {
                        workspace_path: workspace_path.clone(),
                        conversation_id: conversation_id.clone(),
                        item: None,
                        snapshot: ChatTurnQueueSnapshotDto {
                            workspace_path,
                            conversation_id,
                            paused: true,
                            items,
                        },
                    });
                }
                let mut normalized_context = decoded.expect("validated queue context");
                if normalized_context.task_constraint.is_none() {
                    normalized_context.task_constraint = Some(if normalized_context.mode_id.is_empty() {
                        crate::services::auto_work_contract::TaskConstraint {
                            requested_action: crate::services::auto_work_contract::RequestedAction::Auto,
                            review_policy: crate::services::auto_work_contract::ReviewPolicy::Auto,
                        }
                    } else {
                        legacy_task_constraint(normalized_context.mode_id.as_str())
                            .map_err(|error| ServiceError::validation("context", error))?
                    });
                    let context_json = serde_json::to_string(&normalized_context)
                        .context("failed to serialize normalized queued turn context")?;
                    tx.execute(
                        "UPDATE chat_turn_queue SET context_json = ?2 WHERE id = ?1",
                        params![head_id, context_json],
                    )
                    .context("failed to persist normalized queued turn context")?;
                }
                let now = now_iso();
                tx.execute(
                    "UPDATE chat_turn_queue SET status = 'sending', updated_at = ?2
                     WHERE id = ?1 AND cwd_key = ?3 AND conversation_id = ?4",
                    params![head_id, now, cwd_key, conversation_id],
                )
                .context("failed to advance chat turn queue head to sending")?;
            }

            let items = load_scope_items(&tx, &cwd_key, &conversation_id, &workspace_path)?;
            let paused = load_paused(&tx, &cwd_key, &conversation_id)?;
            let claimed = items
                .iter()
                .find(|turn| turn.status == ChatQueuedTurnStatusDto::Sending)
                .cloned();
            tx.commit()
                .context("failed to commit chat turn queue claim transaction")?;

            Ok(ChatTurnQueueClaimResultDto {
                workspace_path: workspace_path.clone(),
                conversation_id: conversation_id.clone(),
                item: claimed,
                snapshot: ChatTurnQueueSnapshotDto {
                    workspace_path,
                    conversation_id,
                    paused,
                    items,
                },
            })
        })
    }

    /// Completes the sending head: removes it from the queue. Fails if the
    /// item is missing, not `sending`, or no longer the FIFO head.
    pub fn complete(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
        conversation_id: &str,
        item_id: &str,
    ) -> Result<ChatTurnQueueSnapshotDto> {
        let (cwd_key, workspace_path, conversation_id, item_id) =
            prepare_scope(workspace_path, conversation_id, item_id, "queue_item_id")?;
        db.with_chat_history_mut(|conn| {
            let tx = conn
                .transaction()
                .context("failed to start chat turn queue complete transaction")?;
            ensure_conversation_exists(&tx, &cwd_key, &conversation_id)?;
            let status: Option<String> = tx
                .query_row(
                    "SELECT status FROM chat_turn_queue
                     WHERE id = ?1 AND cwd_key = ?2 AND conversation_id = ?3",
                    params![item_id, cwd_key, conversation_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .context("failed to query chat turn queue item status")?;
            match status.as_deref() {
                None => Err(queue_item_not_found(&item_id).into()),
                Some(status) if status != "sending" => Err(ServiceError::validation(
                    "queue_item_id",
                    "Queued turn must be sending",
                )
                .into()),
                Some(_) => {
                    // Only the FIFO head (oldest item in scope) may complete.
                    let head_id: Option<String> = tx
                        .query_row(
                            "SELECT id FROM chat_turn_queue
                             WHERE cwd_key = ?1 AND conversation_id = ?2
                             ORDER BY created_at ASC
                             LIMIT 1",
                            params![cwd_key, conversation_id],
                            |row| row.get::<_, String>(0),
                        )
                        .optional()
                        .context("failed to query chat turn queue head for complete")?;
                    if head_id.as_deref() != Some(item_id.as_str()) {
                        return Err(ServiceError::validation(
                            "queue_item_id",
                            "Only the FIFO queue head can complete",
                        )
                        .into());
                    }
                    tx.execute(
                        "DELETE FROM chat_turn_queue
                         WHERE id = ?1 AND cwd_key = ?2 AND conversation_id = ?3",
                        params![item_id, cwd_key, conversation_id],
                    )
                    .context("failed to delete completed chat turn queue item")?;
                    let items = load_scope_items(&tx, &cwd_key, &conversation_id, &workspace_path)?;
                    let paused = load_paused(&tx, &cwd_key, &conversation_id)?;
                    tx.commit()
                        .context("failed to commit chat turn queue complete transaction")?;
                    Ok(ChatTurnQueueSnapshotDto {
                        workspace_path,
                        conversation_id,
                        paused,
                        items,
                    })
                }
            }
        })
    }

    /// Blocks the sending head with an error and pauses the scope so
    /// `claim_next` stops dispatching until the caller resumes.
    pub fn block(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
        conversation_id: &str,
        item_id: &str,
        error: &str,
    ) -> Result<ChatTurnQueueSnapshotDto> {
        let (cwd_key, workspace_path, conversation_id, item_id) =
            prepare_scope(workspace_path, conversation_id, item_id, "queue_item_id")?;
        let error = normalize_required(error, "error", "queue error")?;
        db.with_chat_history_mut(|conn| {
            let tx = conn
                .transaction()
                .context("failed to start chat turn queue block transaction")?;
            ensure_conversation_exists(&tx, &cwd_key, &conversation_id)?;
            let status: Option<String> = tx
                .query_row(
                    "SELECT status FROM chat_turn_queue
                     WHERE id = ?1 AND cwd_key = ?2 AND conversation_id = ?3",
                    params![item_id, cwd_key, conversation_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .context("failed to query chat turn queue item status")?;
            match status.as_deref() {
                None => Err(queue_item_not_found(&item_id).into()),
                Some(status) if status != "sending" => Err(ServiceError::validation(
                    "queue_item_id",
                    "Queued turn must be sending",
                )
                .into()),
                Some(_) => {
                    // Only the FIFO head (oldest item in scope) may block.
                    let head_id: Option<String> = tx
                        .query_row(
                            "SELECT id FROM chat_turn_queue
                             WHERE cwd_key = ?1 AND conversation_id = ?2
                             ORDER BY created_at ASC
                             LIMIT 1",
                            params![cwd_key, conversation_id],
                            |row| row.get::<_, String>(0),
                        )
                        .optional()
                        .context("failed to query chat turn queue head for block")?;
                    if head_id.as_deref() != Some(item_id.as_str()) {
                        return Err(ServiceError::validation(
                            "queue_item_id",
                            "Only the FIFO queue head can block",
                        )
                        .into());
                    }
                    let now = now_iso();
                    tx.execute(
                        "UPDATE chat_turn_queue
                         SET status = 'blocked', error = ?2, updated_at = ?3
                         WHERE id = ?1 AND cwd_key = ?4 AND conversation_id = ?5",
                        params![item_id, error, now, cwd_key, conversation_id],
                    )
                    .context("failed to block chat turn queue item")?;
                    upsert_paused(&tx, &cwd_key, &conversation_id, true)?;
                    let items = load_scope_items(&tx, &cwd_key, &conversation_id, &workspace_path)?;
                    let paused = load_paused(&tx, &cwd_key, &conversation_id)?;
                    tx.commit()
                        .context("failed to commit chat turn queue block transaction")?;
                    Ok(ChatTurnQueueSnapshotDto {
                        workspace_path,
                        conversation_id,
                        paused,
                        items,
                    })
                }
            }
        })
    }
}

/// Validates and trims the scope (workspace_path + conversation_id), validates
/// the extra id field when requested, and resolves the cwd_key. Returns the
/// `(cwd_key, workspace_path, conversation_id, item_id)` tuple the store uses
/// to scope and echo back every SQL statement.
fn prepare_scope(
    workspace_path: &str,
    conversation_id: &str,
    item_id: &str,
    item_field: &'static str,
) -> Result<(String, String, String, String)> {
    let workspace_path = normalize_workspace_path(workspace_path)?;
    let conversation_id = normalize_conversation_id(conversation_id)?;
    let item_id = if item_field.is_empty() {
        String::new()
    } else {
        normalize_required(item_id, item_field, "queue item ID")?
    };
    let cwd_key = workspace_path_key(&workspace_path)?;
    Ok((cwd_key, workspace_path, conversation_id, item_id))
}

fn normalize_workspace_path(value: &str) -> Result<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(
            ServiceError::validation("workspace_path", "workspace path is required").into(),
        );
    }
    Ok(trimmed.to_string())
}

fn normalize_conversation_id(value: &str) -> Result<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(
            ServiceError::validation("conversation_id", "conversation ID is required").into(),
        );
    }
    Ok(trimmed.to_string())
}

fn normalize_required(value: &str, field: &'static str, label: &str) -> Result<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(ServiceError::validation(field, format!("{label} is required")).into());
    }
    Ok(trimmed.to_string())
}

fn normalize_content(value: &str) -> Result<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(ServiceError::validation("content", "message content is required").into());
    }
    if trimmed.chars().count() > MAX_CHAT_TURN_CONTENT_LENGTH {
        return Err(ServiceError::validation(
            "content",
            format!("Message content cannot exceed {MAX_CHAT_TURN_CONTENT_LENGTH} characters"),
        )
        .into());
    }
    Ok(trimmed.to_string())
}

/// `enqueue` echoes the requested scope on the result envelope; the snapshot
/// is always non-empty there.
fn queue_item_not_found(item_id: &str) -> ServiceError {
    ServiceError::not_found(
        "chat_turn_queue_item",
        format!("Queued turn not found: {item_id}"),
    )
}

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

/// Rough token estimate: ~4 bytes per token. Matches the Mock's heuristic well
/// enough for UX purposes; precise accounting happens downstream of the queue.
fn estimate_tokens(content: &str) -> i64 {
    (content.len() / 4) as i64
}

/// Upserts the scope's `paused` flag.
fn upsert_paused(
    conn: &Connection,
    cwd_key: &str,
    conversation_id: &str,
    paused: bool,
) -> Result<()> {
    conn.execute(
        "INSERT INTO chat_turn_queue_paused (cwd_key, conversation_id, paused)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(cwd_key, conversation_id) DO UPDATE SET paused = excluded.paused",
        params![cwd_key, conversation_id, i64::from(paused)],
    )
    .context("failed to upsert chat turn queue paused flag")?;
    Ok(())
}

fn load_paused(conn: &Connection, cwd_key: &str, conversation_id: &str) -> Result<bool> {
    let paused: Option<i64> = conn
        .query_row(
            "SELECT paused FROM chat_turn_queue_paused
             WHERE cwd_key = ?1 AND conversation_id = ?2",
            params![cwd_key, conversation_id],
            |row| row.get(0),
        )
        .optional()
        .context("failed to query chat turn queue paused flag")?;
    Ok(paused.unwrap_or(0) != 0)
}

/// Loads the FIFO-ordered queue items for a scope. Position is 1-based by FIFO
/// order across all statuses (queued/sending/blocked), mirroring the Mock.
fn load_scope_items(
    conn: &Connection,
    cwd_key: &str,
    conversation_id: &str,
    workspace_path: &str,
) -> Result<Vec<ChatQueuedTurnDto>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, conversation_id, content, context_json, estimated_tokens,
                    status, error, created_at, updated_at
             FROM chat_turn_queue
             WHERE cwd_key = ?1 AND conversation_id = ?2
             ORDER BY created_at ASC, id ASC",
        )
        .context("failed to prepare chat turn queue list query")?;
    let raw_rows: Vec<RawQueueRow> = stmt
        .query_map(params![cwd_key, conversation_id], read_raw_queue_row)
        .context("failed to query chat turn queue items")?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("failed to read chat turn queue rows")?;
    let items = raw_rows
        .into_iter()
        .enumerate()
        .map(|(index, raw)| raw.into_dto(index as i64 + 1, workspace_path))
        .collect::<Result<Vec<_>>>()?;
    Ok(items)
}

struct RawQueueRow {
    id: String,
    conversation_id: String,
    content: String,
    context_json: String,
    estimated_tokens: i64,
    status: String,
    error: Option<String>,
    created_at: String,
    updated_at: String,
}

impl RawQueueRow {
    fn into_dto(self, position: i64, workspace_path: &str) -> Result<ChatQueuedTurnDto> {
        let status = ChatQueuedTurnStatusDto::parse(&self.status).unwrap_or_default();
        let context: ChatComposerContextDto = match serde_json::from_str(&self.context_json) {
            Ok(context) => context,
            Err(_) if status == ChatQueuedTurnStatusDto::Blocked => ChatComposerContextDto {
                working_directory: workspace_path.to_string(),
                model_id: String::new(),
                mode_id: "agent".to_string(),
                task_constraint: None,
                attachments: Vec::new(),
            },
            Err(error) => return Err(error).context("chat turn queue context is malformed"),
        };
        Ok(ChatQueuedTurnDto {
            id: self.id,
            workspace_path: workspace_path.to_string(),
            conversation_id: self.conversation_id,
            content: self.content,
            context,
            estimated_tokens: self.estimated_tokens,
            position,
            status,
            error: self.error,
            created_at: self.created_at,
            updated_at: self.updated_at,
        })
    }
}

fn validate_queue_context_compatibility(
    context: &ChatComposerContextDto,
) -> std::result::Result<(), String> {
    if !context.mode_id.is_empty() {
        let legacy_constraint = legacy_task_constraint(context.mode_id.as_str())?;
        if context.task_constraint.is_some_and(|constraint| constraint != legacy_constraint) {
            return Err("Queued turn legacy mode conflicts with taskConstraint".to_owned());
        }
    }
    Ok(())
}

fn legacy_task_constraint(
    mode_id: &str,
) -> std::result::Result<crate::services::auto_work_contract::TaskConstraint, String> {
    use crate::services::auto_work_contract::{RequestedAction, ReviewPolicy, TaskConstraint};

    match mode_id {
        "agent" => Ok(TaskConstraint {
            requested_action: RequestedAction::Auto,
            review_policy: ReviewPolicy::Auto,
        }),
        "plan" => Ok(TaskConstraint {
            requested_action: RequestedAction::Plan,
            review_policy: ReviewPolicy::Auto,
        }),
        "ask" => Ok(TaskConstraint {
            requested_action: RequestedAction::Answer,
            review_policy: ReviewPolicy::Auto,
        }),
        _ => Err("Queued turn contains an unknown legacy mode".to_owned()),
    }
}

fn read_raw_queue_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<RawQueueRow> {
    Ok(RawQueueRow {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        content: row.get(2)?,
        context_json: row.get(3)?,
        estimated_tokens: row.get(4)?,
        status: row.get(5)?,
        error: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

#[cfg(test)]
mod tests {
    use anyhow::Result;
    use tempfile::TempDir;

    use super::*;
    use crate::{
        db::AppDatabase,
        services::{
            chat_composer::ChatComposerContextDto, conversation::store::ConversationCatalogStore,
            error::ServiceError,
        },
    };

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        store: ChatTurnQueueStore,
        conversation_store: ConversationCatalogStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
            Ok(Self {
                _root: root,
                db,
                store: ChatTurnQueueStore::new(),
                conversation_store,
            })
        }

        fn workspace(&self) -> String {
            self._root
                .path()
                .join("workspace")
                .to_string_lossy()
                .into_owned()
        }

        fn create_conversation(&self) -> Result<String> {
            let workspace = self.workspace();
            let conversation = self.db.with_chat_history_mut(|conn| {
                self.conversation_store.create(conn, &workspace, None)
            })?;
            Ok(conversation.id)
        }

        fn context(&self, workspace: &str) -> ChatComposerContextDto {
            ChatComposerContextDto {
                working_directory: workspace.to_string(),
                model_id: "claude-sonnet".to_string(),
                mode_id: "agent".to_string(),
                task_constraint: None,
                attachments: Vec::new(),
            }
        }
    }

    #[test]
    fn enqueue_creates_queued_item() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);

        let result =
            fixture
                .store
                .enqueue(&fixture.db, &workspace, &conversation_id, "Hello", &context)?;

        assert_eq!(result.item.status, ChatQueuedTurnStatusDto::Queued);
        assert_eq!(result.item.position, 1);
        assert_eq!(result.item.content, "Hello");
        assert_eq!(result.item.workspace_path, workspace);
        assert!(result
            .snapshot
            .items
            .iter()
            .all(|item| item.workspace_path == workspace));
        Ok(())
    }

    #[test]
    fn legacy_and_matching_task_constraints_claim_but_conflicts_block() -> Result<()> {
        use crate::services::auto_work_contract::{RequestedAction, ReviewPolicy, TaskConstraint};

        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;

        // A legacy context with no taskConstraint remains dispatchable.
        let legacy = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "legacy", &legacy)?;
        let claimed = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        assert_eq!(
            claimed.item.as_ref().map(|item| item.content.as_str()),
            Some("legacy")
        );
        assert_eq!(
            claimed
                .item
                .as_ref()
                .and_then(|item| item.context.task_constraint),
            Some(TaskConstraint {
                requested_action: RequestedAction::Auto,
                review_policy: ReviewPolicy::Auto,
            })
        );
        let persisted_context: String = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row(
                "SELECT context_json FROM chat_turn_queue WHERE id = ?1",
                [claimed.item.as_ref().expect("legacy claim").id.as_str()],
                |row| row.get(0),
            )?)
        })?;
        assert_eq!(
            serde_json::from_str::<ChatComposerContextDto>(&persisted_context)?.task_constraint,
            Some(TaskConstraint {
                requested_action: RequestedAction::Auto,
                review_policy: ReviewPolicy::Auto,
            })
        );
        fixture.store.complete(
            &fixture.db,
            &workspace,
            &conversation_id,
            &claimed.item.expect("legacy claim").id,
        )?;

        let mut conflicting = fixture.context(&workspace);
        conflicting.task_constraint = Some(TaskConstraint {
            requested_action: RequestedAction::Execute,
            review_policy: ReviewPolicy::Auto,
        });
        fixture.store.enqueue(
            &fixture.db,
            &workspace,
            &conversation_id,
            "conflict",
            &conflicting,
        )?;
        let blocked = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        assert!(blocked.item.is_none());
        assert!(blocked.snapshot.paused);
        assert_eq!(
            blocked.snapshot.items[0].status,
            ChatQueuedTurnStatusDto::Blocked
        );
        assert!(blocked.snapshot.items[0]
            .error
            .as_deref()
            .is_some_and(|error| error.contains("conflicts")));
        Ok(())
    }

    #[test]
    fn malformed_context_is_persistently_blocked_before_claim() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let cwd_key = workspace_path_key(&workspace)?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "INSERT INTO chat_turn_queue (
                    id, cwd_key, conversation_id, content, context_json,
                    estimated_tokens, status, error, created_at, updated_at
                 ) VALUES ('malformed', ?1, ?2, 'bad', '{', 1, 'queued', NULL, ?3, ?3)",
                params![cwd_key, conversation_id, now_iso()],
            )?;
            Ok(())
        })?;

        fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)
            .expect_err("malformed context must fail closed");
        let (status, paused): (String, i64) = fixture.db.with_chat_history(|conn| {
            Ok((
                conn.query_row(
                    "SELECT status FROM chat_turn_queue WHERE id = 'malformed'",
                    [],
                    |row| row.get(0),
                )?,
                conn.query_row(
                    "SELECT paused FROM chat_turn_queue_paused
                     WHERE cwd_key = ?1 AND conversation_id = ?2",
                    params![cwd_key, conversation_id],
                    |row| row.get(0),
                )?,
            ))
        })?;
        assert_eq!(status, "blocked");
        assert_eq!(paused, 1);

        let snapshot = fixture
            .store
            .list(&fixture.db, &workspace, &conversation_id)?;
        assert!(snapshot.paused);
        assert_eq!(snapshot.items.len(), 1);
        assert_eq!(snapshot.items[0].status, ChatQueuedTurnStatusDto::Blocked);
        assert!(snapshot.items[0]
            .error
            .as_deref()
            .is_some_and(|error| error.contains("malformed")));

        let resumed = fixture
            .store
            .resume(&fixture.db, &workspace, &conversation_id)?;
        assert!(resumed.paused);
        assert_eq!(resumed.items[0].status, ChatQueuedTurnStatusDto::Blocked);
        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        assert!(claim.item.is_none());
        assert!(claim.snapshot.paused);
        Ok(())
    }

    #[test]
    fn enqueue_rejects_a_conversation_owned_by_another_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let other_workspace = fixture
            ._root
            .path()
            .join("other-workspace")
            .to_string_lossy()
            .into_owned();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&other_workspace);

        let error = fixture
            .store
            .enqueue(
                &fixture.db,
                &other_workspace,
                &conversation_id,
                "must not be queued",
                &context,
            )
            .expect_err("cross-workspace queue insertion must fail closed");
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
        ));
        let queue_rows: i64 = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row("SELECT COUNT(*) FROM chat_turn_queue", [], |row| row.get(0))?)
        })?;
        assert_eq!(queue_rows, 0);
        Ok(())
    }

    #[test]
    fn claim_next_advances_head_to_sending() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        let second = fixture.store.enqueue(
            &fixture.db,
            &workspace,
            &conversation_id,
            "second",
            &context,
        )?;

        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;

        let claimed = claim.item.expect("head should be claimed");
        assert_eq!(claimed.status, ChatQueuedTurnStatusDto::Sending);
        assert_eq!(claimed.content, "first");
        assert_eq!(claim.snapshot.items.len(), 2);
        assert_eq!(
            claim.snapshot.items[1].status,
            ChatQueuedTurnStatusDto::Queued
        );
        assert_eq!(claim.snapshot.items[1].id, second.item.id);
        Ok(())
    }

    #[test]
    fn claim_next_rejects_double_claim() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;

        let err = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)
            .expect_err("second claim must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "queue_item_id"
        ));
        Ok(())
    }

    #[test]
    fn claim_next_returns_none_when_empty() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;

        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        assert!(claim.item.is_none());
        assert!(claim.snapshot.items.is_empty());
        Ok(())
    }

    #[test]
    fn complete_removes_head() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "only", &context)?;
        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        let claimed_id = claim.item.as_ref().expect("claimed").id.clone();

        let snapshot =
            fixture
                .store
                .complete(&fixture.db, &workspace, &conversation_id, &claimed_id)?;

        assert!(snapshot.items.is_empty());
        Ok(())
    }

    #[test]
    fn complete_rejects_nonexistent() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "only", &context)?;
        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        let claimed_id = claim.item.as_ref().expect("claimed").id.clone();
        fixture
            .store
            .complete(&fixture.db, &workspace, &conversation_id, &claimed_id)?;

        let err = fixture
            .store
            .complete(&fixture.db, &workspace, &conversation_id, &claimed_id)
            .expect_err("double complete must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "chat_turn_queue_item"
        ));
        Ok(())
    }

    #[test]
    fn complete_rejects_non_sending() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        let enqueued = fixture.store.enqueue(
            &fixture.db,
            &workspace,
            &conversation_id,
            "queued",
            &context,
        )?;

        let err = fixture
            .store
            .complete(&fixture.db, &workspace, &conversation_id, &enqueued.item.id)
            .expect_err("completing a queued item must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "queue_item_id"
        ));
        Ok(())
    }

    #[test]
    fn remove_rejects_sending() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        let enqueued =
            fixture
                .store
                .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;

        let err = fixture
            .store
            .remove(&fixture.db, &workspace, &conversation_id, &enqueued.item.id)
            .expect_err("removing a sending item must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "queue_item_id"
        ));
        Ok(())
    }

    #[test]
    fn remove_deletes_queued_item() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        let enqueued =
            fixture
                .store
                .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;

        let snapshot =
            fixture
                .store
                .remove(&fixture.db, &workspace, &conversation_id, &enqueued.item.id)?;
        assert!(snapshot.items.is_empty());
        Ok(())
    }

    #[test]
    fn block_sets_paused_and_blocked() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        let claimed_id = claim.item.as_ref().expect("claimed").id.clone();

        let snapshot = fixture.store.block(
            &fixture.db,
            &workspace,
            &conversation_id,
            &claimed_id,
            "model overloaded",
        )?;

        assert!(snapshot.paused);
        assert_eq!(snapshot.items.len(), 1);
        assert_eq!(snapshot.items[0].status, ChatQueuedTurnStatusDto::Blocked);
        assert_eq!(snapshot.items[0].error.as_deref(), Some("model overloaded"));
        Ok(())
    }

    #[test]
    fn resume_revives_first_blocked() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        let claimed_id = claim.item.as_ref().expect("claimed").id.clone();
        fixture.store.block(
            &fixture.db,
            &workspace,
            &conversation_id,
            &claimed_id,
            "boom",
        )?;

        let snapshot = fixture
            .store
            .resume(&fixture.db, &workspace, &conversation_id)?;

        assert!(!snapshot.paused);
        assert_eq!(snapshot.items.len(), 1);
        assert_eq!(snapshot.items[0].status, ChatQueuedTurnStatusDto::Queued);
        assert!(snapshot.items[0].error.is_none());
        Ok(())
    }

    #[test]
    fn pause_prevents_claim() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        fixture
            .store
            .pause(&fixture.db, &workspace, &conversation_id)?;

        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;

        assert!(claim.item.is_none());
        assert!(claim.snapshot.paused);
        assert_eq!(
            claim.snapshot.items[0].status,
            ChatQueuedTurnStatusDto::Queued
        );
        Ok(())
    }

    #[test]
    fn recover_in_flight_resets_sending_to_queued() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        let cwd_key = workspace_path_key(&workspace)?;
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        // Simulate a crash mid-dispatch by writing `sending` directly.
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "UPDATE chat_turn_queue SET status = 'sending'
                 WHERE cwd_key = ?1 AND conversation_id = ?2",
                params![cwd_key, conversation_id],
            )?;
            Ok::<_, anyhow::Error>(())
        })?;

        ChatTurnQueueStore::recover_in_flight(&fixture.db)?;

        let snapshot = fixture
            .store
            .list(&fixture.db, &workspace, &conversation_id)?;
        assert_eq!(snapshot.items.len(), 1);
        assert_eq!(snapshot.items[0].status, ChatQueuedTurnStatusDto::Queued);
        Ok(())
    }

    #[test]
    fn workspace_isolation() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace_a = fixture
            ._root
            .path()
            .join("workspace-a")
            .to_string_lossy()
            .into_owned();
        let workspace_b = fixture
            ._root
            .path()
            .join("workspace-b")
            .to_string_lossy()
            .into_owned();
        let conversation_a = fixture.db.with_chat_history_mut(|conn| {
            fixture.conversation_store.create(conn, &workspace_a, None)
        })?;
        let conversation_b = fixture.db.with_chat_history_mut(|conn| {
            fixture.conversation_store.create(conn, &workspace_b, None)
        })?;
        let context_a = fixture.context(&workspace_a);
        let context_b = fixture.context(&workspace_b);

        let enqueued_a = fixture.store.enqueue(
            &fixture.db,
            &workspace_a,
            &conversation_a.id,
            "in A",
            &context_a,
        )?;
        fixture.store.enqueue(
            &fixture.db,
            &workspace_b,
            &conversation_b.id,
            "in B",
            &context_b,
        )?;

        let snapshot_a = fixture
            .store
            .list(&fixture.db, &workspace_a, &conversation_a.id)?;
        assert_eq!(snapshot_a.items.len(), 1);
        assert_eq!(snapshot_a.items[0].id, enqueued_a.item.id);

        // Cross-workspace remove must not see the other scope's item.
        let err = fixture
            .store
            .remove(
                &fixture.db,
                &workspace_b,
                &conversation_b.id,
                &enqueued_a.item.id,
            )
            .expect_err("cross-workspace remove must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. })
                if *resource == "chat_turn_queue_item"
        ));
        // The item in A is untouched.
        let snapshot_a = fixture
            .store
            .list(&fixture.db, &workspace_a, &conversation_a.id)?;
        assert_eq!(snapshot_a.items.len(), 1);
        Ok(())
    }

    #[test]
    fn enqueue_rejects_empty_and_oversized_content() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);

        for content in ["", "   "] {
            let err = fixture
                .store
                .enqueue(&fixture.db, &workspace, &conversation_id, content, &context)
                .expect_err("empty content must fail");
            assert!(matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == "content"
            ));
        }

        let oversized = "a".repeat(MAX_CHAT_TURN_CONTENT_LENGTH + 1);
        let err = fixture
            .store
            .enqueue(
                &fixture.db,
                &workspace,
                &conversation_id,
                &oversized,
                &context,
            )
            .expect_err("oversized content must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "content"
        ));
        Ok(())
    }
}
