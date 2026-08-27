//! Chat Streaming store (Task 5.3.1).
//!
//! Owns:
//! - in-memory run state (`ActiveRun` map keyed by assistant message id),
//! - the assistant-message write-back path (`upsert_assistant_message` +
//!   `update_assistant`),
//! - the supervised provider stream task that drives deltas → persistence +
//!   Channel events,
//! - and the stop / retry / scope / decision operations exposed by commands.
//!
//! The provider stream is spawned through the lifecycle supervisor
//! (`OperationKind::Streaming`) so cancellation, concurrency limits, and
//! shutdown all apply. The supervised task receives a clone of the chat-history
//! connection (`Arc<Mutex<Connection>>`) rather than the whole `AppDatabase`,
//! because provider settings and credentials are resolved up front and the
//! task only needs to persist assistant deltas.
//!
//! Tool approval gates (`decide_tool_call`, `follow_scope`, `get_scope_state`)
//! are stubbed to an idle state in this first version and marked `TODO`; the
//! provider stream only emits text deltas.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard},
};

use anyhow::{anyhow, Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use tauri::ipc::Channel;
use tokio::sync::watch;
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    services::{
        chat_streaming::{
            provider::{self, ProviderChunk, ProviderMessage, ProviderRequest},
            to_message_dto, ActiveRun, ChatStreamingResultDto, ChatStreamingUpdateKindDto,
            ChatToolDecisionResultDto, ChatToolScopeStateDto, StartChatResponseRequest,
            StreamEventDto,
        },
        conversation::store::ensure_conversation_exists,
        error::ServiceError,
        keystore::Keystore,
        lifecycle::{CancelSignal, LifecycleSupervisor, OperationKind},
        provider_model_settings::store::load_snapshot,
        transcript::store::{
            PersistedAssistantSnapshot, PersistedAssistantStatus, PersistedAssistantUsage,
            PersistedChatMessage, PersistedChatRole, PersistedComposerModeId,
        },
        workspace::path::workspace_path_key,
    },
};

/// Cloneable store handle backed by a shared `ChatStreamingInner`. Commands
/// hold a `ChatStreamingStore` (cloned cheaply through the inner `Arc`) and
/// dispatch through [`ChatStreamingStore::inner`].
#[derive(Debug, Clone)]
pub struct ChatStreamingStore {
    inner: Arc<ChatStreamingInner>,
}

impl ChatStreamingStore {
    pub fn new(supervisor: crate::services::lifecycle::LifecycleSupervisor) -> Self {
        Self {
            inner: Arc::new(ChatStreamingInner::new(supervisor)),
        }
    }

    pub(crate) fn inner(&self) -> &ChatStreamingInner {
        &self.inner
    }
}

/// Shared, cloneable inner state behind [`ChatStreamingStore`]. Cloning the
/// outer store clones the `Arc`, so all command invocations see the same run
/// map and supervisor handle.
#[derive(Debug)]
pub(crate) struct ChatStreamingInner {
    runs: Arc<Mutex<HashMap<String, ActiveRunEntry>>>,
    supervisor: LifecycleSupervisor,
}

/// One entry in the run map: the scope keys + the lifecycle operation id used
/// to cancel the stream. The handle itself is held by the supervisor; we only
/// retain the id so `stop_response` can call `supervisor.cancel(id)`.
///
/// `completion` carries the terminal `ChatStreamingResultDto` once the
/// supervised stream finishes. It is a `watch` channel so both the
/// start/retry command (which resolves only at a terminal state) and a
/// concurrent stop can observe the same terminal value.
#[derive(Debug, Clone)]
struct ActiveRunEntry {
    workspace_path: String,
    conversation_id: String,
    assistant_message_id: String,
    operation_id: Option<Uuid>,
    completion: watch::Receiver<Option<ChatStreamingResultDto>>,
}

#[derive(Debug)]
struct RunReservation<'a> {
    inner: &'a ChatStreamingInner,
    assistant_message_id: String,
    committed: bool,
}

impl RunReservation<'_> {
    fn assistant_message_id(&self) -> &str {
        &self.assistant_message_id
    }

    fn commit(mut self, operation_id: Uuid) {
        if let Ok(mut runs) = self.inner.runs.lock() {
            if let Some(entry) = runs.get_mut(&self.assistant_message_id) {
                entry.operation_id = Some(operation_id);
            }
        }
        self.committed = true;
    }
}

impl Drop for RunReservation<'_> {
    fn drop(&mut self) {
        if self.committed {
            return;
        }
        if let Ok(mut runs) = self.inner.runs.lock() {
            runs.remove(&self.assistant_message_id);
        }
    }
}

/// Removes the chat run reservation when the supervised stream exits through
/// completion, cancellation, panic, or supervisor shutdown.
struct RunCleanup {
    runs: Arc<Mutex<HashMap<String, ActiveRunEntry>>>,
    assistant_message_id: String,
}

impl Drop for RunCleanup {
    fn drop(&mut self) {
        if let Ok(mut runs) = self.runs.lock() {
            runs.remove(&self.assistant_message_id);
        }
    }
}

impl ChatStreamingInner {
    pub(crate) fn new(supervisor: LifecycleSupervisor) -> Self {
        Self {
            runs: Arc::new(Mutex::new(HashMap::new())),
            supervisor,
        }
    }

    // -----------------------------------------------------------------------
    // start_response
    // -----------------------------------------------------------------------

    /// Start a new assistant response. Creates the assistant message, persists
    /// it as `pending`, spawns the supervised provider stream, and resolves
    /// with the finalized (terminal) message once the stream completes, stops,
    /// or fails. Channel events are emitted from the supervised task along the
    /// way. Resolving at the terminal state matches the frontend contract
    /// (`startResponse` promises the terminal message).
    pub async fn start_response(
        &self,
        db: &AppDatabase,
        authorized_workspace: &str,
        input: StartChatResponseRequest,
        channel: Channel<StreamEventDto>,
    ) -> Result<ChatStreamingResultDto> {
        let workspace_path =
            require_text(&input.workspace_path, "workspace_path", "workspace path")?;
        let conversation_id =
            require_text(&input.conversation_id, "conversation_id", "conversation ID")?;
        let trigger_message_id = require_text(
            &input.trigger_message_id,
            "trigger_message_id",
            "trigger message ID",
        )?;
        let authorized_workspace_key = workspace_path_key(authorized_workspace)?;
        if workspace_path_key(workspace_path).ok().as_deref() != Some(&authorized_workspace_key) {
            return Err(ServiceError::validation(
                "workspace_path",
                "Assistant response does not match the authorized workspace",
            )
            .into());
        }
        self.ensure_conversation_scope(db, &authorized_workspace_key, conversation_id)?;
        let workspace_path = authorized_workspace;
        let assistant_message_id = Uuid::new_v4().to_string();
        let (completion_tx, completion_rx) = watch::channel(None);
        // Keep the caller's receiver up front: a stream that fails instantly
        // can remove its run-map entry before this command looks it up.
        let mut completion = completion_rx.clone();
        let reservation = self.reserve_run(ActiveRunEntry {
            workspace_path: workspace_path.to_string(),
            conversation_id: conversation_id.to_string(),
            assistant_message_id: assistant_message_id.clone(),
            operation_id: None,
            completion: completion_rx,
        })?;

        // 1. Validate the trigger and resolve provider settings.
        self.load_trigger_message(db, conversation_id, trigger_message_id)?
            .ok_or_else(|| ServiceError::not_found("message", "Trigger user message not found"))?;
        let resolved = self.resolve_provider(db, &input.model_id)?;
        let proxy = crate::services::provider_http::ProviderProxy::resolve(db);

        // 3. Load the decrypted credential.
        let api_key = Keystore::load_credential(db, &resolved.provider_id)?.ok_or_else(|| {
            ServiceError::validation("credential", "Provider credential is not configured")
        })?;

        // 4. Build the complete visible request surface before appending the
        // pending assistant placeholder. This keeps request history aligned
        // with the checkpoint boundary used by the context budget.
        let conn = db.chat_history_conn();
        let request_messages = build_request_messages(
            &conn,
            conversation_id,
            trigger_message_id,
            None,
        )?;
        let now = Utc::now().to_rfc3339();
        let sequence = next_sequence(&conn, conversation_id)?;
        let run_id = Uuid::new_v4().to_string();
        let mode_id = parse_mode_id(&input.mode_id)?;
        let snapshot = PersistedAssistantSnapshot {
            trigger_message_id: trigger_message_id.to_string(),
            run_id: run_id.clone(),
            attempt: 1,
            status: PersistedAssistantStatus::Pending,
            thinking: String::new(),
            model_id: input.model_id.clone(),
            mode_id,
            usage: None,
            started_at: now.clone(),
            updated_at: now.clone(),
            ended_at: None,
            error: None,
            tool_calls: None,
        };
        let message = PersistedChatMessage {
            id: assistant_message_id.clone(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: now.clone(),
            sequence,
            assistant: Some(snapshot.clone()),
        };
        upsert_assistant_message(&conn, conversation_id, &message)?;

        let message_dto = to_message_dto(workspace_path, conversation_id, &message);
        // Emit the initial `started` event so the frontend can render the
        // pending placeholder before the first delta.
        let _ = channel.send(StreamEventDto {
            kind: ChatStreamingUpdateKindDto::Started,
            message: message_dto.clone(),
        });

        // 5. Register the run + spawn the supervised stream.
        let failure_conn = Arc::clone(&conn);
        let failure_channel = channel.clone();
        let operation_id = match self
            .spawn_stream(
                conn,
                workspace_path.to_string(),
                conversation_id.to_string(),
                assistant_message_id.clone(),
                resolved.provider_request(api_key, request_messages, proxy),
                resolved.kind,
                channel,
                completion_tx,
            )
            .await
        {
            Ok(operation_id) => operation_id,
            Err(error) => {
                finalize_spawn_failure(
                    &failure_conn,
                    workspace_path,
                    conversation_id,
                    reservation.assistant_message_id(),
                    &failure_channel,
                );
                return Err(error);
            }
        };

        // Keep the run map entry type-compatible with the shared ActiveRun
        // shape exported by the module (used by future tool-approval wiring).
        let _ = ActiveRun {
            workspace_path: workspace_path.to_string(),
            conversation_id: conversation_id.to_string(),
            assistant_message_id: assistant_message_id.clone(),
        };
        reservation.commit(operation_id);

        // 6. Resolve at the terminal state so the caller sees the same
        //    completed/stopped/failed message the last channel event carried.
        wait_for_terminal(&mut completion).await
    }

    // -----------------------------------------------------------------------
    // stop_response
    // -----------------------------------------------------------------------

    /// Request cooperative cancellation of an active stream. The supervised
    /// task observes the cancel signal, persists a `stopped` snapshot, emits a
    /// `Stopped` event, and this command resolves with that terminal message.
    pub async fn stop_response(
        &self,
        db: &AppDatabase,
        authorized_workspace: &str,
        workspace_path: &str,
        conversation_id: &str,
        assistant_message_id: &str,
    ) -> Result<ChatStreamingResultDto> {
        let workspace_path = require_text(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id = require_text(conversation_id, "conversation_id", "conversation ID")?;
        let assistant_message_id = require_text(
            assistant_message_id,
            "assistant_message_id",
            "assistant message ID",
        )?;
        let authorized_workspace_key = workspace_path_key(authorized_workspace)?;
        if workspace_path_key(workspace_path).ok().as_deref() != Some(&authorized_workspace_key) {
            return Err(ServiceError::validation(
                "workspace_path",
                "Assistant response does not match the authorized workspace",
            )
            .into());
        }
        self.ensure_conversation_scope(db, &authorized_workspace_key, conversation_id)?;
        let workspace_path = authorized_workspace;

        let entry = self
            .find_run(workspace_path, conversation_id, assistant_message_id)?
            .ok_or_else(|| {
                ServiceError::not_found("message", "Active assistant response not found")
            })?;

        // Request cooperative cancellation; the stream task finalizes + emits,
        // then resolves this command through the completion channel.
        let operation_id = entry.operation_id.ok_or_else(|| {
            ServiceError::conflict("scope", "Assistant response is still starting")
        })?;
        self.supervisor.cancel(operation_id);

        // The stopper races the task's own termination (e.g. the provider
        // stream finished on its own); either way the completion channel
        // resolves with the terminal message.
        let mut completion = entry.completion;
        match wait_for_terminal(&mut completion).await {
            Ok(result) => Ok(result),
            Err(_) => {
                // The supervised task exited without publishing a terminal
                // result (shutdown/panic). Fall back to the persisted message.
                let conn = db.chat_history_conn();
                let message = read_assistant_message(&conn, conversation_id, assistant_message_id)?
                    .ok_or_else(|| {
                        ServiceError::not_found("message", "Assistant response not found")
                    })?;
                Ok(ChatStreamingResultDto {
                    workspace_path: workspace_path.to_string(),
                    conversation_id: conversation_id.to_string(),
                    message: to_message_dto(workspace_path, conversation_id, &message),
                })
            }
        }
    }

    // -----------------------------------------------------------------------
    // retry_response
    // -----------------------------------------------------------------------

    /// Retry a stopped or failed assistant response: bump the attempt, reset
    /// content, and start a fresh supervised stream. Channel events flow from
    /// the new task.
    pub async fn retry_response(
        &self,
        db: &AppDatabase,
        authorized_workspace: &str,
        workspace_path: &str,
        conversation_id: &str,
        assistant_message_id: &str,
        channel: Channel<StreamEventDto>,
    ) -> Result<ChatStreamingResultDto> {
        let workspace_path = require_text(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id = require_text(conversation_id, "conversation_id", "conversation ID")?;
        let assistant_message_id = require_text(
            assistant_message_id,
            "assistant_message_id",
            "assistant message ID",
        )?;
        let authorized_workspace_key = workspace_path_key(authorized_workspace)?;
        if workspace_path_key(workspace_path).ok().as_deref() != Some(&authorized_workspace_key) {
            return Err(ServiceError::validation(
                "workspace_path",
                "Assistant response does not match the authorized workspace",
            )
            .into());
        }
        self.ensure_conversation_scope(db, &authorized_workspace_key, conversation_id)?;
        let workspace_path = authorized_workspace;
        let (completion_tx, completion_rx) = watch::channel(None);
        let mut completion = completion_rx.clone();
        let reservation = self.reserve_run(ActiveRunEntry {
            workspace_path: workspace_path.to_string(),
            conversation_id: conversation_id.to_string(),
            assistant_message_id: assistant_message_id.to_string(),
            operation_id: None,
            completion: completion_rx,
        })?;

        let conn = db.chat_history_conn();
        let mut message = read_assistant_message(&conn, conversation_id, assistant_message_id)?
            .ok_or_else(|| ServiceError::not_found("message", "Assistant response not found"))?;
        let snapshot = message.assistant.as_mut().ok_or_else(|| {
            ServiceError::validation("message", "Assistant response metadata is required")
        })?;
        if !matches!(
            snapshot.status,
            PersistedAssistantStatus::Stopped | PersistedAssistantStatus::Failed
        ) {
            return Err(ServiceError::validation(
                "status",
                "Only stopped or failed assistant responses can be retried",
            )
            .into());
        }

        let trigger_message_id = snapshot.trigger_message_id.clone();
        // A retry re-runs the turn with the conversation's CURRENT model —
        // the provider-settings default, exactly what a fresh send would
        // resolve (per-scope composer selections are not persisted). Reusing
        // the failed attempt's model would trap a conversation forever on a
        // model that was swapped out, disabled, or region-blocked.
        let provider_snapshot = db.with_config(load_snapshot)?;
        let resolved = Self::resolve_retry_provider(&provider_snapshot)?;
        let model_id = resolved.model.clone();
        let proxy = crate::services::provider_http::ProviderProxy::resolve(db);
        let api_key = Keystore::load_credential(db, &resolved.provider_id)?.ok_or_else(|| {
            ServiceError::validation("credential", "Provider credential is not configured")
        })?;
        let request_messages = build_request_messages(
            &conn,
            conversation_id,
            &trigger_message_id,
            Some(assistant_message_id),
        )?;

        // Reset the snapshot for a fresh attempt. The model id moves to the
        // retried model so the transcript and future retries reflect what
        // actually runs.
        let now = Utc::now().to_rfc3339();
        let new_run_id = Uuid::new_v4().to_string();
        snapshot.run_id = new_run_id;
        snapshot.attempt += 1;
        snapshot.status = PersistedAssistantStatus::Pending;
        snapshot.model_id = model_id;
        snapshot.thinking.clear();
        snapshot.usage = None;
        snapshot.started_at = now.clone();
        snapshot.updated_at = now.clone();
        snapshot.ended_at = None;
        snapshot.error = None;
        message.content = String::new();
        upsert_assistant_message(&conn, conversation_id, &message)?;

        let message_dto = to_message_dto(workspace_path, conversation_id, &message);
        let _ = channel.send(StreamEventDto {
            kind: ChatStreamingUpdateKindDto::RetryStarted,
            message: message_dto.clone(),
        });

        let failure_conn = Arc::clone(&conn);
        let failure_channel = channel.clone();
        let operation_id = match self
            .spawn_stream(
                conn,
                workspace_path.to_string(),
                conversation_id.to_string(),
                assistant_message_id.to_string(),
                resolved.provider_request(api_key, request_messages, proxy),
                resolved.kind,
                channel,
                completion_tx,
            )
            .await
        {
            Ok(operation_id) => operation_id,
            Err(error) => {
                finalize_spawn_failure(
                    &failure_conn,
                    workspace_path,
                    conversation_id,
                    reservation.assistant_message_id(),
                    &failure_channel,
                );
                return Err(error);
            }
        };
        reservation.commit(operation_id);

        // Resolve at the terminal state, mirroring `start_response`.
        wait_for_terminal(&mut completion).await
    }

    // -----------------------------------------------------------------------
    // Tool approval scope (stubbed for the first version).
    // -----------------------------------------------------------------------
    // TODO(5.3.x): Wire `decide_tool_call` / `follow_scope` / `get_scope_state`
    // to a real tool-request → oneshot gate inside the streaming loop once the
    // provider adapters surface tool-call deltas. Today the provider stream
    // only emits text deltas, so there is never a pending approval.

    /// Return the current assistant message for a scope, or `None` when idle.
    /// Mirrors `MockChatStreamingService.getScopeState`.
    pub fn get_scope_state(
        &self,
        db: &AppDatabase,
        authorized_workspace: &str,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<ChatToolScopeStateDto> {
        let workspace_path = require_text(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id = require_text(conversation_id, "conversation_id", "conversation ID")?;
        let authorized_workspace_key = workspace_path_key(authorized_workspace)?;
        if workspace_path_key(workspace_path).ok().as_deref() != Some(&authorized_workspace_key) {
            return Err(ServiceError::validation(
                "workspace_path",
                "Tool scope does not match the authorized workspace",
            )
            .into());
        }
        self.ensure_conversation_scope(db, &authorized_workspace_key, conversation_id)?;
        let workspace_path = authorized_workspace;
        let entry = self.active_run_for_scope(workspace_path, conversation_id);
        let conn = db.chat_history_conn();
        let message = entry.and_then(|entry| {
            read_assistant_message(&conn, conversation_id, &entry.assistant_message_id)
                .ok()
                .flatten()
        });
        Ok(ChatToolScopeStateDto {
            workspace_path: workspace_path.to_string(),
            conversation_id: conversation_id.to_string(),
            message: message
                .as_ref()
                .map(|m| to_message_dto(authorized_workspace, conversation_id, m)),
        })
    }

    /// TODO: resolve a pending tool approval. With no tool calls produced by
    /// the stream there is never a pending gate, so this always reports the
    /// approval as not found.
    pub fn decide_tool_call(
        &self,
        authorized_workspace: &str,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<ChatToolDecisionResultDto> {
        let _ = (authorized_workspace, workspace_path, conversation_id);
        Err(ServiceError::not_found("approval", "Pending tool approval not found").into())
    }

    // -----------------------------------------------------------------------
    // Supervised stream spawn
    // -----------------------------------------------------------------------

    #[allow(clippy::too_many_arguments)]
    async fn spawn_stream(
        &self,
        conn: Arc<Mutex<Connection>>,
        workspace_path: String,
        conversation_id: String,
        assistant_message_id: String,
        request: ProviderRequest,
        kind: ProviderAdapterKind,
        channel: Channel<StreamEventDto>,
        completion: watch::Sender<Option<ChatStreamingResultDto>>,
    ) -> Result<Uuid> {
        let supervisor = self.supervisor.clone();
        let runs = Arc::clone(&self.runs);
        let handle = supervisor
            .spawn_supervised(
                OperationKind::Streaming,
                "llm_stream",
                move |cancel_signal| {
                    let conn = Arc::clone(&conn);
                    let workspace_path = workspace_path.clone();
                    let conversation_id = conversation_id.clone();
                    let assistant_message_id = assistant_message_id.clone();
                    let cleanup = RunCleanup {
                        runs: Arc::clone(&runs),
                        assistant_message_id: assistant_message_id.clone(),
                    };
                    let request = request.clone();
                    async move {
                        let _cleanup = cleanup;
                        let result = run_stream(
                            conn,
                            workspace_path,
                            conversation_id,
                            assistant_message_id,
                            request,
                            kind,
                            cancel_signal,
                            channel,
                        )
                        .await;
                        // Publish the terminal result (or None when the run
                        // could not finalize) so the awaiting command resolves.
                        let _ = completion.send(result.ok());
                    }
                },
            )
            .await
            .map_err(|_| anyhow!("failed to spawn streaming operation"))?;
        Ok(handle.id())
    }

    // -----------------------------------------------------------------------
    // Run map helpers
    // -----------------------------------------------------------------------

    fn reserve_run(&self, entry: ActiveRunEntry) -> Result<RunReservation<'_>> {
        let mut runs = self
            .runs
            .lock()
            .map_err(|_| anyhow!("chat streaming run lock poisoned"))?;
        if runs.values().any(|active| {
            active.workspace_path == entry.workspace_path
                && active.conversation_id == entry.conversation_id
        }) {
            return Err(ServiceError::validation(
                "scope",
                "Assistant response is already active in this scope",
            )
            .into());
        }
        let assistant_message_id = entry.assistant_message_id.clone();
        runs.insert(assistant_message_id.clone(), entry);
        Ok(RunReservation {
            inner: self,
            assistant_message_id,
            committed: false,
        })
    }

    fn active_run_for_scope(
        &self,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Option<ActiveRunEntry> {
        let runs = self.runs.lock().ok()?;
        runs.values()
            .find(|entry| {
                entry.workspace_path == workspace_path && entry.conversation_id == conversation_id
            })
            .cloned()
    }

    fn find_run(
        &self,
        workspace_path: &str,
        conversation_id: &str,
        assistant_message_id: &str,
    ) -> Result<Option<ActiveRunEntry>> {
        let runs = self
            .runs
            .lock()
            .map_err(|_| anyhow!("chat streaming run lock poisoned"))?;
        Ok(runs
            .values()
            .find(|entry| {
                entry.workspace_path == workspace_path
                    && entry.conversation_id == conversation_id
                    && entry.assistant_message_id == assistant_message_id
            })
            .cloned())
    }

    // -----------------------------------------------------------------------
    // Persistence helpers (synchronous, pre-spawn)
    // -----------------------------------------------------------------------

    fn load_trigger_message(
        &self,
        db: &AppDatabase,
        conversation_id: &str,
        trigger_message_id: &str,
    ) -> Result<Option<PersistedChatMessage>> {
        let conn = db.chat_history_conn();
        let messages = read_segment_zero(&conn, conversation_id)?;
        Ok(messages.into_iter().find(|message| {
            message.id == trigger_message_id && message.role == PersistedChatRole::User
        }))
    }

    fn ensure_conversation_scope(
        &self,
        db: &AppDatabase,
        cwd_key: &str,
        conversation_id: &str,
    ) -> Result<()> {
        db.with_chat_history(|conn| ensure_conversation_exists(conn, cwd_key, conversation_id))
    }

    fn resolve_provider(&self, db: &AppDatabase, model_id: &str) -> Result<ResolvedProvider> {
        let snapshot = db.with_config(load_snapshot)?;
        Self::resolve_provider_from_snapshot(&snapshot, model_id)
    }

    /// The provider a retry re-runs against: resolved from the
    /// provider-settings DEFAULT model — the same model a fresh send would
    /// use — never the failed attempt's recorded model, so a swapped-out,
    /// disabled, or region-blocked model cannot trap a conversation.
    fn resolve_retry_provider(
        provider_snapshot: &crate::services::provider_model_settings::store::ProviderModelSettingsSnapshot,
    ) -> Result<ResolvedProvider> {
        Self::resolve_provider_from_snapshot(provider_snapshot, &provider_snapshot.default_model_id)
    }

    fn resolve_provider_from_snapshot(
        snapshot: &crate::services::provider_model_settings::store::ProviderModelSettingsSnapshot,
        model_id: &str,
    ) -> Result<ResolvedProvider> {
        for provider in &snapshot.providers {
            if provider
                .models
                .iter()
                .any(|model| model.id == model_id && model.enabled)
            {
                // The adapter is selected by the configured protocol, not the
                // provider id: a custom provider speaking `anthropic-messages`
                // must use the Messages API shape, and `openai-responses` must
                // target `/responses`.
                let kind = match provider.protocol.as_str() {
                    "anthropic-messages" => ProviderAdapterKind::Anthropic,
                    "openai-responses" => ProviderAdapterKind::Responses,
                    _ => ProviderAdapterKind::OpenAi,
                };
                return Ok(ResolvedProvider {
                    provider_id: provider.id.clone(),
                    base_url: provider.base_url.clone(),
                    model: model_id.to_string(),
                    kind,
                });
            }
        }
        Err(ServiceError::validation("modelId", "Assistant response model is not available").into())
    }
}

/// Which provider adapter to drive, derived from the provider protocol.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ProviderAdapterKind {
    OpenAi,
    Responses,
    Anthropic,
}

/// Resolved provider settings needed to build a `ProviderRequest`.
#[derive(Debug, Clone)]
struct ResolvedProvider {
    provider_id: String,
    base_url: String,
    model: String,
    kind: ProviderAdapterKind,
}

impl ResolvedProvider {
    fn provider_request(
        &self,
        api_key: String,
        messages: Vec<ProviderMessage>,
        proxy: crate::services::provider_http::ProviderProxy,
    ) -> ProviderRequest {
        ProviderRequest {
            base_url: self.base_url.clone(),
            api_key,
            model: self.model.clone(),
            messages,
            system: None,
            mode: "agent".to_string(),
            proxy,
        }
    }
}

/// The supervised stream body. Drives the provider adapter, persists each
/// delta, and emits Channel events. Always finalizes the assistant message
/// (completed / stopped / failed) before returning so the persisted state is
/// never left hanging, and returns the finalized message so the awaiting
/// command can resolve with the terminal result.
#[allow(clippy::too_many_arguments)]
async fn run_stream(
    conn: Arc<Mutex<Connection>>,
    workspace_path: String,
    conversation_id: String,
    assistant_message_id: String,
    request: ProviderRequest,
    kind: ProviderAdapterKind,
    cancel_signal: CancelSignal,
    channel: Channel<StreamEventDto>,
) -> Result<ChatStreamingResultDto> {
    // Share the watch receiver so the provider adapter can select on cancel.
    let cancel_rx = cancel_signal.share();
    let final_content;
    let last_usage;

    // The chunk callback captures accumulation state by reference. Because the
    // adapter takes `impl Fn + Send` (not `FnMut`), we route through interior
    // mutability: an `Arc<Mutex<...>>` accumulates the streamed text, and the
    // closure clones it for persistence on every delta.
    let accumulated = Arc::new(Mutex::new(String::new()));
    let last_usage_state = Arc::new(Mutex::new(None::<(i64, i64, i64)>));
    let terminal = Arc::new(Mutex::new((
        PersistedAssistantStatus::Completed,
        None::<String>,
    )));

    let on_chunk = {
        let conn = Arc::clone(&conn);
        let workspace_path = workspace_path.clone();
        let conversation_id = conversation_id.clone();
        let assistant_message_id = assistant_message_id.clone();
        let accumulated = Arc::clone(&accumulated);
        let last_usage_state = Arc::clone(&last_usage_state);
        let terminal = Arc::clone(&terminal);
        let channel = channel.clone();
        move |chunk: ProviderChunk| match chunk {
            ProviderChunk::TextDelta(delta) => {
                {
                    let mut buffer = accumulated.lock().unwrap_or_else(|p| p.into_inner());
                    buffer.push_str(&delta);
                }
                let snapshot = accumulated
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .clone();
                update_assistant(
                    &conn,
                    &conversation_id,
                    &assistant_message_id,
                    PersistedAssistantStatus::Streaming,
                    Some(&snapshot),
                    None,
                    None,
                );
                if let Some(message) =
                    read_one_message(&conn, &conversation_id, &assistant_message_id)
                {
                    let dto = to_message_dto(&workspace_path, &conversation_id, &message);
                    let _ = channel.send(StreamEventDto {
                        kind: ChatStreamingUpdateKindDto::ContentDelta,
                        message: dto,
                    });
                }
            }
            ProviderChunk::Usage {
                input_tokens,
                output_tokens,
                total_tokens,
            } => {
                {
                    let mut state = last_usage_state.lock().unwrap_or_else(|p| p.into_inner());
                    *state = Some((input_tokens, output_tokens, total_tokens));
                }
                update_assistant(
                    &conn,
                    &conversation_id,
                    &assistant_message_id,
                    PersistedAssistantStatus::Streaming,
                    None,
                    Some((input_tokens, output_tokens, total_tokens)),
                    None,
                );
                if let Some(message) =
                    read_one_message(&conn, &conversation_id, &assistant_message_id)
                {
                    let dto = to_message_dto(&workspace_path, &conversation_id, &message);
                    let _ = channel.send(StreamEventDto {
                        kind: ChatStreamingUpdateKindDto::Usage,
                        message: dto,
                    });
                }
            }
            ProviderChunk::Done => {
                let mut state = terminal.lock().unwrap_or_else(|p| p.into_inner());
                state.0 = PersistedAssistantStatus::Completed;
            }
            ProviderChunk::Error(_) => {
                let mut state = terminal.lock().unwrap_or_else(|p| p.into_inner());
                state.0 = PersistedAssistantStatus::Failed;
                state.1 = Some("provider stream error".to_string());
            }
        }
    };

    let result = match kind {
        ProviderAdapterKind::OpenAi => provider::stream_openai(request, cancel_rx, on_chunk).await,
        ProviderAdapterKind::Responses => {
            provider::stream_responses(request, cancel_rx, on_chunk).await
        }
        ProviderAdapterKind::Anthropic => {
            provider::stream_anthropic(request, cancel_rx, on_chunk).await
        }
    };

    {
        let mut state = terminal.lock().unwrap_or_else(|p| p.into_inner());
        settle_terminal_state(
            &mut state,
            cancel_signal.is_cancelled(),
            // The adapter error is a code-owned label (never the HTTP body),
            // so it can surface directly — a generic label would hide whether
            // the failure was transport, HTTP 401, HTTP 404, ...
            result.as_ref().err().map(|error| error.to_string()),
        );
    }

    final_content = accumulated
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .clone();
    last_usage = *last_usage_state.lock().unwrap_or_else(|p| p.into_inner());
    let (terminal_status, terminal_error) = {
        let state = terminal.lock().unwrap_or_else(|p| p.into_inner());
        (state.0, state.1.clone())
    };

    // Finalize: persist terminal status + emit the matching event.
    let finalized = update_assistant(
        &conn,
        &conversation_id,
        &assistant_message_id,
        terminal_status,
        Some(&final_content),
        last_usage,
        terminal_error.clone(),
    );
    let message = finalized
        .or_else(|| read_one_message(&conn, &conversation_id, &assistant_message_id));
    let Some(message) = message else {
        // The finalized message could not be read back; report the failure so
        // the awaiting command surfaces an error instead of hanging.
        return Err(anyhow!("assistant response could not be finalized"));
    };
    let kind_event = match terminal_status {
        PersistedAssistantStatus::Completed => ChatStreamingUpdateKindDto::Completed,
        PersistedAssistantStatus::Stopped => ChatStreamingUpdateKindDto::Stopped,
        _ => ChatStreamingUpdateKindDto::Failed,
    };
    let message_dto = to_message_dto(&workspace_path, &conversation_id, &message);
    let _ = channel.send(StreamEventDto {
        kind: kind_event,
        message: message_dto.clone(),
    });
    Ok(ChatStreamingResultDto {
        workspace_path,
        conversation_id,
        message: message_dto,
    })
}

/// Elapsed wall time between the attempt's `started_at` and its terminal
/// `ended_at`, in whole milliseconds. Unparseable or inverted clocks degrade
/// to 0 rather than surfacing a negative duration.
fn elapsed_milliseconds(started_at: &str, ended_at: Option<&str>) -> i64 {
    let Some(ended_at) = ended_at else {
        return 0;
    };
    let (Ok(started), Ok(ended)) = (
        chrono::DateTime::parse_from_rfc3339(started_at),
        chrono::DateTime::parse_from_rfc3339(ended_at),
    ) else {
        return 0;
    };
    (ended - started).num_milliseconds().max(0)
}

/// Resolves once the supervised stream publishes its terminal result. Returns/// an error when every sender is dropped without a terminal value (shutdown or
/// an unpersisted failure), letting callers fall back to the persisted state.
async fn wait_for_terminal(
    completion: &mut watch::Receiver<Option<ChatStreamingResultDto>>,
) -> Result<ChatStreamingResultDto> {
    loop {
        if let Some(result) = completion.borrow().clone() {
            return Ok(result);
        }
        if completion.changed().await.is_err() {
            return Err(anyhow!("streaming operation ended without a terminal result"));
        }
    }
}

fn settle_terminal_state(
    state: &mut (PersistedAssistantStatus, Option<String>),
    cancelled: bool,
    provider_error: Option<String>,
) {
    if cancelled {
        state.0 = PersistedAssistantStatus::Stopped;
        state.1 = None;
    } else if let Some(error) = provider_error {
        state.0 = PersistedAssistantStatus::Failed;
        // The adapter error labels are owned by this crate (e.g.
        // "provider stream request failed", "provider stream returned http
        // status 401"); keeping them gives the UI an actionable cause.
        state.1 = Some(error);
    }
}

// ---------------------------------------------------------------------------
// Connection helpers over `Arc<Mutex<Connection>>`.
// ---------------------------------------------------------------------------

fn lock_conn(conn: &Arc<Mutex<Connection>>) -> Result<MutexGuard<'_, Connection>> {
    conn.lock()
        .map_err(|_| anyhow::anyhow!("chat history database lock poisoned"))
}

fn finalize_spawn_failure(
    conn: &Arc<Mutex<Connection>>,
    workspace_path: &str,
    conversation_id: &str,
    assistant_message_id: &str,
    channel: &Channel<StreamEventDto>,
) {
    let message = update_assistant(
        conn,
        conversation_id,
        assistant_message_id,
        PersistedAssistantStatus::Failed,
        None,
        None,
        Some("streaming operation could not be started".to_owned()),
    );
    if let Some(message) = message {
        let _ = channel.send(StreamEventDto {
            kind: ChatStreamingUpdateKindDto::Failed,
            message: to_message_dto(workspace_path, conversation_id, &message),
        });
    }
}

/// Update an assistant message's content, status, usage, and error in a single
/// transaction. `content` / `usage` / `error` of `None` mean "leave unchanged".
/// Returns the finalized message when it could be read back.
#[allow(clippy::too_many_arguments)]
fn update_assistant(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    assistant_message_id: &str,
    status: PersistedAssistantStatus,
    content: Option<&str>,
    usage: Option<(i64, i64, i64)>,
    error: Option<String>,
) -> Option<PersistedChatMessage> {
    let result: Result<Option<PersistedChatMessage>> = (|| {
        let mut guard = lock_conn(conn)?;
        let tx = guard
            .transaction()
            .context("start assistant update transaction")?;
        let messages_json: Option<String> = tx
            .query_row(
                "SELECT messages_json FROM chatHistorySegment
                 WHERE conversation_id = ?1 AND segment_index = 0",
                params![conversation_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .context("query assistant segment")?;
        let mut messages: Vec<PersistedChatMessage> = match messages_json {
            Some(json) if !json.trim().is_empty() => {
                serde_json::from_str(&json).context("parse assistant segment messages")?
            }
            _ => Vec::new(),
        };
        let now = Utc::now().to_rfc3339();
        let mut target: Option<&mut PersistedChatMessage> = None;
        for message in messages.iter_mut() {
            if message.id == assistant_message_id && message.role == PersistedChatRole::Assistant {
                target = Some(message);
                break;
            }
        }
        let message = target.ok_or_else(|| anyhow!("assistant message not found"))?;
        if let Some(new_content) = content {
            message.content = new_content.to_string();
        }
        if let Some(snapshot) = message.assistant.as_mut() {
            snapshot.status = status;
            snapshot.updated_at = now.clone();
            if matches!(
                status,
                PersistedAssistantStatus::Completed
                    | PersistedAssistantStatus::Stopped
                    | PersistedAssistantStatus::Failed
            ) {
                snapshot.ended_at = Some(now.clone());
            } else {
                snapshot.ended_at = None;
            }
            if let Some((input, output, total)) = usage {
                // Providers report token counts but never wall time in their
                // usage frames, so the elapsed time is derived from the
                // attempt's own timestamps (set at spawn / terminal write).
                let elapsed_ms = elapsed_milliseconds(
                    &snapshot.started_at,
                    snapshot.ended_at.as_deref(),
                );
                snapshot.usage = Some(PersistedAssistantUsage {
                    input_tokens: input,
                    output_tokens: output,
                    total_tokens: total,
                    elapsed_ms,
                });
            }
            if let Some(err) = &error {
                snapshot.error = Some(err.clone());
            } else if matches!(status, PersistedAssistantStatus::Completed) {
                snapshot.error = None;
            }
        }
        let serialized =
            serde_json::to_string(&messages).context("serialize assistant segment messages")?;
        let segment_id = format!("segment-0-{conversation_id}");
        tx.execute(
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
                segment_id,
                serialized,
                messages.len() as i64,
                now,
            ],
        )
        .context("upsert assistant segment")?;
        tx.commit().context("commit assistant update transaction")?;
        let finalized = messages
            .into_iter()
            .find(|m| m.id == assistant_message_id && m.role == PersistedChatRole::Assistant);
        Ok(finalized)
    })();
    result.ok().flatten()
}

/// Insert or update a single assistant message in segment 0 (used by the
/// start / retry paths to seed the pending snapshot).
fn upsert_assistant_message(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    message: &PersistedChatMessage,
) -> Result<()> {
    let mut guard = lock_conn(conn)?;
    let tx = guard
        .transaction()
        .context("start assistant upsert transaction")?;
    let messages_json: Option<String> = tx
        .query_row(
            "SELECT messages_json FROM chatHistorySegment
                 WHERE conversation_id = ?1 AND segment_index = 0",
            params![conversation_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .context("query existing assistant segment")?;
    let mut messages: Vec<PersistedChatMessage> = match messages_json {
        Some(json) if !json.trim().is_empty() => {
            serde_json::from_str(&json).context("parse existing assistant segment messages")?
        }
        _ => Vec::new(),
    };
    if let Some(existing) = messages
        .iter_mut()
        .find(|m| m.id == message.id && m.role == PersistedChatRole::Assistant)
    {
        *existing = message.clone();
    } else {
        messages.push(message.clone());
    }
    let serialized =
        serde_json::to_string(&messages).context("serialize assistant segment messages")?;
    let now = Utc::now().to_rfc3339();
    let segment_id = format!("segment-0-{conversation_id}");
    tx.execute(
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
            segment_id,
            serialized,
            messages.len() as i64,
            now,
        ],
    )
    .context("upsert assistant segment")?;
    tx.commit().context("commit assistant upsert transaction")?;
    Ok(())
}

/// Read segment 0's messages. Returns an empty vec when the segment is absent.
fn read_segment_zero(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
) -> Result<Vec<PersistedChatMessage>> {
    let guard = lock_conn(conn)?;
    let messages_json: Option<String> = guard
        .query_row(
            "SELECT messages_json FROM chatHistorySegment
                 WHERE conversation_id = ?1 AND segment_index = 0",
            params![conversation_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .context("query segment zero")?;
    match messages_json {
        Some(json) if !json.trim().is_empty() => {
            serde_json::from_str(&json).context("parse segment zero messages")
        }
        _ => Ok(Vec::new()),
    }
}

/// Build the model-visible conversation surface for a new attempt.
///
/// A completed checkpoint replaces all messages up to its boundary with one
/// durable summary message. The current trigger is always placed last (and is
/// removed from its sequence position first), while an in-flight/empty
/// assistant placeholder is excluded. This mirrors dsh's `deriveMessages()`
/// rule: only the visible surface is sent to the provider.
fn build_request_messages(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    trigger_message_id: &str,
    excluded_message_id: Option<&str>,
) -> Result<Vec<ProviderMessage>> {
    // Read transcript and checkpoint under the same database lock so a
    // concurrent compaction cannot pair an old message surface with a newer
    // boundary (or vice versa).
    let (messages, boundary, summary): (Vec<PersistedChatMessage>, i64, Option<String>) = {
        let guard = lock_conn(conn)?;
        let messages_json: Option<String> = guard
            .query_row(
                "SELECT messages_json FROM chatHistorySegment
                 WHERE conversation_id = ?1 AND segment_index = 0",
                params![conversation_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .context("query request transcript")?;
        let messages = match messages_json {
            Some(json) if !json.trim().is_empty() => {
                serde_json::from_str(&json).context("parse request transcript")?
            }
            _ => Vec::new(),
        };
        let checkpoint = guard
            .query_row(
                "SELECT compacted_through_sequence, summary
                 FROM chat_context_checkpoint
                 WHERE conversation_id = ?1 AND status = 'completed'
                 ORDER BY generation DESC LIMIT 1",
                params![conversation_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .context("query latest chat context checkpoint")?
            .unwrap_or((0, None));
        (messages, checkpoint.0, checkpoint.1)
    };

    let trigger = messages
        .iter()
        .find(|message| message.id == trigger_message_id && message.role == PersistedChatRole::User)
        .ok_or_else(|| ServiceError::not_found("message", "Trigger user message not found"))?;

    let mut result = Vec::new();
    if let Some(summary) = summary.filter(|value| !value.trim().is_empty()) {
        result.push(ProviderMessage {
            role: "user".to_string(),
            content: format!("[Compacted conversation context]\n{summary}"),
        });
    }

    for message in messages.iter().filter(|message| {
        message.sequence > boundary
            && message.id != trigger_message_id
            && excluded_message_id != Some(message.id.as_str())
            && !message.content.trim().is_empty()
    }) {
        let role = match message.role {
            PersistedChatRole::User => "user",
            PersistedChatRole::Assistant => {
                // Empty/active assistant placeholders are never model-visible.
                let active = message.assistant.as_ref().is_some_and(|snapshot| {
                    matches!(
                        snapshot.status,
                        PersistedAssistantStatus::Pending
                            | PersistedAssistantStatus::Thinking
                            | PersistedAssistantStatus::Streaming
                            | PersistedAssistantStatus::AwaitingApproval
                            | PersistedAssistantStatus::ToolRunning
                    )
                });
                if active {
                    continue;
                }
                "assistant"
            }
        };
        result.push(ProviderMessage {
            role: role.to_string(),
            content: message.content.clone(),
        });
    }

    result.push(ProviderMessage {
        role: "user".to_string(),
        content: trigger.content.clone(),
    });
    Ok(result)
}

/// Read one assistant message by id from segment 0.
fn read_assistant_message(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    assistant_message_id: &str,
) -> Result<Option<PersistedChatMessage>> {
    let messages = read_segment_zero(conn, conversation_id)?;
    Ok(messages.into_iter().find(|message| {
        message.id == assistant_message_id && message.role == PersistedChatRole::Assistant
    }))
}

/// Convenience: read one message by id from segment 0.
fn read_one_message(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    message_id: &str,
) -> Option<PersistedChatMessage> {
    read_segment_zero(conn, conversation_id)
        .ok()?
        .into_iter()
        .find(|m| m.id == message_id)
}

/// Next sequence number for a conversation (max sequence in segment 0 + 1).
fn next_sequence(conn: &Arc<Mutex<Connection>>, conversation_id: &str) -> Result<i64> {
    let messages = read_segment_zero(conn, conversation_id)?;
    Ok(messages
        .iter()
        .map(|m| m.sequence)
        .max()
        .map(|v| v + 1)
        .unwrap_or(1))
}

/// Parse the composer mode id from the request. Accepts the three seeded modes.
fn parse_mode_id(value: &str) -> Result<PersistedComposerModeId> {
    match value {
        "agent" => Ok(PersistedComposerModeId::Agent),
        "plan" => Ok(PersistedComposerModeId::Plan),
        "ask" => Ok(PersistedComposerModeId::Ask),
        _ => Err(ServiceError::validation("modeId", "Composer mode is not available").into()),
    }
}

fn require_text<'a>(value: &'a str, field: &'static str, label: &str) -> Result<&'a str> {
    let value = value.trim();
    if value.is_empty() {
        return Err(ServiceError::validation(field, format!("{label} is required")).into());
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::conversation::store::ConversationCatalogStore;
    use crate::services::lifecycle::{LifecycleSupervisor, SupervisorConfig};
    use crate::services::transcript::store::ChatTranscriptStore;
    use tempfile::TempDir;

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        inner: ChatStreamingInner,
        conversation_store: ConversationCatalogStore,
        transcript_store: ChatTranscriptStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
            let transcript_store = ChatTranscriptStore::new(db.chat_history_path());
            let supervisor = LifecycleSupervisor::new(SupervisorConfig::default());
            let inner = ChatStreamingInner::new(supervisor);
            Ok(Self {
                _root: root,
                db,
                inner,
                conversation_store,
                transcript_store,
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
    }

    /// Builds a run-map entry for tests; the completion channel is inert.
    fn test_run_entry(assistant_message_id: &str) -> ActiveRunEntry {
        let (_, completion) = tokio::sync::watch::channel(None);
        ActiveRunEntry {
            workspace_path: "/workspace".to_owned(),
            conversation_id: "conversation".to_owned(),
            assistant_message_id: assistant_message_id.to_owned(),
            operation_id: None,
            completion,
        }
    }

    #[test]
    fn upsert_and_update_assistant_message_round_trips_through_transcript_store() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();

        // Seed a user trigger message via the chat composer path.
        let composer = crate::services::chat_composer::ChatComposerStore::new();
        let send_request = crate::services::chat_composer::SendMessageRequest {
            workspace_path: workspace.clone(),
            conversation_id: conversation_id.clone(),
            content: "hello".to_string(),
            context: crate::services::chat_composer::ChatComposerContextDto {
                working_directory: workspace.clone(),
                model_id: "claude-sonnet".to_string(),
                mode_id: "agent".to_string(),
                attachments: Vec::new(),
            },
        };
        let sent = composer.send_message(&fixture.db, &workspace, &send_request)?;
        let trigger_id = sent.message.id.clone();

        // Insert an assistant message directly. The snapshot's started_at is
        // backdated 3s so the derived elapsed time is assertable at finalize.
        let assistant_message_id = Uuid::new_v4().to_string();
        let now = (Utc::now() - chrono::Duration::seconds(3)).to_rfc3339();
        let message = PersistedChatMessage {
            id: assistant_message_id.clone(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: trigger_id.clone(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Pending,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: PersistedComposerModeId::Agent,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: None,
                error: None,
                tool_calls: None,
            }),
        };
        upsert_assistant_message(&conn, &conversation_id, &message)?;

        // Update content + status to streaming.
        update_assistant(
            &conn,
            &conversation_id,
            &assistant_message_id,
            PersistedAssistantStatus::Streaming,
            Some("Hello world"),
            None,
            None,
        );

        // Finalize to completed with usage.
        update_assistant(
            &conn,
            &conversation_id,
            &assistant_message_id,
            PersistedAssistantStatus::Completed,
            Some("Hello world"),
            Some((10, 20, 30)),
            None,
        );

        // Read back through the transcript store (independent reader).
        let page = fixture.db.with_chat_history(|c| {
            fixture
                .transcript_store
                .list_messages(c, &workspace, &conversation_id, None, None)
        })?;
        let assistant = page
            .items
            .iter()
            .find(|m| m.id == assistant_message_id)
            .expect("assistant message present");
        assert_eq!(assistant.role, PersistedChatRole::Assistant);
        assert_eq!(assistant.content, "Hello world");
        let snapshot = assistant.assistant.as_ref().expect("snapshot");
        assert_eq!(snapshot.status, PersistedAssistantStatus::Completed);
        assert_eq!(snapshot.trigger_message_id, trigger_id);
        let usage = snapshot.usage.as_ref().expect("usage");
        assert_eq!(usage.total_tokens, 30);
        assert!(snapshot.ended_at.is_some());
        // The elapsed time is derived from the attempt timestamps (the
        // placeholder was written 2.5s before the terminal write).
        assert!(usage.elapsed_ms >= 2_400, "elapsed was {}", usage.elapsed_ms);
        Ok(())
    }

    #[test]
    fn elapsed_milliseconds_derives_from_attempt_timestamps() {
        let started = "2026-08-27T07:30:00.000+00:00";
        // Terminal write 3.25s later.
        assert_eq!(
            elapsed_milliseconds(started, Some("2026-08-27T07:30:03.250+00:00")),
            3_250
        );
        // Still streaming (no end yet), garbage, and inverted clocks all
        // degrade to 0.
        assert_eq!(elapsed_milliseconds(started, None), 0);
        assert_eq!(elapsed_milliseconds(started, Some("not a timestamp")), 0);
        assert_eq!(
            elapsed_milliseconds("2026-08-27T07:30:00.000+00:00", Some(started)),
            0
        );
    }

    #[test]
    fn request_surface_includes_history_and_places_trigger_once() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();
        let messages = vec![
            PersistedChatMessage {
                id: "u1".to_string(),
                role: PersistedChatRole::User,
                content: "first".to_string(),
                created_at: now.clone(),
                sequence: 1,
                assistant: None,
            },
            PersistedChatMessage {
                id: "a1".to_string(),
                role: PersistedChatRole::Assistant,
                content: "answer".to_string(),
                created_at: now.clone(),
                sequence: 2,
                assistant: Some(PersistedAssistantSnapshot {
                    trigger_message_id: "u1".to_string(),
                    run_id: "run".to_string(),
                    attempt: 1,
                    status: PersistedAssistantStatus::Completed,
                    thinking: String::new(),
                    model_id: "gpt-5-codex".to_string(),
                    mode_id: PersistedComposerModeId::Agent,
                    usage: None,
                    started_at: now.clone(),
                    updated_at: now.clone(),
                    ended_at: Some(now.clone()),
                    error: None,
                    tool_calls: None,
                }),
            },
            PersistedChatMessage {
                id: "u2".to_string(),
                role: PersistedChatRole::User,
                content: "second".to_string(),
                created_at: now.clone(),
                sequence: 3,
                assistant: None,
            },
        ];
        {
            let guard = lock_conn(&conn)?;
            guard.execute(
                "INSERT INTO chatHistorySegment
                 (conversation_id, segment_index, segment_id, summary_json, messages_json,
                  message_count, created_at, updated_at)
                 VALUES (?1, 0, ?2, '[]', ?3, ?4, ?5, ?5)
                 ON CONFLICT(conversation_id, segment_index) DO UPDATE SET
                   messages_json = excluded.messages_json,
                   message_count = excluded.message_count,
                   updated_at = excluded.updated_at",
                params![
                    conversation_id,
                    format!("segment-0-{conversation_id}"),
                    serde_json::to_string(&messages)?,
                    messages.len() as i64,
                    now,
                ],
            )?;
        }
        let request = build_request_messages(&conn, &conversation_id, "u2", None)?;
        assert_eq!(
            request.iter().map(|message| message.content.as_str()).collect::<Vec<_>>(),
            vec!["first", "answer", "second"]
        );
        assert_eq!(request.iter().filter(|message| message.content == "second").count(), 1);

        // A completed checkpoint replaces the compacted prefix with its
        // summary; only post-boundary messages remain live.
        {
            let guard = lock_conn(&conn)?;
            guard.execute(
                "INSERT INTO chat_context_checkpoint
                 (id, cwd_key, conversation_id, generation, trigger, status,
                  compacted_through_sequence, before_tokens, after_tokens, summary,
                  retained_facts_json, sources_json, started_at, ended_at, error)
                 VALUES (?1, 'fixture', ?2, 1, 'manual', 'completed', 2,
                         100, 20, 'prior facts', '[]', '[]', ?3, ?3, NULL)",
                params!["checkpoint-1", conversation_id, now],
            )?;
        }
        let compacted = build_request_messages(&conn, &conversation_id, "u2", None)?;
        assert_eq!(compacted.len(), 2);
        assert!(compacted[0].content.contains("prior facts"));
        assert_eq!(compacted[1].content, "second");
        Ok(())
    }

    #[test]
    fn resolve_provider_classifies_anthropic_by_id() -> Result<()> {
        let fixture = Fixture::new()?;
        let resolved = fixture
            .inner
            .resolve_provider(&fixture.db, "claude-sonnet")?;
        assert_eq!(resolved.provider_id, "anthropic");
        assert_eq!(resolved.kind, ProviderAdapterKind::Anthropic);
        let resolved_openai = fixture.inner.resolve_provider(&fixture.db, "gpt-5-codex")?;
        assert_eq!(resolved_openai.provider_id, "openai");
        assert_eq!(resolved_openai.kind, ProviderAdapterKind::OpenAi);
        Ok(())
    }

    #[test]
    fn resolve_provider_rejects_unknown_model() -> Result<()> {
        let fixture = Fixture::new()?;
        let err = fixture
            .inner
            .resolve_provider(&fixture.db, "missing-model")
            .expect_err("unknown model must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "modelId"
        ));
        Ok(())
    }

    #[test]
    fn retry_uses_the_current_default_model_not_the_failed_attempts_model() -> Result<()> {
        let fixture = Fixture::new()?;
        // The fixture default is claude-sonnet; point the default at
        // gpt-5-codex to simulate the user switching models after a failure.
        let settings =
            crate::services::provider_model_settings::store::ProviderModelSettingsStore::new();
        settings.mutate_settings(
            &fixture.db,
            crate::services::provider_model_settings::store::ProviderModelMutationInput::SetDefaultModel {
                expected_revision: 1,
                model_id: "gpt-5-codex".to_owned(),
            },
        )?;
        let snapshot = fixture.db.with_config(load_snapshot)?;
        let resolved = ChatStreamingInner::resolve_retry_provider(&snapshot)?;
        // The retry resolves the NEW default, never the recorded attempt model.
        assert_eq!(resolved.model, "gpt-5-codex");
        assert_eq!(resolved.provider_id, "openai");
        Ok(())
    }

    #[test]
    fn retry_falls_back_when_the_default_model_is_disabled() -> Result<()> {
        let fixture = Fixture::new()?;
        // Disabling the default model makes the provider store normalize the
        // default onto the first enabled model; the retry must follow that
        // fallback instead of failing on (or silently reusing) the disabled
        // model.
        let settings =
            crate::services::provider_model_settings::store::ProviderModelSettingsStore::new();
        settings.mutate_settings(
            &fixture.db,
            crate::services::provider_model_settings::store::ProviderModelMutationInput::UpsertModel {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                model: crate::services::provider_model_settings::store::ModelDraft {
                    id: "claude-sonnet".to_owned(),
                    label: "Claude Sonnet".to_owned(),
                    description: "Balanced reasoning and implementation".to_owned(),
                    context_window: Some(200_000),
                    max_tokens: Some(8_192),
                    enabled: false,
                },
            },
        )?;
        let snapshot = fixture.db.with_config(load_snapshot)?;
        assert_eq!(snapshot.default_model_id, "gpt-5-codex");
        let resolved = ChatStreamingInner::resolve_retry_provider(&snapshot)?;
        assert_eq!(resolved.model, "gpt-5-codex");
        Ok(())
    }

    #[test]
    fn streaming_scope_rejects_a_conversation_owned_by_another_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let other_workspace = fixture
            ._root
            .path()
            .join("other-workspace")
            .to_string_lossy()
            .into_owned();
        let error = fixture
            .inner
            .get_scope_state(
                &fixture.db,
                &other_workspace,
                &other_workspace,
                &conversation_id,
            )
            .expect_err("cross-workspace streaming scope must fail closed");
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
        ));
        assert!(fixture
            .inner
            .active_run_for_scope(&other_workspace, &conversation_id)
            .is_none());
        Ok(())
    }

    #[test]
    fn resolve_provider_rejects_disabled_model() -> Result<()> {
        let fixture = Fixture::new()?;
        let settings =
            crate::services::provider_model_settings::store::ProviderModelSettingsStore::new();
        settings.mutate_settings(
            &fixture.db,
            crate::services::provider_model_settings::store::ProviderModelMutationInput::UpsertModel {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                model: crate::services::provider_model_settings::store::ModelDraft {
                    id: "claude-sonnet".to_owned(),
                    label: "Claude Sonnet".to_owned(),
                    description: "Balanced reasoning and implementation".to_owned(),
                    context_window: Some(200_000),
                    max_tokens: Some(8_192),
                    enabled: false,
                },
            },
        )?;
        let err = fixture
            .inner
            .resolve_provider(&fixture.db, "claude-sonnet")
            .expect_err("disabled model must not be streamable");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "modelId"
        ));
        Ok(())
    }

    #[test]
    fn run_reservation_closes_the_scope_race_before_spawn() -> Result<()> {
        let fixture = Fixture::new()?;
        let first = fixture.inner.reserve_run(test_run_entry("assistant-1"))?;
        let second = fixture.inner.reserve_run(test_run_entry("assistant-2"));
        assert!(matches!(
            second
                .expect_err("a second response must be rejected while the first is starting")
                .downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "scope"
        ));
        drop(first);
        assert!(fixture
            .inner
            .reserve_run(test_run_entry("assistant-3"))
            .is_ok());
        Ok(())
    }

    #[test]
    fn run_cleanup_releases_scope_after_supervised_exit() -> Result<()> {
        let fixture = Fixture::new()?;
        let assistant_message_id = "assistant-cleanup".to_owned();
        fixture
            .inner
            .runs
            .lock()
            .unwrap()
            .insert(assistant_message_id.clone(), test_run_entry(&assistant_message_id));
        {
            let _cleanup = RunCleanup {
                runs: Arc::clone(&fixture.inner.runs),
                assistant_message_id,
            };
        }
        assert!(fixture
            .inner
            .active_run_for_scope("/workspace", "conversation")
            .is_none());
        Ok(())
    }

    #[test]
    fn cancelled_provider_stream_is_persisted_as_stopped() {
        let mut state = (PersistedAssistantStatus::Completed, None);
        settle_terminal_state(&mut state, true, Some("provider stream read failed".to_string()));
        assert_eq!(state.0, PersistedAssistantStatus::Stopped);
        assert_eq!(state.1, None);
    }

    #[test]
    fn transport_failure_is_persisted_as_failed_even_without_error_chunk() {
        let mut state = (PersistedAssistantStatus::Completed, None);
        settle_terminal_state(
            &mut state,
            false,
            Some("provider stream returned http status 401".to_string()),
        );
        assert_eq!(state.0, PersistedAssistantStatus::Failed);
        // The concrete adapter label surfaces so the UI can tell a transport
        // failure from an HTTP 401 / 404.
        assert_eq!(
            state.1.as_deref(),
            Some("provider stream returned http status 401")
        );
    }

    #[test]
    fn parse_mode_id_accepts_seeded_modes() -> Result<()> {
        assert_eq!(parse_mode_id("agent")?, PersistedComposerModeId::Agent);
        assert_eq!(parse_mode_id("plan")?, PersistedComposerModeId::Plan);
        assert_eq!(parse_mode_id("ask")?, PersistedComposerModeId::Ask);
        let err = parse_mode_id("bogus").expect_err("bad mode must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "modeId"
        ));
        Ok(())
    }
}
