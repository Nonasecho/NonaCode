//! Helpers split out of `store.rs` (#11).
//!
//! Child of `store`; pub(crate) keeps the parent glob re-export legal.

use super::*;
use rusqlite::params;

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

        db.with_chat_history_read(|conn| {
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
        provider_snapshot: Option<
            &crate::services::provider_model_settings::store::ProviderModelSettingsSnapshot,
        >,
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
        let (before_state, latest_sequence) = db.with_chat_history_read(|conn| {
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
        let started_state = match db.with_chat_history_read(|conn| {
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

        // 5. Run the summarize step. Boundary = latest_sequence (everything up
        //    to and including it is eligible for compaction). A transport
        //    failure falls back to a fixed template and the checkpoint still
        //    completes; a configuration failure (no usable default model,
        //    missing credential, unresolvable route) is exposed instead of
        //    being silently swallowed by the fallback.
        let summarize = self
            .summarize_history(db, &cwd_key, &conversation_id, latest_sequence)
            .await;
        let (summary, after_tokens, retained_facts) = match summarize {
            Ok(outcome) => (
                outcome.summary,
                outcome.tokens,
                outcome.retained_facts.unwrap_or_default(),
            ),
            Err(SummarizeError::Transport(error)) => {
                tracing::warn!(target: "chat_context", operation = "compact", status = "summarize_fallback", error = %error);
                let summary = fallback_summary(latest_sequence);
                let after_tokens = (summary.len() / 4) as i64;
                (summary, after_tokens, Vec::new())
            }
            Err(SummarizeError::Config(error)) => {
                mark_checkpoint_failed(
                    db,
                    &checkpoint_id,
                    "Chat context compaction is not configured for an LLM summarize",
                )?;
                flight_guard.mark_terminal();
                return Err(error);
            }
        };

        // 6. Finalize the checkpoint as completed.
        checkpoint.status = ChatContextCheckpointStatusDto::Completed;
        checkpoint.after_tokens = Some(after_tokens);
        checkpoint.summary = summary;
        checkpoint.retained_facts = retained_facts;
        checkpoint.ended_at = Some(Utc::now().to_rfc3339());
        update_checkpoint_completed(db, &checkpoint)?;
        flight_guard.mark_terminal();

        let completed_state = match db.with_chat_history_read(|conn| {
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

        let state = db.with_chat_history_read(|conn| {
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
    pub(crate) fn assert_idle(&self, db: &AppDatabase, cwd_key: &str, conversation_id: &str) -> Result<()> {
        db.with_chat_history_read(|conn| {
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
    ///
    /// The default model's route (provider connection + the model's own
    /// protocol + credential + proxy) is resolved through the shared
    /// [`ProviderApis`] layer, so compaction and streaming always agree on
    /// the wire protocol. Failures are classified:
    /// [`SummarizeError::Config`] (no usable default model, missing
    /// credential, unresolvable route) must surface to the caller instead of
    /// being silently replaced by the fixed template, while
    /// [`SummarizeError::Transport`] (network interruption, upstream
    /// unavailability) keeps the degrade-to-template behavior.
    async fn summarize_history(
        &self,
        db: &AppDatabase,
        cwd_key: &str,
        conversation_id: &str,
        boundary: i64,
    ) -> Result<SummarizeOutcome, SummarizeError> {
        // 1. Load the messages eligible for compaction.
        let transcript: Vec<(String, String)> = db
            .with_chat_history_read(|conn| {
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
            })
            .map_err(SummarizeError::transport)?;
        if transcript.is_empty() {
            return Err(SummarizeError::transport(anyhow!(
                "no messages to summarize"
            )));
        }

        // 2. Resolve the default model's route. Everything failing here is a
        //    configuration error and happens strictly before any network I/O.
        let snapshot = db
            .with_config_read(load_provider_snapshot)
            .map_err(SummarizeError::transport)?;
        let route =
            ResolvedModelRoute::resolve_default(db, &snapshot).map_err(SummarizeError::config)?;

        // 3. Build the summarize prompt and issue a non-streaming completion
        //    through the same protocol dispatch streaming uses. A truncated
        //    summary (length-limited stop reason) is treated as transport
        //    failure (item 2.4): an incomplete summary permanently pollutes
        //    the compacted history, so it must not be accepted — degrade to
        //    the fixed template instead.
        let prompt = build_summarize_prompt(&transcript);
        // Item 4: a total 60s deadline on the non-streaming completion. The
        // caller degrades to its fallback on failure, so a hung provider can
        // never stall the compaction forever.
        let outcome = ProviderApis::complete(&route, &prompt, Some(COMPLETE_TIMEOUT))
            .await
            .context("summarize completion failed")
            .map_err(SummarizeError::transport)?;
        if outcome
            .stop_reason
            .as_deref()
            .is_some_and(is_truncation_reason)
        {
            return Err(SummarizeError::transport(anyhow!(
                "summarize completion was truncated (stop_reason: {})",
                outcome.stop_reason.as_deref().unwrap_or("unknown")
            )));
        }
        let tokens = if let Some(usage) = outcome.usage.as_ref() {
            tracing::debug!(
                input_tokens = usage.input_tokens,
                output_tokens = usage.output_tokens,
                total_tokens = usage.total_tokens,
                "chat_context summarize completion usage"
            );
            if usage.output_tokens > 0 {
                usage.output_tokens
            } else {
                (outcome.text.len() / 4) as i64
            }
        } else {
            (outcome.text.len() / 4) as i64
        };
        Ok(SummarizeOutcome {
            summary: outcome.text,
            tokens,
            retained_facts: None,
        })
    }
}

/// Outcome of a successful summarize step.
pub(crate) struct SummarizeOutcome {
    summary: String,
    tokens: i64,
    retained_facts: Option<Vec<String>>,
}

/// Why the summarize step failed. Configuration errors must be exposed by the
/// compaction command; only transport errors degrade to the fixed template.
#[derive(Debug)]
pub(crate) enum SummarizeError {
    Config(anyhow::Error),
    Transport(anyhow::Error),
}

impl SummarizeError {
    fn config(error: anyhow::Error) -> Self {
        Self::Config(error)
    }

    fn transport(error: anyhow::Error) -> Self {
        Self::Transport(error)
    }
}

/// Builds the summarize prompt handed to the LLM. The transcript is rendered as
/// role-prefixed lines; the instruction asks for a concise Chinese summary plus
/// retained facts (one per line, leading "- ").
pub(crate) fn build_summarize_prompt(transcript: &[(String, String)]) -> String {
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
pub(crate) fn fallback_summary(compacted_messages: i64) -> String {
    format!("已压缩 {compacted_messages} 条历史消息")
}

/// Inserts a new checkpoint row.
pub(crate) fn insert_checkpoint(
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
pub(crate) fn update_checkpoint_completed(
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
pub(crate) fn mark_checkpoint_failed(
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

pub(crate) fn mark_checkpoint_failed_at_path(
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
pub(crate) fn latest_generation(checkpoints: &[ChatContextCheckpointDto]) -> i64 {
    checkpoints
        .iter()
        .rev()
        .find(|checkpoint| matches!(checkpoint.status, ChatContextCheckpointStatusDto::Completed))
        .map(|checkpoint| checkpoint.generation)
        .unwrap_or(1)
}

pub(crate) fn emit_update(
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

pub(crate) fn require_text(value: &str, field: &'static str, label: &str) -> Result<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(ServiceError::validation(field, format!("{label} is required")).into());
    }
    Ok(trimmed.to_string())
}

