//! Anthropic Messages adapter (`anthropic-messages`).
//!
//! Streaming + non-streaming calls against `{root}/v1/messages` with the
//! `x-api-key` + `anthropic-version` header pair. A root that already ends in
//! `/v1` gets `/messages` appended so proxy roots keep working.

use anyhow::{anyhow, Result};
use futures_util::StreamExt;
use serde::Deserialize;
use tokio::sync::watch;

use super::{
    normalize_base, provider_client, sse::parse_sse_buffer, ProviderChunk, ProviderRequest,
    ResolvedModelRoute, SseFrame,
};

pub(super) async fn stream(
    route: &ResolvedModelRoute,
    request: ProviderRequest,
    mut cancel: watch::Receiver<bool>,
    on_chunk: impl Fn(ProviderChunk) + Send,
) -> Result<()> {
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
                    return Err(anyhow!("{}", crate::services::provider_http::transport_error_label("provider stream", &error)));
                }
            },
    };

    let status = response.status();
    if !status.is_success() {
        return Err(anyhow!(
            "{}",
            crate::services::provider_http::http_error_label("provider stream", status, response)
                .await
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
                        if let Some(chunk) = decode_frame(&frame) {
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

pub(super) async fn complete(route: &ResolvedModelRoute, prompt: &str) -> Result<String> {
    let client = provider_client(&route.proxy)?;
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
    Ok(payload
        .content
        .iter()
        .filter_map(|block| block.text.clone())
        .collect::<Vec<_>>()
        .join(""))
}

fn stream_body(route: &ResolvedModelRoute, request: &ProviderRequest) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": route.model_id,
        "max_tokens": 4096,
        "messages": request.messages.clone(),
        "stream": true,
    });
    if let Some(system) = request
        .system
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        body["system"] = serde_json::Value::String(system.to_string());
    }
    body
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
}

#[derive(Debug, Deserialize)]
struct Delta {
    #[serde(rename = "type", default)]
    type_: Option<String>,
    #[serde(default)]
    text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Message {
    #[serde(default)]
    usage: Option<Usage>,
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

    #[test]
    fn message_stop_decodes() {
        let frame = SseFrame {
            event: Some("message_stop".to_string()),
            data: r#"{"type":"message_stop"}"#.to_string(),
        };
        assert_eq!(decode_frame(&frame), Some(ProviderChunk::Done));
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
        };
        let with_system = ProviderRequest {
            system: Some("You are concise.".to_string()),
            ..none.clone()
        };
        assert!(stream_body(&route, &none).get("system").is_none());
        assert_eq!(
            stream_body(&route, &with_system)["system"],
            "You are concise."
        );
        assert_eq!(stream_body(&route, &none)["model"], "test-model");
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
