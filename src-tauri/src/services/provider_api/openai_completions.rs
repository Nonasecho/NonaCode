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
                    buffer.push_str(&String::from_utf8_lossy(&bytes));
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
    let body = serde_json::json!({
        "model": route.model_id,
        "messages": [{ "role": "user", "content": prompt }],
    });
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
    Ok(CompletionOutcome { text, stop_reason })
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
mod tests {
    use super::*;
    use crate::services::provider_api::ProviderImageBlock;

    #[test]
    fn text_delta_decodes() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"delta":{"content":"Hello"}}]}"#.to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::TextDelta("Hello".to_string()))
        );
    }

    #[test]
    fn empty_delta_is_skipped() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"delta":{}}]}"#.to_string(),
        };
        assert!(decode_frame(&frame).is_none());
    }

    #[test]
    fn done_marker_decodes() {
        let frame = SseFrame {
            event: None,
            data: "[DONE]".to_string(),
        };
        assert_eq!(decode_frame(&frame), Some(ProviderChunk::Done));
    }

    /// `finish_reason` on the last delta (item 2): `length` (truncation) and
    /// `stop` (normal) pass through; `tool_calls` is consumed by the tool-call
    /// accumulator, so it is filtered out of the StopReason stream.
    #[test]
    fn finish_reason_extraction_passes_length_but_filters_tool_calls() {
        let length = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"finish_reason":"length","delta":{}}]}"#.to_string(),
        };
        assert_eq!(extract_finish_reason(&length), Some("length".to_string()));
        let stop = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"finish_reason":"stop","delta":{}}]}"#.to_string(),
        };
        assert_eq!(extract_finish_reason(&stop), Some("stop".to_string()));
        // tool_calls batch close is handled by the accumulator alone.
        let tools = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"finish_reason":"tool_calls","delta":{}}]}"#.to_string(),
        };
        assert_eq!(extract_finish_reason(&tools), None);
        // The sentinel and frames without a choice are skipped.
        let done = SseFrame {
            event: None,
            data: "[DONE]".to_string(),
        };
        assert_eq!(extract_finish_reason(&done), None);
        let plain = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"delta":{"content":"Hi"}}]}"#.to_string(),
        };
        assert_eq!(extract_finish_reason(&plain), None);
    }

    #[test]
    fn usage_decodes() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":20,"total_tokens":30}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::Usage {
                input_tokens: 10,
                output_tokens: 20,
                total_tokens: 30,
            })
        );
    }

    /// Reasoning models stream their chain-of-thought in `reasoning_content`
    /// (6.2, e.g. DeepSeek); surfaced as `ThinkingDelta` before any content.
    #[test]
    fn reasoning_content_decodes_as_thinking_delta() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[{"delta":{"reasoning_content":"Reflecting…"}}]}"#.to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::ThinkingDelta("Reflecting…".to_string()))
        );
        // Empty reasoning is skipped (no spurious event).
        let empty = SseFrame {
            event: None,
            data: r#"{"choices":[{"delta":{"reasoning_content":""}}]}"#.to_string(),
        };
        assert_eq!(decode_frame(&empty), None);
        // A frame with both thinking and content yields thinking first.
        let both = SseFrame {
            event: None,
            data: r#"{"choices":[{"delta":{"reasoning_content":"R","content":"C"}}]}"#.to_string(),
        };
        assert_eq!(
            decode_frame(&both),
            Some(ProviderChunk::ThinkingDelta("R".to_string()))
        );
    }

    #[test]
    fn chunk_with_both_content_and_usage_keeps_the_delta() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[{"delta":{"content":"Hi"}}],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::TextDelta("Hi".to_string()))
        );
    }

    #[test]
    fn chat_completions_url_appends_to_the_root() {
        assert_eq!(
            chat_completions_url("https://api.openai.com/v1"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            chat_completions_url("https://proxy.example.test/v1/"),
            "https://proxy.example.test/v1/chat/completions"
        );
    }

    #[test]
    fn stream_body_preserves_optional_system_semantics() {
        let route = test_route();
        let none = ProviderRequest {
            messages: vec![user_message()],
            system: None,
            mode: "agent".to_string(),
            tools: Vec::new(),
        };
        let blank = ProviderRequest {
            system: Some("  ".to_string()),
            ..none.clone()
        };
        let with_system = ProviderRequest {
            system: Some("You are concise.".to_string()),
            ..none.clone()
        };
        assert_eq!(stream_body(&route, &none)["messages"][0]["role"], "user");
        assert_eq!(
            stream_body(&route, &blank)["messages"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            stream_body(&route, &with_system)["messages"][0]["role"],
            "system"
        );
        assert_eq!(
            stream_body(&route, &with_system)["messages"][1]["content"],
            "hello"
        );
        assert_eq!(stream_body(&route, &none)["model"], "test-model");
    }

    fn test_route() -> ResolvedModelRoute {
        ResolvedModelRoute {
            provider_id: "test-provider".to_string(),
            model_id: "test-model".to_string(),
            base_url: "https://example.test/v1".to_string(),
            protocol: crate::model_protocol_catalog::ModelProtocol::OpenAiCompletions,
            api_key: "secret".to_string(),
            proxy: crate::services::provider_http::ProviderProxy::default(),
        }
    }

    #[test]
    fn tool_call_deltas_accumulate_until_finish_reason() {
        let mut accumulator = ToolCallAccumulator::default();

        // First fragment: id + name for index 0.
        let first = ToolCallDelta {
            index: Some(0),
            id: Some("call_1".to_string()),
            function: Some(ToolCallFunction {
                name: Some("filesystem.read".to_string()),
                arguments: Some(r#"{"path":""#.to_string()),
            }),
        };
        assert!(accumulator.feed(&[first], None).is_empty());

        // Second fragment: the rest of the arguments.
        let second = ToolCallDelta {
            index: Some(0),
            id: None,
            function: Some(ToolCallFunction {
                name: None,
                arguments: Some(r#""}"#.to_string()),
            }),
        };
        assert!(accumulator.feed(&[second], None).is_empty());

        // finish_reason: tool_calls emits the completed batch.
        let calls = accumulator.feed(&[], Some("tool_calls"));
        assert_eq!(
            calls,
            vec![ProviderToolCall {
                id: "call_1".to_string(),
                name: "filesystem.read".to_string(),
                arguments: r#"{"path":""#.to_string() + r#""}"#,
            }]
        );
        // The accumulator is drained; a repeated finish emits nothing.
        assert!(accumulator.feed(&[], Some("tool_calls")).is_empty());
    }

    #[test]
    fn project_messages_serializes_tool_result_and_tool_calls() {
        let messages = vec![
            ProviderMessage::text("user", "hi"),
            ProviderMessage::assistant_with_tool_calls(
                "",
                vec![ProviderToolCall {
                    id: "call_1".to_string(),
                    name: "filesystem.read".to_string(),
                    arguments: r#"{"path":"a.txt"}"#.to_string(),
                }],
            ),
            ProviderMessage::tool_result("call_1", r#"{"content":"x"}"#),
        ];
        let projected = project_messages(&messages);
        assert_eq!(projected[0]["role"], "user");
        assert_eq!(projected[1]["role"], "assistant");
        assert_eq!(projected[1]["tool_calls"][0]["id"], "call_1");
        assert_eq!(
            projected[1]["tool_calls"][0]["function"]["name"],
            "filesystem.read"
        );
        assert_eq!(projected[2]["role"], "tool");
        assert_eq!(projected[2]["tool_call_id"], "call_1");
        assert_eq!(
            projected[2]["content"],
            r#"{"content":"x"}"#
        );
    }

    #[test]
    fn project_messages_emits_vision_image_url_parts() {
        let mut message = ProviderMessage::text("user", "what is this");
        message.image_blocks = vec![ProviderImageBlock {
            media_type: "image/jpeg".to_string(),
            bytes: vec![0xFF, 0xD8, 0xFF, 0xE0],
        }];
        let projected = project_messages(&[message]);
        assert_eq!(projected[0]["role"], "user");
        let content = &projected[0]["content"];
        assert_eq!(content[0]["type"], "text");
        assert_eq!(content[0]["text"], "what is this");
        assert_eq!(content[1]["type"], "image_url");
        assert_eq!(content[1]["image_url"]["url"].as_str().unwrap(), "data:image/jpeg;base64,/9j/4A==");
    }

    fn user_message() -> ProviderMessage {
        ProviderMessage::text("user", "hello")
    }
}
