//! OpenAI Responses adapter (`openai-responses`).
//!
//! Streaming + non-streaming calls against `{root}/responses`. SSE events
//! arrive as `response.output_text.delta` / `response.completed` /
//! `response.failed` / `error`, each carrying a JSON payload whose `type`
//! mirrors the event name.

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
    Ok(payload
        .output
        .iter()
        .flat_map(|item| item.content.iter())
        .filter_map(|part| part.text.clone())
        .collect::<Vec<_>>()
        .join(""))
}

fn stream_body(route: &ResolvedModelRoute, request: &ProviderRequest) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": route.model_id,
        "input": request.messages.clone(),
        "stream": true,
    });
    if let Some(system) = request
        .system
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        body["instructions"] = serde_json::Value::String(system.to_string());
    }
    body
}

/// Responses endpoint appended to the API root address.
fn responses_url(base_url: &str) -> String {
    format!("{}/responses", normalize_base(base_url))
}

/// Decode a single Responses SSE frame.
fn decode_frame(frame: &SseFrame) -> Option<ProviderChunk> {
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

#[derive(Debug, Deserialize)]
struct Chunk {
    #[serde(rename = "type", default)]
    type_: String,
    #[serde(default)]
    delta: Option<String>,
    #[serde(default)]
    response: Option<Completed>,
}

#[derive(Debug, Deserialize)]
struct Completed {
    #[serde(default)]
    usage: Option<Usage>,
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

    #[test]
    fn text_delta_decodes() {
        let frame = SseFrame {
            event: Some("response.output_text.delta".to_string()),
            data: r#"{"type":"response.output_text.delta","delta":"Hello"}"#.to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::TextDelta("Hello".to_string()))
        );
    }

    #[test]
    fn completed_carries_usage_then_done() {
        let frame = SseFrame {
            event: Some("response.completed".to_string()),
            data: r#"{"type":"response.completed","response":{"usage":{"input_tokens":7,"output_tokens":3}}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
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
        assert_eq!(decode_frame(&bare), Some(ProviderChunk::Done));
    }

    #[test]
    fn error_frame_is_an_error() {
        let frame = SseFrame {
            event: Some("error".to_string()),
            data: r#"{"type":"error","message":"secret"}"#.to_string(),
        };
        match decode_frame(&frame) {
            Some(ProviderChunk::Error(label)) => assert_eq!(label, "provider_error"),
            other => panic!("expected error chunk, got {other:?}"),
        }
    }

    #[test]
    fn incomplete_frame_is_an_error() {
        let frame = SseFrame {
            event: Some("response.incomplete".to_string()),
            data: r#"{"type":"response.incomplete"}"#.to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::Error("provider_incomplete".to_string()))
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
}
