//! Provider streaming adapters (Task 5.3.1).
//!
//! Two adapters — OpenAI Chat Completions and Anthropic Messages — drive a
//! real SSE stream from the provider HTTP API and surface normalized chunks to
//! the streaming store. Both share the same lifecycle: POST with stream=true,
//! consume `bytes_stream`, buffer + parse SSE frames via [`crate::services::chat_streaming::sse`],
//! decode provider-specific JSON for text deltas / usage / termination, and
//! honor cooperative cancellation through a `tokio::sync::watch` receiver.
//!
//! # Secret redaction
//!
//! Tracing on this boundary only carries code-owned values (`operation`,
//! `kind`, `status`). The URL, headers, request body, and chunk text are never
//! logged. HTTP error bodies are replaced with a code-owned label before they
//! reach the returned `ProviderChunk::Error` so provider diagnostics cannot
//! leak through the IPC envelope.

use anyhow::{anyhow, Result};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tokio::sync::watch;

use crate::services::chat_streaming::sse::{parse_sse_buffer, SseFrame};
use crate::services::provider_http::{
    http_error_label, transport_error_label, ProviderProxy,
};

/// Builds the shared streaming client from the resolved proxy policy: a real
/// `User-Agent` is mandatory — CDN-fronted providers (Cloudflare) answer a
/// headerless client with 403 — and the app-level proxy (system / custom /
/// direct) routes the connection.
fn streaming_client(proxy: &ProviderProxy) -> Result<reqwest::Client> {
    crate::services::provider_http::provider_client(proxy, None)
}

/// Normalized chunk emitted to the streaming store callback.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum ProviderChunk {
    /// Incremental assistant text (a delta, not the full message).
    TextDelta(String),
    /// Token usage reported at stream end (best-effort; may be absent).
    Usage {
        input_tokens: i64,
        output_tokens: i64,
        total_tokens: i64,
    },
    /// Stream terminated normally (OpenAI `[DONE]` / Anthropic `message_stop`).
    Done,
    /// Provider-side error or transport failure. The message is always a
    /// code-owned label, never the raw HTTP body.
    Error(String),
}

/// A single chat message handed to a provider adapter.
#[derive(Debug, Clone, Serialize)]
pub(super) struct ProviderMessage {
    pub role: String,
    pub content: String,
}

/// Fully-resolved provider request: the adapter has the base URL, decrypted key,
/// model id, the conversation messages, and the resolved proxy policy already
/// in hand (the supervised task cannot reach the config DB, so the proxy is
/// resolved up front and carried here).
#[derive(Debug, Clone)]
pub(super) struct ProviderRequest {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub messages: Vec<ProviderMessage>,
    /// Stable system instructions kept separate for providers that support a
    /// dedicated system/instructions field (Anthropic and Responses).
    pub system: Option<String>,
    /// Composer mode (`agent`/`plan`/`ask`). Does not currently alter the
    /// request; reserved for system-prompt routing in a follow-up.
    #[allow(dead_code)]
    pub mode: String,
    /// Proxy policy for the outbound connection. Carries no password: auth
    /// is applied inside the reqwest proxy at client build time.
    pub proxy: ProviderProxy,
}

/// Stream from an OpenAI-compatible Chat Completions endpoint. `on_chunk` is
/// invoked for each normalized chunk; `cancel` fires when the store requests
/// a stop. Returns `Ok(())` on a normal `Done`, or an error if the transport
/// failed before the stream completed.
pub(super) async fn stream_openai(
    req: ProviderRequest,
    mut cancel: watch::Receiver<bool>,
    on_chunk: impl Fn(ProviderChunk) + Send,
) -> Result<()> {
    let client = streaming_client(&req.proxy)?;
    let url = openai_chat_url(&req.base_url);
    let body = openai_chat_body(&req);

    let response = tokio::select! {
        biased;
        _ = cancel.changed() => return Ok(()),
        result = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", req.api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send() => match result {
                Ok(r) => r,
                Err(error) => {
                    return Err(anyhow!("{}", transport_error_label("provider stream", &error)));
                }
            },
    };

    let status = response.status();
    if !status.is_success() {
        // The body is parsed only for a sanitized `error.code`-style token;
        // free text never surfaces (see `provider_http`).
        return Err(anyhow!(
            "{}",
            http_error_label("provider stream", status, response).await
        ));
    }

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    loop {
        tokio::select! {
            biased;
            _ = cancel.changed() => return Ok(()),
            chunk = stream.next() => match chunk {
                Some(Ok(bytes)) => {
                    buffer.push_str(&String::from_utf8_lossy(&bytes));
                    let (frames, remaining) = parse_sse_buffer(&buffer);
                    buffer = remaining;
                    for frame in frames {
                        if let Some(chunk) = decode_openai_frame(&frame) {
                            match chunk {
                                ProviderChunk::Done => return Ok(()),
                                ProviderChunk::Error(_) => {
                                    return Err(anyhow!("provider stream error"));
                                }
                                other => on_chunk(other),
                            }
                        }
                    }
                }
                Some(Err(_)) => {
                    return Err(anyhow!("provider stream read failed"));
                }
                None => {
                    // Stream closed without [DONE]: treat as completion.
                    return Ok(());
                }
            },
        }
    }
}

/// Stream from an Anthropic Messages endpoint.
pub(super) async fn stream_anthropic(
    req: ProviderRequest,
    mut cancel: watch::Receiver<bool>,
    on_chunk: impl Fn(ProviderChunk) + Send,
) -> Result<()> {
    let client = streaming_client(&req.proxy)?;
    let url = anthropic_messages_url(&req.base_url);
    let body = anthropic_body(&req);

    let response = tokio::select! {
        biased;
        _ = cancel.changed() => return Ok(()),
        result = client
            .post(&url)
            .header("x-api-key", &req.api_key)
            .header("anthropic-version", "2023-06-01")
            .header("Content-Type", "application/json")
            .json(&body)
            .send() => match result {
                Ok(r) => r,
                Err(error) => {
                    return Err(anyhow!("{}", transport_error_label("provider stream", &error)));
                }
            },
    };

    let status = response.status();
    if !status.is_success() {
        return Err(anyhow!(
            "{}",
            http_error_label("provider stream", status, response).await
        ));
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
    loop {
        tokio::select! {
            biased;
            _ = cancel.changed() => return Ok(()),
            chunk = stream.next() => match chunk {
                Some(Ok(bytes)) => {
                    buffer.push_str(&String::from_utf8_lossy(&bytes));
                    let (frames, remaining) = parse_sse_buffer(&buffer);
                    buffer = remaining;
                    for frame in frames {
                        if let Some(chunk) = decode_anthropic_frame(&frame) {
                            match chunk {
                                ProviderChunk::Done => return Ok(()),
                                ProviderChunk::Error(_) => {
                                    return Err(anyhow!("provider stream error"));
                                }
                                other => on_chunk(other),
                            }
                        }
                    }
                }
                Some(Err(_)) => {
                    return Err(anyhow!("provider stream read failed"));
                }
                None => {
                    return Ok(());
                }
            },
        }
    }
}

/// Stream from an OpenAI Responses endpoint (`openai-responses` protocol).
pub(super) async fn stream_responses(
    req: ProviderRequest,
    mut cancel: watch::Receiver<bool>,
    on_chunk: impl Fn(ProviderChunk) + Send,
) -> Result<()> {
    let client = streaming_client(&req.proxy)?;
    let url = openai_responses_url(&req.base_url);
    let body = responses_body(&req);

    let response = tokio::select! {
        biased;
        _ = cancel.changed() => return Ok(()),
        result = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", req.api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send() => match result {
                Ok(r) => r,
                Err(error) => {
                    return Err(anyhow!("{}", transport_error_label("provider stream", &error)));
                }
            },
    };

    let status = response.status();
    if !status.is_success() {
        return Err(anyhow!(
            "{}",
            http_error_label("provider stream", status, response).await
        ));
    }

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    loop {
        tokio::select! {
            biased;
            _ = cancel.changed() => return Ok(()),
            chunk = stream.next() => match chunk {
                Some(Ok(bytes)) => {
                    buffer.push_str(&String::from_utf8_lossy(&bytes));
                    let (frames, remaining) = parse_sse_buffer(&buffer);
                    buffer = remaining;
                    for frame in frames {
                        if let Some(chunk) = decode_responses_frame(&frame) {
                            match chunk {
                                ProviderChunk::Done => return Ok(()),
                                ProviderChunk::Error(_) => {
                                    return Err(anyhow!("provider stream error"));
                                }
                                other => on_chunk(other),
                            }
                        }
                    }
                }
                Some(Err(_)) => {
                    return Err(anyhow!("provider stream read failed"));
                }
                None => {
                    return Ok(());
                }
            },
        }
    }
}

fn prepend_system_message(system: Option<&str>, messages: Vec<ProviderMessage>) -> Vec<ProviderMessage> {
    let Some(system) = system.filter(|value| !value.trim().is_empty()) else {
        return messages;
    };
    let mut all = Vec::with_capacity(messages.len() + 1);
    all.push(ProviderMessage {
        role: "system".to_string(),
        content: system.to_string(),
    });
    all.extend(messages);
    all
}

fn openai_chat_body(req: &ProviderRequest) -> serde_json::Value {
    serde_json::json!({
        "model": req.model,
        "messages": prepend_system_message(req.system.as_deref(), req.messages.clone()),
        "stream": true,
        "stream_options": { "include_usage": true },
    })
}

fn anthropic_body(req: &ProviderRequest) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": req.model,
        "max_tokens": 4096,
        "messages": req.messages.clone(),
        "stream": true,
    });
    if let Some(system) = req.system.as_deref().filter(|value| !value.trim().is_empty()) {
        body["system"] = serde_json::Value::String(system.to_string());
    }
    body
}

fn responses_body(req: &ProviderRequest) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": req.model,
        "input": req.messages.clone(),
        "stream": true,
    });
    if let Some(system) = req.system.as_deref().filter(|value| !value.trim().is_empty()) {
        body["instructions"] = serde_json::Value::String(system.to_string());
    }
    body
}

/// Decode a single OpenAI Chat Completions SSE frame. Returns `None` for frames
/// that carry no normalized signal (e.g. role-only deltas, empty data).
fn decode_openai_frame(frame: &SseFrame) -> Option<ProviderChunk> {
    let data = frame.data.trim();
    if data.is_empty() {
        return None;
    }
    if data == "[DONE]" {
        return Some(ProviderChunk::Done);
    }
    let parsed: OpenAiChunk = serde_json::from_str(data).ok()?;
    // Text deltas win over usage: some providers emit both on the same frame,
    // and dropping the delta would truncate the assistant text.
    if let Some(choice) = parsed.choices.first() {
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

/// Decode a single OpenAI Responses SSE frame. Event names arrive as
/// `response.output_text.delta` / `response.completed` / `response.failed` /
/// `error`; each carries a JSON payload with a `type` field mirroring the
/// event name.
fn decode_responses_frame(frame: &SseFrame) -> Option<ProviderChunk> {
    let data = frame.data.trim();
    if data.is_empty() {
        return None;
    }
    let parsed: ResponsesChunk = serde_json::from_str(data).ok()?;
    match parsed.type_.as_str() {
        "response.output_text.delta" => parsed
            .delta
            .as_deref()
            .filter(|text| !text.is_empty())
            .map(|text| ProviderChunk::TextDelta(text.to_string())),
        "response.completed" => {
            // Final usage rides on `response.usage` in the completed payload.
            parsed
                .response
                .and_then(|response| response.usage)
                .map(|usage| ProviderChunk::Usage {
                    input_tokens: usage.input_tokens,
                    output_tokens: usage.output_tokens,
                    total_tokens: usage.input_tokens + usage.output_tokens,
                })
                .or(Some(ProviderChunk::Done))
        }
        "response.incomplete" => Some(ProviderChunk::Error("provider_incomplete".to_string())),
        "response.failed" | "error" => Some(ProviderChunk::Error("provider_error".to_string())),
        _ => None,
    }
}

/// Decode a single Anthropic Messages SSE frame. Returns `None` for frames that
/// carry no normalized signal.
fn decode_anthropic_frame(frame: &SseFrame) -> Option<ProviderChunk> {
    let data = frame.data.trim();
    if data.is_empty() {
        return None;
    }
    // `event:` drives interpretation; `data` is always JSON with a `type` field
    // that mirrors the event name. We trust the data `type` for robustness.
    let parsed: AnthropicChunk = serde_json::from_str(data).ok()?;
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
        "content_block_delta" => parsed
            .delta
            .as_ref()
            .filter(|d| d.type_.as_deref() == Some("text_delta"))
            .and_then(|d| d.text.clone())
            .filter(|text| !text.is_empty())
            .map(ProviderChunk::TextDelta),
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

/// Trim a trailing slash from a base URL so `/chat/completions` / `/v1/messages`
/// do not double up. Provider settings store absolute base URLs.
fn normalize_base(base_url: &str) -> &str {
    base_url.trim_end_matches('/')
}

/// Chat Completions endpoint. Users may paste either the API root with a
/// version prefix (`https://api.openai.com/v1`) or a full endpoint; a base
/// already ending in `/chat/completions` is used verbatim.
fn openai_chat_url(base_url: &str) -> String {
    let base = normalize_base(base_url);
    if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    }
}

/// Responses endpoint (`openai-responses` protocol), with the same
/// already-complete-endpoint tolerance as [`openai_chat_url`].
fn openai_responses_url(base_url: &str) -> String {
    let base = normalize_base(base_url);
    if base.ends_with("/responses") {
        base.to_string()
    } else {
        format!("{base}/responses")
    }
}

/// Anthropic Messages endpoint. The canonical base is the API root
/// (`https://api.anthropic.com`) and `/v1/messages` is appended; a base that
/// already carries the `/v1` prefix (or a full `/v1/messages` path) is not
/// doubled.
fn anthropic_messages_url(base_url: &str) -> String {
    let base = normalize_base(base_url);
    if base.ends_with("/messages") {
        base.to_string()
    } else if base.ends_with("/v1") {
        format!("{base}/messages")
    } else {
        format!("{base}/v1/messages")
    }
}

// ---------------------------------------------------------------------------
// Minimal serde projections. Unknown fields are ignored; only the fields the
// adapter actually reads are declared so a provider adding extras cannot break
// decoding.
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct OpenAiChunk {
    #[serde(default)]
    choices: Vec<OpenAiChoice>,
    #[serde(default)]
    usage: Option<OpenAiUsage>,
}

#[derive(Debug, Deserialize)]
struct OpenAiChoice {
    #[serde(default)]
    delta: OpenAiDelta,
}

#[derive(Debug, Default, Deserialize)]
struct OpenAiDelta {
    #[serde(default)]
    content: Option<String>,
}

#[derive(Debug, Deserialize)]
struct OpenAiUsage {
    #[serde(default)]
    prompt_tokens: i64,
    #[serde(default)]
    completion_tokens: i64,
    #[serde(default)]
    total_tokens: i64,
}

#[derive(Debug, Deserialize)]
struct AnthropicChunk {
    #[serde(rename = "type", default)]
    type_: String,
    #[serde(default)]
    delta: Option<AnthropicDelta>,
    #[serde(default)]
    message: Option<AnthropicMessage>,
    #[serde(default)]
    usage: Option<AnthropicUsage>,
}

#[derive(Debug, Deserialize)]
struct AnthropicDelta {
    #[serde(rename = "type", default)]
    type_: Option<String>,
    #[serde(default)]
    text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AnthropicMessage {
    #[serde(default)]
    usage: Option<AnthropicUsage>,
}

#[derive(Debug, Default, Deserialize)]
struct AnthropicUsage {
    #[serde(default)]
    input_tokens: Option<i64>,
    #[serde(default)]
    output_tokens: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct ResponsesChunk {
    #[serde(rename = "type", default)]
    type_: String,
    #[serde(default)]
    delta: Option<String>,
    #[serde(default)]
    response: Option<ResponsesCompleted>,
}

#[derive(Debug, Deserialize)]
struct ResponsesCompleted {
    #[serde(default)]
    usage: Option<ResponsesUsage>,
}

#[derive(Debug, Default, Deserialize)]
struct ResponsesUsage {
    #[serde(default)]
    input_tokens: i64,
    #[serde(default)]
    output_tokens: i64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn openai_text_delta_decodes() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"delta":{"content":"Hello"}}]}"#.to_string(),
        };
        let chunk = decode_openai_frame(&frame).expect("some chunk");
        assert_eq!(chunk, ProviderChunk::TextDelta("Hello".to_string()));
    }

    #[test]
    fn openai_empty_delta_is_skipped() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"delta":{}}]}"#.to_string(),
        };
        assert!(decode_openai_frame(&frame).is_none());
    }

    #[test]
    fn openai_done_marker_decodes() {
        let frame = SseFrame {
            event: None,
            data: "[DONE]".to_string(),
        };
        assert_eq!(decode_openai_frame(&frame), Some(ProviderChunk::Done));
    }

    #[test]
    fn openai_usage_decodes() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":20,"total_tokens":30}}"#
                .to_string(),
        };
        assert_eq!(
            decode_openai_frame(&frame),
            Some(ProviderChunk::Usage {
                input_tokens: 10,
                output_tokens: 20,
                total_tokens: 30,
            })
        );
    }

    #[test]
    fn anthropic_text_delta_decodes() {
        let frame = SseFrame {
            event: Some("content_block_delta".to_string()),
            data: r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}"#
                .to_string(),
        };
        let chunk = decode_anthropic_frame(&frame).expect("some chunk");
        assert_eq!(chunk, ProviderChunk::TextDelta("Hi".to_string()));
    }

    #[test]
    fn anthropic_message_stop_decodes() {
        let frame = SseFrame {
            event: Some("message_stop".to_string()),
            data: r#"{"type":"message_stop"}"#.to_string(),
        };
        assert_eq!(decode_anthropic_frame(&frame), Some(ProviderChunk::Done));
    }

    #[test]
    fn anthropic_message_start_usage_decodes() {
        let frame = SseFrame {
            event: Some("message_start".to_string()),
            data: r#"{"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":5,"output_tokens":0}}}"#
                .to_string(),
        };
        assert_eq!(
            decode_anthropic_frame(&frame),
            Some(ProviderChunk::Usage {
                input_tokens: 5,
                output_tokens: 0,
                total_tokens: 5,
            })
        );
    }

    #[test]
    fn anthropic_error_decodes() {
        let frame = SseFrame {
            event: Some("error".to_string()),
            data: r#"{"type":"error","error":{"type":"overloaded_error","message":"secret"}}"#
                .to_string(),
        };
        // The secret message must never surface; only the code-owned label.
        match decode_anthropic_frame(&frame) {
            Some(ProviderChunk::Error(label)) => assert_eq!(label, "provider_error"),
            other => panic!("expected error chunk, got {other:?}"),
        }
    }

    #[test]
    fn anthropic_ping_is_skipped() {
        let frame = SseFrame {
            event: Some("ping".to_string()),
            data: r#"{"type":"ping"}"#.to_string(),
        };
        assert!(decode_anthropic_frame(&frame).is_none());
    }

    #[test]
    fn base_url_trailing_slash_is_trimmed() {
        assert_eq!(
            normalize_base("https://api.openai.com/v1/"),
            "https://api.openai.com/v1"
        );
        assert_eq!(
            normalize_base("https://api.openai.com/v1"),
            "https://api.openai.com/v1"
        );
    }

    #[test]
    fn chat_completions_url_appends_only_when_missing() {
        assert_eq!(
            openai_chat_url("https://api.openai.com/v1"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            openai_chat_url("https://proxy.example.test/v1/"),
            "https://proxy.example.test/v1/chat/completions"
        );
        assert_eq!(
            openai_chat_url("https://api.openai.com/v1/chat/completions"),
            "https://api.openai.com/v1/chat/completions"
        );
    }

    #[test]
    fn responses_url_appends_only_when_missing() {
        assert_eq!(
            openai_responses_url("https://api.openai.com/v1"),
            "https://api.openai.com/v1/responses"
        );
        assert_eq!(
            openai_responses_url("https://api.openai.com/v1/responses"),
            "https://api.openai.com/v1/responses"
        );
    }

    #[test]
    fn anthropic_url_never_doubles_the_version_prefix() {
        assert_eq!(
            anthropic_messages_url("https://api.anthropic.com"),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            anthropic_messages_url("https://api.anthropic.com/v1"),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            anthropic_messages_url("https://proxy.example.test/anthropic/v1/"),
            "https://proxy.example.test/anthropic/v1/messages"
        );
        assert_eq!(
            anthropic_messages_url("https://api.anthropic.com/v1/messages"),
            "https://api.anthropic.com/v1/messages"
        );
    }

    #[test]
    fn openai_chunk_with_both_content_and_usage_keeps_the_delta() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[{"delta":{"content":"Hi"}}],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}"#
                .to_string(),
        };
        assert_eq!(
            decode_openai_frame(&frame),
            Some(ProviderChunk::TextDelta("Hi".to_string()))
        );
    }

    #[test]
    fn responses_text_delta_decodes() {
        let frame = SseFrame {
            event: Some("response.output_text.delta".to_string()),
            data: r#"{"type":"response.output_text.delta","delta":"Hello"}"#.to_string(),
        };
        assert_eq!(
            decode_responses_frame(&frame),
            Some(ProviderChunk::TextDelta("Hello".to_string()))
        );
    }

    #[test]
    fn responses_completed_carries_usage_then_done() {
        let frame = SseFrame {
            event: Some("response.completed".to_string()),
            data: r#"{"type":"response.completed","response":{"usage":{"input_tokens":7,"output_tokens":3}}}"#
                .to_string(),
        };
        assert_eq!(
            decode_responses_frame(&frame),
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
        assert_eq!(decode_responses_frame(&bare), Some(ProviderChunk::Done));
    }

    #[test]
    fn responses_error_frame_is_an_error() {
        let frame = SseFrame {
            event: Some("error".to_string()),
            data: r#"{"type":"error","message":"secret"}"#.to_string(),
        };
        match decode_responses_frame(&frame) {
            Some(ProviderChunk::Error(label)) => assert_eq!(label, "provider_error"),
            other => panic!("expected error chunk, got {other:?}"),
        }
    }

    #[test]
    fn responses_incomplete_frame_is_an_error() {
        let frame = SseFrame {
            event: Some("response.incomplete".to_string()),
            data: r#"{"type":"response.incomplete"}"#.to_string(),
        };
        assert_eq!(
            decode_responses_frame(&frame),
            Some(ProviderChunk::Error("provider_incomplete".to_string()))
        );
    }

    #[test]
    fn provider_message_serializes_role_and_content() {
        let message = ProviderMessage {
            role: "user".to_string(),
            content: "hello".to_string(),
        };
        let json = serde_json::to_value(&message).expect("serialize");
        assert_eq!(json["role"], "user");
        assert_eq!(json["content"], "hello");
    }

    fn body_request(system: Option<&str>) -> ProviderRequest {
        ProviderRequest {
            base_url: "https://example.test/v1".to_string(),
            api_key: "secret".to_string(),
            model: "model".to_string(),
            messages: vec![ProviderMessage {
                role: "user".to_string(),
                content: "hello".to_string(),
            }],
            system: system.map(str::to_string),
            mode: "agent".to_string(),
            proxy: ProviderProxy::default(),
        }
    }

    #[test]
    fn provider_bodies_preserve_optional_system_semantics() {
        let none = body_request(None);
        let blank = body_request(Some("  "));
        let with_system = body_request(Some("You are concise."));

        assert_eq!(openai_chat_body(&none)["messages"][0]["role"], "user");
        assert_eq!(openai_chat_body(&blank)["messages"].as_array().unwrap().len(), 1);
        assert_eq!(openai_chat_body(&with_system)["messages"][0]["role"], "system");
        assert_eq!(openai_chat_body(&with_system)["messages"][1]["content"], "hello");

        assert!(anthropic_body(&none).get("system").is_none());
        assert!(responses_body(&blank).get("instructions").is_none());
        assert_eq!(anthropic_body(&with_system)["system"], "You are concise.");
        assert_eq!(responses_body(&with_system)["instructions"], "You are concise.");
    }
}
