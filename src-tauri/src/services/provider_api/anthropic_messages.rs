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
                    buffer.push_str(&String::from_utf8_lossy(&bytes));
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
    let body = serde_json::json!({
        "model": route.model_id,
        "max_tokens": 1024,
        "messages": [{ "role": "user", "content": prompt }],
    });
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
    Ok(CompletionOutcome {
        text,
        stop_reason: payload.stop_reason,
    })
}

fn stream_body(route: &ResolvedModelRoute, request: &ProviderRequest) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": route.model_id,
        "max_tokens": 4096,
        "messages": project_messages(&request.messages),
        "stream": true,
    });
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
}

#[derive(Debug, Default, Deserialize)]
struct ContentBlock {
    #[serde(default)]
    text: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_delta_decodes() {
        let frame = SseFrame {
            event: Some("content_block_delta".to_string()),
            data: r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::TextDelta("Hi".to_string()))
        );
    }

    /// Extended thinking (6.2): `thinking_delta` blocks stream the model's
    /// reasoning, mapped to `ThinkingDelta`.
    #[test]
    fn thinking_delta_decodes() {
        let frame = SseFrame {
            event: Some("content_block_delta".to_string()),
            data: r#"{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Let me reason…"}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::ThinkingDelta("Let me reason…".to_string()))
        );
        // An empty thinking block yields nothing (no spurious event).
        let empty = SseFrame {
            event: Some("content_block_delta".to_string()),
            data: r#"{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":""}}"#
                .to_string(),
        };
        assert_eq!(decode_frame(&empty), None);
    }

    #[test]
    fn message_stop_decodes() {
        let frame = SseFrame {
            event: Some("message_stop".to_string()),
            data: r#"{"type":"message_stop"}"#.to_string(),
        };
        assert_eq!(decode_frame(&frame), Some(ProviderChunk::Done));
    }

    /// `message_delta` carries the final stop reason (item 2); extraction
    /// reads it off the delta and ignores any other frame type.
    #[test]
    fn message_delta_yields_the_stop_reason() {
        let delta = SseFrame {
            event: Some("message_delta".to_string()),
            data: r#"{"type":"message_delta","delta":{"stop_reason":"max_tokens"}}"#.to_string(),
        };
        assert_eq!(
            extract_stop_reason(&delta),
            Some("max_tokens".to_string())
        );
        // A delta without a reason yields nothing, as does any other type.
        let plain = SseFrame {
            event: Some("message_delta".to_string()),
            data: r#"{"type":"message_delta","delta":{"stop_reason":null}}"#.to_string(),
        };
        assert_eq!(extract_stop_reason(&plain), None);
        let started = SseFrame {
            event: Some("message_start".to_string()),
            data: r#"{"type":"message_start","message":{}}"#.to_string(),
        };
        assert_eq!(extract_stop_reason(&started), None);
    }

    #[test]
    fn message_start_usage_decodes() {
        let frame = SseFrame {
            event: Some("message_start".to_string()),
            data: r#"{"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":5,"output_tokens":0}}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::Usage {
                input_tokens: 5,
                output_tokens: 0,
                total_tokens: 5,
            })
        );
    }

    #[test]
    fn error_decodes_without_leaking_the_body() {
        let frame = SseFrame {
            event: Some("error".to_string()),
            data: r#"{"type":"error","error":{"type":"overloaded_error","message":"secret"}}"#
                .to_string(),
        };
        // The secret message must never surface; only the code-owned label.
        match decode_frame(&frame) {
            Some(ProviderChunk::Error(label)) => assert_eq!(label, "provider_error"),
            other => panic!("expected error chunk, got {other:?}"),
        }
    }

    #[test]
    fn ping_is_skipped() {
        let frame = SseFrame {
            event: Some("ping".to_string()),
            data: r#"{"type":"ping"}"#.to_string(),
        };
        assert!(decode_frame(&frame).is_none());
    }

    #[test]
    fn messages_url_never_doubles_the_version_prefix() {
        assert_eq!(
            messages_url("https://api.anthropic.com"),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            messages_url("https://api.anthropic.com/v1"),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            messages_url("https://proxy.example.test/anthropic/v1/"),
            "https://proxy.example.test/anthropic/v1/messages"
        );
    }

    #[test]
    fn stream_body_preserves_optional_system_semantics() {
        let route = test_route();
        let none = ProviderRequest {
            messages: vec![],
            system: None,
            mode: "agent".to_string(),
            tools: Vec::new(),
        };
        let with_system = ProviderRequest {
            system: Some("You are concise.".to_string()),
            ..none.clone()
        };
        assert!(stream_body(&route, &none).get("system").is_none());
        assert_eq!(
            stream_body(&route, &with_system)["system"][0]["type"],
            "text"
        );
        assert_eq!(
            stream_body(&route, &with_system)["system"][0]["text"],
            "You are concise."
        );
        // Cache breakpoint on the stable system prefix (6.1).
        assert_eq!(
            stream_body(&route, &with_system)["system"][0]["cache_control"]["type"],
            "ephemeral"
        );
        assert_eq!(stream_body(&route, &none)["model"], "test-model");
    }

    #[test]
    fn tool_use_block_accumulates_across_frames() {
        let mut accumulator = ToolUseAccumulator::default();
        let start = SseFrame {
            event: Some("content_block_start".to_string()),
            data: r#"{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"filesystem.write"}}"#
                .to_string(),
        };
        assert!(accumulator.feed(&start).is_none());

        let delta1 = SseFrame {
            event: Some("content_block_delta".to_string()),
            data: r#"{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"path\":\""}}"#
                .to_string(),
        };
        assert!(accumulator.feed(&delta1).is_none());
        let delta2 = SseFrame {
            event: Some("content_block_delta".to_string()),
            data: r#"{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"a.txt\"}"}}"#
                .to_string(),
        };
        assert!(accumulator.feed(&delta2).is_none());

        let stop = SseFrame {
            event: Some("content_block_stop".to_string()),
            data: r#"{"type":"content_block_stop","index":0}"#.to_string(),
        };
        assert_eq!(
            accumulator.feed(&stop),
            Some(ProviderToolCall {
                id: "toolu_1".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"a.txt"}"#.to_string(),
            })
        );
        // The block is consumed; a second stop emits nothing.
        assert!(accumulator.feed(&stop).is_none());
    }

    #[test]
    fn project_messages_serializes_tool_result_and_calls() {
        let messages = vec![
            ProviderMessage::text("user", "hi"),
            ProviderMessage::assistant_with_tool_calls(
                "",
                vec![ProviderToolCall {
                    id: "toolu_1".to_string(),
                    name: "filesystem.read".to_string(),
                    arguments: r#"{"path":"a.txt"}"#.to_string(),
                }],
            ),
            ProviderMessage::tool_result("toolu_1", r#"{"content":"x"}"#),
        ];
        let projected = project_messages(&messages);
        assert_eq!(projected[0]["role"], "user");
        // The assistant tool_use block carries the call id + parsed input.
        assert_eq!(projected[1]["content"][0]["type"], "tool_use");
        assert_eq!(projected[1]["content"][0]["id"], "toolu_1");
        assert_eq!(projected[1]["content"][0]["name"], "filesystem.read");
        assert_eq!(projected[1]["content"][0]["input"]["path"], "a.txt");
        // The tool result is a user message with a tool_result block.
        assert_eq!(projected[2]["role"], "user");
        assert_eq!(projected[2]["content"][0]["type"], "tool_result");
        assert_eq!(projected[2]["content"][0]["tool_use_id"], "toolu_1");
    }

    #[test]
    fn project_messages_emits_image_blocks_with_base64_source() {
        // A real 1x1 PNG: base64 begins with the well-known PNG magic
        // (iVBORw0KGgo) so the assertion pins the exact encoding.
        // Shared with the OpenAI adapter tests (kept inline for locality).
        const REAL_PNG: &[u8] = &[
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49,
            0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06,
            0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x44,
            0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D,
            0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42,
            0x60, 0x82,
        ];
        let mut message = ProviderMessage::text("user", "see this");
        message.image_blocks = vec![ProviderImageBlock {
            media_type: "image/png".to_string(),
            bytes: REAL_PNG.to_vec(),
        }];
        let projected = project_messages(&[message]);
        assert_eq!(projected[0]["role"], "user");
        let content = &projected[0]["content"];
        assert_eq!(content[0]["type"], "text");
        assert_eq!(content[0]["text"], "see this");
        assert_eq!(content[1]["type"], "image");
        assert_eq!(content[1]["source"]["type"], "base64");
        assert_eq!(content[1]["source"]["media_type"], "image/png");
        let data = content[1]["source"]["data"].as_str().unwrap();
        assert!(data.starts_with("iVBORw0KG"), "base64 of PNG magic");
    }

    fn test_route() -> ResolvedModelRoute {
        ResolvedModelRoute {
            provider_id: "test-provider".to_string(),
            model_id: "test-model".to_string(),
            base_url: "https://example.test".to_string(),
            protocol: crate::model_protocol_catalog::ModelProtocol::AnthropicMessages,
            api_key: "secret".to_string(),
            proxy: crate::services::provider_http::ProviderProxy::default(),
        }
    }
}
