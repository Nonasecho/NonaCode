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

    let mut response = tokio::select! {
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

    if response.status() == reqwest::StatusCode::NOT_FOUND {
        if let Some(v1_url) = responses_v1_fallback_url(&route.base_url) {
            let primary_404_label = crate::services::provider_http::http_error_label(
                "provider stream",
                reqwest::StatusCode::NOT_FOUND,
                response,
            )
            .await;
            let retry_result = tokio::select! {
                biased;
                _ = cancel.changed() => return Ok(()),
                res = client
                    .post(&v1_url)
                    .header("Authorization", format!("Bearer {}", route.api_key))
                    .header("Content-Type", "application/json")
                    .json(&body)
                    .send() => res,
            };
            match retry_result {
                Ok(retry_resp) if retry_resp.status() != reqwest::StatusCode::NOT_FOUND => {
                    response = retry_resp;
                }
                _ => {
                    return Err(StreamFailure {
                        label: primary_404_label,
                        retryable: false,
                    });
                }
            }
        }
    }

    let status = response.status();
    if !status.is_success() {
        return Err(StreamFailure {
            label: crate::services::provider_http::http_error_label("provider stream", status, response)
                .await,
            retryable: http_status_is_retryable(status),
        });
    }

    let mut stream = response.bytes_stream();
    let mut utf8 = super::Utf8StreamDecoder::default();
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
    let url = responses_url(&route.base_url);
    let mut body = serde_json::json!({
        "model": route.model_id,
        "input": prompt,
    });
    if let Some(max_tokens) = route.max_tokens.filter(|&value| value > 0) {
        body["max_output_tokens"] = serde_json::json!(max_tokens);
    }
    if let Some(temperature) = route.temperature {
        body["temperature"] = serde_json::json!(temperature);
    }
    if let Some(top_p) = route.top_p {
        body["top_p"] = serde_json::json!(top_p);
    }
    let mut response = client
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
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        if let Some(v1_url) = responses_v1_fallback_url(&route.base_url) {
            let primary_404 = crate::services::provider_http::http_error_label(
                "provider complete",
                reqwest::StatusCode::NOT_FOUND,
                response,
            )
            .await;
            match client
                .post(&v1_url)
                .header("Authorization", format!("Bearer {}", route.api_key))
                .header("Content-Type", "application/json")
                .json(&body)
                .send()
                .await
            {
                Ok(retry_resp) if retry_resp.status() != reqwest::StatusCode::NOT_FOUND => {
                    response = retry_resp;
                }
                _ => return Err(anyhow!("{primary_404}")),
            }
        }
    }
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
    let stop_reason = match payload.status.as_deref() {
        Some("completed") | None => None,
        Some(_) => payload
            .incomplete_details
            .and_then(|details| details.reason)
            .or_else(|| Some("max_output_tokens".to_string())),
    };
    let usage = payload.usage.map(|u| {
        let input_tokens = u.input_tokens.max(0);
        let output_tokens = u.output_tokens.max(0);
        super::CompletionUsage {
            input_tokens,
            output_tokens,
            total_tokens: input_tokens + output_tokens,
        }
    });
    Ok(CompletionOutcome {
        text,
        stop_reason,
        usage,
    })
}

fn stream_body(route: &ResolvedModelRoute, request: &ProviderRequest) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": route.model_id,
        "input": project_messages(&request.messages),
        "stream": true,
    });
    if let Some(max_tokens) = route.max_tokens.filter(|&value| value > 0) {
        body["max_output_tokens"] = serde_json::json!(max_tokens);
    }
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
/// - `assistant` with `tool_calls` → optional assistant text item followed by
///   top-level `function_call` items (Responses rejects `tool_calls` nested on
///   assistant message objects).
/// - plain text passes through (user/assistant strings; Responses accepts the
///   OpenAI chat `{role, content}` shape for text).
fn project_messages(messages: &[ProviderMessage]) -> Vec<serde_json::Value> {
    let mut items = Vec::with_capacity(messages.len());
    for message in messages {
        if message.role == "tool" {
            let call_id = message
                .tool_call_id
                .clone()
                .unwrap_or_else(|| message.tool_use_id.clone().unwrap_or_default());
            items.push(serde_json::json!({
                "type": "function_call_output",
                "call_id": call_id,
                "output": message.content,
            }));
        } else if !message.tool_calls.is_empty() {
            if !message.content.is_empty() {
                items.push(serde_json::json!({
                    "role": "assistant",
                    "content": message.content,
                }));
            }
            for call in &message.tool_calls {
                items.push(serde_json::json!({
                    "type": "function_call",
                    "call_id": call.id,
                    "name": call.name,
                    "arguments": call.arguments,
                }));
            }
        } else if !message.image_blocks.is_empty() {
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
            items.push(serde_json::json!({
                "role": message.role,
                "content": content,
            }));
        } else {
            items.push(serde_json::json!({
                "role": message.role,
                "content": message.content,
            }));
        }
    }
    items
}

/// Responses endpoint appended to the API root address.
fn responses_url(base_url: &str) -> String {
    format!("{}/responses", normalize_base(base_url))
}

fn responses_v1_fallback_url(base_url: &str) -> Option<String> {
    crate::services::provider_http::has_empty_url_path(base_url)
        .then(|| format!("{}/v1/responses", normalize_base(base_url)))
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
        // Reasoning summary / text (6.2): OpenAI Responses models stream their
        // chain-of-thought deltas here, surfaced as ThinkingDelta.
        "response.reasoning_summary_text.delta" | "response.reasoning_text.delta" => parsed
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
    #[serde(default)]
    usage: Option<Usage>,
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
#[path = "openai_responses_tests.rs"] mod tests; 
