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
    time::{Duration, Instant},
};

use anyhow::{anyhow, Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use tauri::ipc::Channel;
use tokio::sync::{mpsc, oneshot, watch};
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    services::{
        attachment::store::AttachmentStore,
        chat_streaming::{
            to_message_dto, ActiveRun, ChatStreamingResultDto, ChatStreamingUpdateKindDto,
            ChatToolDecisionDto, ChatToolDecisionRequest, ChatToolDecisionResultDto,
            ChatToolScopeStateDto, StartChatResponseRequest, StreamEventDto,
        },
        conversation::store::ensure_conversation_exists,
        error::ServiceError,
        lifecycle::{CancelSignal, LifecycleSupervisor, OperationKind},
        provider_api::{
            is_truncation_reason, ProviderApis, ProviderChunk, ProviderImageBlock, ProviderMessage,
            ProviderRequest, ProviderToolCall, ResolvedModelRoute, STREAM_IDLE_TIMEOUT,
        },
        provider_model_settings::store::load_snapshot,
        tool_catalog::ToolCatalogStore,
        transcript::store::{
            PersistedAssistantSnapshot, PersistedAssistantStatus, PersistedAssistantUsage,
            PersistedChatMessage, PersistedChatRole, PersistedComposerModeId,
            PersistedRequestMessage, PersistedRequestPayload, PersistedRequestTool,
            PersistedToolCall, PersistedToolCallStatus, PersistedToolDefinition,
            PersistedToolInputField, PersistedToolResult, PersistedToolResultKind,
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
    /// Recover orphaned tool approvals after a restart (1.5). See
    /// [`ChatStreamingInner::recover_orphaned_approvals`].
    pub fn recover_orphaned_approvals(db: &AppDatabase) -> Result<usize> {
        ChatStreamingInner::recover_orphaned_approvals(db)
    }

    /// Construct with an empty tool catalog (no sources). Used by tests and
    /// embedders that do not aggregate tools; production wiring goes through
    /// [`Self::new_with_tool_catalog`].
    pub fn new(supervisor: crate::services::lifecycle::LifecycleSupervisor) -> Self {
        Self {
            inner: Arc::new(ChatStreamingInner::new(supervisor, ToolCatalogStore::empty())),
        }
    }

    /// Construct with the tool-catalog aggregate (1.1b). This is the
    /// production path: the store shares the three source stores and their
    /// per-workspace cache with chat streaming.
    pub(crate) fn new_with_tool_catalog(
        supervisor: crate::services::lifecycle::LifecycleSupervisor,
        tool_catalog: ToolCatalogStore,
    ) -> Self {
        Self {
            inner: Arc::new(ChatStreamingInner::new(supervisor, tool_catalog)),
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
    tool_catalog: ToolCatalogStore,
    /// Pending tool approval gates, keyed by assistant message id. The stream
    /// inserts a `watch` sender when a call needs approval (permission `ask`)
    /// and awaits its decision; `decide_tool_call` resolves it.
    approvals: Arc<Mutex<HashMap<String, ApprovalGate>>>,
}

/// One pending approval gate. The `watch::Sender<Option<bool>>` carries
/// `Some(true)` (approve) / `Some(false)` (reject) once `decide_tool_call`
/// resolves it; the stream awaits it while parked. When the sender is
/// dropped (the run ended) the stream observes the channel close and
/// terminates the run.
type ApprovalGate = watch::Sender<Option<bool>>;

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
    pub(crate) fn new(supervisor: LifecycleSupervisor, tool_catalog: ToolCatalogStore) -> Self {
        Self {
            runs: Arc::new(Mutex::new(HashMap::new())),
            supervisor,
            tool_catalog,
            approvals: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Recover orphaned tool approvals after a restart (1.5).
    ///
    /// Before a restart, an approval gate (`AwaitingApproval`) or an in-flight
    /// tool (`ToolRunning`) is backed by an in-memory executor. After a
    /// restart that executor is gone: the conversation history survives (in
    /// `chatHistorySegment`), but nothing can ever answer the pending tool
    /// call. Such a message is downgraded to `Stopped` — the honest terminal
    /// state ("the agent stopped before that tool ran") — instead of leaving
    /// a permanent gate that no command can resolve.
    ///
    /// The conversation history itself is untouched: the user can re-ask and
    /// the request surface rebuilds from history, so the model still sees what
    /// the assistant proposed.
    pub fn recover_orphaned_approvals(db: &AppDatabase) -> Result<usize> {
        let conn = db.chat_history_conn();
        let conversations: Vec<String> = {
            let guard = lock_conn(&conn)?;
            let mut stmt = guard
                .prepare("SELECT DISTINCT conversation_id FROM chatHistorySegment")
                .context("prepare conversation enumeration")?;
            let rows = stmt
                .query_map([], |row| row.get::<_, String>(0))
                .context("query conversation ids")?
                .collect::<Result<Vec<_>, _>>()
                .context("collect conversation ids")?;
            rows
        };

        let mut recovered = 0usize;
        for conversation_id in conversations {
            let messages = read_segment_zero(&conn, &conversation_id)?;
            // Find messages that are stuck mid-approval / mid-tool.
            let stuck = messages.iter().filter(|message| {
                message.role == PersistedChatRole::Assistant
                    && message.assistant.as_ref().is_some_and(|snapshot| {
                        matches!(
                            snapshot.status,
                            PersistedAssistantStatus::AwaitingApproval
                                | PersistedAssistantStatus::ToolRunning
                        )
                    })
            });
            for message in stuck {
                update_assistant(
                    &conn,
                    &conversation_id,
                    &message.id,
                    PersistedAssistantStatus::Stopped,
                    None,
                    None,
                    Some("interrupted by restart; pending tool approval was not answerable".to_string()),
                );
                recovered += 1;
            }
        }
        Ok(recovered)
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

        // 1. Validate the trigger and resolve the model route (provider
        //    connection + the model's own protocol, credential and proxy).
        self.load_trigger_message(db, conversation_id, trigger_message_id)?
            .ok_or_else(|| ServiceError::not_found("message", "Trigger user message not found"))?;
        let route = self.resolve_route(db, &input.model_id)?;

        // 3. Build the complete visible request surface before appending the
        // pending assistant placeholder. This keeps request history aligned
        // with the checkpoint boundary used by the context budget. The tool
        // catalog snapshot rides along: sources are aggregated per workspace
        // (1.1b), so this is the one assembly point for system + messages +
        // tools (1.7 seam).
        let conn = db.chat_history_conn();
        let attachment_store = AttachmentStore::new(&db.data_dir().join("attachments"));
        let catalog = self.tool_catalog.snapshot(db, workspace_path)?;
        let request = build_request_messages(
            &conn,
            &attachment_store,
            conversation_id,
            trigger_message_id,
            None,
            &catalog,
        )?;
        // Permission snapshot for the approval gate (1.3): system tool ids
        // carry `ask` / `allow-always`; anything else in the request executes
        // directly. Denied tools never reach the catalog (1.1c).
        let tool_permissions = self.tool_permissions(db, &catalog)?;
        let now = Utc::now().to_rfc3339();
        let sequence = next_sequence(&conn, conversation_id)?;
        let run_id = Uuid::new_v4().to_string();
        let (mode_id, task_constraint) = if let Some(constraint) = input.task_constraint {
            (None, Some(crate::services::auto_work_contract::AcceptedTaskConstraint {
                requested_action: constraint.requested_action,
                review_policy: constraint.review_policy,
                write_authorization: crate::services::auto_work_contract::WriteAuthorization::NotGranted,
            }))
        } else if input.mode_id.is_empty() {
            (None, Some(crate::services::auto_work_contract::AcceptedTaskConstraint {
                requested_action: crate::services::auto_work_contract::RequestedAction::Auto,
                review_policy: crate::services::auto_work_contract::ReviewPolicy::Auto,
                write_authorization: crate::services::auto_work_contract::WriteAuthorization::NotGranted,
            }))
        } else {
            (Some(parse_mode_id(&input.mode_id)?), None)
        };
        let snapshot = PersistedAssistantSnapshot {
            trigger_message_id: trigger_message_id.to_string(),
            run_id: run_id.clone(),
            attempt: 1,
            status: PersistedAssistantStatus::Pending,
            thinking: String::new(),
            model_id: input.model_id.clone(),
            mode_id,
            task_policy: task_constraint.map(|_| "auto-work".to_string()),
            task_constraint,
            start_model_id: Some(input.model_id.clone()),
            work_path: None,
            phase_log: None,
            usage: None,
            started_at: now.clone(),
            updated_at: now.clone(),
            ended_at: None,
            error: None,
            tool_calls: None,
            request_payload: None,
            stop_reason: None,
        };
        let message = PersistedChatMessage {
            id: assistant_message_id.clone(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: now.clone(),
            sequence,
            assistant: Some(snapshot.clone()),
            attachments: None,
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
                route,
                request,
                channel,
                completion_tx,
                tool_permissions,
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
        // model that was swapped out, disabled, or region-blocked. The route
        // (protocol included) is frozen for this retry once resolved.
        let provider_snapshot = db.with_config(load_snapshot)?;
        let route = ResolvedModelRoute::resolve_default(db, &provider_snapshot)?;
        let model_id = route.model_id.clone();
        let catalog = self.tool_catalog.snapshot(db, workspace_path)?;
        let attachment_store = AttachmentStore::new(&db.data_dir().join("attachments"));
        let request = build_request_messages(
            &conn,
            &attachment_store,
            conversation_id,
            &trigger_message_id,
            Some(assistant_message_id),
            &catalog,
        )?;
        // Permission snapshot for the approval gate (1.3).
        let tool_permissions = self.tool_permissions(db, &catalog)?;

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
                route,
                request,
                channel,
                completion_tx,
                tool_permissions,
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

    /// Resolve a pending tool approval (1.3). The decision (`approve` /
    /// `reject`) is written to the gate the stream registered when the tool
    /// call surfaced; the stream then executes (or skips) the call and
    /// re-feeds the result.
    ///
    /// The command layer passes the full decision request (scope + call id +
    /// decision); the gate is keyed by assistant message id and the scope is
    /// enforced here so a decision always targets the active run.
    pub fn decide_tool_call(
        &self,
        db: &AppDatabase,
        authorized_workspace: &str,
        input: &ChatToolDecisionRequest,
    ) -> Result<ChatToolDecisionResultDto> {
        // Scope check: the decision may only address the active workspace.
        if workspace_path_key(&input.workspace_path)
            .map_err(|_| ServiceError::validation("workspacePath", "Invalid workspace"))?
            != workspace_path_key(authorized_workspace)
                .map_err(|_| ServiceError::validation("workspacePath", "Invalid workspace"))?
        {
            return Err(ServiceError::validation(
                "workspacePath",
                "Tool decision does not match the authorized workspace",
            )
            .into());
        }

        let approved = matches!(input.decision, ChatToolDecisionDto::Approve);

        // Resolve the gate; the stream is awaiting this decision.
        let approvals = self
            .approvals
            .lock()
            .map_err(|_| anyhow!("chat streaming approval lock poisoned"))?;
        let sender = approvals
            .get(&input.assistant_message_id)
            .ok_or_else(|| {
                ServiceError::not_found("approval", "Pending tool approval not found")
            })?;
        if sender.send(Some(approved)).is_err() {
            // The stream dropped the gate (run ended while waiting).
            return Err(ServiceError::not_found(
                "approval",
                "Pending tool approval is no longer active",
            )
            .into());
        }
        drop(approvals);

        // The run is still live (the sender exists); report the current
        // assistant message so the UI can render the decision state.
        let run = self.find_run(
            &input.workspace_path,
            &input.conversation_id,
            &input.assistant_message_id,
        )?;
        let Some(run) = run else {
            return Err(ServiceError::not_found(
                "message",
                "Active assistant response not found",
            )
            .into());
        };
        self.message_dto_for_run(db, authorized_workspace, &run)
    }

    /// Read the assistant message for a run and render its DTO at the current
    /// persisted state (used by approval resolution to report the post-decision
    /// message).
    fn message_dto_for_run(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
        run: &ActiveRunEntry,
    ) -> Result<ChatToolDecisionResultDto> {
        let conn = db.chat_history_conn();
        let message = read_assistant_message(&conn, &run.conversation_id, &run.assistant_message_id)?
            .ok_or_else(|| {
                ServiceError::not_found("message", "Active assistant response not found")
            })?;
        Ok(ChatToolDecisionResultDto {
            workspace_path: workspace_path.to_string(),
            conversation_id: run.conversation_id.clone(),
            message: to_message_dto(workspace_path, &run.conversation_id, &message),
        })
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
        route: ResolvedModelRoute,
        request: ProviderRequest,
        channel: Channel<StreamEventDto>,
        completion: watch::Sender<Option<ChatStreamingResultDto>>,
        tool_permissions: Arc<std::collections::HashMap<String, String>>,
    ) -> Result<Uuid> {
        let supervisor = self.supervisor.clone();
        let runs = Arc::clone(&self.runs);
        let approvals = Arc::clone(&self.approvals);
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
                    let route = route.clone();
                    let request = request.clone();
                    async move {
                        let _cleanup = cleanup;
                        let result = run_stream(
                            conn,
                            workspace_path,
                            conversation_id,
                            assistant_message_id,
                            route,
                            request,
                            cancel_signal,
                            channel,
                            approvals,
                            tool_permissions,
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

    fn resolve_route(&self, db: &AppDatabase, model_id: &str) -> Result<ResolvedModelRoute> {
        let snapshot = db.with_config(load_snapshot)?;
        ResolvedModelRoute::resolve(db, &snapshot, model_id)
    }

    /// Build the permission snapshot for the approval gate: a tool name →
    /// permission map (`ask` / `allow-always`) for the system tool ids in the
    /// current request's catalog. Tools without a recorded permission are
    /// absent from the map and execute directly (`allow-always` fallback in
    /// the loop). Denied ids never appear in the catalog (1.1c).
    fn tool_permissions(
        &self,
        db: &AppDatabase,
        catalog: &crate::services::tool_catalog::ToolCatalog,
    ) -> Result<Arc<std::collections::HashMap<String, String>>> {
        let mut permissions = std::collections::HashMap::new();
        for tool in &catalog.tools {
            if let Some(permission) = self.tool_catalog.tool_permission(db, &tool.name)? {
                permissions.insert(tool.name.clone(), permission);
            }
        }
        Ok(Arc::new(permissions))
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
    route: ResolvedModelRoute,
    request: ProviderRequest,
    cancel_signal: CancelSignal,
    channel: Channel<StreamEventDto>,
    approvals: Arc<Mutex<HashMap<String, watch::Sender<Option<bool>>>>>,
    tool_permissions: Arc<std::collections::HashMap<String, String>>,
) -> Result<ChatStreamingResultDto> {
    // Share the watch receiver so the provider adapter can select on cancel.
    let cancel_rx = cancel_signal.share();
    let (final_content, last_usage);

    // The agent loop (1.2): one model call per turn. Tool calls reported by
    // the adapter are collected, executed, and their results re-fed until the
    // model finishes with a text-only turn. `messages` accumulates across
    // turns (initial surface + tool results + the new assistant turn).
    let mut messages = request.messages.clone();
    let mut pending_tool_calls: Vec<ProviderToolCall> = Vec::new();
    let mut accumulated = String::new();
    let mut last_usage_state: Option<(i64, i64, i64)> = None;
    // The trigger message is always the last entry of the initial request
    // surface (`build_request_messages` pins it to the end). Captured once so
    // the per-turn request payload can reference it without re-searching.
    let trigger_excerpt = request
        .messages
        .last()
        .map(|message| message.content.clone())
        .unwrap_or_default();
    // The loop-carried terminal state; the loop always assigns it before the
    // break that reads it, so the placeholder below is never actually read on
    // a terminating path ("reassigned before read" is a false positive here).
    #[allow(unused_assignments)]
    let mut finished_terminal: (PersistedAssistantStatus, Option<String>) =
        (PersistedAssistantStatus::Failed, None);
    // The provider's stop reason of the final turn (item 2), persisted onto
    // the snapshot once at the terminal write. Only the last reported reason
    // matters: the text that ends up on screen belongs to the last turn.
    #[allow(unused_assignments)]
    let mut final_stop_reason: Option<String> = None;

    // Item 3 write-behind: ONE background writer task for the whole run. The
    // provider chunk callback only updates the in-memory snapshot and sends
    // real-time events; the writer holds the chat-history lock for batched
    // `update_window` writes instead of the callback blocking on it per
    // delta. The turn-carried state in the loop below (content, usage, tool
    // calls) is assembled from these cells after each turn ends. The channel
    // is unbounded because a window is a single snapshot that replaces the
    // previous one — at most one write per ~200ms, coalesced by the
    // on_chunk-side window gate (see `PendingWindow`).
    let (write_tx, write_rx) = mpsc::unbounded_channel::<WriteMsg>();
    let writer = tokio::spawn({
        let conn = Arc::clone(&conn);
        let conversation_id = conversation_id.clone();
        let assistant_message_id = assistant_message_id.clone();
        async move {
            let mut write_rx = write_rx;
            while let Some(message) = write_rx.recv().await {
                match message {
                    WriteMsg::Window(window) => {
                        update_window(&conn, &conversation_id, &assistant_message_id, window);
                    }
                    // A flush is a write barrier, not a teardown: only the
                    // terminal path drops the sender, which ends the loop.
                    WriteMsg::Flush(done) => {
                        let _ = done.send(());
                    }
                }
            }
        }
    });

    // The in-memory mirror of the assistant message that event DTOs render
    // from (the baseline read once, then mutated per delta). Item 3
    // deliberately does not re-read the database per delta — the snapshot
    // grows monotonically so the frontend's prefix validity checks stay
    // satisfied. `window_cell` is the write-behind window accumulator (the
    // dsh design's `PendingWindow`, closed over the whole run): the chunk
    // callback marks content/usage into it and sends a `WriteMsg::Window`
    // only when the window is due.
    let live_cell = Arc::new(Mutex::new(
        read_assistant_message(&conn, &conversation_id, &assistant_message_id)
            .ok()
            .flatten()
            .unwrap_or_else(|| PersistedChatMessage {
                id: assistant_message_id.clone(),
                role: PersistedChatRole::Assistant,
                content: String::new(),
                created_at: String::new(),
                sequence: 0,
                assistant: None,
                attachments: None,
            }),
    ));
    let window_cell: Arc<Mutex<PendingWindow>> = Arc::new(Mutex::new(PendingWindow::default()));

    loop {
        // The chunk callback captures accumulation state by reference. Because
        // the adapter takes `impl Fn + Send` (not `FnMut`), we route through
        // interior mutability: an `Arc<Mutex<...>>` accumulates the streamed
        // text, and the closure clones it for persistence on every delta.
        let tool_calls: std::sync::Arc<std::sync::Mutex<Vec<ProviderToolCall>>> =
            std::sync::Arc::new(std::sync::Mutex::new(std::mem::take(&mut pending_tool_calls)));
        let accumulated_cell = Arc::new(Mutex::new(String::new()));
        let last_usage_cell = Arc::new(Mutex::new(last_usage_state.take()));
        let stop_reason_cell = Arc::new(Mutex::new(None));
        let terminal_cell = Arc::new(Mutex::new((
            PersistedAssistantStatus::Completed,
            None::<String>,
        )));
        let mut gate_dropped = false;

        let on_chunk = {
            let workspace_path = workspace_path.clone();
            let conversation_id = conversation_id.clone();
            let accumulated_cell = Arc::clone(&accumulated_cell);
            let last_usage_cell = Arc::clone(&last_usage_cell);
            let stop_reason_cell = Arc::clone(&stop_reason_cell);
            let terminal = Arc::clone(&terminal_cell);
            let channel = channel.clone();
            let tool_calls = Arc::clone(&tool_calls);
            let write_tx = write_tx.clone();
            let live_cell = Arc::clone(&live_cell);
            let window_cell = Arc::clone(&window_cell);
            move |chunk: ProviderChunk| match chunk {
            ProviderChunk::ThinkingDelta(delta) => {
                // Reasoning content (6.2): appended to the live mirror's
                // `thinking`, windowed with the same write-behind as content,
                // and surfaced as a real-time ThinkingDelta event. Status is
                // `Thinking`, not `Streaming` — the frontend maps
                // thinkingDelta → thinking and renders the expanded panel.
                {
                    let mut live = live_cell.lock().unwrap_or_else(|p| p.into_inner());
                    if let Some(assistant) = live.assistant.as_mut() {
                        assistant.thinking.push_str(&delta);
                        assistant.status = PersistedAssistantStatus::Thinking;
                    }
                }
                let now = Instant::now();
                {
                    let mut window = window_cell.lock().unwrap_or_else(|p| p.into_inner());
                    // Thinking rides the same window budget as content — a
                    // long reasoning block still flushes without its own
                    // byte cap.
                    window.bytes += delta.len();
                    let due = window.started.is_some_and(|started| {
                        now.saturating_duration_since(started) >= WRITE_BATCH_MAX_DELAY
                    }) || window.bytes >= WRITE_BATCH_MAX_BYTES;
                    window.started = Some(now);
                    if due {
                        window.bytes = 0;
                        let usage = window.usage.take();
                        let content = live_cell
                            .lock()
                            .unwrap_or_else(|p| p.into_inner())
                            .content
                            .clone();
                        let thinking = live_cell
                            .lock()
                            .unwrap_or_else(|p| p.into_inner())
                            .assistant
                            .as_ref()
                            .map(|snapshot| snapshot.thinking.clone());
                        let _ = write_tx.send(WriteMsg::Window(WindowWrite {
                            content: Some(content),
                            thinking,
                            usage,
                        }));
                    }
                }
                let live = live_cell.lock().unwrap_or_else(|p| p.into_inner()).clone();
                let dto = to_message_dto(&workspace_path, &conversation_id, &live);
                let _ = channel.send(StreamEventDto {
                    kind: ChatStreamingUpdateKindDto::ThinkingDelta,
                    message: dto,
                });
            }
            ProviderChunk::TextDelta(delta) => {
                {
                    let mut buffer = accumulated_cell.lock().unwrap_or_else(|p| p.into_inner());
                    buffer.push_str(&delta);
                }
                // Item 3: keep the in-memory mirror current and emit the
                // real-time event; the DB write is deferred to the background
                // writer. The live mirror APPENDS the delta (never replaces
                // with the turn cell): across turns the mirror keeps the
                // previous turns' text, so event content is monotonically
                // growing and the frontend's prefix validity checks hold. The
                // event must carry the streaming status (the baseline starts
                // `Pending`), so the mirror is updated before the DTO is
                // assembled — the same status/content the windowed write will
                // persist.
                {
                    let mut live = live_cell.lock().unwrap_or_else(|p| p.into_inner());
                    live.content.push_str(&delta);
                    if let Some(assistant) = live.assistant.as_mut() {
                        assistant.status = PersistedAssistantStatus::Streaming;
                    }
                }
                let now = Instant::now();
                {
                    let mut window = window_cell.lock().unwrap_or_else(|p| p.into_inner());
                    // The window opens with the first delta and stays open for
                    // at most `WRITE_BATCH_MAX_DELAY` (or until the byte cap).
                    // When a due window fires, this delta starts the next one
                    // at `now`.
                    window.bytes += delta.len();
                    let due = window.started.is_some_and(|started| {
                        now.saturating_duration_since(started) >= WRITE_BATCH_MAX_DELAY
                    }) || window.bytes >= WRITE_BATCH_MAX_BYTES;
                    window.started = Some(now);
                    if due {
                        window.bytes = 0;
                        let usage = window.usage.take();
                        let content = live_cell
                            .lock()
                            .unwrap_or_else(|p| p.into_inner())
                            .content
                            .clone();
                        let thinking = live_cell
                            .lock()
                            .unwrap_or_else(|p| p.into_inner())
                            .assistant
                            .as_ref()
                            .map(|snapshot| snapshot.thinking.clone());
                        let _ = write_tx.send(WriteMsg::Window(WindowWrite {
                            content: Some(content),
                            thinking,
                            usage,
                        }));
                    }
                }
                let live = live_cell.lock().unwrap_or_else(|p| p.into_inner()).clone();
                let dto = to_message_dto(&workspace_path, &conversation_id, &live);
                let _ = channel.send(StreamEventDto {
                    kind: ChatStreamingUpdateKindDto::ContentDelta,
                    message: dto,
                });
            }
            ProviderChunk::Usage {
                input_tokens,
                output_tokens,
                total_tokens,
            } => {
                {
                    let mut state = last_usage_cell.lock().unwrap_or_else(|p| p.into_inner());
                    *state = Some((input_tokens, output_tokens, total_tokens));
                }
                // Item 3: usage rides the same window as content — it is
                // accumulated into the pending window and persisted alongside
                // the next content flush (a bare usage send never reaches the
                // writer by itself).
                {
                    let mut live = live_cell.lock().unwrap_or_else(|p| p.into_inner());
                    if let Some(assistant) = live.assistant.as_mut() {
                        assistant.status = PersistedAssistantStatus::Streaming;
                        assistant.usage = Some(PersistedAssistantUsage {
                            input_tokens,
                            output_tokens,
                            total_tokens,
                            elapsed_ms: 0,
                        });
                    }
                }
                let mut window = window_cell.lock().unwrap_or_else(|p| p.into_inner());
                window.usage = Some((input_tokens, output_tokens, total_tokens));
                drop(window);
                let live = live_cell.lock().unwrap_or_else(|p| p.into_inner()).clone();
                let dto = to_message_dto(&workspace_path, &conversation_id, &live);
                let _ = channel.send(StreamEventDto {
                    kind: ChatStreamingUpdateKindDto::Usage,
                    message: dto,
                });
            }
            ProviderChunk::ToolCall {
                call_id,
                name,
                arguments,
            } => {
                // Collect for the loop; the tool is executed after this turn
                // (1.2) and its result re-fed.
                let mut calls = tool_calls.lock().unwrap_or_else(|p| p.into_inner());
                calls.push(ProviderToolCall {
                    id: call_id,
                    name,
                    arguments,
                });
            }
            ProviderChunk::StopReason(reason) => {
                // The provider's termination reason (`max_tokens` /
                // `length` / `tool_calls` / ...). Used to decide whether this
                // turn was truncated, in which case its tool calls are void.
                let mut slot = stop_reason_cell.lock().unwrap_or_else(|p| p.into_inner());
                *slot = Some(reason);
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

        // The single protocol dispatch lives in ProviderApis: the route's model
        // protocol selects the adapter, and the route snapshot is frozen for
        // the lifetime of this request.
        let provider_request = ProviderRequest {
            messages: messages.clone(),
            system: request.system.clone(),
            mode: request.mode.clone(),
            tools: request.tools.clone(),
        };
        // Persist the request payload for this turn (item 7a) before the call
        // goes out, so the snapshot captures exactly what will be sent.
        let _ = update_request_payload(
            &conn,
            &conversation_id,
            &assistant_message_id,
            &request_payload(&provider_request, &trigger_excerpt),
            None,
        );
        let latest_cancel = cancel_rx.clone();
        // Item 4: a 120s cap on each inter-byte gap (streaming has no fixed
        // total cadence), and automatic retry of output-free failures inside
        // ProviderApis.
        let result = ProviderApis::stream(
            &route,
            provider_request,
            latest_cancel,
            Some(STREAM_IDLE_TIMEOUT),
            &on_chunk,
        )
        .await;

        {
            let mut state = terminal_cell.lock().unwrap_or_else(|p| p.into_inner());
            settle_terminal_state(
                &mut state,
                cancel_signal.is_cancelled(),
                // Code-owned label only (never the HTTP body).
                result.as_ref().err().map(|error| error.to_string()),
            );
        }

        // Pull the accumulated turn state out of the interior-mutability cells.
        accumulated.push_str(&accumulated_cell.lock().unwrap_or_else(|p| p.into_inner()));
        if let Some(usage) = *last_usage_cell.lock().unwrap_or_else(|p| p.into_inner()) {
            last_usage_state = Some(usage);
        }
        let stop_reason = stop_reason_cell.lock().unwrap_or_else(|p| p.into_inner()).clone();

        // Carry the turn's terminal decision into the loop-carried state.
        let turn_terminal = {
            let state = terminal_cell.lock().unwrap_or_else(|p| p.into_inner());
            (state.0, state.1.clone())
        };

        // If the model asked for tools, execute them and loop for the next
        // turn. Otherwise this was the terminal turn.
        // The guard is scoped tightly so it is dropped before any `.await`
        // in the loop body below (the future must stay `Send`).
        let collected = {
            let mut calls = tool_calls.lock().unwrap_or_else(|p| p.into_inner());
            let collected = calls.drain(..).collect::<Vec<_>>();
            drop(calls);
            collected
        };

        // A provider error or user stop means nothing else runs — terminate
        // even if calls were collected (the turn died before answering them).
        let (terminal_status, terminal_error) = turn_terminal;
        let truncated = stop_reason
            .as_deref()
            .is_some_and(is_truncation_reason);
        if collected.is_empty()
            || terminal_status != PersistedAssistantStatus::Completed
            || result.is_err()
        {
            final_content = accumulated.clone();
            last_usage = last_usage_state;
            final_stop_reason = stop_reason;
            finished_terminal = (terminal_status, terminal_error);
            break;
        }

        // A truncated turn must not execute its tool calls (item 2): streamed
        // tool arguments can parse and validate while being silently
        // incomplete, so running them is dangerous (pi's experience). The
        // calls are voided — persisted as failed, never executed, never
        // re-fed — and the turn ends `completed` with its visible text, so
        // the user can see what was produced and retry manually. We do not
        // auto-retry: the output limit is unchanged, so a retry would only
        // truncate again (an infinite loop).
        if truncated {
            void_tool_calls_on_truncation(
                &conn,
                &conversation_id,
                &assistant_message_id,
                &collected,
                stop_reason.as_deref(),
            );
            final_content = accumulated.clone();
            last_usage = last_usage_state;
            final_stop_reason = stop_reason;
            finished_terminal = (PersistedAssistantStatus::Completed, None);
            break;
        }

        // Append the assistant turn with its tool calls, then execute each
        // call and re-feed its result into the request surface for the next
        // round (1.2 loop body; 1.3 approval + execution live here). Before
        // the first tool write (`upsert_tool_call`) happens, the current
        // window must be on disk so the tool call patches apply on top of the
        // latest content — flush the pending window (if any) and wait for the
        // writer to drain it.
        flush_window(&write_tx, &window_cell, &live_cell).await;
        messages.push(ProviderMessage::assistant_with_tool_calls(
            accumulated.clone(),
            collected.clone(),
        ));
        for call in &collected {
            let permission = tool_permissions
                .get(&call.name)
                .map(|p| p.as_str())
                .unwrap_or("allow-always");
            // 1.3 approval gate: `ask` parks the stream until the user
            // decides; `allow-always` (and any tool without a recorded
            // permission) executes directly. `deny` never arrives here —
            // 1.1c excluded denied tools from the catalog before the request.
            //
            // Every call is persisted (`upsert_tool_call`) through its
            // lifecycle so the UI panel (`ChatToolCallPanel`) renders it from
            // the assistant snapshot with the matching status/result.
            let now = Utc::now().to_rfc3339();
            if permission == "ask" {
                let (tx, rx) = watch::channel(None);
                approvals
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .insert(assistant_message_id.clone(), tx);
                let _ = channel.send(StreamEventDto {
                    kind: ChatStreamingUpdateKindDto::ToolRequested,
                    message: message_dto_for_scope(
                        &workspace_path,
                        &conversation_id,
                        &conn,
                        &assistant_message_id,
                    ),
                });
                // The gate is persisted with the requested status until the
                // user decides.
                upsert_tool_call(
                    &conn,
                    &conversation_id,
                    &assistant_message_id,
                    persisted_tool_call("", call, PersistedToolCallStatus::AwaitingApproval, &now),
                );
                // Wait for the decision (or cancel/stop while parked).
                let mut rx = rx;
                let decided = loop {
                    if cancel_signal.is_cancelled() {
                        break None;
                    }
                    if rx.borrow().is_some() {
                        break *rx.borrow();
                    }
                    if rx.changed().await.is_err() {
                        break None;
                    }
                    if let Some(value) = *rx.borrow() {
                        break Some(value);
                    }
                };
                match decided {
                    Some(true) => {
                        let _ = channel.send(StreamEventDto {
                            kind: ChatStreamingUpdateKindDto::ToolApproved,
                            message: message_dto_for_scope(
                                &workspace_path,
                                &conversation_id,
                                &conn,
                                &assistant_message_id,
                            ),
                        });
                        // Execute, then persist the approved + result state.
                        upsert_tool_call(
                            &conn,
                            &conversation_id,
                            &assistant_message_id,
                            persisted_tool_call("", call, PersistedToolCallStatus::Running, &now),
                        );
                        let output = execute_tool(&workspace_path, call);
                        messages.push(ProviderMessage::tool_result(&call.id, output.clone()));
                        let result = parse_tool_result(output);
                        upsert_tool_call(
                            &conn,
                            &conversation_id,
                            &assistant_message_id,
                            PersistedToolCall {
                                status: PersistedToolCallStatus::Succeeded,
                                ended_at: Some(Utc::now().to_rfc3339()),
                                result: Some(result),
                                ..persisted_tool_call(
                                    "",
                                    call,
                                    PersistedToolCallStatus::Succeeded,
                                    &now,
                                )
                            },
                        );
                        let _ = channel.send(StreamEventDto {
                            kind: ChatStreamingUpdateKindDto::ToolSucceeded,
                            message: message_dto_for_scope(
                                &workspace_path,
                                &conversation_id,
                                &conn,
                                &assistant_message_id,
                            ),
                        });
                    }
                    Some(false) => {
                        let _ = channel.send(StreamEventDto {
                            kind: ChatStreamingUpdateKindDto::ToolRejected,
                            message: message_dto_for_scope(
                                &workspace_path,
                                &conversation_id,
                                &conn,
                                &assistant_message_id,
                            ),
                        });
                        messages.push(ProviderMessage::tool_result(
                            &call.id,
                            r#"{"error":"tool call rejected by the user","denied":true}"#,
                        ));
                        upsert_tool_call(
                            &conn,
                            &conversation_id,
                            &assistant_message_id,
                            PersistedToolCall {
                                status: PersistedToolCallStatus::Rejected,
                                decided_at: Some(Utc::now().to_rfc3339()),
                                ..persisted_tool_call(
                                    "",
                                    call,
                                    PersistedToolCallStatus::Rejected,
                                    &now,
                                )
                            },
                        );
                    }
                    None => {
                        // Gate dropped (stop/cancel); terminate the run.
                        gate_dropped = true;
                    }
                }
                if gate_dropped {
                    break;
                }
            } else {
                let _ = channel.send(StreamEventDto {
                    kind: ChatStreamingUpdateKindDto::ToolStarted,
                    message: message_dto_for_scope(
                        &workspace_path,
                        &conversation_id,
                        &conn,
                        &assistant_message_id,
                    ),
                });
                upsert_tool_call(
                    &conn,
                    &conversation_id,
                    &assistant_message_id,
                    persisted_tool_call("", call, PersistedToolCallStatus::Running, &now),
                );
                let output = execute_tool(&workspace_path, call);
                messages.push(ProviderMessage::tool_result(&call.id, output.clone()));
                let result = parse_tool_result(output);
                upsert_tool_call(
                    &conn,
                    &conversation_id,
                    &assistant_message_id,
                    PersistedToolCall {
                        status: PersistedToolCallStatus::Succeeded,
                        ended_at: Some(Utc::now().to_rfc3339()),
                        result: Some(result),
                        ..persisted_tool_call(
                            "",
                            call,
                            PersistedToolCallStatus::Succeeded,
                            &now,
                        )
                    },
                );
                let _ = channel.send(StreamEventDto {
                    kind: ChatStreamingUpdateKindDto::ToolSucceeded,
                    message: message_dto_for_scope(
                        &workspace_path,
                        &conversation_id,
                        &conn,
                        &assistant_message_id,
                    ),
                });
            }
        }
        accumulated.clear();

        // The loop iteration ends. A dropped gate (stop/cancel while parked at
        // an approval) collapses to the terminal state and exits.
        if gate_dropped {
            final_content = accumulated.clone();
            last_usage = last_usage_state;
            final_stop_reason = stop_reason;
            finished_terminal = (PersistedAssistantStatus::Stopped, None);
            break;
        }
    }

    // Finalize: persist terminal status + emit the matching event. The
    // windowed writer may still hold one unpersisted window; flush it first
    // so the terminal write is the single authoritative final state (item 3:
    // the terminal write is the forced flush point), then tear down the
    // writer.
    flush_barrier(&write_tx).await;
    drop(write_tx);
    let _ = writer.await;
    let (terminal_status, terminal_error) = finished_terminal;
    let finalized = update_assistant(
        &conn,
        &conversation_id,
        &assistant_message_id,
        terminal_status,
        Some(&final_content),
        last_usage,
        terminal_error.clone(),
    );
    // Persist the provider's termination reason for the final turn (item 2)
    // after the terminal write: a narrow patch that touches only
    // `stop_reason`, so it never races the write above or clobbers the
    // terminal status/content/usage/error. Skipped when the provider never
    // reported a reason (the snapshot keeps the field absent).
    if let Some(reason) = &final_stop_reason {
        let _ = update_stop_reason(&conn, &conversation_id, &assistant_message_id, reason);
    }
    // Re-read after the stop-reason patch so the emitted terminal event (and
    // result DTO) carries the field, not just the pre-patch snapshot.
    let message = read_one_message(&conn, &conversation_id, &assistant_message_id).or(finalized);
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

/// Render the current assistant message DTO for one scope, for tool events.
fn message_dto_for_scope(
    workspace_path: &str,
    conversation_id: &str,
    conn: &Arc<Mutex<Connection>>,
    assistant_message_id: &str,
) -> crate::services::chat_streaming::ChatMessageDto {
    read_one_message(conn, conversation_id, assistant_message_id)
        .map(|message| {
            crate::services::chat_streaming::to_message_dto(
                workspace_path,
                conversation_id,
                &message,
            )
        })
        .unwrap_or_else(|| crate::services::chat_streaming::ChatMessageDto {
            id: assistant_message_id.to_string(),
            workspace_path: workspace_path.to_string(),
            conversation_id: conversation_id.to_string(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: String::new(),
            sequence: 0,
            assistant: None,
            attachments: None,
        })
}

/// Build a `PersistedToolCall` from a provider call, tying it to the current
/// run and attempt. `approval_reason` is the model-facing surface for
/// decisions; `input_fields` are the parsed arguments (empty for simulated
/// tools).
fn persisted_tool_call(
    run_id: &str,
    call: &ProviderToolCall,
    status: PersistedToolCallStatus,
    now: &str,
) -> PersistedToolCall {
    let arguments = serde_json::from_str::<serde_json::Value>(&call.arguments)
        .unwrap_or(serde_json::Value::Object(Default::default()));
    let input_fields = match arguments {
        serde_json::Value::Object(map) => map
            .into_iter()
            .map(|(name, value)| PersistedToolInputField {
                label: name.clone(),
                name,
                value: value.to_string(),
                sensitive: false,
            })
            .collect::<Vec<_>>(),
        _ => Vec::new(),
    };
    PersistedToolCall {
        id: call.id.clone(),
        assistant_message_id: String::new(),
        run_id: run_id.to_string(),
        attempt: 1,
        tool: PersistedToolDefinition {
            id: call.name.clone(),
            label: call.name.clone(),
            description: String::new(),
        },
        input_fields,
        approval_reason: String::new(),
        status,
        requested_at: now.to_string(),
        decided_at: None,
        started_at: None,
        ended_at: None,
        result: None,
    }
}

/// Execute one tool call (1.3, simulated).
///
/// The real backends (filesystem store, terminal process, MCP client, network)
/// are outside item 1's scope — this executor returns deterministic fixture
/// results for the tool ids defined by `system_tools` plus the seeded MCP
/// fixtures, so the agent loop can round-trip a full tool turn end to end.
/// Arguments are parsed defensively: malformed JSON yields an error result
/// (the call is still answerable) rather than panicking the stream.
fn execute_tool(workspace_path: &str, call: &ProviderToolCall) -> String {
    let args: serde_json::Value = serde_json::from_str(&call.arguments)
        .unwrap_or(serde_json::Value::Object(Default::default()));
    // Every result is code-owned fixture text; the real tool backends will
    // replace these arms when they land.
    let body = match call.name.as_str() {
        "workspace.inspect" => serde_json::json!({
            "workspacePath": workspace_path,
            "kind": "git",
            "fileCount": 128,
            "language": "typescript",
        }),
        "filesystem.read" => {
            let path = args.get("path").and_then(|v| v.as_str()).unwrap_or("<none>");
            serde_json::json!({
                "path": path,
                "content": "// simulated file content\n// (item 1.3 executor: deterministic fixture, not the real store)\n",
                "truncated": false,
            })
        }
        "filesystem.write" => {
            let path = args.get("path").and_then(|v| v.as_str()).unwrap_or("<none>");
            serde_json::json!({
                "path": path,
                "bytesWritten": 0,
                "status": "simulated (not persisted)",
            })
        }
        "terminal.exec" => serde_json::json!({
            "command": args.get("command").and_then(|v| v.as_str()).unwrap_or("<none>"),
            "exitCode": 0,
            "stdout": "simulated terminal output (no host process was started)\n",
            "stderr": "",
        }),
        "network.request" => serde_json::json!({
            "url": args.get("url").and_then(|v| v.as_str()).unwrap_or("<none>"),
            "status": 200,
            "body": "{\"simulated\": true}",
        }),
        "mcp.call" => serde_json::json!({
            "serverId": args.get("serverId").and_then(|v| v.as_str()).unwrap_or("<none>"),
            "tool": args.get("tool").and_then(|v| v.as_str()).unwrap_or("<none>"),
            "result": { "simulated": true },
        }),
        "repository.inspect" => serde_json::json!({
            "path": args.get("path").and_then(|v| v.as_str()).unwrap_or("<none>"),
            "detail": "simulated repository inspection (MCP fixture)",
            "files": [],
        }),
        "schema.compare" => serde_json::json!({
            "baseline": args.get("baseline").and_then(|v| v.as_str()).unwrap_or("<none>"),
            "candidate": args.get("candidate").and_then(|v| v.as_str()).unwrap_or("<none>"),
            "unchanged": true,
        }),
        other => serde_json::json!({
            "error": format!("tool not implemented by the simulated executor: {other}"),
        }),
    };
    serde_json::to_string(&body).unwrap_or_else(|_| r#"{"error":"result serialization failed"}"#.to_string())
}

/// Convert a tool-output JSON string into the persisted result shape the UI
/// panel renders. An `error` key (or an "error" substring in the payload)
/// maps to a failed result; everything else is a success with the output kept
/// verbatim.
fn parse_tool_result(output: String) -> PersistedToolResult {
    let parsed = serde_json::from_str::<serde_json::Value>(&output).unwrap_or_default();
    let has_error = parsed.get("error").is_some();
    PersistedToolResult {
        kind: if has_error {
            PersistedToolResultKind::Error
        } else {
            PersistedToolResultKind::Success
        },
        summary: if has_error {
            parsed
                .get("error")
                .and_then(|v| v.as_str())
                .unwrap_or("tool call failed")
                .to_string()
        } else {
            "tool call completed".to_string()
        },
        output: Some(output.clone()),
        error: has_error.then(|| {
            parsed
                .get("error")
                .and_then(|v| v.as_str())
                .unwrap_or("tool call failed")
                .to_string()
        }),
        duration_ms: 0,
    }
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
            return Err(anyhow!(
                "streaming operation ended without a terminal result"
            ));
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
// Streaming write-behind (item 3)
//
// Text deltas are accumulated in memory and persisted on a bounded cadence by
// a background writer task instead of synchronously from the provider chunk
// callback. Mirrors dsh's `SessionWriteBehind` (time-window batching +
// explicit flush barrier): the provider stream never blocks on the database,
// and every transcript read / context-budget read gets the lock back.
//
// The event channel stays real-time — event DTOs are built from the in-memory
// snapshot, never by re-reading the database — so the frontend's per-delta
// prefix validity checks are unaffected. Only the database write is batched.
// ---------------------------------------------------------------------------

/// Maximum intentional batching wait after an idle window receives work,
/// before the background writer persists whatever has accumulated
/// (item 3.1). Matches dsh's `DEFAULT_WRITE_BATCH_MAX_DELAY_MS = 200`.
const WRITE_BATCH_MAX_DELAY: Duration = Duration::from_millis(200);

/// Bytes of accumulated delta text that force a window flush even when the
/// time budget has not elapsed (item 3.1, time-or-bytes first-to-fire). A
/// slow model otherwise accumulates a full quote under a pure 200ms window.
const WRITE_BATCH_MAX_BYTES: usize = 64 * 1024;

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
/// Append (or replace) one tool call in the assistant snapshot's persisted
/// `tool_calls` list. The UI renders each entry through `ChatToolCallPanel`,
/// so every call the loop executes is recorded here with its lifecycle status
/// and, once finished, its result.
fn upsert_tool_call(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    assistant_message_id: &str,
    call: PersistedToolCall,
) -> Option<PersistedChatMessage> {
    let result: Result<Option<PersistedChatMessage>> = (|| {
        let mut guard = lock_conn(conn)?;
        let tx = guard
            .transaction()
            .context("start tool-call update transaction")?;
        let messages_json: Option<String> = tx
            .query_row(
                "SELECT messages_json FROM chatHistorySegment
                 WHERE conversation_id = ?1 AND segment_index = 0",
                params![conversation_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .context("query tool-call segment")?;
        let mut messages: Vec<PersistedChatMessage> = match messages_json {
            Some(json) if !json.trim().is_empty() => {
                serde_json::from_str(&json).context("parse tool-call segment messages")?
            }
            _ => Vec::new(),
        };
        let message = messages
            .iter_mut()
            .find(|m| {
                m.id == assistant_message_id && m.role == PersistedChatRole::Assistant
            })
            .ok_or_else(|| anyhow!("assistant message not found"))?;
        let snapshot = message
            .assistant
            .as_mut()
            .ok_or_else(|| anyhow!("assistant snapshot missing"))?;
        let calls = snapshot.tool_calls.get_or_insert_with(Vec::new);
        if let Some(existing) = calls.iter_mut().find(|c| c.id == call.id) {
            *existing = call;
        } else {
            calls.push(call);
        }
        // Drop the message borrows before serializing the whole vec.
        let updated = messages.clone();
        let serialized =
            serde_json::to_string(&updated).context("serialize tool-call segment messages")?;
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
                updated.len() as i64,
                Utc::now().to_rfc3339(),
            ],
        )
        .context("upsert tool-call segment")?;
        tx.commit().context("commit tool-call segment update")?;
        // Return the assistant message with its updated tool calls.
        Ok(updated
            .into_iter()
            .find(|m| m.id == assistant_message_id))
    })();
    result.unwrap_or(None)
}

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
                let elapsed_ms =
                    elapsed_milliseconds(&snapshot.started_at, snapshot.ended_at.as_deref());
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

/// One message on the run's write-behind channel (item 3). `Window` carries
/// one accumulated batch snapshot; `Flush` is the write barrier that the
/// writer acks after draining everything sent before it — the dsh
/// `SessionWriteBehind.flush()` semantics.
enum WriteMsg {
    Window(WindowWrite),
    Flush(tokio::sync::oneshot::Sender<()>),
}

/// One batched write handed to the background writer (item 3). Sending the
/// latest snapshot rather than a delta keeps the writer merge-free: the
/// callback always writes the full current content, so overlapping writes
/// simply replace each other without any reconciliation.
struct WindowWrite {
    content: Option<String>,
    thinking: Option<String>,
    usage: Option<(i64, i64, i64)>,
}

/// Accumulator for the not-yet-persisted stream (item 3, the dsh design's
/// `PendingWindow`). `started` is when the current window began (the first
/// due window opened implicitly by the first delta), `bytes` the content
/// bytes accumulated since, and `usage` the latest usage frame seen. The
/// time-or-bytes budget is checked on the chunk-callback side (first to
/// fire), matching `DEFAULT_WRITE_BATCH_MAX_DELAY_MS = 200` and the byte
/// cap: a slow model otherwise accumulates a full quote under a pure 200ms
/// window.
#[derive(Default)]
struct PendingWindow {
    started: Option<Instant>,
    bytes: usize,
    usage: Option<(i64, i64, i64)>,
}

/// Flush the pending window to the writer and wait for it to land on disk:
/// emits the accumulated snapshot as a window message, then sends a flush
/// barrier and awaits the writer's ack (a caller that must read the
/// persisted state — tool writes, the terminal write — sees the latest
/// content after it returns). The window cell is taken empty so a
/// subsequent delta opens a fresh window.
async fn flush_window(
    write_tx: &mpsc::UnboundedSender<WriteMsg>,
    window_cell: &Arc<Mutex<PendingWindow>>,
    live_cell: &Arc<Mutex<PersistedChatMessage>>,
) {
    // Both cells converge on the same snapshot: the live mirror is the
    // current content, the window cell decides whether that content is still
    // unpersisted. Lock order is live → window everywhere (see on_chunk).
    let pending = {
        let mut window = window_cell.lock().unwrap_or_else(|p| p.into_inner());
        let content = if window.started.is_some() {
            let live = live_cell.lock().unwrap_or_else(|p| p.into_inner());
            // Thinking rides the same window as content: capture it in the
            // same snapshot so the writer persists both together (6.2).
            let thinking = live
                .assistant
                .as_ref()
                .map(|snapshot| snapshot.thinking.clone());
            Some((live.content.clone(), thinking))
        } else {
            None
        };
        window.started = None;
        window.bytes = 0;
        let (content, thinking) = content.unzip();
        // The window opened → both are Some; preserve the inner `None` when
        // the mirror has no thinking yet (thinking arrives before content).
        WindowWrite {
            content,
            thinking: thinking.flatten(),
            usage: window.usage.take(),
        }
    };
    if pending.content.is_some() || pending.thinking.is_some() || pending.usage.is_some() {
        let _ = write_tx.send(WriteMsg::Window(pending));
    }
    flush_barrier(write_tx).await;
}

/// Send a flush barrier and wait for the writer to drain everything already
/// on the channel (item 3). The ack arrives only after the writer has also
/// processed the window messages sent before it, so after this returns, the
/// database reflects every deltas observed so far. The channel is never
/// closed here — the barrier is a durable checkpoint, not a teardown.
async fn flush_barrier(write_tx: &mpsc::UnboundedSender<WriteMsg>) {
    let (done, acked) = oneshot::channel();
    if write_tx.send(WriteMsg::Flush(done)).is_ok() {
        let _ = acked.await;
    }
}

/// Persist one accumulated window onto the assistant message (item 3). Uses
/// the same transactional narrow-update shape as `update_assistant` but is
/// called by the background writer, so the lock is held only for the batched
/// write — never per delta from the provider callback. Failing writes are
/// swallowed: the terminal `update_assistant` at the end of the turn always
/// carries the authoritative final content.
fn update_window(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    assistant_message_id: &str,
    write: WindowWrite,
) {
    let result: Result<()> = (|| {
        let mut guard = lock_conn(conn)?;
        let tx = guard
            .transaction()
            .context("start window update transaction")?;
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
        let message = messages
            .iter_mut()
            .find(|m| m.id == assistant_message_id && m.role == PersistedChatRole::Assistant)
            .ok_or_else(|| anyhow!("assistant message not found"))?;
        if let Some(new_content) = write.content.as_deref() {
            message.content = new_content.to_string();
        }
        if let Some(new_thinking) = write.thinking.as_deref() {
            if let Some(assistant) = message.assistant.as_mut() {
                assistant.thinking = new_thinking.to_string();
            }
        }
        if let Some(assistant) = message.assistant.as_mut() {
            assistant.status = PersistedAssistantStatus::Streaming;
            assistant.updated_at = now.clone();
            assistant.ended_at = None;
            if let Some((input, output, total)) = write.usage {
                let elapsed_ms =
                    elapsed_milliseconds(&assistant.started_at, assistant.ended_at.as_deref());
                assistant.usage = Some(PersistedAssistantUsage {
                    input_tokens: input,
                    output_tokens: output,
                    total_tokens: total,
                    elapsed_ms,
                });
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
        tx.commit().context("commit window update transaction")?;
        Ok(())
    })();
    // The streaming window is never load-bearing on errors: the stream stays
    // real-time regardless, and the terminal `update_assistant` carries the
    // authoritative final content. Track failures only in the log, with
    // code-owned labels (never provider data).
    if let Err(error) = result {
        tracing::warn!(target: "chat_streaming", operation = "window", error = %error, "write-behind window failed");
    }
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

/// Build the model-visible request surface for a new attempt.
///
/// A completed checkpoint replaces all messages up to its boundary with one
/// durable summary message. The current trigger is always placed last (and is
/// removed from its sequence position first), while an in-flight/empty
/// assistant placeholder is excluded. This mirrors dsh's `deriveMessages()`
/// rule: only the visible surface is sent to the provider.
///
/// This is the 1.7 typed seam: the function returns the entire
/// `ProviderRequest` (system + messages + tools) in one assembly pass, so
/// both call sites stop carving up the request shape themselves. The `tools`
/// argument is the per-workspace aggregate from the tool catalog (1.1a).
fn build_request_messages(
    conn: &Arc<Mutex<Connection>>,
    attachment_store: &AttachmentStore,
    conversation_id: &str,
    trigger_message_id: &str,
    excluded_message_id: Option<&str>,
    tool_catalog: &crate::services::tool_catalog::ToolCatalog,
) -> Result<ProviderRequest> {
    // Read transcript and checkpoint under the same database lock so a
    // concurrent compaction cannot pair an old message surface with a newer
    // boundary (or vice versa).
    let (messages, boundary, summary, retained_facts): (
        Vec<PersistedChatMessage>,
        i64,
        Option<String>,
        Vec<String>,
    ) = {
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
                "SELECT compacted_through_sequence, summary, retained_facts_json
                 FROM chat_context_checkpoint
                 WHERE conversation_id = ?1 AND status = 'completed'
                 ORDER BY generation DESC LIMIT 1",
                params![conversation_id],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<String>>(2)?,
                    ))
                },
            )
            .optional()
            .context("query latest chat context checkpoint")?;
        let (boundary, summary, retained_facts) = match checkpoint {
            Some(values) => (
                values.0,
                values.1,
                parse_retained_facts(values.2.as_deref()),
            ),
            None => (0, None, Vec::new()),
        };
        (messages, boundary, summary, retained_facts)
    };

    let trigger = messages
        .iter()
        .find(|message| message.id == trigger_message_id && message.role == PersistedChatRole::User)
        .ok_or_else(|| ServiceError::not_found("message", "Trigger user message not found"))?;

    let mut result = Vec::new();
    if let Some(summary) = summary.filter(|value| !value.trim().is_empty()) {
        result.push(ProviderMessage::text(
            "user",
            format!(
                "[Compacted conversation context]\n{summary}{}",
                retained_facts_section(&retained_facts)
            ),
        ));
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
        let mut provider_message = ProviderMessage::text(role, message.content.clone());
        if message.role == PersistedChatRole::User {
            provider_message.image_blocks = resolve_image_blocks(attachment_store, message);
        }
        result.push(provider_message);
    }

    result.push(ProviderMessage::text("user", trigger.content.clone()));
    Ok(ProviderRequest {
        messages: result,
        system: Some(build_system_prompt(tool_catalog)),
        mode: "agent".to_string(),
        tools: tool_catalog.tools.clone(),
    })
}

/// Resolve a persisted user message's attachment refs into provider image
/// blocks. Failures quarantine individually: a missing or corrupt object
/// drops that image but never the whole request.
fn resolve_image_blocks(
    store: &AttachmentStore,
    message: &PersistedChatMessage,
) -> Vec<ProviderImageBlock> {
    let Some(attachments) = &message.attachments else {
        return Vec::new();
    };
    // Sample at most MAX_MESSAGE_IMAGES; the composer already caps candidates
    // at MAX_COMPOSER_ATTACHMENTS (4), this is the hard provider-agnostic cap.
    attachments
        .iter()
        .take(crate::services::attachment::MAX_MESSAGE_IMAGES)
        .filter_map(|attachment| {
            let reference = store.resolve_ref(attachment.content_address()).ok()?;
            let bytes = store.read_image(&reference).ok()?;
            Some(ProviderImageBlock {
                media_type: reference.media_type.as_mime().to_string(),
                bytes,
            })
        })
        .collect()
}

/// Map the assembled request surface into the read-only payload persisted on
/// the assistant snapshot (item 7a). This is the transforms' "source of truth":
/// `system` verbatim, mode, tool availability, and per-message role + excerpt
/// so both the dev inspector (7b) and the user summary (7c) read the same
/// projection of what was actually sent.
fn request_payload(request: &ProviderRequest, trigger_excerpt: &str) -> PersistedRequestPayload {
    PersistedRequestPayload {
        attempt: None,
        turn_index: None,
        phase: None,
        provider_id: None,
        model_id: None,
        system: request.system.clone(),
        mode: request.mode.clone(),
        tools: request
            .tools
            .iter()
            .map(|tool| PersistedRequestTool {
                name: tool.name.clone(),
                description: tool.description.clone(),
                has_schema: !tool.input_schema.is_null(),
            })
            .collect(),
        messages: request
            .messages
            .iter()
            .map(|message| PersistedRequestMessage {
                role: message.role.clone(),
                content_excerpt: excerpt(&message.content),
                tool_call_count: message.tool_calls.len() as i64,
            })
            .collect(),
        trigger_excerpt: excerpt(trigger_excerpt),
    }
}

fn excerpt(content: &str) -> String {
    const MAX_EXCERPT_CHARS: usize = 120;
    if content.chars().count() <= MAX_EXCERPT_CHARS {
        content.to_string()
    } else {
        let mut slice: String = content.chars().take(MAX_EXCERPT_CHARS).collect();
        slice.push('…');
        slice
    }
}

/// Parse `retained_facts_json` (a JSON string array) into the fact list.
/// Malformed / absent / empty values degrade to no facts — a compaction that
/// produced a bad facts column must not fail the request it compacted.
fn parse_retained_facts(raw: Option<&str>) -> Vec<String> {
    let Some(raw) = raw else {
        return Vec::new();
    };
    if raw.trim().is_empty() {
        return Vec::new();
    }
    serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
}

/// The `- fact` lines appended below a compacted summary. Empty when no facts.
fn retained_facts_section(facts: &[String]) -> String {
    if facts.is_empty() {
        return String::new();
    }
    let mut out = String::from("\n\nRetained facts:\n");
    for fact in facts {
        if !fact.trim().is_empty() {
            out.push_str("- ");
            out.push_str(fact.trim());
            out.push('\n');
        }
    }
    if out.ends_with("Retained facts:\n") {
        return String::new();
    }
    out
}

/// Persist every collected tool call of a truncated turn as failed (item 2).
///
/// The calls are voided — never executed, never re-fed — because streamed
/// tool arguments can parse and validate while being silently incomplete.
/// Extracted from the `run_stream` truncation branch so the behavior is
/// unit-testable without a live provider or Tauri channel.
fn void_tool_calls_on_truncation(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    assistant_message_id: &str,
    collected: &[ProviderToolCall],
    stop_reason: Option<&str>,
) {
    let now = Utc::now().to_rfc3339();
    for call in collected {
        upsert_tool_call(
            conn,
            conversation_id,
            assistant_message_id,
            PersistedToolCall {
                status: PersistedToolCallStatus::Failed,
                ended_at: Some(now.clone()),
                result: Some(PersistedToolResult {
                    kind: PersistedToolResultKind::Error,
                    summary: "响应被截断，工具调用已作废".to_string(),
                    // Code-owned tail only; never the raw provider error body.
                    output: Some(format!(
                        "provider stop_reason: {}",
                        stop_reason.unwrap_or("unknown")
                    )),
                    error: Some("turn truncated: tool call voided".to_string()),
                    duration_ms: 0,
                }),
                ..persisted_tool_call("", call, PersistedToolCallStatus::Failed, &now)
            },
        );
    }
}

/// Persist the request payload onto the assistant snapshot for the current
/// turn (item 7).
///
/// This is a narrow update: it only touches `snapshot.request_payload` (and
/// optionally the status, used at the terminal write) and leaves content /
/// usage / error alone, so the per-turn write never races with the streaming
/// delta writer or clobbers the terminal state.
fn update_request_payload(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    assistant_message_id: &str,
    payload: &PersistedRequestPayload,
    status: Option<PersistedAssistantStatus>,
) -> Result<()> {
    let mut guard = lock_conn(conn)?;
    let tx = guard
        .transaction()
        .context("start request payload update transaction")?;
    let messages_json: Option<String> = tx
        .query_row(
            "SELECT messages_json FROM chatHistorySegment
             WHERE conversation_id = ?1 AND segment_index = 0",
            params![conversation_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .context("query request payload segment")?;
    let mut messages: Vec<PersistedChatMessage> = match messages_json {
        Some(json) if !json.trim().is_empty() => {
            serde_json::from_str(&json).context("parse request payload segment messages")?
        }
        _ => Vec::new(),
    };
    let message = messages
        .iter_mut()
        .find(|m| m.id == assistant_message_id && m.role == PersistedChatRole::Assistant)
        .ok_or_else(|| anyhow!("assistant message not found"))?;
    let snapshot = message
        .assistant
        .as_mut()
        .ok_or_else(|| anyhow!("assistant snapshot missing"))?;
    snapshot.request_payload = Some(payload.clone());
    if let Some(status) = status {
        let now = Utc::now().to_rfc3339();
        snapshot.status = status;
        snapshot.updated_at = now.clone();
        if matches!(
            status,
            PersistedAssistantStatus::Completed
                | PersistedAssistantStatus::Stopped
                | PersistedAssistantStatus::Failed
        ) {
            snapshot.ended_at = Some(now);
        }
    }
    let updated = messages.clone();
    let serialized =
        serde_json::to_string(&updated).context("serialize request payload segment messages")?;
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
            updated.len() as i64,
            Utc::now().to_rfc3339(),
        ],
    )
    .context("upsert request payload segment")?;
    tx.commit().context("commit request payload segment update")?;
    Ok(())
}

/// Persist the provider's termination reason onto the assistant snapshot
/// (item 2).
///
/// Like [`update_request_payload`], this is a narrow update that only touches
/// `snapshot.stop_reason` and leaves content / status / usage / error alone.
/// Called once after the terminal write, so it never races the streaming
/// delta writer.
fn update_stop_reason(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    assistant_message_id: &str,
    reason: &str,
) -> Result<()> {
    let mut guard = lock_conn(conn)?;
    let tx = guard
        .transaction()
        .context("start stop reason update transaction")?;
    let messages_json: Option<String> = tx
        .query_row(
            "SELECT messages_json FROM chatHistorySegment
             WHERE conversation_id = ?1 AND segment_index = 0",
            params![conversation_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .context("query stop reason segment")?;
    let mut messages: Vec<PersistedChatMessage> = match messages_json {
        Some(json) if !json.trim().is_empty() => {
            serde_json::from_str(&json).context("parse stop reason segment messages")?
        }
        _ => Vec::new(),
    };
    let message = messages
        .iter_mut()
        .find(|m| m.id == assistant_message_id && m.role == PersistedChatRole::Assistant)
        .ok_or_else(|| anyhow!("assistant message not found"))?;
    let snapshot = message
        .assistant
        .as_mut()
        .ok_or_else(|| anyhow!("assistant snapshot missing"))?;
    snapshot.stop_reason = Some(reason.to_string());
    let updated = messages.clone();
    let serialized = serde_json::to_string(&updated).context("serialize stop reason segment messages")?;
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
            updated.len() as i64,
            Utc::now().to_rfc3339(),
        ],
    )
    .context("upsert stop reason segment")?;
    tx.commit().context("commit stop reason segment update")?;
    Ok(())
}

/// Build the stable system prompt (1.6).
///
/// The system section carries only content that changes slowly: the agent's
/// role, the workspace identity, and the tool list the model can call.
/// Everything volatile (the current task, transcript-derived facts,
/// compaction summaries) rides in user-role messages instead, so the system
/// section's token prefix stays stable for prompt caching (item 6) while the
/// volatile surface is free to change every request.
fn build_system_prompt(tool_catalog: &crate::services::tool_catalog::ToolCatalog) -> String {
    let mut tools = tool_catalog
        .tools
        .iter()
        .map(|tool| tool.name.as_str())
        .collect::<Vec<_>>();
    tools.sort_unstable();
    let tool_list = if tools.is_empty() {
        "(none)".to_string()
    } else {
        tools.join(", ")
    };
    format!(
        "You are NonaCode, a coding assistant working inside the user's editor.\n\
         Workspace: {}\n\
         Available tools: {}\n\
         \n\
         Rules:\n\
         - Answer in the language the user writes in.\n\
         - When a task needs files, terminals, or network access, use the tool \
         that matches the request. Do not fabricate tool results.\n\
         - If a tool asks for approval, wait for the user's decision before \
         continuing.\n\
         - Keep responses focused; explain decisions briefly unless asked for \
         detail.",
        tool_catalog.workspace_path, tool_list
    )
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
    use crate::model_protocol_catalog::ModelProtocol;
    use crate::services::provider_api::ProviderTool;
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
            // Route resolution loads the decrypted credential up front (it
            // fails closed before any network I/O), so the fixture providers
            // carry test credentials.
            crate::services::keystore::Keystore::store_credential(
                &db,
                "anthropic",
                "streaming-fixture-key",
            )?;
            crate::services::keystore::Keystore::store_credential(
                &db,
                "openai",
                "streaming-fixture-key",
            )?;
            let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
            let transcript_store = ChatTranscriptStore::new(db.chat_history_path());
            let supervisor = LifecycleSupervisor::new(SupervisorConfig::default());
            let inner = ChatStreamingInner::new(
                supervisor,
                crate::services::tool_catalog::ToolCatalogStore::empty(),
            );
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
                task_constraint: None,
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
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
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
        assert!(
            usage.elapsed_ms >= 2_400,
            "elapsed was {}",
            usage.elapsed_ms
        );
        Ok(())
    }

    #[test]
    fn execute_tool_returns_deterministic_fixtures_per_id() {
        // Known system tools produce stable JSON with the workspace embedded.
        let inspect = execute_tool(
            "/ws",
            &ProviderToolCall {
                id: "c1".to_string(),
                name: "workspace.inspect".to_string(),
                arguments: "{}".to_string(),
            },
        );
        let parsed: serde_json::Value = serde_json::from_str(&inspect).unwrap();
        assert_eq!(parsed["workspacePath"], "/ws");
        assert_eq!(parsed["kind"], "git");

        // Arguments are surfaced defensively; malformed JSON is tolerated.
        let read = execute_tool(
            "/ws",
            &ProviderToolCall {
                id: "c2".to_string(),
                name: "filesystem.read".to_string(),
                arguments: r#"{"path":"src/main.ts"}"#.to_string(),
            },
        );
        let parsed: serde_json::Value = serde_json::from_str(&read).unwrap();
        assert_eq!(parsed["path"], "src/main.ts");

        let bad = execute_tool(
            "/ws",
            &ProviderToolCall {
                id: "c3".to_string(),
                name: "filesystem.read".to_string(),
                arguments: "not json".to_string(),
            },
        );
        let parsed: serde_json::Value = serde_json::from_str(&bad).unwrap();
        assert_eq!(parsed["path"], "<none>");

        // Unknown ids produce an error body, not a panic.
        let unknown = execute_tool(
            "/ws",
            &ProviderToolCall {
                id: "c4".to_string(),
                name: "does.not.exist".to_string(),
                arguments: "{}".to_string(),
            },
        );
        assert!(unknown.contains("not implemented"));
    }

    #[test]
    fn parse_tool_result_classifies_success_and_error_and_round_trips() {
        let ok = parse_tool_result(r#"{"path":"a.txt","bytesWritten":12}"#.to_string());
        assert_eq!(ok.kind, PersistedToolResultKind::Success);
        assert!(ok.error.is_none());
        assert!(ok.output.as_deref().unwrap().contains("a.txt"));

        let err = parse_tool_result(
            r#"{"error":"tool not implemented by the simulated executor: nope"}"#.to_string(),
        );
        assert_eq!(err.kind, PersistedToolResultKind::Error);
        assert!(err.error.as_deref().unwrap().contains("not implemented"));
    }

    #[test]
    fn persisted_tool_call_builds_input_fields_from_arguments() {
        let call = ProviderToolCall {
            id: "toolu_1".to_string(),
            name: "filesystem.write".to_string(),
            arguments: r#"{"path":"src/a.ts","overwrite":true}"#.to_string(),
        };
        let persisted = persisted_tool_call("run-1", &call, PersistedToolCallStatus::Running, "2026-08-30T00:00:00.000Z");
        assert_eq!(persisted.id, "toolu_1");
        assert_eq!(persisted.run_id, "run-1");
        assert_eq!(persisted.tool.label, "filesystem.write");
        assert_eq!(persisted.status, PersistedToolCallStatus::Running);
        assert_eq!(persisted.input_fields.len(), 2);
        assert!(persisted.input_fields.iter().any(|f| f.name == "path" && f.value.contains("a.ts")));
    }

    /// The request-payload mapping (item 7a) must capture exactly the request
    /// surface that will be sent: system verbatim, mode, tool availability,
    /// and per-message role + excerpt + tool-call count.
    #[test]
    fn request_payload_maps_the_request_surface_with_trigger_excerpt() {
        let request = ProviderRequest {
            messages: vec![
                ProviderMessage::text(
                    "user",
                    "[Compacted conversation context]\nolder history",
                ),
                ProviderMessage::assistant_with_tool_calls(
                    "I will read the file.",
                    vec![ProviderToolCall {
                        id: "toolu_1".to_string(),
                        name: "filesystem.read".to_string(),
                        arguments: r#"{"path":"src/lib/queue.ts"}"#.to_string(),
                    }],
                ),
                ProviderMessage::tool_result(
                    "toolu_1",
                    r#"{"path":"src/lib/queue.ts","content":"..."}"#,
                ),
                ProviderMessage::text("user", "帮我修这个 bug"),
            ],
            system: Some("You are NonaCode, a coding assistant.".to_string()),
            mode: "plan".to_string(),
            tools: vec![
                ProviderTool {
                    name: "filesystem.read".to_string(),
                    description: "Read a file".to_string(),
                    input_schema: serde_json::json!({
                        "type": "object",
                        "properties": { "path": { "type": "string" } },
                        "required": ["path"],
                    }),
                },
                ProviderTool {
                    name: "filesystem.write".to_string(),
                    description: "Write a file".to_string(),
                    input_schema: serde_json::Value::Null,
                },
            ],
        };
        let payload = request_payload(&request, "帮我修这个 bug");
        assert_eq!(payload.system.as_deref(), Some("You are NonaCode, a coding assistant."));
        assert_eq!(payload.mode, "plan");
        assert_eq!(payload.tools.len(), 2);
        assert_eq!(payload.tools[0].name, "filesystem.read");
        assert_eq!(payload.tools[0].description, "Read a file");
        assert!(payload.tools[0].has_schema);
        // Null schema is treated as absent.
        assert!(!payload.tools[1].has_schema);
        assert_eq!(payload.messages.len(), 4);
        assert_eq!(payload.messages[0].role, "user");
        assert!(payload.messages[0].content_excerpt.contains("Compacted"));
        assert_eq!(payload.messages[1].role, "assistant");
        assert_eq!(payload.messages[1].tool_call_count, 1);
        assert_eq!(payload.messages[2].role, "tool");
        assert_eq!(payload.trigger_excerpt, "帮我修这个 bug");
    }

    /// Long content is truncated to a bounded excerpt so the payload never
    /// duplicates the full transcript (and stays small on the write path,
    /// item 3).
    #[test]
    fn request_payload_excerpt_truncates_long_content() {
        let long = "x".repeat(500);
        let request = ProviderRequest {
            messages: vec![ProviderMessage::text("user", long.clone())],
            system: None,
            mode: "agent".to_string(),
            tools: Vec::<ProviderTool>::new(),
        };
        let payload = request_payload(&request, &long);
        assert_eq!(payload.messages[0].content_excerpt.chars().count(), 121);
        assert!(payload.messages[0].content_excerpt.ends_with('…'));
        assert!(payload.trigger_excerpt.ends_with('…'));
    }

    /// The per-turn write must land on the persisted snapshot and be readable
    /// back (the same path the frontend consumes).
    #[test]
    fn update_request_payload_persists_and_status_is_optional() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();
        let message = PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "user-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Streaming,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(&conn, &conversation_id, &message)?;

        let payload = PersistedRequestPayload {
            attempt: None,
            turn_index: None,
            phase: None,
            provider_id: None,
            model_id: None,
            system: Some("You are NonaCode".to_string()),
            mode: "agent".to_string(),
            tools: vec![PersistedRequestTool {
                name: "filesystem.read".to_string(),
                description: "Read a file".to_string(),
                has_schema: true,
            }],
            messages: vec![PersistedRequestMessage {
                role: "user".to_string(),
                content_excerpt: "帮我修这个 bug".to_string(),
                tool_call_count: 0,
            }],
            trigger_excerpt: "帮我修这个 bug".to_string(),
        };
        // No status: pure payload update leaves the streaming status alone.
        update_request_payload(&conn, &conversation_id, "assistant-1", &payload, None)?;
        let stored = read_assistant_message(&conn, &conversation_id, "assistant-1")?
            .expect("assistant message present")
            .assistant
            .expect("snapshot present");
        assert!(stored.request_payload.is_some());
        let stored_payload = stored.request_payload.unwrap();
        assert_eq!(stored_payload.mode, "agent");
        assert_eq!(stored.status, PersistedAssistantStatus::Streaming);
        assert!(stored.ended_at.is_none());

        // With a terminal status the update also finalizes the snapshot.
        update_request_payload(
            &conn,
            &conversation_id,
            "assistant-1",
            &payload,
            Some(PersistedAssistantStatus::Completed),
        )?;
        let stored = read_assistant_message(&conn, &conversation_id, "assistant-1")?
            .expect("assistant message present")
            .assistant
            .expect("snapshot present");
        assert_eq!(stored.status, PersistedAssistantStatus::Completed);
        assert!(stored.ended_at.is_some());
        Ok(())
    }

    /// The stop-reason patch (item 2) must land on the persisted snapshot and
    /// leave everything else untouched — a narrow write that never races the
    /// terminal write or clobbers status / content / usage.
    #[test]
    fn update_stop_reason_persists_without_clobbering_terminal_state() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();
        let message = PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: "half a refactor".to_string(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "user-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Completed,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: Some(now.clone()),
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(&conn, &conversation_id, &message)?;

        update_stop_reason(&conn, &conversation_id, "assistant-1", "max_tokens")?;
        let stored = read_assistant_message(&conn, &conversation_id, "assistant-1")?
            .expect("assistant message present");
        let snapshot = stored.assistant.as_ref().expect("snapshot present");
        assert_eq!(snapshot.stop_reason.as_deref(), Some("max_tokens"));
        // Terminal state is untouched by the narrow patch.
        assert_eq!(snapshot.status, PersistedAssistantStatus::Completed);
        assert_eq!(stored.content, "half a refactor");
        assert!(snapshot.ended_at.is_some());
        Ok(())
    }

    /// The truncation classifier (item 2) recognizes every provider's
    /// length-limited stop reason and nothing else.
    #[test]
    fn is_truncation_reason_classifies_length_limited_stops() {
        assert!(is_truncation_reason("max_tokens"));
        assert!(is_truncation_reason("length"));
        assert!(is_truncation_reason("max_output_tokens"));
        assert!(is_truncation_reason("content_filter"));
        assert!(!is_truncation_reason("stop"));
        assert!(!is_truncation_reason("tool_calls"));
        assert!(!is_truncation_reason("end_turn"));
        assert!(!is_truncation_reason(""));
    }

    /// The truncation void (item 2) persists every collected tool call of the
    /// truncated turn as failed with an error result, and never executes it.
    #[test]
    fn truncated_turn_voids_tool_calls_without_executing_them() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();
        let message = PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: "half a refactor".to_string(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "user-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Streaming,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(&conn, &conversation_id, &message)?;

        let calls = vec![
            ProviderToolCall {
                id: "toolu_1".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"src/lib/a.ts","content":"..."}"#.to_string(),
            },
            ProviderToolCall {
                id: "toolu_2".to_string(),
                name: "bash.run".to_string(),
                arguments: r#"{"command":"npm test"}"#.to_string(),
            },
        ];
        void_tool_calls_on_truncation(&conn, &conversation_id, "assistant-1", &calls, Some("max_tokens"));

        let snapshot = read_assistant_message(&conn, &conversation_id, "assistant-1")?
            .expect("assistant message present")
            .assistant
            .expect("snapshot present");
        let persisted = snapshot
            .tool_calls
            .as_deref()
            .expect("voided calls persisted");
        assert_eq!(persisted.len(), 2, "every collected call is recorded");
        for call in persisted {
            assert_eq!(call.status, PersistedToolCallStatus::Failed);
            assert!(call.ended_at.is_some());
            let result = call.result.as_ref().expect("voided call has a result");
            assert_eq!(result.kind, PersistedToolResultKind::Error);
            assert_eq!(
                result.error.as_deref(),
                Some("turn truncated: tool call voided")
            );
            assert!(
                result.output.as_deref().unwrap_or_default().contains("max_tokens"),
                "code-owned label only: {}",
                result.output.as_deref().unwrap_or_default()
            );
            assert_eq!(result.duration_ms, 0, "voided calls never ran");
        }
        Ok(())
    }

    #[test]
    fn upsert_tool_call_appends_then_replaces_by_call_id() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();
        let message = PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: "draft".to_string(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "u1".to_string(),
                run_id: "run".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::AwaitingApproval,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(&conn, &conversation_id, &message)?;

        let call = ProviderToolCall {
            id: "toolu_1".to_string(),
            name: "filesystem.read".to_string(),
            arguments: "{}".to_string(),
        };
        // First upsert appends.
        upsert_tool_call(
            &conn,
            &conversation_id,
            "assistant-1",
            persisted_tool_call("run", &call, PersistedToolCallStatus::AwaitingApproval, &now),
        );
        let messages = read_segment_zero(&conn, &conversation_id)?;
        let snapshot = messages[0].assistant.as_ref().unwrap();
        let calls = snapshot.tool_calls.as_ref().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].status, PersistedToolCallStatus::AwaitingApproval);

        // Second upsert with the same call id replaces (not duplicates).
        upsert_tool_call(
            &conn,
            &conversation_id,
            "assistant-1",
            persisted_tool_call("run", &call, PersistedToolCallStatus::Succeeded, &now),
        );
        let messages = read_segment_zero(&conn, &conversation_id)?;
        let calls = messages[0].assistant.as_ref().unwrap().tool_calls.as_ref().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].status, PersistedToolCallStatus::Succeeded);
        Ok(())
    }

    #[test]
    fn recover_orphaned_approvals_downgrades_stuck_messages_but_keeps_completed() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();

        let make_assistant = |id: &str, status: PersistedAssistantStatus| PersistedChatMessage {
            id: id.to_string(),
            role: PersistedChatRole::Assistant,
            content: "draft".to_string(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "u1".to_string(),
                run_id: "run".to_string(),
                attempt: 1,
                status,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        let messages = vec![
            make_assistant("a-stuck-approval", PersistedAssistantStatus::AwaitingApproval),
            make_assistant("a-stuck-tool", PersistedAssistantStatus::ToolRunning),
            make_assistant("a-completed", PersistedAssistantStatus::Completed),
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

        let recovered = ChatStreamingInner::recover_orphaned_approvals(&fixture.db)?;
        assert_eq!(recovered, 2, "only the stuck messages are downgraded");

        let messages = read_segment_zero(&conn, &conversation_id)?;
        let status_of = |id: &str| {
            messages
                .iter()
                .find(|m| m.id == id)
                .and_then(|m| m.assistant.as_ref())
                .map(|s| s.status)
                .unwrap()
        };
        assert_eq!(
            status_of("a-stuck-approval"),
            PersistedAssistantStatus::Stopped
        );
        assert_eq!(status_of("a-stuck-tool"), PersistedAssistantStatus::Stopped);
        assert_eq!(
            status_of("a-completed"),
            PersistedAssistantStatus::Completed,
            "terminal messages are untouched"
        );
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
                attachments: None,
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
                    mode_id: Some(PersistedComposerModeId::Agent),
                    task_policy: None,
                    task_constraint: None,
                    start_model_id: None,
                    work_path: None,
                    phase_log: None,
                    usage: None,
                    started_at: now.clone(),
                    updated_at: now.clone(),
                    ended_at: Some(now.clone()),
                    error: None,
                    tool_calls: None,
                    request_payload: None,
                    stop_reason: None,
                }),
                attachments: None,
            },
            PersistedChatMessage {
                id: "u2".to_string(),
                role: PersistedChatRole::User,
                content: "second".to_string(),
                created_at: now.clone(),
                sequence: 3,
                assistant: None,
                attachments: None,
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
        let empty_catalog = crate::services::tool_catalog::ToolCatalog {
            workspace_path: String::new(),
            tools: Vec::new(),
            catalog_tools: Vec::new(),
        };
        let attachment_store = AttachmentStore::new(
            &std::path::Path::new(&std::env::temp_dir()).join("nonacode-test-attachments"),
        );
        let request = build_request_messages(
            &conn,
            &attachment_store,
            &conversation_id,
            "u2",
            None,
            &empty_catalog,
        )?;
        assert_eq!(
            request
                .messages
                .iter()
                .map(|message| message.content.as_str())
                .collect::<Vec<_>>(),
            vec!["first", "answer", "second"]
        );
        assert_eq!(
            request
                .messages
                .iter()
                .filter(|message| message.content == "second")
                .count(),
            1
        );

        // A completed checkpoint replaces the compacted prefix with its
        // summary; only post-boundary messages remain live. Retained facts
        // ride below the summary as `- fact` lines (item 5c).
        {
            let guard = lock_conn(&conn)?;
            guard.execute(
                "INSERT INTO chat_context_checkpoint
                 (id, cwd_key, conversation_id, generation, trigger, status,
                  compacted_through_sequence, before_tokens, after_tokens, summary,
                  retained_facts_json, sources_json, started_at, ended_at, error)
                 VALUES (?1, 'fixture', ?2, 1, 'manual', 'completed', 2,
                         100, 20, 'prior facts', ?4, '[]', ?3, ?3, NULL)",
                params![
                    "checkpoint-1",
                    conversation_id,
                    now,
                    serde_json::json!(["src/main.rs defines the entry", "the migration is applied"]).to_string(),
                ],
            )?;
        }
        let compacted = build_request_messages(
            &conn,
            &attachment_store,
            &conversation_id,
            "u2",
            None,
            &empty_catalog,
        )?;
        assert_eq!(compacted.messages.len(), 2);
        assert!(compacted.messages[0].content.contains("prior facts"));
        assert!(compacted.messages[0].content.contains("- src/main.rs defines the entry"));
        assert!(compacted.messages[0].content.contains("- the migration is applied"));
        assert_eq!(compacted.messages[1].content, "second");
        // The tool catalog rides through the seam: empty here, but the shape
        // is the full request surface.
        assert!(compacted.tools.is_empty());
        Ok(())
    }

    #[test]
    fn resolve_route_uses_the_models_own_protocol() -> Result<()> {
        let fixture = Fixture::new()?;
        let resolved = fixture.inner.resolve_route(&fixture.db, "claude-sonnet")?;
        assert_eq!(resolved.provider_id, "anthropic");
        assert_eq!(resolved.protocol, ModelProtocol::AnthropicMessages);
        // gpt-5-codex is an openai model whose saved protocol is Responses —
        // the same provider can host multiple protocols.
        let resolved_openai = fixture.inner.resolve_route(&fixture.db, "gpt-5-codex")?;
        assert_eq!(resolved_openai.provider_id, "openai");
        assert_eq!(resolved_openai.protocol, ModelProtocol::OpenAiResponses);
        Ok(())
    }

    #[test]
    fn resolve_route_rejects_unknown_model() -> Result<()> {
        let fixture = Fixture::new()?;
        let err = fixture
            .inner
            .resolve_route(&fixture.db, "missing-model")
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
        let resolved = ResolvedModelRoute::resolve_default(&fixture.db, &snapshot)?;
        // The retry resolves the NEW default, never the recorded attempt model.
        assert_eq!(resolved.model_id, "gpt-5-codex");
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
                    protocol: ModelProtocol::AnthropicMessages,
                },
            },
        )?;
        let snapshot = fixture.db.with_config(load_snapshot)?;
        assert_eq!(snapshot.default_model_id, "gpt-5-codex");
        let resolved = ResolvedModelRoute::resolve_default(&fixture.db, &snapshot)?;
        assert_eq!(resolved.model_id, "gpt-5-codex");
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
                    protocol: ModelProtocol::AnthropicMessages,
                },
            },
        )?;
        let err = fixture
            .inner
            .resolve_route(&fixture.db, "claude-sonnet")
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
        fixture.inner.runs.lock().unwrap().insert(
            assistant_message_id.clone(),
            test_run_entry(&assistant_message_id),
        );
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
        settle_terminal_state(
            &mut state,
            true,
            Some("provider stream read failed".to_string()),
        );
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

    /// Seed an assistant message into a fresh conversation and return the
    /// assistant message id.
    fn seed_conversation_with_assistant(
        fixture: &Fixture,
        conn: &Arc<Mutex<Connection>>,
    ) -> Result<(String, String)> {
        let conversation_id = fixture.create_conversation()?;
        let now = Utc::now().to_rfc3339();
        let id = Uuid::new_v4().to_string();
        let message = PersistedChatMessage {
            id: id.clone(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "user-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Pending,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now,
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(conn, &conversation_id, &message)?;
        Ok((conversation_id, id))
    }

    /// Drive the same window-gating math the TextDelta arm applies: append the
    /// delta to the live mirror, accumulate bytes, and report whether a
    /// windowed write fires.
    fn push_and_maybe_fire(
        delta: &str,
        window_cell: &Arc<Mutex<PendingWindow>>,
        live_cell: &Arc<Mutex<PersistedChatMessage>>,
    ) -> Option<WindowWrite> {
        {
            let mut live = live_cell.lock().unwrap();
            live.content.push_str(delta);
        }
        let now = Instant::now();
        let mut window = window_cell.lock().unwrap();
        window.bytes += delta.as_bytes().len();
        let due = window.started.is_some_and(|started| {
            now.saturating_duration_since(started) >= WRITE_BATCH_MAX_DELAY
        }) || window.bytes >= WRITE_BATCH_MAX_BYTES;
        window.started = Some(now);
        if due {
            let fired = WindowWrite {
                content: Some(live_cell.lock().unwrap().content.clone()),
                thinking: None,
                usage: window.usage.take(),
            };
            window.bytes = 0;
            Some(fired)
        } else {
            None
        }
    }

    /// The on_chunk window gate opens the first window on the first delta (no
    /// fire — there is nothing to flush yet) and stays quiet while the stream
    /// is younger than the batch delay. A never-fired window is caught by the
    /// explicit flush at turn end.
    #[test]
    fn streaming_window_gate_opens_on_first_delta_and_batches_followups() {
        let live = Arc::new(Mutex::new(PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: String::new(),
            sequence: 2,
            assistant: None,
            attachments: None,
        }));
        let window = Arc::new(Mutex::new(PendingWindow::default()));

        // First delta opens the window without firing (started was None →
        // elapsed 0 → the budget has not elapsed).
        assert!(
            push_and_maybe_fire("Hello", &window, &live).is_none(),
            "opening a window does not fire"
        );
        let opened = window.lock().unwrap();
        assert!(opened.started.is_some(), "first delta opens the window");
        assert_eq!(opened.bytes, "Hello".len());
        drop(opened);

        // Subsequent deltas within the budget accumulate without firing.
        for delta in [" ", "world", "!"] {
            assert!(
                push_and_maybe_fire(delta, &window, &live).is_none(),
                "delta must not fire within the 200ms budget"
            );
        }
        let window_after = window.lock().unwrap();
        assert_eq!(window_after.bytes, "Hello world!".len());
    }

    /// The byte cap forces a window even when the time budget has not elapsed
    /// (item 3.1 time-or-bytes, first-to-fire).
    #[test]
    fn streaming_window_gate_fires_on_byte_budget_alone() {
        let live = Arc::new(Mutex::new(PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: String::new(),
            sequence: 2,
            assistant: None,
            attachments: None,
        }));
        let window = Arc::new(Mutex::new(PendingWindow::default()));
        push_and_maybe_fire("seed", &window, &live); // opens the window

        let big = "x".repeat(WRITE_BATCH_MAX_BYTES);
        let fired = push_and_maybe_fire(&big, &window, &live)
            .expect("byte cap fires the window");
        assert_eq!(fired.content.unwrap().len(), 4 + WRITE_BATCH_MAX_BYTES);
        // A fresh window starts: the next delta does not fire again.
        assert!(push_and_maybe_fire("y", &window, &live).is_none());
    }

    /// The windowed write persists content AND usage; writer failure paths
    /// must leave the DB unchanged (nothing is half-written).
    #[test]
    fn update_window_persists_content_usage_and_does_not_clobber_other_fields() -> Result<()> {
        let fixture = Fixture::new()?;
        let conn = fixture.db.chat_history_conn();
        let (conversation_id, assistant_message_id) =
            seed_conversation_with_assistant(&fixture, &conn)?;

        update_window(
            &conn,
            &conversation_id,
            &assistant_message_id,
            WindowWrite {
                content: Some("partial text".to_string()),
                thinking: Some("reasoning step".to_string()),
                usage: Some((10, 20, 30)),
            },
        );
        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, "partial text");
        let snapshot = stored.assistant.as_ref().expect("snapshot present");
        assert_eq!(snapshot.status, PersistedAssistantStatus::Streaming);
        assert!(snapshot.ended_at.is_none());
        assert_eq!(snapshot.usage.as_ref().map(|u| u.total_tokens), Some(30));
        assert_eq!(snapshot.thinking, "reasoning step");

        // A content-only window leaves the persisted usage AND thinking in
        // place.
        update_window(
            &conn,
            &conversation_id,
            &assistant_message_id,
            WindowWrite {
                content: Some("partial text extended".to_string()),
                thinking: None,
                usage: None,
            },
        );
        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, "partial text extended");
        assert_eq!(
            stored
                .assistant
                .as_ref()
                .and_then(|s| s.usage.as_ref())
                .map(|u| u.total_tokens),
            Some(30),
            "usage must survive a content-only window"
        );
        assert_eq!(
            stored.assistant.as_ref().map(|s| s.thinking.as_str()),
            Some("reasoning step"),
            "thinking must survive a content-only window"
        );

        // A usage-only window leaves the persisted content in place (the
        // writer processes windows in order, so a usage update after content
        // must not reset it).
        update_window(
            &conn,
            &conversation_id,
            &assistant_message_id,
            WindowWrite {
                content: None,
                thinking: None,
                usage: Some((11, 22, 33)),
            },
        );
        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, "partial text extended");
        assert_eq!(
            stored.assistant.as_ref().and_then(|s| s.usage.as_ref()).map(|u| u.total_tokens),
            Some(33)
        );
        Ok(())
    }

    /// A WriteMsg::Flush barrier acks only after the writer has processed the
    /// window messages ahead of it (dsh `flush()` semantics): after the ack,
    /// the database reflects the content for reads that follow the barrier.
    #[tokio::test]
    async fn flush_barrier_acks_after_pending_window_lands_on_disk() -> Result<()> {
        let fixture = Fixture::new()?;
        let conn = fixture.db.chat_history_conn();
        let conversation_id_holder;
        let assistant_message_id_holder;
        {
            let (conversation_id, assistant_message_id) =
                seed_conversation_with_assistant(&fixture, &conn)?;
            conversation_id_holder = conversation_id;
            assistant_message_id_holder = assistant_message_id;
        }
        let (write_tx, write_rx) = mpsc::unbounded_channel::<WriteMsg>();
        let writer = tokio::spawn({
            let conn = Arc::clone(&conn);
            let conversation_id = conversation_id_holder.clone();
            let assistant_message_id = assistant_message_id_holder.clone();
            async move {
                let mut write_rx = write_rx;
                while let Some(message) = write_rx.recv().await {
                    match message {
                        WriteMsg::Window(w) => update_window(
                            &conn,
                            &conversation_id,
                            &assistant_message_id,
                            w,
                        ),
                        WriteMsg::Flush(done) => {
                            let _ = done.send(());
                        }
                    }
                }
            }
        });

        // Send a window, then a flush barrier, and wait for the ack.
        write_tx
            .send(WriteMsg::Window(WindowWrite {
                content: Some("flushed content".to_string()),
                thinking: None,
                usage: None,
            }))
            .map_err(|_| anyhow!("window send failed"))?;
        flush_barrier(&write_tx).await;

        // The ack means the writer drained the window before it: the DB
        // reflects the write for anything read after the barrier.
        let stored = read_assistant_message(&conn, &conversation_id_holder, &assistant_message_id_holder)?
            .expect("assistant message present");
        assert_eq!(stored.content, "flushed content");
        assert_eq!(
            stored.assistant.as_ref().map(|s| s.status),
            Some(PersistedAssistantStatus::Streaming)
        );

        drop(write_tx);
        let _ = writer.await;
        Ok(())
    }

    /// Flush barrier with nothing queued still acks (the durable
    /// checkpoint is a no-op barrier when there is no pending work).
    #[tokio::test]
    async fn empty_flush_barrier_acks_without_pending_work() -> Result<()> {
        let fixture = Fixture::new()?;
        let conn = fixture.db.chat_history_conn();
        let (conversation_id, assistant_message_id) =
            seed_conversation_with_assistant(&fixture, &conn)?;
        let (write_tx, write_rx) = mpsc::unbounded_channel::<WriteMsg>();
        let writer = tokio::spawn({
            let conn = Arc::clone(&conn);
            let conversation_id = conversation_id.clone();
            let assistant_message_id = assistant_message_id.clone();
            async move {
                let mut write_rx = write_rx;
                while let Some(message) = write_rx.recv().await {
                    match message {
                        WriteMsg::Window(w) => {
                            update_window(&conn, &conversation_id, &assistant_message_id, w)
                        }
                        WriteMsg::Flush(done) => {
                            let _ = done.send(());
                        }
                    }
                }
            }
        });

        // No window queued: the barrier still acks immediately.
        flush_barrier(&write_tx).await;
        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, String::new());
        assert_eq!(
            stored.assistant.as_ref().map(|s| s.status),
            Some(PersistedAssistantStatus::Pending)
        );

        drop(write_tx);
        let _ = writer.await;
        Ok(())
    }

    /// Dropping the sender drains the pending window before the writer exits
    /// (the terminal path relies on this: after `drop(write_tx)` + `await`,
    /// nothing is left unwritten).
    #[tokio::test]
    async fn channel_close_drains_pending_window_before_writer_exits() -> Result<()> {
        let fixture = Fixture::new()?;
        let conn = fixture.db.chat_history_conn();
        let (conversation_id, assistant_message_id) =
            seed_conversation_with_assistant(&fixture, &conn)?;
        let (write_tx, write_rx) = mpsc::unbounded_channel::<WriteMsg>();
        let writer = tokio::spawn({
            let conn = Arc::clone(&conn);
            let conversation_id = conversation_id.clone();
            let assistant_message_id = assistant_message_id.clone();
            async move {
                let mut write_rx = write_rx;
                while let Some(message) = write_rx.recv().await {
                    match message {
                        WriteMsg::Window(w) => {
                            update_window(&conn, &conversation_id, &assistant_message_id, w)
                        }
                        WriteMsg::Flush(done) => {
                            let _ = done.send(());
                        }
                    }
                }
            }
        });

        write_tx
            .send(WriteMsg::Window(WindowWrite {
                content: Some("drained on close".to_string()),
                thinking: None,
                usage: None,
            }))
            .map_err(|_| anyhow!("window send failed"))?;
        drop(write_tx);
        let _ = writer.await;

        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, "drained on close");
        Ok(())
    }

    /// A usage-only window must not emit an empty content write: absent
    /// content keeps the previously persisted content (the writer is
    /// merge-free by always replacing the whole snapshot, but only the
    /// fields present in the write).
    #[tokio::test]
    async fn usage_only_window_preserves_persisted_content() -> Result<()> {
        let fixture = Fixture::new()?;
        let conn = fixture.db.chat_history_conn();
        let (conversation_id, assistant_message_id) =
            seed_conversation_with_assistant(&fixture, &conn)?;
        let (write_tx, write_rx) = mpsc::unbounded_channel::<WriteMsg>();
        let writer = tokio::spawn({
            let conn = Arc::clone(&conn);
            let conversation_id = conversation_id.clone();
            let assistant_message_id = assistant_message_id.clone();
            async move {
                let mut write_rx = write_rx;
                while let Some(message) = write_rx.recv().await {
                    match message {
                        WriteMsg::Window(w) => {
                            update_window(&conn, &conversation_id, &assistant_message_id, w)
                        }
                        WriteMsg::Flush(done) => {
                            let _ = done.send(());
                        }
                    }
                }
            }
        });

        write_tx
            .send(WriteMsg::Window(WindowWrite {
                content: None,
                thinking: None,
                usage: Some((1, 2, 3)),
            }))
            .map_err(|_| anyhow!("window send failed"))?;
        flush_barrier(&write_tx).await;

        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, String::new(), "content stays untouched");
        assert_eq!(
            stored.assistant.as_ref().and_then(|s| s.usage.as_ref()).map(|u| u.total_tokens),
            Some(3)
        );
        drop(write_tx);
        let _ = writer.await;
        Ok(())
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
