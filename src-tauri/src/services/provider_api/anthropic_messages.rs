//! Anthropic Messages adapter (`anthropic-messages`).
//!
//! Streaming + non-streaming calls against `{root}/v1/messages` with the
//! `x-api-key` + `anthropic-version` header pair. A root that already ends in
//! `/v1` gets `/messages` appended so proxy roots keep working.

use std::time::Duration;

use anyhow::{anyhow, Result};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::Deserialize;
use tokio::sync::watch;

use super::{
    http_status_is_retryable, next_chunk, normalize_base, provider_client, sse::parse_sse_buffer,
    transport_is_retryable, CompletionOutcome, ProviderChunk, ProviderImageBlock, ProviderMessage,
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
    let url = messages_url(&route.base_url);
    let body = stream_body(route, &request);

    let response = tokio::select! {
        biased;
        _ = cancel.changed() => return Ok(()),
        result = client
            .post(&url)
            .header("x-api-key", &route.api_key)
            .header("anthropic-version", "2023-06-01")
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
        return Err(StreamFailure {
            label: crate::services::provider_http::http_error_label("provider stream", status, response)
                .await,
            retryable: http_status_is_retryable(status),
        });
    }

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    // Anthropic reports full usage on `message_start`, but `message_delta`
    // only carries `output_tokens`. Remembering the last input count keeps
    // the normalized usage monotonic (the store/UI rejects usage that moves
    // backwards, e.g. input dropping from 25 to 0 on the final update).
    let last_input_tokens = std::sync::atomic::AtomicI64::new(0);
    let on_chunk = |chunk: ProviderChunk| match chunk {
        ProviderChunk::Usage {
            input_tokens,
            output_tokens,
            ..
        } => {
            use std::sync::atomic::Ordering;
            let input_tokens = if input_tokens > 0 {
                last_input_tokens.store(input_tokens, Ordering::Relaxed);
                input_tokens
            } else {
                last_input_tokens.load(Ordering::Relaxed)
            };
            on_chunk(ProviderChunk::Usage {
                input_tokens,
                output_tokens,
                total_tokens: input_tokens + output_tokens,
            })
        }
        other => on_chunk(other),
    };
    // Tool-usage blocks stream as start → input_json_delta(s) → stop; the
    // partial JSON is concatenated across deltas and only emittable as a
    // `ToolCall` chunk once the block closes.
    let mut utf8 = super::Utf8StreamDecoder::default();
    let mut tool_use = ToolUseAccumulator::default();
    let mut pending_stop_reason: Option<String> = None;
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
                        // `message_delta` carries the final stop_reason; the
                        // stateless decoder ignores it today, so we peek at it
                        // up front and flush it right before `message_stop`.
                        if let Some(reason) = extract_stop_reason(&frame) {
                            pending_stop_reason = Some(reason);
                        }
                        // Tool blocks are consumed by the accumulator before
                        // the stateless decoder sees the frame.
                        if let Some(tool_call) = tool_use.feed(&frame) {
                            on_chunk(ProviderChunk::ToolCall {
                                call_id: tool_call.id,
                                name: tool_call.name,
                                arguments: tool_call.arguments,
                            });
                            continue;
                        }
                        if let Some(chunk) = decode_frame(&frame) {
                            match chunk {
                                ProviderChunk::Done => {
                                    if let Some(reason) = pending_stop_reason.take() {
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
                    return Ok(());
                }
            },
        }
    }
}

pub(super) async fn complete(
    route: &ResolvedModelRoute,
    prompt: &str,
    timeout: Option<Duration>,
) -> Result<CompletionOutcome> {
    let client = crate::services::provider_http::provider_client(&route.proxy, timeout)?;
    let url = messages_url(&route.base_url);
    let mut body = serde_json::json!({
        "model": route.model_id,
        "max_tokens": 1024,
        "messages": [{ "role": "user", "content": prompt }],
    });
    // Model-level sampling defaults (§14.10): None never emits the key, so
    // the provider's own default applies.
    if let Some(temperature) = route.temperature {
        body["temperature"] = serde_json::json!(temperature);
    }
    if let Some(top_p) = route.top_p {
        body["top_p"] = serde_json::json!(top_p);
    }
    let response = client
        .post(&url)
        .header("x-api-key", &route.api_key)
        .header("anthropic-version", "2023-06-01")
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
    let text = payload
        .content
        .iter()
        .filter_map(|block| block.text.clone())
        .collect::<Vec<_>>()
        .join("");
    let usage = payload.usage.map(|u| {
        let input_tokens = u.input_tokens.unwrap_or(0);
        let output_tokens = u.output_tokens.unwrap_or(0);
        super::CompletionUsage {
            input_tokens,
            output_tokens,
            total_tokens: input_tokens + output_tokens,
        }
    });
    Ok(CompletionOutcome {
        text,
        stop_reason: payload.stop_reason,
        usage,
    })
}

fn stream_body(route: &ResolvedModelRoute, request: &ProviderRequest) -> serde_json::Value {
    let max_tokens = route.max_tokens.filter(|&value| value > 0).unwrap_or(4096);
    let mut body = serde_json::json!({
        "model": route.model_id,
        "max_tokens": max_tokens,
        "messages": project_messages(&request.messages),
        "stream": true,
    });
    // Model-level sampling defaults (§14.10): None never emits the key, so
    // the provider's own default applies.
    if let Some(temperature) = route.temperature {
        body["temperature"] = serde_json::json!(temperature);
    }
    if let Some(top_p) = route.top_p {
        body["top_p"] = serde_json::json!(top_p);
    }
    if let Some(system) = request
        .system
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        // Prompt caching (6.1): the system prompt is the stable prefix —
        // cache it so the following `tools` + stable summary hit on the next
        // request. `cache_control` only attaches to content blocks, and the
        // system slot is the first such block, so the breakpoint goes here.
        // (DeepSeek/OpenAI cache automatically by prefix; only Anthropic
        // needs the explicit breakpoint.)
        body["system"] = serde_json::json!([{
            "type": "text",
            "text": system,
            "cache_control": { "type": "ephemeral" },
        }]);
    }
    if !request.tools.is_empty() {
        body["tools"] = serde_json::json!(request.tools.iter().map(|tool| {
            serde_json::json!({
                "name": tool.name,
                "description": tool.description,
                "input_schema": tool.input_schema,
            })
        }).collect::<Vec<_>>());
    }
    body
}

/// Project protocol-independent messages into Anthropic Messages shapes.
///
/// - `tool` role → `user` with a single `tool_result` content block
///   (Anthropic attaches tool results to the user turn).
/// - `assistant` with `tool_calls` → `tool_use` content blocks.
/// - `user` with `image_blocks` → content array with `image` blocks
///   (base64 data URL) plus the text.
fn project_messages(messages: &[ProviderMessage]) -> Vec<serde_json::Value> {
    messages
        .iter()
        .map(|message| {
            if message.role == "tool" {
                let tool_use_id = message
                    .tool_use_id
                    .clone()
                    .unwrap_or_else(|| message.tool_call_id.clone().unwrap_or_default());
                serde_json::json!({
                    "role": "user",
                    "content": [{
                        "type": "tool_result",
                        "tool_use_id": tool_use_id,
                        "content": message.content,
                    }],
                })
            } else if !message.tool_calls.is_empty() {
                let mut content = Vec::new();
                if !message.content.is_empty() {
                    content.push(serde_json::json!({
                        "type": "text",
                        "text": message.content,
                    }));
                }
                for call in &message.tool_calls {
                    content.push(serde_json::json!({
                        "type": "tool_use",
                        "id": call.id,
                        "name": call.name,
                        "input": serde_json::from_str::<serde_json::Value>(&call.arguments)
                            .unwrap_or(serde_json::Value::Object(Default::default())),
                    }));
                }
                serde_json::json!({
                    "role": "assistant",
                    "content": content,
                })
            } else if !message.image_blocks.is_empty() {
                // Anthropic user content is an array when images are present.
                let mut content = Vec::new();
                if !message.content.is_empty() {
                    content.push(serde_json::json!({
                        "type": "text",
                        "text": message.content,
                    }));
                }
                for block in &message.image_blocks {
                    content.push(image_block(block));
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

/// Anthropic `image` content block: base64 source with the media type.
fn image_block(block: &ProviderImageBlock) -> serde_json::Value {
    serde_json::json!({
        "type": "image",
        "source": {
            "type": "base64",
            "media_type": block.media_type,
            "data": base64_encode(&block.bytes),
        },
    })
}

fn base64_encode(bytes: &[u8]) -> String {
    BASE64.encode(bytes)
}

/// Anthropic Messages endpoint. The canonical root is the API root
/// (`https://api.anthropic.com`) with `/v1/messages` appended; a root already
/// carrying the `/v1` prefix only gets `/messages`, so proxy roots like
/// `https://relay.example.com/anthropic/v1` keep working.
fn messages_url(base_url: &str) -> String {
    let base = normalize_base(base_url);
    if base.ends_with("/v1") {
        format!("{base}/messages")
    } else {
        format!("{base}/v1/messages")
    }
}

/// Extract the final `stop_reason` from a `message_delta` frame (item 2).
///
/// The stateless decoder maps `message_delta` to a Usage chunk and would
/// otherwise drop the reason; the stream loop peeks at it up front so it can
/// be flushed as a `StopReason` right before `message_stop`.
fn extract_stop_reason(frame: &SseFrame) -> Option<String> {
    let data = frame.data.trim();
    if data.is_empty() {
        return None;
    }
    let parsed: Chunk = serde_json::from_str(data).ok()?;
    if parsed.type_.as_str() != "message_delta" {
        return None;
    }
    parsed
        .delta
        .as_ref()
        .and_then(|delta| delta.stop_reason.clone())
}

/// Decode a single Anthropic Messages SSE frame. Returns `None` for frames
/// that carry no normalized signal.
fn decode_frame(frame: &SseFrame) -> Option<ProviderChunk> {
    let data = frame.data.trim();
    if data.is_empty() {
        return None;
    }
    // `event:` drives interpretation; `data` is always JSON with a `type`
    // field that mirrors the event name. We trust the data `type` for
    // robustness.
    let parsed: Chunk = serde_json::from_str(data).ok()?;
    match parsed.type_.as_str() {
        "message_start" => {
            // Optional usage seed; emitted as Usage when present.
            parsed.message.and_then(|m| {
                m.usage.map(|u| ProviderChunk::Usage {
                    input_tokens: u.input_tokens.unwrap_or(0),
                    output_tokens: u.output_tokens.unwrap_or(0),
                    total_tokens: u.input_tokens.unwrap_or(0) + u.output_tokens.unwrap_or(0),
                })
            })
        }
        "content_block_delta" => {
            let delta = parsed.delta.as_ref()?;
            match delta.type_.as_deref() {
                Some("text_delta") => delta
                    .text
                    .clone()
                    .filter(|text| !text.is_empty())
                    .map(ProviderChunk::TextDelta),
                // Extended thinking (6.2): `thinking_delta` blocks stream the
                // model's reasoning like text_delta, surfaced as
                // `ThinkingDelta` so the frontend keeps the panel live.
                Some("thinking_delta") => delta
                    .thinking
                    .clone()
                    .filter(|text| !text.is_empty())
                    .map(ProviderChunk::ThinkingDelta),
                _ => None,
            }
        }
        "message_delta" => {
            // Final usage update if the provider emits output_tokens here.
            let usage = parsed.usage?;
            Some(ProviderChunk::Usage {
                input_tokens: usage.input_tokens.unwrap_or(0),
                output_tokens: usage.output_tokens.unwrap_or(0),
                total_tokens: usage.input_tokens.unwrap_or(0) + usage.output_tokens.unwrap_or(0),
            })
        }
        "message_stop" => Some(ProviderChunk::Done),
        "error" => Some(ProviderChunk::Error("provider_error".to_string())),
        _ => None,
    }
}

#[derive(Debug, Deserialize)]
struct Chunk {
    #[serde(rename = "type", default)]
    type_: String,
    #[serde(default)]
    delta: Option<Delta>,
    #[serde(default)]
    message: Option<Message>,
    #[serde(default)]
    usage: Option<Usage>,
    /// `content_block_start` payload (tool_use id/name).
    #[serde(default)]
    content_block: Option<ToolUseBlock>,
}

#[derive(Debug, Deserialize)]
struct Delta {
    #[serde(rename = "type", default)]
    type_: Option<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    partial_json: Option<String>,
    /// `thinking_delta` carries the incremental reasoning text (6.2).
    #[serde(default)]
    thinking: Option<String>,
    /// `message_delta` carries the final stop reason (`end_turn` /
    /// `max_tokens` / `stop_sequence` / `tool_use`) on its delta.
    #[serde(default)]
    stop_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ToolUseBlock {
    #[serde(rename = "type", default)]
    type_: Option<String>,
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Message {
    #[serde(default)]
    usage: Option<Usage>,
}

/// Accumulates one Anthropic `tool_use` content block across its
/// `content_block_start` → `input_json_delta`(s) → `content_block_stop`
/// frames and emits a complete [`ProviderToolCall`] when the block closes.
///
/// Only one block accumulates at a time in a streaming response: Anthropic
/// emits blocks sequentially, so a single slot is sufficient.
#[derive(Debug, Default)]
struct ToolUseAccumulator {
    /// The open block, if any.
    current: Option<OpenToolUse>,
}

#[derive(Debug)]
struct OpenToolUse {
    id: String,
    name: String,
    /// Concatenated `partial_json` fragments.
    json: String,
}

impl ToolUseAccumulator {
    /// Feed one SSE frame. Returns `Some(call)` when a tool block completed
    /// on this frame; `None` otherwise (the frame was consumed or is
    /// unrelated).
    fn feed(&mut self, frame: &SseFrame) -> Option<ProviderToolCall> {
        let data = frame.data.trim();
        if data.is_empty() {
            return None;
        }
        let Ok(parsed) = serde_json::from_str::<Chunk>(data) else {
            return None;
        };
        match parsed.type_.as_str() {
            "content_block_start" => {
                let block = parsed.content_block?;
                if block.type_.as_deref() != Some("tool_use") {
                    return None;
                }
                self.current = Some(OpenToolUse {
                    id: block.id?,
                    name: block.name?,
                    json: String::new(),
                });
                None
            }
            "content_block_delta" => {
                let delta = parsed.delta.as_ref()?;
                if delta.type_.as_deref() != Some("input_json_delta") {
                    return None;
                }
                if let Some(current) = &mut self.current {
                    if let Some(partial) = &delta.partial_json {
                        current.json.push_str(partial);
                    }
                }
                None
            }
            "content_block_stop" => {
                let current = self.current.take()?;
                Some(ProviderToolCall {
                    id: current.id,
                    name: current.name,
                    arguments: current.json,
                })
            }
            _ => None,
        }
    }
}

#[derive(Debug, Default, Deserialize)]
struct Usage {
    #[serde(default)]
    input_tokens: Option<i64>,
    #[serde(default)]
    output_tokens: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct Completion {
    #[serde(default)]
    content: Vec<ContentBlock>,
    /// Non-streaming termination reason (`end_turn` / `max_tokens` /
    /// `stop_sequence`), used by the compaction summarize step (item 2.4).
    #[serde(default)]
    stop_reason: Option<String>,
    #[serde(default)]
    usage: Option<Usage>,
}

#[derive(Debug, Default, Deserialize)]
struct ContentBlock {
    #[serde(default)]
    text: Option<String>,
}

#[cfg(test)]
#[path = "anthropic_messages_tests.rs"] mod tests; 
