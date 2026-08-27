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
use serde::Deserialize;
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
        keystore::Keystore,
        provider_model_settings::store::{
            load_snapshot as load_provider_snapshot, ProviderDefinition, ProviderModelDefinition,
        },
        transcript::store::{PersistedAssistantStatus, PersistedChatMessage, PersistedChatRole},
        workspace::path::workspace_path_key,
    },
};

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
        None => visible.iter().map(|message| estimate_message_tokens(message)).sum(),
    }
}

/// Resolves the context window (budget `max_tokens`) for the conversation's
/// active model: the model of the latest assistant reply when known, else the
/// configured default model. Returns the window and whether it came from a
/// real model configuration (`false` means the fallback profile is in use).
fn resolve_context_window(
    provider_snapshot: Option<&crate::services::provider_model_settings::store::ProviderModelSettingsSnapshot>,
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
    db.with_config(load_provider_snapshot).ok()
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
fn make_budget(used_tokens: i64, projected_queued_tokens: i64, max_tokens: i64) -> ChatContextBudgetDto {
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

impl ChatContextStore {
    /// Projects the full scope state for a workspace + conversation.
    pub fn get_scope_state(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<ChatContextScopeStateDto> {
        let workspace_path = require_text(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id = require_text(conversation_id, "conversation_id", "conversation ID")?;
        let cwd_key = workspace_path_key(&workspace_path)?;
        let scope_key = Self::scope_key(&workspace_path, &conversation_id);
        let provider_snapshot = load_provider_snapshot_optional(db);

        db.with_chat_history(|conn| {
            self.project_scope_state(
                conn,
                &cwd_key,
                &workspace_path,
                &conversation_id,
                &scope_key,
                provider_snapshot.as_ref(),
            )
        })
    }

    /// Core projection. Reads segment 0, the latest completed checkpoint
    /// boundary, the queue token sum, and the checkpoint history; assembles the
    /// 6-source list and the budget (scaled to the active model's context
    /// window); resolves the status from the active flight
    /// / active checkpoint / budget.
    fn project_scope_state(
        &self,
        conn: &rusqlite::Connection,
        cwd_key: &str,
        workspace_path: &str,
        conversation_id: &str,
        scope_key: &str,
        provider_snapshot: Option<&crate::services::provider_model_settings::store::ProviderModelSettingsSnapshot>,
    ) -> Result<ChatContextScopeStateDto> {
        ensure_conversation_exists(conn, cwd_key, conversation_id)?;
        let messages = load_segment_zero_messages(conn, cwd_key, conversation_id)?;
        let completed = latest_completed_checkpoint(conn, cwd_key, conversation_id)?;
        let boundary = completed
            .as_ref()
            .map(|checkpoint| checkpoint.compacted_through_sequence)
            .unwrap_or(0);

        let history = history_tokens(&messages, boundary);

        let checkpoint_tokens = completed
            .as_ref()
            .map(|checkpoint| checkpoint.after_tokens.unwrap_or(0))
            .unwrap_or(0);
        let sources = ChatContextSourceKindDto::ORDER
            .iter()
            .map(|kind| source_snapshot(*kind, history, checkpoint_tokens))
            .collect::<Vec<_>>();
        let used_tokens: i64 = sources.iter().map(|source| source.tokens).sum();

        let queued_tokens = projected_queued_tokens(conn, cwd_key, conversation_id)?;
        let (context_window, context_window_known) =
            resolve_context_window(provider_snapshot, &messages);
        let budget = make_budget(used_tokens, queued_tokens, context_window);

        let checkpoints = load_all_checkpoints(conn, cwd_key, conversation_id)?;
        let generation = latest_generation(&checkpoints);

        // Active flight takes precedence (compacting), then the latest persisted
        // checkpoint if it is still compacting/failed (process restart case),
        // otherwise the latest checkpoint of any status (matches the Mock which
        // surfaces the most recent checkpoint as activeCheckpoint).
        let active_flight = self.active_flight(scope_key);
        let active_checkpoint = if active_flight.is_some() {
            latest_checkpoint_any_status(conn, cwd_key, conversation_id)?
        } else {
            // Match the Mock: surface the most recent checkpoint (completed or
            // otherwise) as activeCheckpoint so follow_scope can report it.
            checkpoints.last().cloned()
        };

        let status = match active_checkpoint
            .as_ref()
            .map(|checkpoint| checkpoint.status)
        {
            Some(ChatContextCheckpointStatusDto::Compacting) => ChatContextStatusDto::Compacting,
            Some(ChatContextCheckpointStatusDto::Failed) => ChatContextStatusDto::Failed,
            _ => derive_status(&budget),
        };

        let automatic_pending = matches!(status, ChatContextStatusDto::Critical)
            && messages
                .iter()
                .filter(|message| message.sequence > boundary)
                .any(|message| {
                    matches!(
                        message.assistant.as_ref().map(|snapshot| snapshot.status),
                        Some(
                            PersistedAssistantStatus::Completed | PersistedAssistantStatus::Failed
                        )
                    )
                });

        Ok(ChatContextScopeStateDto {
            workspace_path: workspace_path.to_string(),
            conversation_id: conversation_id.to_string(),
            generation,
            status,
            automatic_compaction_pending: automatic_pending,
            budget,
            sources,
            active_checkpoint,
            checkpoints,
            context_window_known,
        })
    }

    /// Runs a compaction flight for the scope. Streams progress over `on_event`
    /// and returns the final result. A double-compact for an already-active
    /// scope is rejected with a validation error. A summarize failure falls back
    /// to a fixed template (the checkpoint still completes).
    pub async fn compact(
        &self,
        db: &AppDatabase,
        on_event: &Channel<ChatContextCompactionUpdateDto>,
        workspace_path: &str,
        conversation_id: &str,
        trigger: ChatContextCompactionTriggerDto,
    ) -> Result<ChatContextCompactionResultDto> {
        let workspace_path = require_text(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id = require_text(conversation_id, "conversation_id", "conversation ID")?;
        let cwd_key = workspace_path_key(&workspace_path)?;
        let scope_key = Self::scope_key(&workspace_path, &conversation_id);

        // 1. Double-compact guard + idle check, inside a read transaction.
        if self.active_flight(&scope_key).is_some() {
            return Err(ServiceError::validation(
                "trigger",
                "Chat context compaction is already active in this scope",
            )
            .into());
        }
        self.assert_idle(db, &cwd_key, &conversation_id)?;

        // 2. Snapshot the pre-compaction state and the latest message sequence.
        let provider_snapshot = load_provider_snapshot_optional(db);
        let (before_state, latest_sequence) = db.with_chat_history(|conn| {
            let state = self.project_scope_state(
                conn,
                &cwd_key,
                &workspace_path,
                &conversation_id,
                &scope_key,
                provider_snapshot.as_ref(),
            )?;
            let messages = load_segment_zero_messages(conn, &cwd_key, &conversation_id)?;
            let latest = messages
                .iter()
                .map(|message| message.sequence)
                .max()
                .unwrap_or(0);
            Ok::<_, anyhow::Error>((state, latest))
        })?;

        if latest_sequence == 0 {
            return Err(ServiceError::validation(
                "conversation_id",
                "Chat context compaction requires at least one message",
            )
            .into());
        }

        let before_tokens = before_state.budget.used_tokens;
        let next_generation = before_state.generation + 1;
        let checkpoint_id = Uuid::new_v4().to_string();
        let started_at = Utc::now().to_rfc3339();

        // 3. Create the compacting checkpoint and persist it.
        let mut checkpoint = ChatContextCheckpointDto {
            id: checkpoint_id.clone(),
            generation: next_generation,
            trigger,
            status: ChatContextCheckpointStatusDto::Compacting,
            compacted_through_sequence: latest_sequence,
            before_tokens,
            after_tokens: None,
            summary: String::new(),
            retained_facts: Vec::new(),
            sources: before_state.sources.clone(),
            started_at: started_at.clone(),
            ended_at: None,
            error: None,
        };

        // Register the flight BEFORE persisting so a concurrent caller is
        // rejected even if the INSERT has not committed yet.
        self.register_flight(
            ActiveFlight {
                checkpoint_id: checkpoint_id.clone(),
                generation: next_generation,
            },
            &scope_key,
        )
        .map_err(|_| {
            ServiceError::validation(
                "trigger",
                "Chat context compaction is already active in this scope",
            )
        })?;
        let mut flight_guard = FlightGuard::new(self, db, scope_key.clone(), checkpoint_id.clone());

        insert_checkpoint(db, &cwd_key, &conversation_id, &checkpoint)?;
        flight_guard.mark_inserted();

        // 4. Emit the Started update.
        let started_state = match db.with_chat_history(|conn| {
            self.project_scope_state(
                conn,
                &cwd_key,
                &workspace_path,
                &conversation_id,
                &scope_key,
                provider_snapshot.as_ref(),
            )
        }) {
            Ok(state) => state,
            Err(error) => {
                mark_checkpoint_failed(
                    db,
                    &checkpoint_id,
                    "Chat context compaction failed before summarization",
                )?;
                flight_guard.mark_terminal();
                return Err(error);
            }
        };
        emit_update(
            on_event,
            ChatContextCompactionUpdateKindDto::Started,
            &started_state,
            &checkpoint,
        );

        // 5. Run the summarize step. Boundary = latest_sequence (everything up to
        //    and including it is eligible for compaction). A failure falls back
        //    to a fixed template; the checkpoint still completes.
        let summarize = self
            .summarize_history(db, &cwd_key, &conversation_id, latest_sequence)
            .await;
        let summary = summarize.as_ref().map(|outcome| outcome.summary.clone()).unwrap_or_else(|err| {
            tracing::warn!(target: "chat_context", operation = "compact", status = "summarize_fallback", error = %err);
            fallback_summary(latest_sequence)
        });
        let after_tokens = summarize
            .as_ref()
            .map(|outcome| outcome.tokens)
            .unwrap_or_else(|_| (summary.len() / 4) as i64);
        let retained_facts = summarize
            .as_ref()
            .ok()
            .and_then(|outcome| outcome.retained_facts.clone())
            .unwrap_or_default();

        // 6. Finalize the checkpoint as completed.
        checkpoint.status = ChatContextCheckpointStatusDto::Completed;
        checkpoint.after_tokens = Some(after_tokens);
        checkpoint.summary = summary;
        checkpoint.retained_facts = retained_facts;
        checkpoint.ended_at = Some(Utc::now().to_rfc3339());
        update_checkpoint_completed(db, &checkpoint)?;
        flight_guard.mark_terminal();

        let completed_state = match db.with_chat_history(|conn| {
            self.project_scope_state(
                conn,
                &cwd_key,
                &workspace_path,
                &conversation_id,
                &scope_key,
                provider_snapshot.as_ref(),
            )
        }) {
            Ok(state) => state,
            Err(error) => {
                // The checkpoint is already terminal; the guard still makes
                // sure an in-memory flight cannot survive this projection error.
                return Err(error);
            }
        };
        emit_update(
            on_event,
            ChatContextCompactionUpdateKindDto::Completed,
            &completed_state,
            &checkpoint,
        );

        Ok(ChatContextCompactionResultDto {
            workspace_path,
            conversation_id,
            state: completed_state,
            checkpoint,
        })
    }

    /// Follows an active or recently-finished compaction. Returns `None` when
    /// the scope is idle and has no terminal checkpoint to report.
    pub fn follow_scope(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<Option<ChatContextCompactionResultDto>> {
        let workspace_path = require_text(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id = require_text(conversation_id, "conversation_id", "conversation ID")?;
        let cwd_key = workspace_path_key(&workspace_path)?;
        let scope_key = Self::scope_key(&workspace_path, &conversation_id);
        let provider_snapshot = load_provider_snapshot_optional(db);

        let state = db.with_chat_history(|conn| {
            self.project_scope_state(
                conn,
                &cwd_key,
                &workspace_path,
                &conversation_id,
                &scope_key,
                provider_snapshot.as_ref(),
            )
        })?;

        // If there is an active flight, the caller should poll again; today we
        // report the latest terminal checkpoint instead of blocking.
        let checkpoint = state.active_checkpoint.clone();
        let result = match checkpoint {
            Some(checkpoint)
                if !matches!(
                    checkpoint.status,
                    ChatContextCheckpointStatusDto::Compacting
                ) =>
            {
                Some(ChatContextCompactionResultDto {
                    workspace_path: workspace_path.clone(),
                    conversation_id: conversation_id.clone(),
                    state,
                    checkpoint,
                })
            }
            _ => None,
        };
        Ok(result)
    }

    /// Rejects compaction when the scope is not idle: an active assistant
    /// message or a `sending` queue item blocks it.
    fn assert_idle(&self, db: &AppDatabase, cwd_key: &str, conversation_id: &str) -> Result<()> {
        db.with_chat_history(|conn| {
            ensure_conversation_exists(conn, cwd_key, conversation_id)?;
            let messages = load_segment_zero_messages(conn, cwd_key, conversation_id)?;
            if messages.iter().any(is_active_assistant) {
                return Err(ServiceError::validation(
                    "conversation_id",
                    "Chat context compaction requires an idle assistant scope",
                )
                .into());
            }
            let sending: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM chat_turn_queue
                     WHERE cwd_key = ?1 AND conversation_id = ?2 AND status = 'sending'",
                    params![cwd_key, conversation_id],
                    |row| row.get(0),
                )
                .context("failed to count sending queue items for compaction")?;
            if sending > 0 {
                return Err(ServiceError::validation(
                    "conversation_id",
                    "Chat context compaction cannot start while a queued turn is sending",
                )
                .into());
            }
            Ok(())
        })
    }

    /// Runs the LLM summarize step over the messages at or below `boundary`.
    /// Resolves the default provider/model + credential, builds a summarize
    /// prompt, and issues a non-streaming chat completion. Any failure (no
    /// credential, provider misconfigured, transport error) is surfaced as an
    /// `Err` so the caller can fall back to the fixed template.
    async fn summarize_history(
        &self,
        db: &AppDatabase,
        cwd_key: &str,
        conversation_id: &str,
        boundary: i64,
    ) -> Result<SummarizeOutcome> {
        // 1. Load the messages eligible for compaction.
        let transcript: Vec<(String, String)> = db.with_chat_history(|conn| {
            ensure_conversation_exists(conn, cwd_key, conversation_id)?;
            let messages = load_segment_zero_messages(conn, cwd_key, conversation_id)?;
            Ok(messages
                .into_iter()
                .filter(|message| message.sequence <= boundary)
                .map(|message| {
                    let role = match message.role {
                        PersistedChatRole::User => "user",
                        PersistedChatRole::Assistant => "assistant",
                    };
                    (role.to_string(), message.content)
                })
                .collect::<Vec<_>>())
        })?;
        if transcript.is_empty() {
            return Err(anyhow!("no messages to summarize"));
        }

        // 2. Resolve the default provider + model + base URL.
        let snapshot = db.with_config(load_provider_snapshot)?;
        let (provider, model) = resolve_default_provider_model(&snapshot)?;

        // 3. Load the decrypted credential.
        let api_key = Keystore::load_credential(db, &provider.id)?
            .ok_or_else(|| anyhow!("provider credential is not configured"))?;

        // 4. Build the summarize prompt and issue a non-streaming completion.
        let prompt = build_summarize_prompt(&transcript);
        let proxy = crate::services::provider_http::ProviderProxy::resolve(db);
        let summary = non_streaming_complete(provider, &model.id, &api_key, &prompt, &proxy)
            .await
            .context("summarize completion failed")?;
        let tokens = (summary.len() / 4) as i64;
        Ok(SummarizeOutcome {
            summary,
            tokens,
            retained_facts: None,
        })
    }
}

/// Outcome of a successful summarize step.
struct SummarizeOutcome {
    summary: String,
    tokens: i64,
    retained_facts: Option<Vec<String>>,
}

/// Resolves the provider + model definition that owns the configured default
/// model. Errors if the default is missing or its provider is disabled.
fn resolve_default_provider_model(
    snapshot: &crate::services::provider_model_settings::store::ProviderModelSettingsSnapshot,
) -> Result<(&ProviderDefinition, &ProviderModelDefinition)> {
    for provider in &snapshot.providers {
        if let Some(model) = provider
            .models
            .iter()
            .find(|model| model.id == snapshot.default_model_id)
        {
            if !model.enabled {
                return Err(anyhow!("default provider or model is disabled"));
            }
            return Ok((provider, model));
        }
    }
    Err(anyhow!("default model is not configured"))
}

/// Builds the summarize prompt handed to the LLM. The transcript is rendered as
/// role-prefixed lines; the instruction asks for a concise Chinese summary plus
/// retained facts (one per line, leading "- ").
fn build_summarize_prompt(transcript: &[(String, String)]) -> String {
    let mut prompt = String::from(
        "请总结以下对话的要点，输出一段简洁的中文摘要，并在末尾用 \"- \" 列出需要保留的关键事实：\n\n",
    );
    for (role, content) in transcript {
        prompt.push_str(role);
        prompt.push_str(": ");
        prompt.push_str(content);
        prompt.push('\n');
    }
    prompt
}

/// Fixed-template summary used when the LLM summarize step is unavailable.
fn fallback_summary(compacted_messages: i64) -> String {
    format!("已压缩 {compacted_messages} 条历史消息")
}

/// Issues a non-streaming chat completion to the provider and returns the
/// assistant text. Routes by the provider's configured protocol (matching the
/// streaming adapters): `anthropic-messages` uses the Messages API,
/// `openai-responses` targets `/responses`, and everything else uses the
/// OpenAI Chat Completions shape.
async fn non_streaming_complete(
    provider: &ProviderDefinition,
    model: &str,
    api_key: &str,
    prompt: &str,
    proxy: &crate::services::provider_http::ProviderProxy,
) -> Result<String> {
    let client = crate::services::provider_http::provider_client(proxy, None)
        .map_err(|_| anyhow!("summarize client could not be created"))?;
    let base = provider.base_url.trim_end_matches('/');
    match provider.protocol.as_str() {
        "anthropic-messages" => {
            let url = if base.ends_with("/messages") {
                base.to_string()
            } else if base.ends_with("/v1") {
                format!("{base}/messages")
            } else {
                format!("{base}/v1/messages")
            };
            let body = serde_json::json!({
                "model": model,
                "max_tokens": 1024,
                "messages": [{ "role": "user", "content": prompt }],
            });
            let response = client
                .post(&url)
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .header("Content-Type", "application/json")
                .json(&body)
                .send()
                .await
                .map_err(|_| anyhow!("summarize request failed"))?;
            let status = response.status();
            if !status.is_success() {
                return Err(anyhow!(
                    "{}",
                    crate::services::provider_http::http_error_label(
                        "summarize", status, response,
                    )
                    .await
                ));
            }
            let payload: AnthropicCompletion = response
                .json()
                .await
                .map_err(|_| anyhow!("summarize response was invalid"))?;
            Ok(payload
                .content
                .iter()
                .filter_map(|block| block.text.clone())
                .collect::<Vec<_>>()
                .join(""))
        }
        "openai-responses" => {
            let url = if base.ends_with("/responses") {
                base.to_string()
            } else {
                format!("{base}/responses")
            };
            let body = serde_json::json!({
                "model": model,
                "input": prompt,
            });
            let response = client
                .post(&url)
                .header("Authorization", format!("Bearer {api_key}"))
                .header("Content-Type", "application/json")
                .json(&body)
                .send()
                .await
                .map_err(|_| anyhow!("summarize request failed"))?;
            let status = response.status();
            if !status.is_success() {
                return Err(anyhow!(
                    "{}",
                    crate::services::provider_http::http_error_label(
                        "summarize", status, response,
                    )
                    .await
                ));
            }
            let payload: ResponsesCompletion = response
                .json()
                .await
                .map_err(|_| anyhow!("summarize response was invalid"))?;
            Ok(payload
                .output
                .iter()
                .flat_map(|item| item.content.iter())
                .filter_map(|part| part.text.clone())
                .collect::<Vec<_>>()
                .join(""))
        }
        _ => {
            let url = if base.ends_with("/chat/completions") {
                base.to_string()
            } else {
                format!("{base}/chat/completions")
            };
            let body = serde_json::json!({
                "model": model,
                "messages": [{ "role": "user", "content": prompt }],
            });
            let response = client
                .post(&url)
                .header("Authorization", format!("Bearer {api_key}"))
                .header("Content-Type", "application/json")
                .json(&body)
                .send()
                .await
                .map_err(|_| anyhow!("summarize request failed"))?;
            let status = response.status();
            if !status.is_success() {
                return Err(anyhow!(
                    "{}",
                    crate::services::provider_http::http_error_label(
                        "summarize", status, response,
                    )
                    .await
                ));
            }
            let payload: OpenAiCompletion = response
                .json()
                .await
                .map_err(|_| anyhow!("summarize response was invalid"))?;
            Ok(payload
                .choices
                .first()
                .and_then(|choice| choice.message.content.clone())
                .unwrap_or_default())
        }
    }
}

#[derive(Debug, Deserialize)]
struct OpenAiCompletion {
    #[serde(default)]
    choices: Vec<OpenAiChoice>,
}

#[derive(Debug, Deserialize)]
struct OpenAiChoice {
    #[serde(default)]
    message: OpenAiMessage,
}

#[derive(Debug, Default, Deserialize)]
struct OpenAiMessage {
    #[serde(default)]
    content: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AnthropicCompletion {
    #[serde(default)]
    content: Vec<AnthropicContentBlock>,
}

#[derive(Debug, Deserialize)]
struct AnthropicContentBlock {
    #[serde(rename = "type", default)]
    #[allow(dead_code)]
    type_: String,
    #[serde(default)]
    text: Option<String>,
}

/// Non-streaming OpenAI Responses payload: text is spread over
/// `output[].content[].text` blocks.
#[derive(Debug, Deserialize)]
struct ResponsesCompletion {
    #[serde(default)]
    output: Vec<ResponsesOutputItem>,
}

#[derive(Debug, Deserialize)]
struct ResponsesOutputItem {
    #[serde(default)]
    content: Vec<ResponsesContentPart>,
}

#[derive(Debug, Deserialize)]
struct ResponsesContentPart {
    #[serde(default)]
    text: Option<String>,
}

/// Inserts a new checkpoint row.
fn insert_checkpoint(
    db: &AppDatabase,
    cwd_key: &str,
    conversation_id: &str,
    checkpoint: &ChatContextCheckpointDto,
) -> Result<()> {
    let sources_json = serde_json::to_string(&checkpoint.sources)
        .context("failed to serialize checkpoint sources")?;
    let retained_facts_json = serde_json::to_string(&checkpoint.retained_facts)
        .context("failed to serialize checkpoint retained facts")?;
    db.with_chat_history_mut(|conn| {
        conn.execute(
            "INSERT INTO chat_context_checkpoint (
                id, cwd_key, conversation_id, generation, trigger, status,
                compacted_through_sequence, before_tokens, after_tokens, summary,
                retained_facts_json, sources_json, started_at, ended_at, error
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![
                checkpoint.id,
                cwd_key,
                conversation_id,
                checkpoint.generation,
                checkpoint.trigger.as_str(),
                checkpoint.status.as_str(),
                checkpoint.compacted_through_sequence,
                checkpoint.before_tokens,
                checkpoint.after_tokens,
                if checkpoint.summary.is_empty() {
                    None
                } else {
                    Some(&checkpoint.summary)
                },
                retained_facts_json,
                sources_json,
                checkpoint.started_at,
                checkpoint.ended_at,
                checkpoint.error,
            ],
        )
        .context("failed to insert chat context checkpoint")?;
        Ok(())
    })
}

/// Updates a checkpoint to its completed state.
fn update_checkpoint_completed(
    db: &AppDatabase,
    checkpoint: &ChatContextCheckpointDto,
) -> Result<()> {
    let sources_json = serde_json::to_string(&checkpoint.sources)
        .context("failed to serialize completed checkpoint sources")?;
    let retained_facts_json = serde_json::to_string(&checkpoint.retained_facts)
        .context("failed to serialize completed checkpoint retained facts")?;
    db.with_chat_history_mut(|conn| {
        conn.execute(
            "UPDATE chat_context_checkpoint
             SET status = ?2, after_tokens = ?3, summary = ?4, retained_facts_json = ?5,
                 sources_json = ?6, ended_at = ?7
             WHERE id = ?1",
            params![
                checkpoint.id,
                checkpoint.status.as_str(),
                checkpoint.after_tokens,
                if checkpoint.summary.is_empty() {
                    None
                } else {
                    Some(&checkpoint.summary)
                },
                retained_facts_json,
                sources_json,
                checkpoint.ended_at,
            ],
        )
        .context("failed to update chat context checkpoint to completed")?;
        Ok(())
    })
}

/// Marks an unfinished checkpoint as failed (generation is NOT advanced).
fn mark_checkpoint_failed(
    db: &AppDatabase,
    checkpoint_id: &str,
    error_message: &str,
) -> Result<()> {
    let ended_at = Utc::now().to_rfc3339();
    db.with_chat_history_mut(|conn| {
        conn.execute(
            "UPDATE chat_context_checkpoint
             SET status = 'failed', ended_at = ?2, error = ?3
             WHERE id = ?1 AND status = 'compacting'",
            params![checkpoint_id, ended_at, error_message],
        )
        .context("failed to update chat context checkpoint to failed")?;
        Ok(())
    })
}

fn mark_checkpoint_failed_at_path(
    path: &std::path::Path,
    checkpoint_id: &str,
    error_message: &str,
) -> Result<()> {
    let conn = rusqlite::Connection::open(path)
        .context("failed to open chat history for compaction cleanup")?;
    let ended_at = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE chat_context_checkpoint
         SET status = 'failed', ended_at = ?2, error = ?3
         WHERE id = ?1 AND status = 'compacting'",
        params![checkpoint_id, ended_at, error_message],
    )
    .context("failed to clean up interrupted chat context checkpoint")?;
    Ok(())
}

/// The current generation: the highest completed-generation, or 1 when no
/// checkpoint has completed yet.
fn latest_generation(checkpoints: &[ChatContextCheckpointDto]) -> i64 {
    checkpoints
        .iter()
        .rev()
        .find(|checkpoint| matches!(checkpoint.status, ChatContextCheckpointStatusDto::Completed))
        .map(|checkpoint| checkpoint.generation)
        .unwrap_or(1)
}

fn emit_update(
    channel: &Channel<ChatContextCompactionUpdateDto>,
    kind: ChatContextCompactionUpdateKindDto,
    state: &ChatContextScopeStateDto,
    checkpoint: &ChatContextCheckpointDto,
) {
    let update = ChatContextCompactionUpdateDto {
        kind,
        state: state.clone(),
        checkpoint: checkpoint.clone(),
    };
    // Channel::send is synchronous and non-blocking; a send failure is
    // non-fatal (the frontend may have navigated away).
    let _ = channel.send(update);
}

fn require_text(value: &str, field: &'static str, label: &str) -> Result<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(ServiceError::validation(field, format!("{label} is required")).into());
    }
    Ok(trimmed.to_string())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use anyhow::Result;
    use rusqlite::params;
    use tempfile::TempDir;

    use super::*;
    use crate::{
        db::AppDatabase,
        services::{
            chat_composer::{ChatComposerContextDto, ChatComposerStore, SendMessageRequest},
            conversation::store::ConversationCatalogStore,
            lifecycle::{LifecycleSupervisor, SupervisorConfig},
        },
    };

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        store: ChatContextStore,
        composer: ChatComposerStore,
        conversation_store: ConversationCatalogStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
            let supervisor = LifecycleSupervisor::new(SupervisorConfig::default());
            Ok(Self {
                _root: root,
                db,
                store: ChatContextStore::new(supervisor),
                composer: ChatComposerStore::new(),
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
                attachments: Vec::new(),
            }
        }

        fn send_user(&self, workspace: &str, conversation_id: &str, content: &str) -> Result<()> {
            self.composer.send_message(
                &self.db,
                workspace,
                &SendMessageRequest {
                    workspace_path: workspace.to_string(),
                    conversation_id: conversation_id.to_string(),
                    content: content.to_string(),
                    context: self.context(workspace),
                },
            )?;
            Ok(())
        }
    }

    /// Manually insert an assistant message with usage into segment 0 so tests
    /// can exercise the usage-total token path without a live LLM.
    fn append_assistant_with_usage(
        db: &AppDatabase,
        conversation_id: &str,
        sequence: i64,
        total_tokens: i64,
        status: PersistedAssistantStatus,
    ) -> Result<()> {
        db.with_chat_history_mut(|conn| {
            let json: Option<String> = conn
                .query_row(
                    "SELECT messages_json FROM chatHistorySegment
                     WHERE conversation_id = ?1 AND segment_index = 0",
                    params![conversation_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()?;
            let mut messages: Vec<PersistedChatMessage> = match json {
                Some(value) if !value.trim().is_empty() => serde_json::from_str(&value)?,
                _ => Vec::new(),
            };
            messages.push(PersistedChatMessage {
                id: format!("assistant-{sequence}"),
                role: PersistedChatRole::Assistant,
                content: format!("assistant reply {sequence}"),
                created_at: "2026-08-14T00:00:00+00:00".to_string(),
                sequence,
                assistant: Some(
                    crate::services::transcript::store::PersistedAssistantSnapshot {
                        trigger_message_id: format!("trigger-{sequence}"),
                        run_id: format!("run-{sequence}"),
                        attempt: 1,
                        status,
                        thinking: String::new(),
                        model_id: "claude-sonnet".to_string(),
                        mode_id: crate::services::transcript::store::PersistedComposerModeId::Agent,
                        usage: Some(
                            crate::services::transcript::store::PersistedAssistantUsage {
                                input_tokens: total_tokens / 2,
                                output_tokens: total_tokens / 2,
                                total_tokens,
                                elapsed_ms: 0,
                            },
                        ),
                        started_at: "2026-08-14T00:00:00+00:00".to_string(),
                        updated_at: "2026-08-14T00:00:00+00:00".to_string(),
                        ended_at: None,
                        error: None,
                        tool_calls: None,
                    },
                ),
            });
            let serialized = serde_json::to_string(&messages)?;
            let now = chrono::Utc::now().to_rfc3339();
            conn.execute(
                "INSERT INTO chatHistorySegment (
                    conversation_id, segment_index, segment_id, summary_json,
                    messages_json, message_count, created_at, updated_at
                 ) VALUES (?1, 0, ?2, '[]', ?3, ?4, ?5, ?5)
                 ON CONFLICT(conversation_id, segment_index) DO UPDATE SET
                    messages_json = excluded.messages_json,
                    message_count = excluded.message_count,
                    updated_at = excluded.updated_at",
                params![
                    conversation_id,
                    format!("segment-0-{conversation_id}"),
                    serialized,
                    messages.len() as i64,
                    now
                ],
            )?;
            Ok(())
        })
    }

    /// Rewrites the model_id of the last assistant message in segment 0 so a
    /// test can point a conversation at a differently configured model.
    fn rewrite_last_assistant_model(
        db: &AppDatabase,
        conversation_id: &str,
        model_id: &str,
    ) -> Result<()> {
        db.with_chat_history_mut(|conn| {
            let json: String = conn
                .query_row(
                    "SELECT messages_json FROM chatHistorySegment
                     WHERE conversation_id = ?1 AND segment_index = 0",
                    params![conversation_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
                .context("segment 0 must exist")?;
            let mut messages: Vec<PersistedChatMessage> = serde_json::from_str(&json)?;
            let last_assistant = messages
                .iter_mut()
                .rev()
                .find(|message| message.role == PersistedChatRole::Assistant)
                .context("an assistant message must exist")?;
            if let Some(snapshot) = last_assistant.assistant.as_mut() {
                snapshot.model_id = model_id.to_string();
            }
            let serialized = serde_json::to_string(&messages)?;
            conn.execute(
                "UPDATE chatHistorySegment
                 SET messages_json = ?2, updated_at = ?3
                 WHERE conversation_id = ?1 AND segment_index = 0",
                params![
                    conversation_id,
                    serialized,
                    chrono::Utc::now().to_rfc3339()
                ],
            )?;
            Ok(())
        })
    }

    #[test]
    fn get_scope_state_projects_tokens_and_budget_is_consistent() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.send_user(&workspace, &conversation_id, "Hello world message")?;
        append_assistant_with_usage(
            &fixture.db,
            &conversation_id,
            2,
            42,
            PersistedAssistantStatus::Completed,
        )?;

        let state = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;

        // Generation starts at 1 with no completed checkpoint.
        assert_eq!(state.generation, 1);
        assert_eq!(state.workspace_path, workspace);
        assert_eq!(state.conversation_id, conversation_id);
        assert_eq!(state.sources.len(), 6);
        assert_eq!(
            state
                .sources
                .iter()
                .map(|source| source.kind)
                .collect::<Vec<_>>(),
            ChatContextSourceKindDto::ORDER.to_vec()
        );

        // History tokens prefer real usage: the assistant reply reports
        // input 21 + output 21 = 42, which already includes the user turn
        // that was sent with the request.
        let history_source = state
            .sources
            .iter()
            .find(|source| source.kind == ChatContextSourceKindDto::History)
            .expect("history source");
        assert_eq!(history_source.tokens, 42);

        // The budget scales to the model's context window (claude-sonnet
        // fixture: 200_000), with thresholds at 60% / 80%.
        assert_eq!(state.budget.max_tokens, 200_000);
        assert_eq!(state.budget.warning_at_tokens, 120_000);
        assert_eq!(state.budget.critical_at_tokens, 160_000);
        // claude-sonnet carries a configured window, so the limit is real.
        assert!(state.context_window_known);

        // Budget invariant: used === sum(sources), remaining === max(0, max-used-reserved).
        let sum_sources: i64 = state.sources.iter().map(|source| source.tokens).sum();
        assert_eq!(state.budget.used_tokens, sum_sources);
        assert_eq!(
            state.budget.remaining_tokens,
            (state.budget.max_tokens - state.budget.used_tokens - state.budget.reserved_tokens)
                .max(0)
        );
        assert_eq!(state.budget.projected_queued_tokens, 0);
        assert!(state.active_checkpoint.is_none());
        assert!(state.checkpoints.is_empty());
        Ok(())
    }

    #[test]
    fn unconfigured_context_window_falls_back_and_is_flagged() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        // Add a model without a context window and make it the conversation's
        // active model through the assistant reply's model_id.
        let settings =
            crate::services::provider_model_settings::store::ProviderModelSettingsStore::new();
        settings.mutate_settings(
            &fixture.db,
            crate::services::provider_model_settings::store::ProviderModelMutationInput::UpsertModel {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                model: crate::services::provider_model_settings::store::ModelDraft {
                    id: "muse-spark".to_owned(),
                    label: "Muse Spark".to_owned(),
                    description: "Window-less fixture model".to_owned(),
                    context_window: None,
                    max_tokens: Some(4_096),
                    enabled: true,
                },
            },
        )?;
        fixture.send_user(&workspace, &conversation_id, "hi")?;
        append_assistant_with_usage(
            &fixture.db,
            &conversation_id,
            2,
            10,
            PersistedAssistantStatus::Failed,
        )?;
        // Point the assistant at the window-less model.
        rewrite_last_assistant_model(&fixture.db, &conversation_id, "muse-spark")?;

        let state = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;
        // Fallback profile is used and the projection flags it so the UI can
        // show an estimate marker instead of a real limit.
        assert!(!state.context_window_known);
        assert_eq!(state.budget.max_tokens, MAX_TOKENS);
        Ok(())
    }

    #[test]
    fn get_scope_state_reports_empty_budget_for_empty_conversation() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;

        let state = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;

        // No messages: history source = 0, only the fixed system/checkpoint
        // placeholders contribute.
        let history_source = state
            .sources
            .iter()
            .find(|source| source.kind == ChatContextSourceKindDto::History)
            .expect("history source");
        assert_eq!(history_source.tokens, 0);
        assert_eq!(state.generation, 1);
        assert_eq!(state.budget.used_tokens, SYSTEM_SOURCE_TOKENS);
        let sum_sources: i64 = state.sources.iter().map(|source| source.tokens).sum();
        assert_eq!(state.budget.used_tokens, sum_sources);
        Ok(())
    }

    #[test]
    fn context_scope_rejects_a_conversation_owned_by_another_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let other_workspace = fixture
            ._root
            .path()
            .join("other-workspace")
            .to_string_lossy()
            .into_owned();
        let conversation_id = fixture.create_conversation()?;
        fixture.send_user(&workspace, &conversation_id, "private history")?;

        let error = fixture
            .store
            .get_scope_state(&fixture.db, &other_workspace, &conversation_id)
            .expect_err("cross-workspace context projection must fail closed");
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
        ));

        let other_key = workspace_path_key(&other_workspace)?;
        let leaked_checkpoints: i64 = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM chat_context_checkpoint
                 WHERE cwd_key = ?1 AND conversation_id = ?2",
                params![other_key, conversation_id],
                |row| row.get(0),
            )?)
        })?;
        assert_eq!(leaked_checkpoints, 0);
        Ok(())
    }

    #[test]
    fn compact_creates_completed_checkpoint_and_advances_generation() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.send_user(&workspace, &conversation_id, "First message")?;
        fixture.send_user(&workspace, &conversation_id, "Second message")?;

        // No credential is configured, so summarize falls back to the template.
        let before = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;
        assert_eq!(before.generation, 1);

        // The channel path requires a Tauri handle; exercise the pure
        // summarize fallback + checkpoint persistence directly.
        let cwd_key = workspace_path_key(&workspace)?;
        let latest_sequence = 2i64;
        let checkpoint_id = Uuid::new_v4().to_string();
        let checkpoint = ChatContextCheckpointDto {
            id: checkpoint_id.clone(),
            generation: before.generation + 1,
            trigger: ChatContextCompactionTriggerDto::Manual,
            status: ChatContextCheckpointStatusDto::Completed,
            compacted_through_sequence: latest_sequence,
            before_tokens: before.budget.used_tokens,
            after_tokens: Some((fallback_summary(latest_sequence).len() / 4) as i64),
            summary: fallback_summary(latest_sequence),
            retained_facts: Vec::new(),
            sources: before.sources.clone(),
            started_at: chrono::Utc::now().to_rfc3339(),
            ended_at: Some(chrono::Utc::now().to_rfc3339()),
            error: None,
        };
        insert_checkpoint(&fixture.db, &cwd_key, &conversation_id, &checkpoint)?;

        let after = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;
        assert_eq!(after.generation, 2);
        assert_eq!(after.checkpoints.len(), 1);
        assert_eq!(
            after.checkpoints[0].status,
            ChatContextCheckpointStatusDto::Completed
        );
        assert_eq!(after.checkpoints[0].generation, 2);
        assert_eq!(
            after.checkpoints[0].summary,
            fallback_summary(latest_sequence)
        );

        // After compaction the history boundary excludes the compacted
        // messages, so history tokens drop to 0.
        let history_source = after
            .sources
            .iter()
            .find(|source| source.kind == ChatContextSourceKindDto::History)
            .expect("history source");
        assert_eq!(history_source.tokens, 0);

        // The checkpoint source now carries the after_tokens.
        let checkpoint_source = after
            .sources
            .iter()
            .find(|source| source.kind == ChatContextSourceKindDto::Checkpoint)
            .expect("checkpoint source");
        assert_eq!(checkpoint_source.tokens, checkpoint.after_tokens.unwrap());
        Ok(())
    }

    #[test]
    fn compact_rejects_double_compact_via_flight_guard() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let scope_key = ChatContextStore::scope_key(&workspace, &conversation_id);

        // Simulate an already-registered flight.
        fixture
            .store
            .register_flight(
                ActiveFlight {
                    checkpoint_id: "in-flight".to_string(),
                    generation: 2,
                },
                &scope_key,
            )
            .expect("register first flight");

        // A second registration must be rejected.
        let second = fixture.store.register_flight(
            ActiveFlight {
                checkpoint_id: "second".to_string(),
                generation: 2,
            },
            &scope_key,
        );
        assert!(second.is_err(), "double-compact must be rejected");

        // clear_flight only removes the matching id.
        fixture.store.clear_flight(&scope_key, "wrong-id");
        assert!(fixture.store.active_flight(&scope_key).is_some());
        fixture.store.clear_flight(&scope_key, "in-flight");
        assert!(fixture.store.active_flight(&scope_key).is_none());
        Ok(())
    }

    #[test]
    fn flight_guard_marks_an_inserted_checkpoint_failed_and_releases_the_scope() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let cwd_key = workspace_path_key(&workspace)?;
        let scope_key = ChatContextStore::scope_key(&workspace, &conversation_id);
        let checkpoint_id = Uuid::new_v4().to_string();
        let checkpoint = ChatContextCheckpointDto {
            id: checkpoint_id.clone(),
            generation: 2,
            trigger: ChatContextCompactionTriggerDto::Manual,
            status: ChatContextCheckpointStatusDto::Compacting,
            compacted_through_sequence: 1,
            before_tokens: 720,
            after_tokens: None,
            summary: String::new(),
            retained_facts: Vec::new(),
            sources: Vec::new(),
            started_at: Utc::now().to_rfc3339(),
            ended_at: None,
            error: None,
        };
        fixture
            .store
            .register_flight(
                ActiveFlight {
                    checkpoint_id: checkpoint_id.clone(),
                    generation: 2,
                },
                &scope_key,
            )
            .expect("flight registration");
        insert_checkpoint(&fixture.db, &cwd_key, &conversation_id, &checkpoint)?;

        {
            let mut guard = FlightGuard::new(
                &fixture.store,
                &fixture.db,
                scope_key.clone(),
                checkpoint_id.clone(),
            );
            guard.mark_inserted();
        }

        assert!(fixture.store.active_flight(&scope_key).is_none());
        let (status, ended_at, error): (String, Option<String>, Option<String>) = {
            let mut row = None;
            for _ in 0..100 {
                let current = fixture.db.with_chat_history(|conn| {
                    Ok(conn.query_row(
                        "SELECT status, ended_at, error FROM chat_context_checkpoint WHERE id = ?1",
                        params![checkpoint_id],
                        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                    )?)
                })?;
                if current.0 == "failed" {
                    row = Some(current);
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            row.expect("detached cleanup should mark the checkpoint failed")
        };
        assert_eq!(status, "failed");
        assert!(ended_at.is_some());
        assert_eq!(
            error.as_deref(),
            Some("Chat context compaction was interrupted")
        );
        Ok(())
    }

    #[test]
    fn restart_recovery_marks_orphaned_compactions_failed() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let cwd_key = workspace_path_key(&workspace)?;
        let checkpoint_id = Uuid::new_v4().to_string();
        let checkpoint = ChatContextCheckpointDto {
            id: checkpoint_id.clone(),
            generation: 2,
            trigger: ChatContextCompactionTriggerDto::Automatic,
            status: ChatContextCheckpointStatusDto::Compacting,
            compacted_through_sequence: 1,
            before_tokens: 720,
            after_tokens: None,
            summary: String::new(),
            retained_facts: Vec::new(),
            sources: Vec::new(),
            started_at: Utc::now().to_rfc3339(),
            ended_at: None,
            error: None,
        };
        insert_checkpoint(&fixture.db, &cwd_key, &conversation_id, &checkpoint)?;

        ChatContextStore::recover_in_flight(&fixture.db)?;

        let (status, ended_at, error): (String, Option<String>, Option<String>) =
            fixture.db.with_chat_history(|conn| {
                Ok(conn.query_row(
                    "SELECT status, ended_at, error FROM chat_context_checkpoint WHERE id = ?1",
                    params![checkpoint_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )?)
            })?;
        assert_eq!(status, "failed");
        assert!(ended_at.is_some());
        assert_eq!(
            error.as_deref(),
            Some("Chat context compaction was interrupted by application restart")
        );
        Ok(())
    }

    #[test]
    fn follow_scope_returns_completed_result() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.send_user(&workspace, &conversation_id, "compacted message")?;

        // Seed a completed checkpoint directly.
        let before = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;
        let cwd_key = workspace_path_key(&workspace)?;
        let checkpoint = ChatContextCheckpointDto {
            id: Uuid::new_v4().to_string(),
            generation: before.generation + 1,
            trigger: ChatContextCompactionTriggerDto::Automatic,
            status: ChatContextCheckpointStatusDto::Completed,
            compacted_through_sequence: 1,
            before_tokens: before.budget.used_tokens,
            after_tokens: Some(10),
            summary: "summary".to_string(),
            retained_facts: Vec::new(),
            sources: before.sources.clone(),
            started_at: chrono::Utc::now().to_rfc3339(),
            ended_at: Some(chrono::Utc::now().to_rfc3339()),
            error: None,
        };
        insert_checkpoint(&fixture.db, &cwd_key, &conversation_id, &checkpoint)?;

        let result = fixture
            .store
            .follow_scope(&fixture.db, &workspace, &conversation_id)?;
        let result = result.expect("follow should return the completed checkpoint");
        assert_eq!(
            result.checkpoint.status,
            ChatContextCheckpointStatusDto::Completed
        );
        assert_eq!(result.state.generation, 2);
        assert_eq!(result.workspace_path, workspace);
        Ok(())
    }

    #[test]
    fn follow_scope_returns_none_when_idle() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let result = fixture
            .store
            .follow_scope(&fixture.db, &workspace, &conversation_id)?;
        assert!(result.is_none(), "idle scope should yield None");
        Ok(())
    }

    #[test]
    fn budget_remaining_is_max_zero_when_used_exceeds_capacity() -> Result<()> {
        let budget = make_budget(MAX_TOKENS, 0, MAX_TOKENS);
        // used = MAX_TOKENS => remaining = max(0, MAX - MAX - reserved) = 0.
        assert_eq!(budget.remaining_tokens, 0);

        let over = make_budget(MAX_TOKENS + 500, 0, MAX_TOKENS);
        assert_eq!(over.remaining_tokens, 0);
        assert_eq!(over.used_tokens, MAX_TOKENS + 500);
        Ok(())
    }

    #[test]
    fn derive_status_thresholds_match_profile() {
        // Thresholds are 60% / 80% of the model's context window.
        let warning_at = MAX_TOKENS * 60 / 100;
        let critical_at = MAX_TOKENS * 80 / 100;

        let healthy = make_budget(warning_at - 1, 0, MAX_TOKENS);
        assert_eq!(derive_status(&healthy), ChatContextStatusDto::Healthy);

        let warning = make_budget(warning_at, 0, MAX_TOKENS);
        assert_eq!(derive_status(&warning), ChatContextStatusDto::Warning);

        let critical = make_budget(critical_at, 0, MAX_TOKENS);
        assert_eq!(derive_status(&critical), ChatContextStatusDto::Critical);
    }

    #[test]
    fn budget_scales_to_the_model_context_window() {
        // claude-sonnet in the provider fixture carries a 200_000 window.
        let budget = make_budget(1_000, 0, 200_000);
        assert_eq!(budget.max_tokens, 200_000);
        assert_eq!(budget.warning_at_tokens, 120_000);
        assert_eq!(budget.critical_at_tokens, 160_000);
        assert_eq!(budget.reserved_tokens, 1024);

        // Small windows clamp reserved tokens to a quarter of the window.
        let tiny = make_budget(100, 0, 1_024);
        assert_eq!(tiny.reserved_tokens, 256);
        assert_eq!(tiny.warning_at_tokens, 614);
        assert_eq!(tiny.critical_at_tokens, 819);
    }

    #[test]
    fn history_tokens_prefer_real_usage_over_per_reply_totals() {
        let mut user = PersistedChatMessage {
            id: "u1".to_string(),
            role: PersistedChatRole::User,
            content: "Hello world message".to_string(),
            created_at: String::new(),
            sequence: 1,
            assistant: None,
        };
        let assistant = PersistedChatMessage {
            id: "a1".to_string(),
            role: PersistedChatRole::Assistant,
            content: "Hi".to_string(),
            created_at: String::new(),
            sequence: 2,
            assistant: Some(
                crate::services::transcript::store::PersistedAssistantSnapshot {
                    trigger_message_id: "u1".to_string(),
                    run_id: "run-1".to_string(),
                    attempt: 1,
                    status: PersistedAssistantStatus::Completed,
                    thinking: String::new(),
                    model_id: "claude-sonnet".to_string(),
                    mode_id: crate::services::transcript::store::PersistedComposerModeId::Agent,
                    usage: Some(
                        crate::services::transcript::store::PersistedAssistantUsage {
                            input_tokens: 21,
                            output_tokens: 21,
                            total_tokens: 42,
                            elapsed_ms: 0,
                        },
                    ),
                    started_at: String::new(),
                    updated_at: String::new(),
                    ended_at: None,
                    error: None,
                    tool_calls: None,
                },
            ),
        };
        // Real usage (input + output) already covers the user turn that was
        // sent with the request, so history = 42 — not 42 + user estimate.
        assert_eq!(history_tokens(&[user.clone(), assistant.clone()], 0), 42);

        // Messages after the last usage-bearing reply are estimated on top.
        user.sequence = 3;
        let later_user_est = estimate_message_tokens(&user);
        assert_eq!(history_tokens(&[assistant, user], 0), 42 + later_user_est);
    }

    #[test]
    fn projected_queued_tokens_sums_queue_items() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let cwd_key = workspace_path_key(&workspace)?;
        // Insert two queue items directly with known token estimates.
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "INSERT INTO chat_turn_queue (
                    id, cwd_key, conversation_id, content, context_json,
                    estimated_tokens, status, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, 'a', '{}', 10, 'queued', '2026-08-14T00:00:00Z', '2026-08-14T00:00:00Z')",
                params![Uuid::new_v4().to_string(), cwd_key, conversation_id],
            )?;
            conn.execute(
                "INSERT INTO chat_turn_queue (
                    id, cwd_key, conversation_id, content, context_json,
                    estimated_tokens, status, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, 'b', '{}', 25, 'queued', '2026-08-14T00:00:00Z', '2026-08-14T00:00:00Z')",
                params![Uuid::new_v4().to_string(), cwd_key, conversation_id],
            )?;
            Ok::<_, anyhow::Error>(())
        })?;

        let state = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;
        assert_eq!(state.budget.projected_queued_tokens, 35);
        Ok(())
    }

    #[test]
    fn compact_rejects_active_assistant_scope() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.send_user(&workspace, &conversation_id, "trigger")?;
        // Insert an assistant message that is still streaming.
        append_assistant_with_usage(
            &fixture.db,
            &conversation_id,
            2,
            5,
            PersistedAssistantStatus::Streaming,
        )?;

        let err = fixture
            .store
            .assert_idle(
                &fixture.db,
                &workspace_path_key(&workspace)?,
                &conversation_id,
            )
            .expect_err("active assistant must block compaction");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "conversation_id"
        ));
        Ok(())
    }
}
