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
        db.with_chat_history_read(|conn| ensure_conversation_exists(conn, cwd_key, conversation_id))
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

#[path = "store_writeback.rs"]
mod writeback;
use self::writeback::*;

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 

