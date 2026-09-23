//! Helpers for `store.rs`: request assembly and the assistant-message write-back path.
//!
//! Declared from `store.rs` as a private child module, so these items can reach the parent's
//! private types and fields, and `pub(super)` here exposes them to `store` (and its test child)
//! without widening anything outside the store module.

pub(crate) use super::*;

#[path = "store_writeback_ops.rs"]
mod ops;
pub(crate) use self::ops::*;


/// The supervised stream body. Drives the provider adapter, persists each
/// delta, and emits Channel events. Always finalizes the assistant message
/// (completed / stopped / failed) before returning so the persisted state is
/// never left hanging, and returns the finalized message so the awaiting
/// command can resolve with the terminal result.
#[allow(clippy::too_many_arguments)]
pub(super) async fn run_stream(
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

