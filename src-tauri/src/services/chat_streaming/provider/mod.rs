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
/// model id, and the conversation messages already in hand.
#[derive(Debug, Clone)]
pub(super) struct ProviderRequest {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub messages: Vec<ProviderMessage>,
    /// Composer mode (`agent`/`plan`/`ask`). Does not currently alter the
    /// request; reserved for system-prompt routing in a follow-up.
    #[allow(dead_code)]
    pub mode: String,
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
    let client = reqwest::Client::new();
    let url = format!("{}/chat/completions", normalize_base(&req.base_url));
    let body = serde_json::json!({
        "model": req.model,
        "messages": req.messages,
        "stream": true,
        "stream_options": { "include_usage": true },
    });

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
                Err(_) => {
                    return Err(anyhow!("provider stream request failed"));
                }
            },
    };

    let status = response.status();
    if !status.is_success() {
        // Body is intentionally discarded; only the status class is surfaced.
        let _ = response.bytes().await;
        return Err(anyhow!(
            "provider stream returned http status {}",
            status.as_u16()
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
    let client = reqwest::Client::new();
    let url = format!("{}/v1/messages", normalize_base(&req.base_url));
    let body = serde_json::json!({
        "model": req.model,
        "max_tokens": 4096,
        "messages": req.messages,
        "stream": true,
    });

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
                Err(_) => {
                    return Err(anyhow!("provider stream request failed"));
                }
            },
    };

    let status = response.status();
    if !status.is_success() {
        let _ = response.bytes().await;
        return Err(anyhow!(
            "provider stream returned http status {}",
            status.as_u16()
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
    if let Some(usage) = parsed.usage {
        return Some(ProviderChunk::Usage {
            input_tokens: usage.prompt_tokens,
            output_tokens: usage.completion_tokens,
            total_tokens: usage.total_tokens,
        });
    }
    let choice = parsed.choices.first()?;
    if let Some(content) = choice.delta.content.as_deref() {
        if !content.is_empty() {
            return Some(ProviderChunk::TextDelta(content.to_string()));
        }
    }
    // finish_reason without content is a no-op here; termination is [DONE].
    None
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
    fn provider_message_serializes_role_and_content() {
        let message = ProviderMessage {
            role: "user".to_string(),
            content: "hello".to_string(),
        };
        let json = serde_json::to_value(&message).expect("serialize");
        assert_eq!(json["role"], "user");
        assert_eq!(json["content"], "hello");
    }
}
