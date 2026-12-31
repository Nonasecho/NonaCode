//! Supervised streaming runner for external CLI harnesses (`claude` / `codex`).
//!
//! Translates [`CliStreamEvent`] items from `services::cli_harness` into the
//! exact `PersistedChatMessage` + `StreamEventDto` sequence expected by the
//! frontend transcript and tool-call panels, while maintaining per-CLI
//! `--resume` session IDs and cross-agent handoff context.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Instant,
};

use anyhow::{anyhow, Result};
use chrono::Utc;
use rusqlite::Connection;
use uuid::Uuid;

use super::*;
use crate::services::{
    cli_harness::{
        load_cli_session, run_cli_turn, save_cli_session, CliHarnessKind, CliStreamEvent,
        CliTurnLaunch,
    },
    provider_api::{ProviderRequest, ProviderToolCall, ResolvedModelRoute},
};

const MAX_HANDOFF_MESSAGES: usize = 6;
const MAX_HANDOFF_MESSAGE_CHARS: usize = 1_200;

pub(super) async fn run_cli_stream(
    cli_kind: CliHarnessKind,
    conn: Arc<Mutex<Connection>>,
    workspace_path: String,
    conversation_id: String,
    assistant_message_id: String,
    route: ResolvedModelRoute,
    request: ProviderRequest,
    cancel_signal: CancelSignal,
    channel: StreamEmitter,
) -> Result<ChatStreamingResultDto> {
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
    let assistant_sequence = baseline_message.sequence;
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

    let (stored_session, bound_worktree, db_data_dir) = {
        let guard = lock_conn(&conn)?;
        let session = load_cli_session(&guard, &conversation_id, cli_kind)?;
        let worktree =
            crate::services::conversation::git_binding::resolve_effective_conversation_cwd(
                &guard,
                &workspace_path,
                &conversation_id,
            );
        let data_dir = guard
            .path()
            .filter(|p| !p.is_empty())
            .and_then(|p| std::path::Path::new(p).parent().map(std::path::Path::to_path_buf));
        (session, worktree, data_dir)
    };

    let (effective_cwd, system_append) = match bound_worktree {
        Some((wt_path, branch)) => {
            let branch_label = branch.as_deref().unwrap_or("detached");
            let wt_note = format!(
                "Isolated Git Worktree Active: working directory is `{wt_path}` on branch `{branch_label}` (base workspace `{workspace_path}`)."
            );
            let merged_sys = match request.system.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                Some(existing) => Some(format!("{existing}\n\n{wt_note}")),
                None => Some(wt_note),
            };
            (wt_path, merged_sys)
        }
        None => (workspace_path.clone(), request.system.clone()),
    };

    let session_scope_key = match crate::services::cli_harness::remote_daemon::extract_remote_target_from_base_url(&route.base_url) {
        Some(remote) => format!(
            "remote:{}:{}",
            remote.endpoint_url,
            remote.remote_workspace.as_deref().unwrap_or(&effective_cwd)
        ),
        None => effective_cwd.clone(),
    };

    let valid_stored_session = stored_session.filter(|session| {
        session.working_directory.is_empty() || session.working_directory == session_scope_key
    });

    let handoff_cursor = valid_stored_session
        .as_ref()
        .map(|session| session.last_sequence)
        .unwrap_or(0);

    let (prompt, image_paths) = build_turn_prompt_and_images(
        &conn,
        &conversation_id,
        assistant_sequence,
        handoff_cursor,
        &effective_cwd,
        db_data_dir.as_deref(),
        &request,
    );

    let launch = CliTurnLaunch {
        kind: cli_kind,
        base_url: route.base_url.clone(),
        model_id: route.model_id.clone(),
        api_key: route.api_key.clone(),
        workspace_path: effective_cwd,
        mode: request.mode.clone(),
        prompt,
        system_append,
        resume_session_id: valid_stored_session
            .map(|s| s.external_session_id)
            .filter(|id| !id.trim().is_empty()),
        is_delegated_subturn: false,
        image_paths,
    };

    let live_cell = Arc::new(Mutex::new(baseline_message));
    let mut last_usage: Option<(i64, i64, i64)> = None;
    let mut captured_session_id: Option<String> = None;
    let mut active_tools: HashMap<String, (PersistedToolCall, Instant)> = HashMap::new();

    let outcome = run_cli_turn(&launch, cancel_signal.share(), |event| match event {
        CliStreamEvent::SessionStarted {
            external_session_id,
        } => {
            captured_session_id = Some(external_session_id.clone());
            if let Ok(guard) = lock_conn(&conn) {
                let _ = save_cli_session(
                    &guard,
                    &conversation_id,
                    cli_kind,
                    &external_session_id,
                    handoff_cursor,
                    &session_scope_key,
                );
            }
        }
        CliStreamEvent::ThinkingDelta(delta) => {
            let (dto, content, thinking, usage) = {
                let mut live = live_cell.lock().unwrap_or_else(|p| p.into_inner());
                if let Some(assistant) = live.assistant.as_mut() {
                    assistant.thinking.push_str(&delta);
                    assistant.status = PersistedAssistantStatus::Thinking;
                }
                let thinking = live.assistant.as_ref().map(|s| s.thinking.clone());
                let usage = live.assistant.as_ref().and_then(|s| {
                    s.usage
                        .as_ref()
                        .map(|u| (u.input_tokens, u.output_tokens, u.total_tokens))
                });
                (
                    to_message_dto(&workspace_path, &conversation_id, &live),
                    live.content.clone(),
                    thinking,
                    usage,
                )
            };
            update_window(
                &conn,
                &conversation_id,
                &assistant_message_id,
                WindowWrite {
                    content: Some(content),
                    thinking,
                    usage,
                },
            );
            channel.send(StreamEventDto {
                kind: ChatStreamingUpdateKindDto::ThinkingDelta,
                message: dto,
            });
        }
        CliStreamEvent::TextDelta(delta) => {
            let (dto, content, thinking, usage) = {
                let mut live = live_cell.lock().unwrap_or_else(|p| p.into_inner());
                live.content.push_str(&delta);
                if let Some(assistant) = live.assistant.as_mut() {
                    assistant.status = PersistedAssistantStatus::Streaming;
                }
                let thinking = live.assistant.as_ref().map(|s| s.thinking.clone());
                let usage = live.assistant.as_ref().and_then(|s| {
                    s.usage
                        .as_ref()
                        .map(|u| (u.input_tokens, u.output_tokens, u.total_tokens))
                });
                (
                    to_message_dto(&workspace_path, &conversation_id, &live),
                    live.content.clone(),
                    thinking,
                    usage,
                )
            };
            update_window(
                &conn,
                &conversation_id,
                &assistant_message_id,
                WindowWrite {
                    content: Some(content),
                    thinking,
                    usage,
                },
            );
            channel.send(StreamEventDto {
                kind: ChatStreamingUpdateKindDto::ContentDelta,
                message: dto,
            });
        }
        CliStreamEvent::ToolStarted {
            call_id,
            name,
            arguments_json,
        } => {
            let owner = ToolCallOwner {
                assistant_message_id: &assistant_message_id,
                run_id: &owner_run_id,
                attempt: owner_attempt,
            };
            let provider_call = ProviderToolCall {
                id: call_id.clone(),
                name: name.clone(),
                arguments: arguments_json,
            };
            let now_iso = Utc::now().to_rfc3339();
            let mut running_call = persisted_tool_call(
                owner,
                &provider_call,
                Some(&format!("{} tool: {}", cli_kind.display_name(), name)),
                &format!("Executed inside {}", cli_kind.display_name()),
                PersistedToolCallStatus::Running,
                &now_iso,
            );
            running_call.decided_at = Some(now_iso.clone());
            running_call.started_at = Some(now_iso);

            let updated_msg = upsert_tool_call(
                &conn,
                &conversation_id,
                &assistant_message_id,
                running_call.clone(),
                Some(PersistedAssistantStatus::ToolRunning),
            );
            if let Some(updated) = &updated_msg {
                *live_cell.lock().unwrap_or_else(|p| p.into_inner()) = updated.clone();
            }
            active_tools.insert(call_id, (running_call, Instant::now()));
            let dto = updated_msg
                .as_ref()
                .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                .unwrap_or_else(|| {
                    message_dto_for_scope(
                        &workspace_path,
                        &conversation_id,
                        &conn,
                        &assistant_message_id,
                    )
                });
            channel.send(StreamEventDto {
                kind: ChatStreamingUpdateKindDto::ToolStarted,
                message: dto,
            });
        }
        CliStreamEvent::ToolFinished {
            call_id,
            output,
            is_error,
        } => {
            let (base_call, duration_ms) = match active_tools.remove(&call_id) {
                Some((call, started)) => (call, started.elapsed().as_millis() as i64),
                None => {
                    let owner = ToolCallOwner {
                        assistant_message_id: &assistant_message_id,
                        run_id: &owner_run_id,
                        attempt: owner_attempt,
                    };
                    let fallback = ProviderToolCall {
                        id: call_id.clone(),
                        name: "cli_tool".to_string(),
                        arguments: "{}".to_string(),
                    };
                    let now_iso = Utc::now().to_rfc3339();
                    (
                        persisted_tool_call(
                            owner,
                            &fallback,
                            Some("External CLI tool execution"),
                            "Executed inside external CLI",
                            PersistedToolCallStatus::Running,
                            &now_iso,
                        ),
                        0,
                    )
                }
            };

            let (status, result_kind, event_kind, summary, out_text, err_text) = if is_error {
                let msg = if output.trim().is_empty() {
                    format!("{} failed", base_call.tool.label)
                } else {
                    first_line_summary(&output, 120)
                };
                (
                    PersistedToolCallStatus::Failed,
                    PersistedToolResultKind::Error,
                    ChatStreamingUpdateKindDto::ToolFailed,
                    msg,
                    None,
                    Some(output),
                )
            } else {
                let msg = if output.trim().is_empty() {
                    format!("{} completed", base_call.tool.label)
                } else {
                    first_line_summary(&output, 120)
                };
                (
                    PersistedToolCallStatus::Succeeded,
                    PersistedToolResultKind::Success,
                    ChatStreamingUpdateKindDto::ToolSucceeded,
                    msg,
                    (!output.is_empty()).then_some(output),
                    None,
                )
            };

            let finished_call = PersistedToolCall {
                status,
                ended_at: Some(Utc::now().to_rfc3339()),
                result: Some(PersistedToolResult {
                    kind: result_kind,
                    summary,
                    output: out_text,
                    error: err_text,
                    duration_ms,
                }),
                ..base_call
            };
            let updated_msg = upsert_tool_call(
                &conn,
                &conversation_id,
                &assistant_message_id,
                finished_call,
                Some(PersistedAssistantStatus::Streaming),
            );
            if let Some(updated) = &updated_msg {
                *live_cell.lock().unwrap_or_else(|p| p.into_inner()) = updated.clone();
            }
            let dto = updated_msg
                .as_ref()
                .map(|m| to_message_dto(&workspace_path, &conversation_id, m))
                .unwrap_or_else(|| {
                    message_dto_for_scope(
                        &workspace_path,
                        &conversation_id,
                        &conn,
                        &assistant_message_id,
                    )
                });
            channel.send(StreamEventDto {
                kind: event_kind,
                message: dto,
            });
        }
        CliStreamEvent::Usage {
            input_tokens,
            output_tokens,
            total_tokens,
        } => {
            last_usage = Some((input_tokens, output_tokens, total_tokens));
            let dto = {
                let mut live = live_cell.lock().unwrap_or_else(|p| p.into_inner());
                if let Some(assistant) = live.assistant.as_mut() {
                    assistant.usage = Some(PersistedAssistantUsage {
                        input_tokens,
                        output_tokens,
                        total_tokens,
                        elapsed_ms: 0,
                    });
                }
                to_message_dto(&workspace_path, &conversation_id, &live)
            };
            channel.send(StreamEventDto {
                kind: ChatStreamingUpdateKindDto::Usage,
                message: dto,
            });
        }
    })
    .await;

    // Settle any in-flight tool calls if the CLI exited or was stopped early.
    if !active_tools.is_empty() {
        let now_iso = Utc::now().to_rfc3339();
        for (_, (call, started)) in active_tools.drain() {
            let cancelled = PersistedToolCall {
                status: PersistedToolCallStatus::Cancelled,
                ended_at: Some(now_iso.clone()),
                result: Some(PersistedToolResult {
                    kind: PersistedToolResultKind::Cancelled,
                    summary: "CLI process stopped before tool finished".to_string(),
                    output: None,
                    error: None,
                    duration_ms: started.elapsed().as_millis() as i64,
                }),
                ..call
            };
            let _ = upsert_tool_call(
                &conn,
                &conversation_id,
                &assistant_message_id,
                cancelled,
                None,
            );
        }
    }

    let final_content = live_cell
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .content
        .clone();

    let mut rate_limit_stop_reason: Option<String> = None;
    let (terminal_status, terminal_error) = if cancel_signal.is_cancelled() {
        (PersistedAssistantStatus::Stopped, None)
    } else {
        match outcome {
            Ok(turn_outcome) => {
                if let Some(session_id) = turn_outcome
                    .external_session_id
                    .or(captured_session_id)
                {
                    if let Ok(guard) = lock_conn(&conn) {
                        let _ = save_cli_session(
                            &guard,
                            &conversation_id,
                            cli_kind,
                            &session_id,
                            assistant_sequence,
                            &session_scope_key,
                        );
                    }
                }
                if turn_outcome.rate_limited {
                    let secs = turn_outcome.retry_after_secs.unwrap_or(300);
                    rate_limit_stop_reason = Some(format!("rate_limited:{secs}"));
                    if final_content.trim().is_empty() {
                        (
                            PersistedAssistantStatus::Failed,
                            Some(format!(
                                "{} rate limit reached (cooldown {secs}s)",
                                cli_kind.display_name()
                            )),
                        )
                    } else {
                        (PersistedAssistantStatus::Completed, None)
                    }
                } else {
                    (PersistedAssistantStatus::Completed, None)
                }
            }
            Err(err) => {
                let err_str = err.to_string();
                if let Some(secs) =
                    crate::services::cli_harness::parse_rate_limit_retry_secs(&err_str)
                {
                    rate_limit_stop_reason = Some(format!("rate_limited:{secs}"));
                }
                (PersistedAssistantStatus::Failed, Some(err_str))
            }
        }
    };

    let finalized = update_assistant(
        &conn,
        &conversation_id,
        &assistant_message_id,
        terminal_status,
        Some(&final_content),
        last_usage,
        terminal_error,
    );
    if let Some(ref reason) = rate_limit_stop_reason {
        let _ = update_stop_reason(&conn, &conversation_id, &assistant_message_id, reason);
    }
    let message = read_one_message(&conn, &conversation_id, &assistant_message_id)
        .or(finalized)
        .ok_or_else(|| anyhow!("assistant CLI response could not be finalized"))?;

    let kind_event = match terminal_status {
        PersistedAssistantStatus::Completed => ChatStreamingUpdateKindDto::Completed,
        PersistedAssistantStatus::Stopped => ChatStreamingUpdateKindDto::Stopped,
        _ => ChatStreamingUpdateKindDto::Failed,
    };
    let message_dto = to_message_dto(&workspace_path, &conversation_id, &message);
    channel.send(StreamEventDto {
        kind: kind_event,
        message: message_dto.clone(),
    });
    Ok(ChatStreamingResultDto {
        workspace_path,
        conversation_id,
        message: message_dto,
    })
}

fn build_turn_prompt_and_images(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    assistant_sequence: i64,
    handoff_cursor: i64,
    effective_cwd: &str,
    db_data_dir: Option<&std::path::Path>,
    request: &ProviderRequest,
) -> (String, Vec<String>) {
    let latest_prompt = request
        .messages
        .last()
        .map(|m| m.content.clone())
        .unwrap_or_default();

    let Ok(segment_messages) = read_segment_zero(conn, conversation_id) else {
        return (latest_prompt, Vec::new());
    };

    // Find the trigger user message (immediately precedes assistant_sequence).
    let trigger_msg = segment_messages
        .iter()
        .rev()
        .find(|m| m.role == PersistedChatRole::User && m.sequence < assistant_sequence);
    let trigger_sequence = trigger_msg
        .map(|m| m.sequence)
        .unwrap_or(assistant_sequence);

    let mut latest_prompt = latest_prompt;
    let mut resolved_image_paths = Vec::new();
    if let Some(atts) = trigger_msg.and_then(|m| m.attachments.as_ref()) {
        let attachment_store = db_data_dir
            .map(|dir| crate::services::attachment::store::AttachmentStore::new(&dir.join("attachments")));
        let mut prompt_refs = Vec::new();
        for att in atts {
            let trimmed_name = att.name.trim();
            let ws_candidate = std::path::Path::new(effective_cwd).join(trimmed_name);
            if !trimmed_name.is_empty() && ws_candidate.is_file() {
                let full_path = ws_candidate.to_string_lossy().into_owned();
                resolved_image_paths.push(full_path);
                prompt_refs.push(format!("@{trimmed_name}"));
                continue;
            }
            if let Some(store) = attachment_store.as_ref() {
                let fallback_mime =
                    crate::services::attachment::AttachmentMediaType::from_mime(&att.media_type);
                if let Ok(cli_file) = store.materialize_cli_file(&att.sha256, fallback_mime) {
                    let full_path = cli_file.to_string_lossy().into_owned();
                    prompt_refs.push(full_path.clone());
                    resolved_image_paths.push(full_path);
                    continue;
                }
            }
            if !trimmed_name.is_empty() {
                prompt_refs.push(format!("@{trimmed_name}"));
            }
        }
        if !prompt_refs.is_empty() {
            latest_prompt = format!(
                "{latest_prompt}\n\n[Attached Image(s): {}]",
                prompt_refs.join(", ")
            );
        }
    }

    let intermediate: Vec<&PersistedChatMessage> = segment_messages
        .iter()
        .filter(|m| {
            m.sequence > handoff_cursor
                && m.sequence < trigger_sequence
                && !m.content.trim().is_empty()
        })
        .collect();

    if intermediate.is_empty() {
        return (latest_prompt, resolved_image_paths);
    }

    let start = intermediate.len().saturating_sub(MAX_HANDOFF_MESSAGES);
    let lines: Vec<String> = intermediate[start..]
        .iter()
        .map(|msg| {
            let speaker = match msg.role {
                PersistedChatRole::User => "User".to_string(),
                PersistedChatRole::Assistant => {
                    let model = msg
                        .assistant
                        .as_ref()
                        .map(|a| a.model_id.as_str())
                        .unwrap_or("Assistant");
                    format!("Assistant ({model})")
                }
            };
            let excerpt: String = msg
                .content
                .trim()
                .chars()
                .take(MAX_HANDOFF_MESSAGE_CHARS)
                .collect();
            format!("{speaker}: {excerpt}")
        })
        .collect();

    let combined = format!(
        "[Prior Conversation / Cross-Agent Handoff]\n{}\n\n[Current User Request]\n{}",
        lines.join("\n\n"),
        latest_prompt
    );
    (combined, resolved_image_paths)
}

fn first_line_summary(text: &str, max_chars: usize) -> String {
    let line = text
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("Completed");
    let truncated: String = line.chars().take(max_chars).collect();
    if line.chars().count() > max_chars {
        format!("{truncated}…")
    } else {
        truncated
    }
}
