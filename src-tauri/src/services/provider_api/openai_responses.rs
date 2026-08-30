//! OpenAI Responses adapter (`openai-responses`).
//!
//! Streaming + non-streaming calls against `{root}/responses`. SSE events
//! arrive as `response.output_text.delta` / `response.completed` /
//! `response.failed` / `error`, each carrying a JSON payload whose `type`
//! mirrors the event name.

use std::time::Duration;

use anyhow::{anyhow, Result};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::Deserialize;
use tokio::sync::watch;

use super::{
    http_status_is_retryable, next_chunk, normalize_base, provider_client, sse::parse_sse_buffer,
    transport_is_retryable, CompletionOutcome, ProviderChunk, ProviderMessage,
    ProviderRequest, ResolvedModelRoute, StreamFailure, SseFrame,
};

pub(super) async fn stream(
    route: &ResolvedModelRoute,
    request: ProviderRequest,
    mut cancel: watch::Receiver<bool>,
    idle_timeout: Option<Duration>,
    on_chunk: &(dyn Fn(ProviderChunk) + Send + Sync),
) -> Result<(), StreamFailure> {
    let client = provider_client(&route.proxy)?;
    let url = responses_url(&route.base_url);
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
        return Err(StreamFailure {
            label: crate::services::provider_http::http_error_label("provider stream", status, response)
                .await,
            retryable: http_status_is_retryable(status),
        });
    }

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    // `response.output_item.added` carries the function name, and
    // `response.function_call_arguments.done` carries the arguments keyed by
    // the same call id — remember the name until the arguments arrive.
    let mut call_names = std::collections::HashMap::<String, String>::new();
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
                        if let Some(chunk) = decode_frame(&frame, &mut call_names) {
                            match chunk {
                                ProviderChunk::Done => return Ok(()),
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
    let url = responses_url(&route.base_url);
    let body = serde_json::json!({
        "model": route.model_id,
        "input": prompt,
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
    let text = payload
        .output
        .iter()
        .flat_map(|item| item.content.iter())
        .filter_map(|part| part.text.clone())
        .collect::<Vec<_>>()
        .join("");
    // A non-`completed` status (`incomplete`) marks a truncated completion;
    // the reason rides `incomplete_details.reason` — surfaced the same way as
    // the streamed `response.incomplete` chunk.
    let stop_reason = match payload.status.as_deref() {
        Some("completed") | None => None,
        Some(_) => payload
            .incomplete_details
            .and_then(|details| details.reason)
            .or_else(|| Some("max_output_tokens".to_string())),
    };
    Ok(CompletionOutcome { text, stop_reason })
}

fn stream_body(route: &ResolvedModelRoute, request: &ProviderRequest) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": route.model_id,
        "input": project_messages(&request.messages),
        "stream": true,
    });
    if let Some(system) = request
        .system
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        body["instructions"] = serde_json::Value::String(system.to_string());
    }
    if !request.tools.is_empty() {
        body["tools"] = serde_json::json!(request.tools.iter().map(|tool| {
            serde_json::json!({
                "type": "function",
                "name": tool.name,
                "description": tool.description,
                "parameters": tool.input_schema,
            })
        }).collect::<Vec<_>>());
    }
    body
}

/// Project protocol-independent messages into Responses `input` items.
///
/// - `tool` role → `function_call_output`.
/// - `assistant` with `tool_calls` → `function_call` items.
/// - plain text passes through (user/assistant strings; Responses accepts the
///   OpenAI chat `{role, content}` shape for text).
fn project_messages(messages: &[ProviderMessage]) -> Vec<serde_json::Value> {
    messages
        .iter()
        .map(|message| {
            if message.role == "tool" {
                let call_id = message
                    .tool_call_id
                    .clone()
                    .unwrap_or_else(|| message.tool_use_id.clone().unwrap_or_default());
                serde_json::json!({
                    "type": "function_call_output",
                    "call_id": call_id,
                    "output": message.content,
                })
            } else if !message.tool_calls.is_empty() {
                serde_json::json!({
                    "role": "assistant",
                    "content": message.content,
                    "tool_calls": message.tool_calls.iter().map(|call| {
                        serde_json::json!({
                            "id": call.id,
                            "type": "function_call",
                            "call_id": call.id,
                            "name": call.name,
                            "arguments": call.arguments,
                        })
                    }).collect::<Vec<_>>(),
                })
            } else if !message.image_blocks.is_empty() {
                // Responses: input content becomes an array with input_image
                // parts (base64 data URL).
                let mut content = Vec::new();
                if !message.content.is_empty() {
                    content.push(serde_json::json!({
                        "type": "input_text",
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
                        "type": "input_image",
                        "image_url": data_url,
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

/// Responses endpoint appended to the API root address.
fn responses_url(base_url: &str) -> String {
    format!("{}/responses", normalize_base(base_url))
}

/// Decode a single Responses SSE frame.
///
/// `call_names` tracks `response.output_item.added` (function name per call
/// id) so the trailing `response.function_call_arguments.done` (arguments)
/// can be paired into a complete [`ProviderChunk::ToolCall`].
fn decode_frame(
    frame: &SseFrame,
    call_names: &mut std::collections::HashMap<String, String>,
) -> Option<ProviderChunk> {
    let data = frame.data.trim();
    if data.is_empty() {
        return None;
    }
    let parsed: Chunk = serde_json::from_str(data).ok()?;
    match parsed.type_.as_str() {
        "response.output_text.delta" => parsed
            .delta
            .as_deref()
            .filter(|text| !text.is_empty())
            .map(|text| ProviderChunk::TextDelta(text.to_string())),
        // Reasoning summary (6.2): OpenAI Responses models stream their
        // (concise) chain-of-thought here, surfaced as ThinkingDelta.
        "response.reasoning_summary_text.delta" => parsed
            .delta
            .as_deref()
            .filter(|text| !text.is_empty())
            .map(|text| ProviderChunk::ThinkingDelta(text.to_string())),
        "response.output_item.added" => {
            let item = parsed.item?;
            if item.type_.as_deref() == Some("function_call") {
                if let (Some(call_id), Some(name)) = (item.call_id, item.name) {
                    call_names.insert(call_id, name);
                }
            }
            None
        }
        "response.function_call_arguments.done" => {
            let (call_id, arguments) = (parsed.call_id?, parsed.arguments?);
            let name = call_names.remove(&call_id)?;
            Some(ProviderChunk::ToolCall {
                call_id,
                name,
                arguments,
            })
        }
        "response.completed" => {
            // Final usage rides on `response.usage` in the completed payload.
            let response = parsed.response?;
            if let Some(usage) = response.usage {
                Some(ProviderChunk::Usage {
                    input_tokens: usage.input_tokens,
                    output_tokens: usage.output_tokens,
                    total_tokens: usage.input_tokens + usage.output_tokens,
                })
            } else {
                Some(ProviderChunk::Done)
            }
        }
        // A truncated response is not a transport failure: the text up to the
        // truncation is valid and the stream ends normally. Report the reason
        // (`max_output_tokens` / `content_filter`) instead of erroring, so the
        // agent loop can decide what to do with a partial turn (item 2).
        "response.incomplete" => Some(ProviderChunk::StopReason(
            parsed
                .response
                .and_then(|response| response.truncation_reason())
                .unwrap_or_else(|| "max_output_tokens".to_string()),
        )),
        "response.failed" | "error" => Some(ProviderChunk::Error("provider_error".to_string())),
        _ => None,
    }
}

#[derive(Debug, Deserialize)]
struct Chunk {
    #[serde(rename = "type", default)]
    type_: String,
    #[serde(default)]
    delta: Option<String>,
    #[serde(default)]
    response: Option<Completed>,
    /// `response.output_item.added` payload.
    #[serde(default)]
    item: Option<AddedItem>,
    /// `response.function_call_arguments.done` payload.
    #[serde(default)]
    call_id: Option<String>,
    #[serde(default)]
    arguments: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AddedItem {
    #[serde(rename = "type", default)]
    type_: Option<String>,
    #[serde(default)]
    call_id: Option<String>,
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Completed {
    #[serde(default)]
    usage: Option<Usage>,
    /// `response.incomplete` carries the truncation details; the reason lives
    /// in `incomplete_details.reason` (`max_output_tokens` / `content_filter`).
    #[serde(default)]
    incomplete_details: Option<IncompleteDetails>,
}

impl Completed {
    /// The code-known truncation labels the caller's `is_truncation_reason`
    /// recognizes, or `None` when the details were absent.
    fn truncation_reason(&self) -> Option<String> {
        self.incomplete_details
            .as_ref()
            .and_then(|details| details.reason.clone())
    }
}

#[derive(Debug, Deserialize)]
struct IncompleteDetails {
    #[serde(default)]
    reason: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct Usage {
    #[serde(default)]
    input_tokens: i64,
    #[serde(default)]
    output_tokens: i64,
}

#[derive(Debug, Deserialize)]
struct Completion {
    #[serde(default)]
    output: Vec<CompletionItem>,
    /// Top-level `status`: `completed` normally, `incomplete` when the output
    /// was truncated. Mirrors the streamed `response.completed` /
    /// `response.incomplete` `status` field (item 2.4).
    #[serde(default)]
    status: Option<String>,
    /// Truncation reason (`max_output_tokens` / `content_filter`) when the
    /// status is `incomplete`.
    #[serde(default)]
    incomplete_details: Option<IncompleteDetails>,
}

#[derive(Debug, Deserialize)]
struct CompletionItem {
    #[serde(default)]
    content: Vec<CompletionContent>,
}

#[derive(Debug, Default, Deserialize)]
struct CompletionContent {
    #[serde(default)]
    text: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::provider_api::ProviderImageBlock;
    use std::collections::HashMap;

    fn decode(frame: &SseFrame) -> Option<ProviderChunk> {
        decode_frame(frame, &mut HashMap::new())
    }

    #[test]
    fn text_delta_decodes() {
        let frame = SseFrame {
            event: Some("response.output_text.delta".to_string()),
            data: r#"{"type":"response.output_text.delta","delta":"Hello"}"#.to_string(),
        };
        assert_eq!(
            decode(&frame),
            Some(ProviderChunk::TextDelta("Hello".to_string()))
        );
    }

    /// Reasoning summary (6.2): Responses models stream their chain-of-thought
    /// on `response.reasoning_summary_text.delta`, surfaced as ThinkingDelta.
    #[test]
    fn reasoning_summary_delta_decodes_as_thinking_delta() {
        let frame = SseFrame {
            event: Some("response.reasoning_summary_text.delta".to_string()),
            data: r#"{"type":"response.reasoning_summary_text.delta","delta":"Thinking…"}"#.to_string(),
        };
        assert_eq!(
            decode(&frame),
            Some(ProviderChunk::ThinkingDelta("Thinking…".to_string()))
        );
        let empty = SseFrame {
            event: Some("response.reasoning_summary_text.delta".to_string()),
            data: r#"{"type":"response.reasoning_summary_text.delta","delta":""}"#.to_string(),
        };
        assert_eq!(decode(&empty), None);
    }

    #[test]
    fn function_call_arguments_done_emits_tool_call() {
        // The added item records the name; the arguments.done picks it up.
        let mut names = HashMap::new();
        let added = SseFrame {
            event: Some("response.output_item.added".to_string()),
            data: r#"{"type":"response.output_item.added","item":{"type":"function_call","call_id":"fc_1","name":"filesystem.write"}}"#
                .to_string(),
        };
        assert!(decode_frame(&added, &mut names).is_none());
        let done = SseFrame {
            event: Some("response.function_call_arguments.done".to_string()),
            data: r#"{"type":"response.function_call_arguments.done","call_id":"fc_1","arguments":"{\"path\":\"a.txt\"}"}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&done, &mut names),
            Some(ProviderChunk::ToolCall {
                call_id: "fc_1".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"a.txt"}"#.to_string(),
            })
        );
        // The name is consumed — a second done without an added is dropped.
        assert!(decode_frame(&done, &mut names).is_none());
    }

    #[test]
    fn completed_carries_usage_then_done() {
        let frame = SseFrame {
            event: Some("response.completed".to_string()),
            data: r#"{"type":"response.completed","response":{"usage":{"input_tokens":7,"output_tokens":3}}}"#
                .to_string(),
        };
        assert_eq!(
            decode(&frame),
            Some(ProviderChunk::Usage {
                input_tokens: 7,
                output_tokens: 3,
                total_tokens: 10,
            })
        );
        let bare = SseFrame {
            event: Some("response.completed".to_string()),
            data: r#"{"type":"response.completed","response":{}}"#.to_string(),
        };
        assert_eq!(decode(&bare), Some(ProviderChunk::Done));
    }

    #[test]
    fn error_frame_is_an_error() {
        let frame = SseFrame {
            event: Some("error".to_string()),
            data: r#"{"type":"error","message":"secret"}"#.to_string(),
        };
        match decode(&frame) {
            Some(ProviderChunk::Error(label)) => assert_eq!(label, "provider_error"),
            other => panic!("expected error chunk, got {other:?}"),
        }
    }

    #[test]
    fn incomplete_frame_reports_the_truncation_reason() {
        let frame = SseFrame {
            event: Some("response.incomplete".to_string()),
            data: r#"{"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"}}}"#
                .to_string(),
        };
        assert_eq!(
            decode(&frame),
            Some(ProviderChunk::StopReason(
                "max_output_tokens".to_string()
            ))
        );
        // When the details are absent, the reason degrades to the default
        // length-limited label — still a StopReason, never an error.
        let bare = SseFrame {
            event: Some("response.incomplete".to_string()),
            data: r#"{"type":"response.incomplete"}"#.to_string(),
        };
        assert_eq!(
            decode(&bare),
            Some(ProviderChunk::StopReason(
                "max_output_tokens".to_string()
            ))
        );
    }

    #[test]
    fn responses_url_appends_to_the_root() {
        assert_eq!(
            responses_url("https://api.openai.com/v1"),
            "https://api.openai.com/v1/responses"
        );
    }

    #[test]
    fn stream_body_preserves_optional_instructions() {
        let route = test_route();
        let none = ProviderRequest {
            messages: vec![],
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
        assert!(stream_body(&route, &none).get("instructions").is_none());
        assert!(stream_body(&route, &blank).get("instructions").is_none());
        assert_eq!(
            stream_body(&route, &with_system)["instructions"],
            "You are concise."
        );
        assert_eq!(stream_body(&route, &none)["model"], "test-model");
    }

    fn test_route() -> ResolvedModelRoute {
        ResolvedModelRoute {
            provider_id: "test-provider".to_string(),
            model_id: "test-model".to_string(),
            base_url: "https://example.test/v1".to_string(),
            protocol: crate::model_protocol_catalog::ModelProtocol::OpenAiResponses,
            api_key: "secret".to_string(),
            proxy: crate::services::provider_http::ProviderProxy::default(),
        }
    }

    #[test]
    fn project_messages_emits_input_image_parts() {
        let mut message = ProviderMessage::text("user", "what is this");
        message.image_blocks = vec![ProviderImageBlock {
            media_type: "image/jpeg".to_string(),
            bytes: vec![0xFF, 0xD8, 0xFF, 0xE0],
        }];
        let projected = project_messages(&[message]);
        assert_eq!(projected[0]["role"], "user");
        let content = &projected[0]["content"];
        assert_eq!(content[0]["type"], "input_text");
        assert_eq!(content[0]["text"], "what is this");
        assert_eq!(content[1]["type"], "input_image");
        assert_eq!(
            content[1]["image_url"].as_str().unwrap(),
            "data:image/jpeg;base64,/9j/4A=="
        );
    }
}
