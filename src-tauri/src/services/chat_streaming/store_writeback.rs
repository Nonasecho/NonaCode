//! Helpers for `store.rs`: request assembly and the assistant-message write-back path.
//!
//! Declared from `store.rs` as a private child module, so these items can reach the parent's
//! private types and fields, and `pub(super)` here exposes them to `store` (and its test child)
//! without widening anything outside the store module.

pub(crate) use super::*;

#[path = "store_writeback_ops.rs"]
mod ops;
pub(crate) use self::ops::*;

#[path = "cli_stream.rs"]
mod cli_stream;


/// Hard upper bound on consecutive model-requested tool turns within one
/// assistant response so a looping model cannot burn tokens indefinitely.
pub(crate) const MAX_TOOL_TURNS: usize = 25;

/// Maximum UTF-8 bytes of one tool result re-fed to the provider context.
pub(crate) const MAX_TOOL_RESULT_BYTES: usize = 64 * 1024;

/// The supervised stream body. Drives the provider adapter, persists each
/// delta, and emits Channel events (plus broadcast copies to active followers).
/// Always finalizes the assistant message (completed / stopped / failed)
/// before returning so the persisted state is never left hanging, and returns
/// the finalized message so the awaiting command can resolve with the terminal
/// result.
#[allow(clippy::too_many_arguments)]
pub(super) async fn run_stream(
    conn: Arc<Mutex<Connection>>,
    workspace_path: String,
    conversation_id: String,
    assistant_message_id: String,
    route: ResolvedModelRoute,
    request: ProviderRequest,
    cancel_signal: CancelSignal,
    channel: StreamEmitter,
    approvals: Arc<Mutex<HashMap<String, ApprovalGate>>>,
    tool_permissions: Arc<std::collections::HashMap<String, String>>,
    mcp_context: Arc<McpExecutionContext>,
) -> Result<ChatStreamingResultDto> {
    if let Some(cli_kind) =
        crate::services::cli_harness::CliHarnessKind::from_protocol(route.protocol)
    {
        return cli_stream::run_cli_stream(
            cli_kind,
            conn,
            workspace_path,
            conversation_id,
            assistant_message_id,
            route,
            request,
            cancel_signal,
            channel,
        )
        .await;
    }

    // Share the watch receiver so the provider adapter can select on cancel.
    let cancel_rx = cancel_signal.share();
    let (final_content, last_usage);

    // The agent loop (1.2): one model call per turn. Tool calls reported by
    // the adapter are collected, executed, and their results re-fed until the
    // model finishes with a text-only turn. `messages` accumulates across
    // turns (initial surface + tool results + the new assistant turn).
    let mut messages = request.messages.clone();
    let mut pending_tool_calls: Vec<ProviderToolCall> = Vec::new();
    let mut last_usage_state: Option<(i64, i64, i64)> = None;
    let tool_descriptions: HashMap<String, String> = request
        .tools
        .iter()
        .map(|tool| (tool.name.clone(), tool.description.clone()))
        .collect();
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
    // delta.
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
    // from (the baseline read once, then mutated per delta and synchronized
    // after each tool-call persistence step).
    let baseline_message = read_assistant_message(&conn, &conversation_id, &assistant_message_id)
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
        });
    let owner_run_id = baseline_message
        .assistant
        .as_ref()
        .map(|snapshot| snapshot.run_id.clone())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let owner_attempt = baseline_message
        .assistant
        .as_ref()
        .map(|snapshot| snapshot.attempt)
        .unwrap_or(1)
        .max(1);
    let live_cell = Arc::new(Mutex::new(baseline_message));
    let window_cell: Arc<Mutex<PendingWindow>> = Arc::new(Mutex::new(PendingWindow::default()));
    let mut tool_turns = 0usize;
    let mut prior_max_input_tokens: i64 = 0;
    let mut prior_completed_output_tokens: i64 = 0;

    loop {
        // The chunk callback captures accumulation state by reference. Because
        // the adapter takes `impl Fn + Send` (not `FnMut`), we route through
        // interior mutability.
        let tool_calls: std::sync::Arc<std::sync::Mutex<Vec<ProviderToolCall>>> =
            std::sync::Arc::new(std::sync::Mutex::new(std::mem::take(&mut pending_tool_calls)));
        let accumulated_cell = Arc::new(Mutex::new(String::new()));
        let turn_usage_cell: Arc<Mutex<Option<(i64, i64)>>> = Arc::new(Mutex::new(None));
        let last_usage_cell = Arc::new(Mutex::new(last_usage_state));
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
            let turn_usage_cell = Arc::clone(&turn_usage_cell);
            let last_usage_cell = Arc::clone(&last_usage_cell);
            let stop_reason_cell = Arc::clone(&stop_reason_cell);
            let terminal = Arc::clone(&terminal_cell);
            let channel = channel.clone();
            let tool_calls = Arc::clone(&tool_calls);
            let write_tx = write_tx.clone();
            let live_cell = Arc::clone(&live_cell);
            let window_cell = Arc::clone(&window_cell);
            let base_input_tokens = prior_max_input_tokens;
            let base_output_tokens = prior_completed_output_tokens;
            move |chunk: ProviderChunk| match chunk {
                ProviderChunk::ThinkingDelta(delta) => {
                    let now = Instant::now();
                    let dto = {
                        let mut live = live_cell.lock().unwrap_or_else(|p| p.into_inner());
                        if let Some(assistant) = live.assistant.as_mut() {
                            assistant.thinking.push_str(&delta);
                            assistant.status = PersistedAssistantStatus::Thinking;
                        }
                        let mut window = window_cell.lock().unwrap_or_else(|p| p.into_inner());
                        if window.record_delta(delta.len(), now) {
                            let usage = window.usage.take();
                            let thinking = live
                                .assistant
                                .as_ref()
                                .map(|snapshot| snapshot.thinking.clone());
                            let _ = write_tx.send(WriteMsg::Window(WindowWrite {
                                content: Some(live.content.clone()),
                                thinking,
                                usage,
                            }));
                        }
                        to_message_dto(&workspace_path, &conversation_id, &live)
                    };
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
                    let now = Instant::now();
                    let dto = {
                        let mut live = live_cell.lock().unwrap_or_else(|p| p.into_inner());
                        live.content.push_str(&delta);
                        if let Some(assistant) = live.assistant.as_mut() {
                            assistant.status = PersistedAssistantStatus::Streaming;
                        }
                        let mut window = window_cell.lock().unwrap_or_else(|p| p.into_inner());
                        if window.record_delta(delta.len(), now) {
                            let usage = window.usage.take();
                            let thinking = live
                                .assistant
                                .as_ref()
                                .map(|snapshot| snapshot.thinking.clone());
                            let _ = write_tx.send(WriteMsg::Window(WindowWrite {
                                content: Some(live.content.clone()),
                                thinking,
                                usage,
                            }));
                        }
                        to_message_dto(&workspace_path, &conversation_id, &live)
                    };
                    let _ = channel.send(StreamEventDto {
                        kind: ChatStreamingUpdateKindDto::ContentDelta,
                        message: dto,
                    });
                }
                ProviderChunk::Usage {
                    input_tokens,
                    output_tokens,
                    ..
                } => {
                    let (effective_input, effective_output, effective_total) = {
                        let mut turn_usage =
                            turn_usage_cell.lock().unwrap_or_else(|p| p.into_inner());
                        let (prev_turn_in, prev_turn_out) = turn_usage.unwrap_or((0, 0));
                        let turn_in = prev_turn_in.max(input_tokens.max(0));
                        let turn_out = prev_turn_out.max(output_tokens.max(0));
                        *turn_usage = Some((turn_in, turn_out));
                        let eff_in = base_input_tokens.max(turn_in);
                        let eff_out = base_output_tokens + turn_out;
                        let eff_total = eff_in + eff_out;
                        let mut state = last_usage_cell.lock().unwrap_or_else(|p| p.into_inner());
                        *state = Some((eff_in, eff_out, eff_total));
                        (eff_in, eff_out, eff_total)
                    };
                    let dto = {
                        let mut live = live_cell.lock().unwrap_or_else(|p| p.into_inner());
                        if let Some(assistant) = live.assistant.as_mut() {
                            assistant.status = PersistedAssistantStatus::Streaming;
                            assistant.usage = Some(PersistedAssistantUsage {
                                input_tokens: effective_input,
                                output_tokens: effective_output,
                                total_tokens: effective_total,
                                elapsed_ms: 0,
                            });
                        }
                        let mut window = window_cell.lock().unwrap_or_else(|p| p.into_inner());
                        window.usage = Some((effective_input, effective_output, effective_total));
                        to_message_dto(&workspace_path, &conversation_id, &live)
                    };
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
                ProviderChunk::Error(detail) => {
                    let mut state = terminal.lock().unwrap_or_else(|p| p.into_inner());
                    state.0 = PersistedAssistantStatus::Failed;
                    state.1 = Some(if detail.is_empty() || detail == "provider_error" {
                        "provider stream error".to_string()
                    } else {
                        format!("provider stream error ({detail})")
                    });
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
        // Item 4: a 120s cap on each inter-chunk gap (streaming has no fixed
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

        // Pull the per-turn text and usage out of the interior-mutability cells.
        let turn_content = accumulated_cell
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone();
        if let Some((turn_in, turn_out)) = *turn_usage_cell.lock().unwrap_or_else(|p| p.into_inner())
        {
            prior_max_input_tokens = prior_max_input_tokens.max(turn_in);
            prior_completed_output_tokens += turn_out;
        }
        if let Some(usage) = *last_usage_cell.lock().unwrap_or_else(|p| p.into_inner()) {
            last_usage_state = Some(usage);
        }
        let stop_reason = stop_reason_cell
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone();

        // Carry the turn's terminal decision into the loop-carried state.
        let turn_terminal = {
            let state = terminal_cell.lock().unwrap_or_else(|p| p.into_inner());
            (state.0, state.1.clone())
        };

        // If the model asked for tools, execute them and loop for the next
        // turn. Otherwise this was the terminal turn.
        let collected = {
            let mut calls = tool_calls.lock().unwrap_or_else(|p| p.into_inner());
            let collected = calls.drain(..).collect::<Vec<_>>();
            drop(calls);
            collected
        };

        let owner = ToolCallOwner {
            assistant_message_id: &assistant_message_id,
            run_id: &owner_run_id,
            attempt: owner_attempt,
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
            final_content = live_cell
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .content
                .clone();
            last_usage = last_usage_state;
            final_stop_reason = stop_reason;
            finished_terminal = (terminal_status, terminal_error);
            break;
        }

        // A truncated turn must not execute its tool calls (item 2): streamed
        // tool arguments can parse and validate while being silently
        // incomplete. Persist voided calls with valid contract metadata and
        // finish `completed` without re-feeding them.
        if truncated {
            flush_window(&write_tx, &window_cell, &live_cell).await;
            void_tool_calls_on_truncation(
                &conn,
                &conversation_id,
                owner,
                &tool_descriptions,
                &collected,
                stop_reason.as_deref(),
            );
            if let Some(updated) = read_one_message(&conn, &conversation_id, &assistant_message_id)
            {
                *live_cell.lock().unwrap_or_else(|p| p.into_inner()) = updated;
            }
            final_content = live_cell
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .content
                .clone();
            last_usage = last_usage_state;
            final_stop_reason = stop_reason;
            finished_terminal = (PersistedAssistantStatus::Completed, None);
            break;
        }

        if tool_turns >= MAX_TOOL_TURNS {
            flush_window(&write_tx, &window_cell, &live_cell).await;
            final_content = live_cell
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .content
                .clone();
            last_usage = last_usage_state;
            final_stop_reason = Some("max_tool_turns".to_string());
            finished_terminal = (PersistedAssistantStatus::Completed, None);
            break;
        }
        tool_turns += 1;

        // Flush the pending write-behind window so tool-call patches apply on
        // top of the latest streamed text/thinking.
        flush_window(&write_tx, &window_cell, &live_cell).await;
        messages.push(ProviderMessage::assistant_with_tool_calls(
            turn_content,
            collected.clone(),
        ));

        for call in &collected {
            let permission = tool_permissions
                .get(&call.name)
                .map(|p| p.as_str())
                .unwrap_or("allow-always");
            let tool_description = tool_descriptions.get(&call.name).map(String::as_str);
            let requested_at = Utc::now().to_rfc3339();

            if permission == "ask" {
                let approval_reason = format!("Approval required before running {}", call.name);
                let requested_call = persisted_tool_call(
                    owner,
                    call,
                    tool_description,
                    &approval_reason,
                    PersistedToolCallStatus::AwaitingApproval,
                    &requested_at,
                );
                // Persist BEFORE emitting so the emitted snapshot carries the
                // awaitingApproval assistant status and tool call entry.
                let persisted = upsert_tool_call(
                    &conn,
                    &conversation_id,
                    &assistant_message_id,
                    requested_call.clone(),
                    Some(PersistedAssistantStatus::AwaitingApproval),
                );
                if let Some(updated) = &persisted {
                    *live_cell.lock().unwrap_or_else(|p| p.into_inner()) = updated.clone();
                }

                let (tx, mut rx) = watch::channel(None);
                approvals
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .insert(
                        assistant_message_id.clone(),
                        ApprovalGate {
                            workspace_path: workspace_path.clone(),
                            conversation_id: conversation_id.clone(),
                            run_id: owner_run_id.clone(),
                            attempt: owner_attempt,
                            call_id: call.id.clone(),
                            settled: false,
                            sender: tx,
                        },
                    );

                let _ = channel.send(StreamEventDto {
                    kind: ChatStreamingUpdateKindDto::ToolRequested,
                    message: persisted
                        .as_ref()
                        .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                        .unwrap_or_else(|| {
                            message_dto_for_scope(
                                &workspace_path,
                                &conversation_id,
                                &conn,
                                &assistant_message_id,
                            )
                        }),
                });

                // Wait for the decision (or cancel/stop while parked).
                let mut cancel_watch = cancel_signal.share();
                let decided = loop {
                    if cancel_signal.is_cancelled() {
                        break None;
                    }
                    if let Some(value) = rx.borrow().clone() {
                        break Some(value);
                    }
                    tokio::select! {
                        biased;
                        _ = cancel_watch.changed() => {
                            if cancel_signal.is_cancelled() {
                                break None;
                            }
                        }
                        changed = rx.changed() => {
                            if changed.is_err() {
                                break None;
                            }
                            if let Some(value) = rx.borrow().clone() {
                                break Some(value);
                            }
                        }
                    }
                };

                // Remove the gate immediately so stale approvals never accumulate.
                approvals
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .remove(&assistant_message_id);

                match decided {
                    Some((true, ack_tx)) => {
                        let decided_at = Utc::now().to_rfc3339();
                        let approved_call = PersistedToolCall {
                            status: PersistedToolCallStatus::Approved,
                            decided_at: Some(decided_at.clone()),
                            ..requested_call.clone()
                        };
                        let approved_msg = upsert_tool_call(
                            &conn,
                            &conversation_id,
                            &assistant_message_id,
                            approved_call.clone(),
                            Some(PersistedAssistantStatus::ToolRunning),
                        );
                        if let Some(updated) = &approved_msg {
                            *live_cell.lock().unwrap_or_else(|p| p.into_inner()) = updated.clone();
                        }
                        let _ = channel.send(StreamEventDto {
                            kind: ChatStreamingUpdateKindDto::ToolApproved,
                            message: approved_msg
                                .as_ref()
                                .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                                .unwrap_or_else(|| {
                                    message_dto_for_scope(
                                        &workspace_path,
                                        &conversation_id,
                                        &conn,
                                        &assistant_message_id,
                                    )
                                }),
                        });
                        // Hand the exact `approved` snapshot back to `decide_tool_call`
                        // before advancing the state to `running`.
                        if let Some(msg) = approved_msg {
                            let _ = ack_tx.send(msg);
                        }

                        let started_at = Utc::now().to_rfc3339();
                        let running_call = PersistedToolCall {
                            status: PersistedToolCallStatus::Running,
                            started_at: Some(started_at.clone()),
                            ..approved_call
                        };
                        let running_msg = upsert_tool_call(
                            &conn,
                            &conversation_id,
                            &assistant_message_id,
                            running_call.clone(),
                            Some(PersistedAssistantStatus::ToolRunning),
                        );
                        if let Some(updated) = &running_msg {
                            *live_cell.lock().unwrap_or_else(|p| p.into_inner()) = updated.clone();
                        }
                        let _ = channel.send(StreamEventDto {
                            kind: ChatStreamingUpdateKindDto::ToolStarted,
                            message: running_msg
                                .as_ref()
                                .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                                .unwrap_or_else(|| {
                                    message_dto_for_scope(
                                        &workspace_path,
                                        &conversation_id,
                                        &conn,
                                        &assistant_message_id,
                                    )
                                }),
                        });

                        let exec_started = Instant::now();
                        let output =
                            execute_tool_with_context(&workspace_path, call, &mcp_context, cancel_signal.share()).await;
                        let duration_ms = exec_started.elapsed().as_millis() as i64;
                        if cancel_signal.is_cancelled() {
                            let cancelled_call = PersistedToolCall {
                                status: PersistedToolCallStatus::Cancelled,
                                ended_at: Some(Utc::now().to_rfc3339()),
                                result: Some(PersistedToolResult {
                                    kind: PersistedToolResultKind::Cancelled,
                                    summary: "Tool execution cancelled".to_string(),
                                    output: Some(output),
                                    error: None,
                                    duration_ms,
                                }),
                                ..running_call
                            };
                            let cancelled_msg = upsert_tool_call(
                                &conn,
                                &conversation_id,
                                &assistant_message_id,
                                cancelled_call,
                                Some(PersistedAssistantStatus::Stopped),
                            );
                            if let Some(updated) = &cancelled_msg {
                                *live_cell.lock().unwrap_or_else(|p| p.into_inner()) =
                                    updated.clone();
                            }
                            let _ = channel.send(StreamEventDto {
                                kind: ChatStreamingUpdateKindDto::ToolCancelled,
                                message: cancelled_msg
                                    .as_ref()
                                    .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                                    .unwrap_or_else(|| {
                                        message_dto_for_scope(
                                            &workspace_path,
                                            &conversation_id,
                                            &conn,
                                            &assistant_message_id,
                                        )
                                    }),
                            });
                            gate_dropped = true;
                        } else {
                            messages.push(ProviderMessage::tool_result(
                                &call.id,
                                bound_tool_output_for_model(&output, MAX_TOOL_RESULT_BYTES),
                            ));
                            let parsed_result = parse_tool_result(output, duration_ms);
                            let (call_status, event_kind) = match parsed_result.kind {
                                PersistedToolResultKind::Error => (
                                    PersistedToolCallStatus::Failed,
                                    ChatStreamingUpdateKindDto::ToolFailed,
                                ),
                                _ => (
                                    PersistedToolCallStatus::Succeeded,
                                    ChatStreamingUpdateKindDto::ToolSucceeded,
                                ),
                            };
                            let finished_call = PersistedToolCall {
                                status: call_status,
                                ended_at: Some(Utc::now().to_rfc3339()),
                                result: Some(parsed_result),
                                ..running_call
                            };
                            let finished_msg = upsert_tool_call(
                                &conn,
                                &conversation_id,
                                &assistant_message_id,
                                finished_call,
                                Some(PersistedAssistantStatus::Streaming),
                            );
                            if let Some(updated) = &finished_msg {
                                *live_cell.lock().unwrap_or_else(|p| p.into_inner()) =
                                    updated.clone();
                            }
                            let _ = channel.send(StreamEventDto {
                                kind: event_kind,
                                message: finished_msg
                                    .as_ref()
                                    .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                                    .unwrap_or_else(|| {
                                        message_dto_for_scope(
                                            &workspace_path,
                                            &conversation_id,
                                            &conn,
                                            &assistant_message_id,
                                        )
                                    }),
                            });
                        }
                    }
                    Some((false, ack_tx)) => {
                        let decided_at = Utc::now().to_rfc3339();
                        let rejected_call = PersistedToolCall {
                            status: PersistedToolCallStatus::Rejected,
                            decided_at: Some(decided_at.clone()),
                            ended_at: Some(decided_at),
                            result: Some(PersistedToolResult {
                                kind: PersistedToolResultKind::Denied,
                                summary: "Tool call rejected by user".to_string(),
                                output: None,
                                error: None,
                                duration_ms: 0,
                            }),
                            ..requested_call
                        };
                        let rejected_msg = upsert_tool_call(
                            &conn,
                            &conversation_id,
                            &assistant_message_id,
                            rejected_call,
                            Some(PersistedAssistantStatus::Streaming),
                        );
                        if let Some(updated) = &rejected_msg {
                            *live_cell.lock().unwrap_or_else(|p| p.into_inner()) = updated.clone();
                        }
                        let _ = channel.send(StreamEventDto {
                            kind: ChatStreamingUpdateKindDto::ToolRejected,
                            message: rejected_msg
                                .as_ref()
                                .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                                .unwrap_or_else(|| {
                                    message_dto_for_scope(
                                        &workspace_path,
                                        &conversation_id,
                                        &conn,
                                        &assistant_message_id,
                                    )
                                }),
                        });
                        if let Some(msg) = rejected_msg {
                            let _ = ack_tx.send(msg);
                        }
                        messages.push(ProviderMessage::tool_result(
                            &call.id,
                            r#"{"error":"tool call rejected by the user","denied":true}"#,
                        ));
                    }
                    None => {
                        let ended_at = Utc::now().to_rfc3339();
                        let cancelled_call = PersistedToolCall {
                            status: PersistedToolCallStatus::Cancelled,
                            ended_at: Some(ended_at),
                            result: Some(PersistedToolResult {
                                kind: PersistedToolResultKind::Cancelled,
                                summary: "Tool call cancelled before approval".to_string(),
                                output: None,
                                error: None,
                                duration_ms: 0,
                            }),
                            ..requested_call
                        };
                        let cancelled_msg = upsert_tool_call(
                            &conn,
                            &conversation_id,
                            &assistant_message_id,
                            cancelled_call,
                            Some(PersistedAssistantStatus::Stopped),
                        );
                        if let Some(updated) = &cancelled_msg {
                            *live_cell.lock().unwrap_or_else(|p| p.into_inner()) = updated.clone();
                        }
                        let _ = channel.send(StreamEventDto {
                            kind: ChatStreamingUpdateKindDto::ToolCancelled,
                            message: cancelled_msg
                                .as_ref()
                                .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                                .unwrap_or_else(|| {
                                    message_dto_for_scope(
                                        &workspace_path,
                                        &conversation_id,
                                        &conn,
                                        &assistant_message_id,
                                    )
                                }),
                        });
                        gate_dropped = true;
                    }
                }
                if gate_dropped {
                    break;
                }
            } else {
                let approval_reason = format!(
                    "Automatically approved by workspace tool policy ({})",
                    call.name
                );
                let mut running_call = persisted_tool_call(
                    owner,
                    call,
                    tool_description,
                    &approval_reason,
                    PersistedToolCallStatus::Running,
                    &requested_at,
                );
                running_call.decided_at = Some(requested_at.clone());
                running_call.started_at = Some(requested_at);
                let running_msg = upsert_tool_call(
                    &conn,
                    &conversation_id,
                    &assistant_message_id,
                    running_call.clone(),
                    Some(PersistedAssistantStatus::ToolRunning),
                );
                if let Some(updated) = &running_msg {
                    *live_cell.lock().unwrap_or_else(|p| p.into_inner()) = updated.clone();
                }
                let _ = channel.send(StreamEventDto {
                    kind: ChatStreamingUpdateKindDto::ToolStarted,
                    message: running_msg
                        .as_ref()
                        .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                        .unwrap_or_else(|| {
                            message_dto_for_scope(
                                &workspace_path,
                                &conversation_id,
                                &conn,
                                &assistant_message_id,
                            )
                        }),
                });

                let exec_started = Instant::now();
                let output = execute_tool_with_context(&workspace_path, call, &mcp_context, cancel_signal.share()).await;
                let duration_ms = exec_started.elapsed().as_millis() as i64;
                if cancel_signal.is_cancelled() {
                    let cancelled_call = PersistedToolCall {
                        status: PersistedToolCallStatus::Cancelled,
                        ended_at: Some(Utc::now().to_rfc3339()),
                        result: Some(PersistedToolResult {
                            kind: PersistedToolResultKind::Cancelled,
                            summary: "Tool execution cancelled".to_string(),
                            output: Some(output),
                            error: None,
                            duration_ms,
                        }),
                        ..running_call
                    };
                    let cancelled_msg = upsert_tool_call(
                        &conn,
                        &conversation_id,
                        &assistant_message_id,
                        cancelled_call,
                        Some(PersistedAssistantStatus::Stopped),
                    );
                    if let Some(updated) = &cancelled_msg {
                        *live_cell.lock().unwrap_or_else(|p| p.into_inner()) = updated.clone();
                    }
                    let _ = channel.send(StreamEventDto {
                        kind: ChatStreamingUpdateKindDto::ToolCancelled,
                        message: cancelled_msg
                            .as_ref()
                            .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                            .unwrap_or_else(|| {
                                message_dto_for_scope(
                                    &workspace_path,
                                    &conversation_id,
                                    &conn,
                                    &assistant_message_id,
                                )
                            }),
                    });
                    gate_dropped = true;
                    break;
                }
                messages.push(ProviderMessage::tool_result(
                                &call.id,
                                bound_tool_output_for_model(&output, MAX_TOOL_RESULT_BYTES),
                            ));
                let parsed_result = parse_tool_result(output, duration_ms);
                let (call_status, event_kind) = match parsed_result.kind {
                    PersistedToolResultKind::Error => (
                        PersistedToolCallStatus::Failed,
                        ChatStreamingUpdateKindDto::ToolFailed,
                    ),
                    _ => (
                        PersistedToolCallStatus::Succeeded,
                        ChatStreamingUpdateKindDto::ToolSucceeded,
                    ),
                };
                let finished_call = PersistedToolCall {
                    status: call_status,
                    ended_at: Some(Utc::now().to_rfc3339()),
                    result: Some(parsed_result),
                    ..running_call
                };
                let finished_msg = upsert_tool_call(
                    &conn,
                    &conversation_id,
                    &assistant_message_id,
                    finished_call,
                    Some(PersistedAssistantStatus::Streaming),
                );
                if let Some(updated) = &finished_msg {
                    *live_cell.lock().unwrap_or_else(|p| p.into_inner()) = updated.clone();
                }
                let _ = channel.send(StreamEventDto {
                    kind: event_kind,
                    message: finished_msg
                        .as_ref()
                        .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                        .unwrap_or_else(|| {
                            message_dto_for_scope(
                                &workspace_path,
                                &conversation_id,
                                &conn,
                                &assistant_message_id,
                            )
                        }),
                });
            }
        }

        // The loop iteration ends. A dropped gate (stop/cancel while parked at
        // an approval) preserves all already-streamed content from `live_cell`
        // and collapses cleanly to `Stopped`.
        if gate_dropped {
            final_content = live_cell
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .content
                .clone();
            last_usage = last_usage_state;
            final_stop_reason = stop_reason;
            finished_terminal = (PersistedAssistantStatus::Stopped, None);
            break;
        }
    }

    // Finalize: persist terminal status + emit the matching event.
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
    if let Some(reason) = &final_stop_reason {
        let _ = update_stop_reason(&conn, &conversation_id, &assistant_message_id, reason);
    }
    let message = read_one_message(&conn, &conversation_id, &assistant_message_id).or(finalized);
    let Some(message) = message else {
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
pub(super) fn message_dto_for_scope(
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

