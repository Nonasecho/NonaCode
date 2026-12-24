//! OpenAI Chat Completions adapter (`openai-completions`).
//!
//! Streaming + non-streaming calls share one endpoint builder, one body shape
//! and one SSE frame decoder. Endpoint: `{root}/chat/completions`.

use std::time::Duration;

use anyhow::{anyhow, Result};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::Deserialize;
use tokio::sync::watch;

use super::{
    http_status_is_retryable, next_chunk, normalize_base, provider_client, sse::parse_sse_buffer,
    transport_is_retryable, CompletionOutcome, ProviderChunk, ProviderMessage,
    ProviderRequest, ProviderToolCall, ResolvedModelRoute, StreamFailure, SseFrame,
};

pub(super) async fn stream(
    route: &ResolvedModelRoute,
    request: ProviderRequest,
    mut cancel: watch::Receiver<bool>,
    idle_timeout: Option<Duration>,
    on_chunk: &(dyn Fn(ProviderChunk) + Send + Sync),
) -> Result<(), StreamFailure> {
    let client = provider_client(&route.proxy)?;
    let url = chat_completions_url(&route.base_url);
    let body = stream_body(route, &request);

    let response = tokio::select! {
        biased;
        _ = cancel.changed() => return Ok(()),
        result = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", route.api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send() => match result {
                Ok(r) => r,
                Err(error) => {
                    return Err(StreamFailure {
                        label: crate::services::provider_http::transport_error_label("provider stream", &error),
                        retryable: transport_is_retryable(&error),
                    });
                }
            },
    };

    let status = response.status();
    if !status.is_success() {
        // The body is parsed only for a sanitized `error.code`-style token;
        // free text never surfaces (see `provider_http`).
        return Err(StreamFailure {
            label: crate::services::provider_http::http_error_label("provider stream", status, response)
                .await,
            retryable: http_status_is_retryable(status),
        });
    }

    let mut stream = response.bytes_stream();
    let mut utf8 = super::Utf8StreamDecoder::default();
    let mut buffer = String::new();
    let mut tool_accumulator = ToolCallAccumulator::default();
    let mut pending_finish_reason: Option<String> = None;
    loop {
        tokio::select! {
            biased;
            _ = cancel.changed() => return Ok(()),
            chunk = next_chunk(&mut stream, idle_timeout) => match chunk {
                Err(()) => {
                    // The gap between bytes exceeded the idle bound. This is a
                    // read-phase failure — bytes may already have been
                    // emitted, so an automatic retry would duplicate events;
                    // the caller surfaces the label and keeps the partial
                    // output.
                    return Err(StreamFailure {
                        label: "provider stream idle timed out".to_string(),
                        retryable: false,
                    });
                }
                Ok(Some(Ok(bytes))) => {
                    utf8.push(&bytes, &mut buffer);
                    let (frames, remaining) = parse_sse_buffer(&buffer);
                    buffer = remaining;
                    for frame in frames {
                        if let Some(reason) = extract_finish_reason(&frame) {
                            pending_finish_reason = Some(reason);
                        }
                        if let Some(tool_calls) = decode_tool_calls(&frame, &mut tool_accumulator) {
                            for call in tool_calls {
                                on_chunk(ProviderChunk::ToolCall {
                                    call_id: call.id,
                                    name: call.name,
                                    arguments: call.arguments,
                                });
                            }
                            continue;
                        }
                        if let Some(chunk) = decode_frame(&frame) {
                            match chunk {
                                ProviderChunk::Done => {
                                    if let Some(reason) = pending_finish_reason.take() {
                                        on_chunk(ProviderChunk::StopReason(reason));
                                    }
                                    return Ok(());
                                }
                                ProviderChunk::Error(_) => {
                                    return Err(StreamFailure {
                                        label: "provider stream error".to_string(),
                                        retryable: false,
                                    });
                                }
                                other => on_chunk(other),
                            }
                        }
                    }
                }
                // A transport failure mid-stream is not retryable: bytes
                // may already have been emitted, so a retry would duplicate
                // events.
                Ok(Some(Err(_))) => {
                    return Err(StreamFailure {
                        label: "provider stream read failed".to_string(),
                        retryable: false,
                    });
                }
                Ok(None) => {
                    utf8.finish(&mut buffer);
                    // Stream closed without [DONE]: treat as completion.
                    return Ok(());
                }
            },
        }
    }
}

/// Parse one Chat Completions frame's tool-call deltas into the accumulator.
/// Returns `Some(calls)` when the batch finished (`finish_reason:
/// "tool_calls"`), `None` otherwise. The frame is then skipped by the
/// stateless decoder (it is not a text/usage/done signal itself).
fn decode_tool_calls(frame: &SseFrame, accumulator: &mut ToolCallAccumulator) -> Option<Vec<ProviderToolCall>> {
    let data = frame.data.trim();
    if data.is_empty() || data == "[DONE]" {
        return None;
    }
    let parsed: Chunk = serde_json::from_str(data).ok()?;
    let choice = parsed.choices.first()?;
    if choice.delta.tool_calls.is_empty() && choice.finish_reason.as_deref() != Some("tool_calls") {
        return None;
    }
    let completed = accumulator.feed(&choice.delta.tool_calls, choice.finish_reason.as_deref());
    if completed.is_empty() {
        None
    } else {
        Some(completed)
    }
}

/// Extract the stream's `finish_reason` from a Chat Completions frame (item 2).
///
/// The stateless decoder ignores `finish_reason` unless it is `tool_calls`
/// (where it closes a tool-call batch); `stop` / `length` / `content_filter`
/// and friends are dropped. This peek captures them so the stream loop can
/// flush a `StopReason` right before `[DONE]`.
fn extract_finish_reason(frame: &SseFrame) -> Option<String> {
    let data = frame.data.trim();
    if data.is_empty() || data == "[DONE]" {
        return None;
    }
    let parsed: Chunk = serde_json::from_str(data).ok()?;
    parsed
        .choices
        .first()
        .and_then(|choice| choice.finish_reason.clone())
        .filter(|reason| reason != "tool_calls")
}

pub(super) async fn complete(
    route: &ResolvedModelRoute,
    prompt: &str,
    timeout: Option<Duration>,
) -> Result<CompletionOutcome> {
    let client = crate::services::provider_http::provider_client(&route.proxy, timeout)?;
    let url = chat_completions_url(&route.base_url);
    let mut body = serde_json::json!({
        "model": route.model_id,
        "messages": [{ "role": "user", "content": prompt }],
    });
    if let Some(max_tokens) = route.max_tokens.filter(|&value| value > 0) {
        body["max_tokens"] = serde_json::json!(max_tokens);
    }
    // Model-level sampling defaults: None never emits the key, so the
    // provider's own default applies.
    if let Some(temperature) = route.temperature {
        body["temperature"] = serde_json::json!(temperature);
    }
    if let Some(top_p) = route.top_p {
        body["top_p"] = serde_json::json!(top_p);
    }
    let response = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", route.api_key))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|error| {
            anyhow!(
                "{}",
                crate::services::provider_http::transport_error_label("provider complete", &error)
            )
        })?;
    let status = response.status();
    if !status.is_success() {
        return Err(anyhow!(
            "{}",
            crate::services::provider_http::http_error_label("provider complete", status, response)
                .await
        ));
    }
    let payload: Completion = response
        .json()
        .await
        .map_err(|_| anyhow!("provider completion response was invalid"))?;
    let choice = payload.choices.first();
    let text = choice
        .and_then(|choice| choice.message.content.clone())
        .unwrap_or_default();
    let stop_reason = choice.and_then(|choice| choice.finish_reason.clone());
    let usage = payload.usage.map(|u| {
        let total_tokens = if u.total_tokens > 0 {
            u.total_tokens
        } else {
            u.prompt_tokens + u.completion_tokens
        };
        super::CompletionUsage {
            input_tokens: u.prompt_tokens,
            output_tokens: u.completion_tokens,
            total_tokens,
        }
    });
    Ok(CompletionOutcome {
        text,
        stop_reason,
        usage,
    })
}

fn prepend_system_message(
    system: Option<&str>,
    messages: Vec<ProviderMessage>,
) -> Vec<ProviderMessage> {
    let Some(system) = system.filter(|value| !value.trim().is_empty()) else {
        return messages;
    };
    let mut all = Vec::with_capacity(messages.len() + 1);
    all.push(ProviderMessage::text("system", system));
    all.extend(messages);
    all
}

/// Project protocol-independent messages into Chat Completions message
/// shapes. `tool` role → OpenAI tool message (`content` + `tool_call_id`);
/// `assistant` with `tool_calls` → `tool_calls` array.
fn project_messages(messages: &[ProviderMessage]) -> Vec<serde_json::Value> {
    messages
        .iter()
        .map(|message| {
            if message.role == "tool" {
                let tool_call_id = message
                    .tool_call_id
                    .clone()
                    .unwrap_or_else(|| message.tool_use_id.clone().unwrap_or_default());
                serde_json::json!({
                    "role": "tool",
                    "content": message.content,
                    "tool_call_id": tool_call_id,
                })
            } else if !message.tool_calls.is_empty() {
                serde_json::json!({
                    "role": "assistant",
                    "content": message.content,
                    "tool_calls": message.tool_calls.iter().map(|call| {
                        serde_json::json!({
                            "id": call.id,
                            "type": "function",
                            "function": {
                                "name": call.name,
                                "arguments": call.arguments,
                            },
                        })
                    }).collect::<Vec<_>>(),
                })
            } else if !message.image_blocks.is_empty() {
                // OpenAI vision: content becomes an array of text + image_url
                // parts when images are present.
                let mut content = Vec::new();
                if !message.content.is_empty() {
                    content.push(serde_json::json!({
                        "type": "text",
                        "text": message.content,
                    }));
                }
                for block in &message.image_blocks {
                    let data_url = format!(
                        "data:{media_type};base64,{data}",
                        media_type = block.media_type,
                        data = BASE64.encode(&block.bytes),
                    );
                    content.push(serde_json::json!({
                        "type": "image_url",
                        "image_url": { "url": data_url },
                    }));
                }
                serde_json::json!({
                    "role": message.role,
                    "content": content,
                })
            } else {
                serde_json::json!({
                    "role": message.role,
                    "content": message.content,
                })
            }
        })
        .collect()
}

fn stream_body(route: &ResolvedModelRoute, request: &ProviderRequest) -> serde_json::Value {
    let system_messages = prepend_system_message(request.system.as_deref(), request.messages.clone());
    let mut body = serde_json::json!({
        "model": route.model_id,
        "messages": project_messages(&system_messages),
        "stream": true,
        "stream_options": { "include_usage": true },
    });
    if let Some(max_tokens) = route.max_tokens.filter(|&value| value > 0) {
        body["max_tokens"] = serde_json::json!(max_tokens);
    }
    // Model-level sampling defaults (§14.10): None never emits the key, so
    // the provider's own default applies.
    if let Some(temperature) = route.temperature {
        body["temperature"] = serde_json::json!(temperature);
    }
    if let Some(top_p) = route.top_p {
        body["top_p"] = serde_json::json!(top_p);
    }
    if !request.tools.is_empty() {
        body["tools"] = serde_json::json!(request.tools.iter().map(|tool| {
            serde_json::json!({
                "type": "function",
                "function": {
                    "name": tool.name,
                    "description": tool.description,
                    "parameters": tool.input_schema,
                },
            })
        }).collect::<Vec<_>>());
    }
    body
}

/// Chat Completions endpoint appended to the API root address. The settings
/// contract rejects full endpoint suffixes, so the root is joined plainly.
fn chat_completions_url(base_url: &str) -> String {
    format!("{}/chat/completions", normalize_base(base_url))
}

/// Decode a single Chat Completions SSE frame. Returns `None` for frames that
/// carry no normalized signal (role-only deltas, empty data).
fn decode_frame(frame: &SseFrame) -> Option<ProviderChunk> {
    let data = frame.data.trim();
    if data.is_empty() {
        return None;
    }
    if data == "[DONE]" {
        return Some(ProviderChunk::Done);
    }
    let parsed: Chunk = serde_json::from_str(data).ok()?;
    // Text deltas win over usage: some providers emit both on the same frame,
    // and dropping the delta would truncate the assistant text.
    if let Some(choice) = parsed.choices.first() {
        // Reasoning delta (6.2): stream before/with content, surfaced as
        // ThinkingDelta. Emitted first when both present so the frontend sees
        // thinking precede the visible answer.
        if let Some(thinking) = choice.delta.reasoning_content.as_deref() {
            if !thinking.is_empty() {
                return Some(ProviderChunk::ThinkingDelta(thinking.to_string()));
            }
        }
        if let Some(content) = choice.delta.content.as_deref() {
            if !content.is_empty() {
                return Some(ProviderChunk::TextDelta(content.to_string()));
            }
        }
    }
    if let Some(usage) = parsed.usage {
        return Some(ProviderChunk::Usage {
            input_tokens: usage.prompt_tokens,
            output_tokens: usage.completion_tokens,
            total_tokens: usage.total_tokens,
        });
    }
    // finish_reason without content is a no-op here; termination is [DONE].
    None
}

// ---------------------------------------------------------------------------
// Minimal serde projections. Unknown fields are ignored; only the fields the
// adapter actually reads are declared so a provider adding extras cannot
// break decoding.
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct Chunk {
    #[serde(default)]
    choices: Vec<Choice>,
    #[serde(default)]
    usage: Option<Usage>,
}

#[derive(Debug, Deserialize)]
struct Choice {
    #[serde(default)]
    delta: Delta,
    #[serde(default)]
    finish_reason: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct Delta {
    #[serde(default)]
    content: Option<String>,
    /// Reasoning models stream their chain-of-thought here (6.2, e.g. DeepSeek
    /// `reasoning_content`). Surfaced as `ThinkingDelta` like Anthropic
    /// `thinking_delta`.
    #[serde(default)]
    reasoning_content: Option<String>,
    #[serde(default)]
    tool_calls: Vec<ToolCallDelta>,
}

#[derive(Debug, Deserialize)]
struct ToolCallDelta {
    #[serde(default)]
    index: Option<i64>,
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    function: Option<ToolCallFunction>,
}

#[derive(Debug, Deserialize)]
struct ToolCallFunction {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    arguments: Option<String>,
}

/// Accumulates OpenAI Chat Completions incremental tool-call deltas. The
/// provider streams `index`-keyed fragments: the first frame for an index
/// carries `id` + `function.name`, subsequent frames carry `function.arguments`
/// fragments. A call batch is complete when `finish_reason == "tool_calls"`
/// arrives on a choice.
#[derive(Debug, Default)]
struct ToolCallAccumulator {
    /// Index → (id, name, concatenated arguments).
    calls: std::collections::BTreeMap<i64, (String, String, String)>,
}

impl ToolCallAccumulator {
    /// Feed one chunk's tool-call deltas; returns completed calls (id, name,
    /// full arguments) in index order when the batch finished.
    fn feed(
        &mut self,
        delta_tool_calls: &[ToolCallDelta],
        finish_reason: Option<&str>,
    ) -> Vec<ProviderToolCall> {
        for call in delta_tool_calls {
            let Some(index) = call.index else { continue };
            let entry = self.calls.entry(index).or_default();
            if let Some(id) = &call.id {
                entry.0 = id.clone();
            }
            if let Some(function) = &call.function {
                if let Some(name) = &function.name {
                    entry.1 = name.clone();
                }
                if let Some(arguments) = &function.arguments {
                    entry.2.push_str(arguments);
                }
            }
        }
        if finish_reason == Some("tool_calls") {
            let completed = std::mem::take(&mut self.calls)
                .into_iter()
                .map(|(_, (id, name, arguments))| ProviderToolCall { id, name, arguments })
                .filter(|call| !call.id.is_empty())
                .collect::<Vec<_>>();
            if !completed.is_empty() {
                return completed;
            }
        }
        Vec::new()
    }
}

#[derive(Debug, Deserialize)]
struct Usage {
    #[serde(default)]
    prompt_tokens: i64,
    #[serde(default)]
    completion_tokens: i64,
    #[serde(default)]
    total_tokens: i64,
}

#[derive(Debug, Deserialize)]
struct Completion {
    #[serde(default)]
    choices: Vec<CompletionChoice>,
    #[serde(default)]
    usage: Option<Usage>,
}

#[derive(Debug, Deserialize)]
struct CompletionChoice {
    #[serde(default)]
    message: CompletionMessage,
    /// Non-streaming termination reason (`stop` / `length` / `content_filter`),
    /// used by the compaction summarize step (item 2.4).
    #[serde(default)]
    finish_reason: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct CompletionMessage {
    #[serde(default)]
    content: Option<String>,
}

#[cfg(test)]
#[path = "openai_completions_tests.rs"] mod tests; 
