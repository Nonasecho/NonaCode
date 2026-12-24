//! Write-back helpers for the streaming loop, split out of `store_writeback.rs` (#11).
//!
//! Child module of `store_writeback`; `pub(crate)` so the parent's glob re-export is legal.

pub(crate) use super::*;

#[path = "store_writeback_ops_tail.rs"]
mod tail_ops;
pub(crate) use self::tail_ops::*;

use anyhow::anyhow;

/// Owner identity binding a tool call to its assistant message, run, and attempt.
#[derive(Debug, Clone, Copy)]
pub(crate) struct ToolCallOwner<'a> {
    pub(crate) assistant_message_id: &'a str,
    pub(crate) run_id: &'a str,
    pub(crate) attempt: i64,
}

/// Build a `PersistedToolCall` from a provider call, tying it to the current
/// assistant message, run, and attempt. Every contract-required metadata field
/// (`assistant_message_id`, `run_id`, `attempt`, `tool.description`,
/// `approval_reason`, and non-empty `input_fields` names/labels) is guaranteed
/// non-empty so the frontend `chatToolCallIsValid` / `chatToolCallsMatchOwner`
/// invariants hold on every emitted event.
pub(crate) fn persisted_tool_call(
    owner: ToolCallOwner<'_>,
    call: &ProviderToolCall,
    tool_description: Option<&str>,
    approval_reason: &str,
    status: PersistedToolCallStatus,
    requested_at: &str,
) -> PersistedToolCall {
    let arguments = serde_json::from_str::<serde_json::Value>(&call.arguments)
        .unwrap_or(serde_json::Value::Object(Default::default()));
    let input_fields = match arguments {
        serde_json::Value::Object(map) => map
            .into_iter()
            .filter_map(|(name, value)| {
                let trimmed = name.trim();
                if trimmed.is_empty() {
                    return None;
                }
                Some(PersistedToolInputField {
                    label: trimmed.to_string(),
                    name: trimmed.to_string(),
                    value: value.to_string(),
                    sensitive: false,
                })
            })
            .collect::<Vec<_>>(),
        _ => Vec::new(),
    };
    let description = tool_description
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| format!("Invoke tool {}", call.name));
    let reason = approval_reason.trim();
    let approval_reason = if reason.is_empty() {
        format!("Tool call requested for {}", call.name)
    } else {
        reason.to_string()
    };
    PersistedToolCall {
        id: call.id.clone(),
        assistant_message_id: owner.assistant_message_id.to_string(),
        run_id: owner.run_id.to_string(),
        attempt: owner.attempt.max(1),
        tool: PersistedToolDefinition {
            id: call.name.clone(),
            label: call.name.clone(),
            description,
        },
        input_fields,
        approval_reason,
        status,
        requested_at: requested_at.to_string(),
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
pub(crate) fn execute_tool(workspace_path: &str, call: &ProviderToolCall) -> String {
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
/// panel renders. An `error` key maps to a failed result; everything else is a
/// success with the output kept verbatim.
pub(crate) fn parse_tool_result(output: String, duration_ms: i64) -> PersistedToolResult {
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
                .filter(|value| !value.trim().is_empty())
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
                .filter(|value| !value.trim().is_empty())
                .unwrap_or("tool call failed")
                .to_string()
        }),
        duration_ms: duration_ms.max(0),
    }
}

/// Elapsed wall time between the attempt's `started_at` and its terminal
/// `ended_at`, in whole milliseconds. Unparseable or inverted clocks degrade
/// to 0 rather than surfacing a negative duration.
pub(crate) fn elapsed_milliseconds(started_at: &str, ended_at: Option<&str>) -> i64 {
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
pub(crate) async fn wait_for_terminal(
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

pub(crate) fn settle_terminal_state(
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
pub(crate) const WRITE_BATCH_MAX_DELAY: Duration = Duration::from_millis(200);

/// Bytes of accumulated delta text that force a window flush even when the
/// time budget has not elapsed (item 3.1, time-or-bytes first-to-fire). A
/// slow model otherwise accumulates a full quote under a pure 200ms window.
pub(crate) const WRITE_BATCH_MAX_BYTES: usize = 64 * 1024;

// ---------------------------------------------------------------------------
// Connection helpers over `Arc<Mutex<Connection>>`.
// ---------------------------------------------------------------------------

pub(crate) fn lock_conn(conn: &Arc<Mutex<Connection>>) -> Result<MutexGuard<'_, Connection>> {
    conn.lock()
        .map_err(|_| anyhow::anyhow!("chat history database lock poisoned"))
}

pub(crate) fn finalize_spawn_failure(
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
pub(crate) fn upsert_tool_call(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    assistant_message_id: &str,
    call: PersistedToolCall,
    assistant_status: Option<PersistedAssistantStatus>,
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
        let now = Utc::now().to_rfc3339();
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
        if let Some(status) = assistant_status {
            snapshot.status = status;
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
        }
        snapshot.updated_at = now.clone();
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
                now,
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

pub(crate) fn update_assistant(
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
pub(crate) enum WriteMsg {
    Window(WindowWrite),
    Flush(tokio::sync::oneshot::Sender<()>),
}

/// One batched write handed to the background writer (item 3). Sending the
/// latest snapshot rather than a delta keeps the writer merge-free: the
/// callback always writes the full current content, so overlapping writes
/// simply replace each other without any reconciliation.
pub(crate) struct WindowWrite {
    pub(crate) content: Option<String>,
    pub(crate) thinking: Option<String>,
    pub(crate) usage: Option<(i64, i64, i64)>,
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
pub(crate) struct PendingWindow {
    pub(crate) started: Option<Instant>,
    pub(crate) bytes: usize,
    pub(crate) usage: Option<(i64, i64, i64)>,
}

impl PendingWindow {
    /// Record an incoming delta's byte length and return `true` when the
    /// batching window should flush (either `WRITE_BATCH_MAX_DELAY` has
    /// elapsed since the window opened, or accumulated bytes reached
    /// `WRITE_BATCH_MAX_BYTES`). Unlike resetting `started` on every delta,
    /// anchoring `started` to the first delta guarantees even a slow stream
    /// flushes within the 200ms bound.
    pub(crate) fn record_delta(&mut self, bytes: usize, now: Instant) -> bool {
        let started = *self.started.get_or_insert(now);
        self.bytes += bytes;
        let due = now.saturating_duration_since(started) >= WRITE_BATCH_MAX_DELAY
            || self.bytes >= WRITE_BATCH_MAX_BYTES;
        if due {
            self.bytes = 0;
            self.started = None;
        }
        due
    }
}

/// Flush the pending window to the writer and wait for it to land on disk:
/// emits the accumulated snapshot as a window message, then sends a flush
/// barrier and awaits the writer's ack (a caller that must read the
/// persisted state — tool writes, the terminal write — sees the latest
/// content after it returns). The window cell is taken empty so a
/// subsequent delta opens a fresh window.
pub(crate) async fn flush_window(
    write_tx: &mpsc::UnboundedSender<WriteMsg>,
    window_cell: &Arc<Mutex<PendingWindow>>,
    live_cell: &Arc<Mutex<PersistedChatMessage>>,
) {
    // Both cells converge on the same snapshot: the live mirror is the
    // current content, the window cell decides whether that content is still
    // unpersisted. Lock order is live → window everywhere (see on_chunk).
    let pending = {
        let live = live_cell.lock().unwrap_or_else(|p| p.into_inner());
        let mut window = window_cell.lock().unwrap_or_else(|p| p.into_inner());
        let content = if window.started.is_some() {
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
pub(crate) async fn flush_barrier(write_tx: &mpsc::UnboundedSender<WriteMsg>) {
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
pub(crate) fn update_window(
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

