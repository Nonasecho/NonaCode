//! Chat Context persistence + projection store (Task 5.4.1).
//!
//! Three operations back the slice:
//! - [`ChatContextStore::get_scope_state`]: synchronous token-budget projection
//!   over the live transcript + turn queue + persisted checkpoints.
//! - [`ChatContextStore::compact`]: async compaction flight. Creates a
//!   `compacting` checkpoint, runs an LLM summarize (with a fixed-template
//!   fallback), finalizes the checkpoint, and streams progress over a Channel.
//! - [`ChatContextStore::follow_scope`]: returns the latest completed/failed
//!   checkpoint result, or `None` when the scope is idle.

use anyhow::{anyhow, Context, Result};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use tauri::ipc::Channel;
use uuid::Uuid;

use super::{
    ActiveFlight, ChatContextBudgetDto, ChatContextCheckpointDto, ChatContextCheckpointStatusDto,
    ChatContextCompactionResultDto, ChatContextCompactionTriggerDto,
    ChatContextCompactionUpdateDto, ChatContextCompactionUpdateKindDto,
    ChatContextInjectionStatusDto, ChatContextScopeStateDto, ChatContextSourceKindDto,
    ChatContextSourceSnapshotDto, ChatContextStatusDto, ChatContextStore, MAX_TOKENS,
    MIN_CONTEXT_WINDOW, RESERVED_TOKENS, SYSTEM_SOURCE_TOKENS,
};
use crate::{
    db::AppDatabase,
    services::{
        conversation::store::ensure_conversation_exists,
        error::ServiceError,
        provider_api::{is_truncation_reason, ProviderApis, ResolvedModelRoute, COMPLETE_TIMEOUT},
        provider_model_settings::store::load_snapshot as load_provider_snapshot,
        transcript::store::{PersistedAssistantStatus, PersistedChatMessage, PersistedChatRole},
        workspace::path::workspace_path_key,
    },
};


#[path = "store_ops.rs"]
mod ops;
pub(crate) use self::ops::*;

/// Heuristic token estimate (~4 bytes per token) for messages without real
/// provider usage.
fn estimate_message_tokens(message: &PersistedChatMessage) -> i64 {
    (message.content.len() / 4) as i64
}

/// Token footprint of the live (post-boundary) conversation history.
///
/// Prefers the real provider usage of the last assistant reply that carries
/// it — `input + output` is exactly the context the provider saw for that
/// request — and then adds heuristic estimates for any newer messages. This
/// replaces the old "sum every assistant `total_tokens`" math, which counted
/// the whole input context once per reply and inflated the budget rapidly.
fn history_tokens(messages: &[PersistedChatMessage], boundary: i64) -> i64 {
    let visible: Vec<&PersistedChatMessage> = messages
        .iter()
        .filter(|message| message.sequence > boundary)
        .collect();
    let last_usage = visible.iter().rev().find_map(|message| {
        message
            .assistant
            .as_ref()
            .and_then(|snapshot| snapshot.usage.as_ref())
            .map(|usage| (message.sequence, usage.input_tokens + usage.output_tokens))
    });
    match last_usage {
        Some((sequence, tokens)) => {
            let newer: i64 = visible
                .iter()
                .filter(|message| message.sequence > sequence)
                .map(|message| estimate_message_tokens(message))
                .sum();
            tokens + newer
        }
        None => visible
            .iter()
            .map(|message| estimate_message_tokens(message))
            .sum(),
    }
}

/// Resolves the context window (budget `max_tokens`) for the conversation's
/// active model: the model of the latest assistant reply when known, else the
/// configured default model. Returns the window and whether it came from a
/// real model configuration (`false` means the fallback profile is in use).
fn resolve_context_window(
    provider_snapshot: Option<
        &crate::services::provider_model_settings::store::ProviderModelSettingsSnapshot,
    >,
    messages: &[PersistedChatMessage],
) -> (i64, bool) {
    let Some(snapshot) = provider_snapshot else {
        return (MAX_TOKENS, false);
    };
    let model_id = messages
        .iter()
        .rev()
        .find_map(|message| {
            message
                .assistant
                .as_ref()
                .map(|assistant| assistant.model_id.trim().to_string())
                .filter(|model_id| !model_id.is_empty())
        })
        .unwrap_or_else(|| snapshot.default_model_id.clone());
    if model_id.is_empty() {
        return (MAX_TOKENS, false);
    }
    let configured_window = |id: &str| {
        snapshot.providers.iter().find_map(|provider| {
            provider
                .models
                .iter()
                .find(|model| model.id == id)
                .and_then(|model| model.context_window)
                .filter(|window| *window > 0)
        })
    };
    let model_is_known = snapshot
        .providers
        .iter()
        .any(|provider| provider.models.iter().any(|model| model.id == model_id));
    let window = if model_is_known {
        configured_window(&model_id)
    } else {
        configured_window(&snapshot.default_model_id)
    };
    match window {
        Some(window) => (window.max(MIN_CONTEXT_WINDOW), true),
        None => (MAX_TOKENS, false),
    }
}

/// Returns true when the assistant message is still streaming/running and must
/// not be compacted. Matches `isActiveChatAssistantStatus` in
/// `src/domain/chatStreaming.ts`.
fn is_active_assistant(message: &PersistedChatMessage) -> bool {
    matches!(
        message.assistant.as_ref().map(|snapshot| snapshot.status),
        Some(
            PersistedAssistantStatus::Pending
                | PersistedAssistantStatus::Thinking
                | PersistedAssistantStatus::Streaming
                | PersistedAssistantStatus::AwaitingApproval
                | PersistedAssistantStatus::ToolRunning
        )
    )
}

/// Reads the flattened segment-0 message array for a conversation.
fn load_segment_zero_messages(
    conn: &rusqlite::Connection,
    cwd_key: &str,
    conversation_id: &str,
) -> Result<Vec<PersistedChatMessage>> {
    let json: Option<String> = conn
        .query_row(
            "SELECT segment.messages_json
             FROM chatHistorySegment segment
             JOIN chatHistory conversation ON conversation.id = segment.conversation_id
             WHERE conversation.cwd_key = ?1
               AND segment.conversation_id = ?2
               AND segment.segment_index = 0",
            params![cwd_key, conversation_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .context("failed to query chat history segment for context projection")?;
    let messages = match json {
        Some(value) if !value.trim().is_empty() => serde_json::from_str(&value)
            .context("failed to parse chat history segment messages for context projection")?,
        _ => Vec::new(),
    };
    Ok(messages)
}

/// Loads the provider/model settings snapshot for budget sizing. A missing or
/// unreadable snapshot (fresh install edge cases) falls back to `None`, which
/// selects the default context-window profile.
fn load_provider_snapshot_optional(
    db: &AppDatabase,
) -> Option<crate::services::provider_model_settings::store::ProviderModelSettingsSnapshot> {
    db.with_config_read(load_provider_snapshot).ok()
}

/// Sum of `estimated_tokens` across all queue items for a scope.
fn projected_queued_tokens(
    conn: &rusqlite::Connection,
    cwd_key: &str,
    conversation_id: &str,
) -> Result<i64> {
    let total: i64 = conn
        .query_row(
            "SELECT COALESCE(SUM(estimated_tokens), 0) FROM chat_turn_queue
             WHERE cwd_key = ?1 AND conversation_id = ?2",
            params![cwd_key, conversation_id],
            |row| row.get(0),
        )
        .context("failed to sum projected queued tokens")?;
    Ok(total)
}

/// Returns the latest completed checkpoint for a scope, if any.
fn latest_completed_checkpoint(
    conn: &rusqlite::Connection,
    cwd_key: &str,
    conversation_id: &str,
) -> Result<Option<ChatContextCheckpointDto>> {
    let row = conn
        .query_row(
            "SELECT id, generation, trigger, status, compacted_through_sequence,
                    before_tokens, after_tokens, summary, retained_facts_json,
                    sources_json, started_at, ended_at, error
             FROM chat_context_checkpoint
             WHERE cwd_key = ?1 AND conversation_id = ?2 AND status = 'completed'
             ORDER BY generation DESC
             LIMIT 1",
            params![cwd_key, conversation_id],
            read_checkpoint_row,
        )
        .optional()
        .context("failed to query latest completed checkpoint")?;
    Ok(row)
}

/// Returns all checkpoints for a scope, ordered by generation ascending.
fn load_all_checkpoints(
    conn: &rusqlite::Connection,
    cwd_key: &str,
    conversation_id: &str,
) -> Result<Vec<ChatContextCheckpointDto>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, generation, trigger, status, compacted_through_sequence,
                    before_tokens, after_tokens, summary, retained_facts_json,
                    sources_json, started_at, ended_at, error
             FROM chat_context_checkpoint
             WHERE cwd_key = ?1 AND conversation_id = ?2
             ORDER BY generation ASC",
        )
        .context("failed to prepare chat context checkpoint list query")?;
    let rows = stmt
        .query_map(params![cwd_key, conversation_id], read_checkpoint_row)
        .context("failed to query chat context checkpoints")?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("failed to read chat context checkpoint rows")?;
    Ok(rows)
}

/// The latest checkpoint of any status for a scope, if any (used for the
/// active-checkpoint projection and the in-memory flight reconciliation).
fn latest_checkpoint_any_status(
    conn: &rusqlite::Connection,
    cwd_key: &str,
    conversation_id: &str,
) -> Result<Option<ChatContextCheckpointDto>> {
    let row = conn
        .query_row(
            "SELECT id, generation, trigger, status, compacted_through_sequence,
                    before_tokens, after_tokens, summary, retained_facts_json,
                    sources_json, started_at, ended_at, error
             FROM chat_context_checkpoint
             WHERE cwd_key = ?1 AND conversation_id = ?2
             ORDER BY generation DESC
             LIMIT 1",
            params![cwd_key, conversation_id],
            read_checkpoint_row,
        )
        .optional()
        .context("failed to query latest checkpoint")?;
    Ok(row)
}

fn read_checkpoint_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ChatContextCheckpointDto> {
    let trigger_str: String = row.get(2)?;
    let status_str: String = row.get(3)?;
    let after_tokens: Option<i64> = row.get(6)?;
    let summary: Option<String> = row.get(7)?;
    let retained_facts_json: Option<String> = row.get(8)?;
    let sources_json: String = row.get(9)?;
    let ended_at: Option<String> = row.get(11)?;
    let error: Option<String> = row.get(12)?;

    let trigger = parse_trigger(&trigger_str);
    let status = parse_status(&status_str);
    let retained_facts: Vec<String> = retained_facts_json
        .as_deref()
        .and_then(|value| serde_json::from_str(value).ok())
        .unwrap_or_default();
    let sources: Vec<ChatContextSourceSnapshotDto> = serde_json::from_str(&sources_json)
        .unwrap_or_else(|_| {
            ChatContextSourceKindDto::ORDER
                .iter()
                .map(|kind| source_snapshot(*kind, 0, 0))
                .collect()
        });

    Ok(ChatContextCheckpointDto {
        id: row.get(0)?,
        generation: row.get(1)?,
        trigger,
        status,
        compacted_through_sequence: row.get(4)?,
        before_tokens: row.get(5)?,
        after_tokens,
        // The persisted column is nullable; non-completed rows serialize "".
        summary: summary.unwrap_or_default(),
        retained_facts,
        sources,
        started_at: row.get(10)?,
        ended_at,
        error,
    })
}

fn parse_trigger(value: &str) -> ChatContextCompactionTriggerDto {
    match value {
        "automatic" => ChatContextCompactionTriggerDto::Automatic,
        _ => ChatContextCompactionTriggerDto::Manual,
    }
}

fn parse_status(value: &str) -> ChatContextCheckpointStatusDto {
    match value {
        "completed" => ChatContextCheckpointStatusDto::Completed,
        "failed" => ChatContextCheckpointStatusDto::Failed,
        _ => ChatContextCheckpointStatusDto::Compacting,
    }
}

/// Builds the fixed-order 6-source snapshot list. `history_tokens` is the only
/// dynamic value; the rest are placeholders.
fn source_snapshot(
    kind: ChatContextSourceKindDto,
    history_tokens: i64,
    checkpoint_tokens: i64,
) -> ChatContextSourceSnapshotDto {
    let (label, description, tokens) = match kind {
        ChatContextSourceKindDto::System => (
            "System prompt",
            "Fixed system instructions and role framing",
            SYSTEM_SOURCE_TOKENS,
        ),
        ChatContextSourceKindDto::History => (
            "Conversation history",
            "Recent user and assistant messages",
            history_tokens,
        ),
        ChatContextSourceKindDto::Checkpoint => (
            "Compaction checkpoint",
            "Summary of earlier compacted messages",
            checkpoint_tokens,
        ),
        ChatContextSourceKindDto::Attachments => {
            ("Attachments", "Referenced workspace files and images", 0)
        }
        ChatContextSourceKindDto::Memory => ("Memory", "Recalled long-term memory", 0),
        ChatContextSourceKindDto::Skills => ("Skills", "Enabled skill instructions", 0),
    };
    let injection_status = match kind {
        // The four placeholders have no payload yet; report them as deferred so
        // the domain validator (included => tokens > 0 OR included when 0 is
        // only allowed for system) stays satisfied. System is always included.
        ChatContextSourceKindDto::System
        | ChatContextSourceKindDto::History
        | ChatContextSourceKindDto::Checkpoint => ChatContextInjectionStatusDto::Included,
        ChatContextSourceKindDto::Attachments
        | ChatContextSourceKindDto::Memory
        | ChatContextSourceKindDto::Skills => {
            // 0-token sources are reported as deferred (excluded would also
            // pass the validator, but deferred matches the UX intent).
            ChatContextInjectionStatusDto::Deferred
        }
    };
    // checkpoint source with 0 tokens (before any compaction) must still be
    // included to satisfy ordering; the validator allows 0 tokens for any
    // status, and requires included OR 0. Deferred-with-0 passes.
    let _ = checkpoint_tokens;
    ChatContextSourceSnapshotDto {
        kind,
        label: label.to_string(),
        description: description.to_string(),
        tokens,
        injection_status,
    }
}

/// Derives the budget health from used tokens (excludes compacting/failed).
fn derive_status(budget: &ChatContextBudgetDto) -> ChatContextStatusDto {
    if budget.used_tokens >= budget.critical_at_tokens {
        ChatContextStatusDto::Critical
    } else if budget.used_tokens >= budget.warning_at_tokens {
        ChatContextStatusDto::Warning
    } else {
        ChatContextStatusDto::Healthy
    }
}

/// Builds a budget envelope scaled to the model's context window, enforcing
/// `remaining === max(0, max - used - reserved)` and the domain relations
/// `warning < critical <= max`, `reserved <= max`.
fn make_budget(
    used_tokens: i64,
    projected_queued_tokens: i64,
    max_tokens: i64,
) -> ChatContextBudgetDto {
    let max_tokens = max_tokens.max(MIN_CONTEXT_WINDOW);
    let warning_at_tokens = max_tokens * 60 / 100;
    let critical_at_tokens = max_tokens * 80 / 100;
    let reserved_tokens = RESERVED_TOKENS.min(max_tokens / 4);
    let remaining = (max_tokens - used_tokens - reserved_tokens).max(0);
    ChatContextBudgetDto {
        max_tokens,
        used_tokens,
        remaining_tokens: remaining,
        reserved_tokens,
        warning_at_tokens,
        critical_at_tokens,
        projected_queued_tokens,
    }
}

/// Owns the in-memory flight reservation after registration. Dropping the
/// command future, unwinding, or returning through any error path always clears
/// that reservation. Once the checkpoint row exists, an unfinished row is also
/// moved to a terminal failed state so restart cannot inherit `compacting`.
struct FlightGuard<'a> {
    store: &'a ChatContextStore,
    chat_history_path: std::path::PathBuf,
    scope_key: String,
    checkpoint_id: String,
    checkpoint_inserted: bool,
}

impl<'a> FlightGuard<'a> {
    fn new(
        store: &'a ChatContextStore,
        db: &'a AppDatabase,
        scope_key: String,
        checkpoint_id: String,
    ) -> Self {
        Self {
            store,
            chat_history_path: db.chat_history_path().to_path_buf(),
            scope_key,
            checkpoint_id,
            checkpoint_inserted: false,
        }
    }

    fn mark_inserted(&mut self) {
        self.checkpoint_inserted = true;
    }

    fn mark_terminal(&mut self) {
        self.checkpoint_inserted = false;
    }
}

impl Drop for FlightGuard<'_> {
    fn drop(&mut self) {
        if self.checkpoint_inserted {
            let path = self.chat_history_path.clone();
            let checkpoint_id = self.checkpoint_id.clone();
            if let Err(error) = std::thread::Builder::new()
                .name("chat-context-cleanup".to_string())
                .spawn(move || {
                    if let Err(error) = mark_checkpoint_failed_at_path(
                        &path,
                        &checkpoint_id,
                        "Chat context compaction was interrupted",
                    ) {
                        tracing::error!(
                            target: "chat_context",
                            operation = "compact_cleanup",
                            checkpoint_id = %checkpoint_id,
                            error = %error,
                        );
                    }
                })
            {
                tracing::error!(
                    target: "chat_context",
                    operation = "compact_cleanup_spawn",
                    error = %error,
                );
            }
        }
        self.store
            .clear_flight(&self.scope_key, &self.checkpoint_id);
    }
}


// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 


