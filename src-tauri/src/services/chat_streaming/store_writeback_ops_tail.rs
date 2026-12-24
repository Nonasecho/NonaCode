//! Remaining write-back helpers, split out of `store_writeback_ops.rs` (#11).
//!
//! Child of `store_writeback_ops`; `pub(crate)` keeps the parent glob re-export legal.

use super::*;
use crate::services::auto_work_contract::ToolSafety;
use crate::services::provider_api::ProviderTool;
use rusqlite::params;
use anyhow::anyhow;

/// Insert or update a single assistant message in segment 0 (used by the
/// start / retry paths to seed the pending snapshot).
pub(crate) fn upsert_assistant_message(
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
pub(crate) fn read_segment_zero(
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
pub(crate) fn build_request_messages(
    conn: &Arc<Mutex<Connection>>,
    attachment_store: &AttachmentStore,
    conversation_id: &str,
    trigger_message_id: &str,
    excluded_message_id: Option<&str>,
    tool_catalog: &crate::services::tool_catalog::ToolCatalog,
    mode: &str,
    custom_instructions: Option<&str>,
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

    let mut trigger_message = ProviderMessage::text("user", trigger.content.clone());
    trigger_message.image_blocks = resolve_image_blocks(attachment_store, trigger);
    result.push(trigger_message);

    let effective_mode = match mode.trim() {
        "plan" => "plan",
        "ask" => "ask",
        _ => "agent",
    };
    let effective_tools: Vec<ProviderTool> = if matches!(effective_mode, "plan" | "ask") {
        tool_catalog
            .tools
            .iter()
            .filter(|tool| {
                let mutating = tool_catalog
                    .catalog_tools
                    .iter()
                    .find(|ct| ct.definition.name == tool.name)
                    .is_some_and(|ct| ct.safety == ToolSafety::Mutating);
                !mutating && tool.name != "filesystem.write" && tool.name != "terminal.exec"
            })
            .cloned()
            .collect()
    } else {
        tool_catalog.tools.clone()
    };

    Ok(ProviderRequest {
        messages: result,
        system: Some(build_system_prompt(
            &tool_catalog.workspace_path,
            &effective_tools,
            effective_mode,
            custom_instructions,
        )),
        mode: effective_mode.to_string(),
        tools: effective_tools,
    })
}

/// Resolve a persisted user message's attachment refs into provider image
/// blocks. Failures quarantine individually: a missing or corrupt object
/// drops that image but never the whole request.
pub(crate) fn resolve_image_blocks(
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
pub(crate) fn request_payload(request: &ProviderRequest, trigger_excerpt: &str) -> PersistedRequestPayload {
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

pub(crate) fn excerpt(content: &str) -> String {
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
pub(crate) fn parse_retained_facts(raw: Option<&str>) -> Vec<String> {
    let Some(raw) = raw else {
        return Vec::new();
    };
    if raw.trim().is_empty() {
        return Vec::new();
    }
    serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
}

/// The `- fact` lines appended below a compacted summary. Empty when no facts.
pub(crate) fn retained_facts_section(facts: &[String]) -> String {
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
pub(crate) fn void_tool_calls_on_truncation(
    conn: &Arc<Mutex<Connection>>,
    conversation_id: &str,
    owner: ToolCallOwner<'_>,
    tool_descriptions: &std::collections::HashMap<String, String>,
    collected: &[ProviderToolCall],
    stop_reason: Option<&str>,
) {
    let now = Utc::now().to_rfc3339();
    for call in collected {
        let mut persisted = persisted_tool_call(
            owner,
            call,
            tool_descriptions.get(&call.name).map(String::as_str),
            "Voided because the model response was truncated",
            PersistedToolCallStatus::Failed,
            &now,
        );
        persisted.decided_at = Some(now.clone());
        persisted.started_at = Some(now.clone());
        persisted.ended_at = Some(now.clone());
        persisted.result = Some(PersistedToolResult {
            kind: PersistedToolResultKind::Error,
            summary: "响应被截断，工具调用已作废".to_string(),
            // Code-owned tail only; never the raw provider error body.
            output: Some(format!(
                "provider stop_reason: {}",
                stop_reason.unwrap_or("unknown")
            )),
            error: Some("turn truncated: tool call voided".to_string()),
            duration_ms: 0,
        });
        upsert_tool_call(
            conn,
            conversation_id,
            owner.assistant_message_id,
            persisted,
            None,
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
pub(crate) fn update_request_payload(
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
pub(crate) fn update_stop_reason(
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
const MAX_WORKSPACE_INSTRUCTIONS_BYTES: u64 = 8 * 1024;
const WORKSPACE_INSTRUCTION_CANDIDATES: &[&str] = &[
    "AGENTS.md",
    ".nonacode/AGENTS.md",
    "CLAUDE.md",
];

/// Safely discover repository-level agent instructions (`AGENTS.md`,
/// `.nonacode/AGENTS.md`, or `CLAUDE.md`) inside `workspace_path` without
/// following symlinks and capped at 8 KiB so prompts stay bounded and
/// prompt-cache friendly.
fn discover_workspace_instructions(workspace_path: &str) -> Option<(&'static str, String)> {
    let trimmed_root = workspace_path.trim();
    if trimmed_root.is_empty() {
        return None;
    }
    let scope = crate::services::security::path_scope::WorkspacePathScope::new(trimmed_root).ok()?;
    for &candidate in WORKSPACE_INSTRUCTION_CANDIDATES {
        let mut current = scope.root().to_path_buf();
        let mut safe = true;
        for segment in candidate.split('/') {
            current.push(segment);
            match crate::services::workspace_files::fs_util::no_follow_metadata(
                &current,
                "workspace_instructions",
            ) {
                Ok(meta) => {
                    if crate::services::workspace_files::fs_util::is_link_like(&meta) {
                        safe = false;
                        break;
                    }
                }
                Err(_) => {
                    safe = false;
                    break;
                }
            }
        }
        if !safe {
            continue;
        }
        let bytes = crate::services::workspace_files::fs_util::read_bounded_file(
            &current,
            MAX_WORKSPACE_INSTRUCTIONS_BYTES,
        )
        .ok()?;
        let text = String::from_utf8(bytes).ok()?;
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            return Some((candidate, trimmed.to_string()));
        }
    }
    None
}

pub(crate) fn build_system_prompt(
    workspace_path: &str,
    effective_tools: &[ProviderTool],
    mode: &str,
    custom_instructions: Option<&str>,
) -> String {
    let mut tools = effective_tools
        .iter()
        .map(|tool| tool.name.as_str())
        .collect::<Vec<_>>();
    tools.sort_unstable();
    let tool_list = if tools.is_empty() {
        "(none)".to_string()
    } else {
        tools.join(", ")
    };
    let mode_guidance = match mode {
        "plan" => "Focus on inspecting the workspace, analyzing requirements, and producing a clear implementation plan. Do not modify files or execute mutating commands.",
        "ask" => "Answer the user's question directly and concisely. Use read-only inspection only when needed; do not modify files or run mutating commands.",
        _ => "Complete the user's engineering task end to end using available tools safely and verifying your changes.",
    };
    let mut prompt = format!(
        "You are NonaCode, a coding assistant working inside the user's editor.\n\
         Workspace: {}\n\
         Mode: {}\n\
         Available tools: {}\n\
         \n\
         Rules:\n\
         - Answer in the language the user writes in.\n\
         - {}\n\
         - When a task needs files, terminals, or network access, use the tool \
         that matches the request. Do not fabricate tool results.\n\
         - If a tool asks for approval, wait for the user's decision before \
         continuing.\n\
         - Keep responses focused; explain decisions briefly unless asked for \
         detail.",
        workspace_path, mode, tool_list, mode_guidance
    );
    if let Some((source_file, project_rules)) = discover_workspace_instructions(workspace_path) {
        prompt.push_str("\n\nProject instructions (");
        prompt.push_str(source_file);
        prompt.push_str("):\n");
        prompt.push_str(&project_rules);
    }
    if let Some(instructions) = custom_instructions
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        prompt.push_str("\n\nAgent instructions:\n");
        prompt.push_str(instructions);
    }
    prompt
}

/// Read one assistant message by id from segment 0.
pub(crate) fn read_assistant_message(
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
pub(crate) fn read_one_message(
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
pub(crate) fn next_sequence(conn: &Arc<Mutex<Connection>>, conversation_id: &str) -> Result<i64> {
    let messages = read_segment_zero(conn, conversation_id)?;
    Ok(messages
        .iter()
        .map(|m| m.sequence)
        .max()
        .map(|v| v + 1)
        .unwrap_or(1))
}

/// Parse the composer mode id from the request. Accepts the three seeded modes.
pub(crate) fn parse_mode_id(value: &str) -> Result<PersistedComposerModeId> {
    match value {
        "agent" => Ok(PersistedComposerModeId::Agent),
        "plan" => Ok(PersistedComposerModeId::Plan),
        "ask" => Ok(PersistedComposerModeId::Ask),
        _ => Err(ServiceError::validation("modeId", "Composer mode is not available").into()),
    }
}

pub(crate) fn require_text<'a>(value: &'a str, field: &'static str, label: &str) -> Result<&'a str> {
    let value = value.trim();
    if value.is_empty() {
        return Err(ServiceError::validation(field, format!("{label} is required")).into());
    }
    Ok(value)
}
