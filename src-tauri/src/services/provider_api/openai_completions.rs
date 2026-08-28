//! OpenAI Chat Completions adapter (`openai-completions`).
//!
//! Streaming + non-streaming calls share one endpoint builder, one body shape
//! and one SSE frame decoder. Endpoint: `{root}/chat/completions`.

use anyhow::{anyhow, Result};
use futures_util::StreamExt;
use serde::Deserialize;
use tokio::sync::watch;

use super::{
    normalize_base, provider_client, sse::parse_sse_buffer, ProviderChunk, ProviderMessage,
    ProviderRequest, ResolvedModelRoute, SseFrame,
};

pub(super) async fn stream(
    route: &ResolvedModelRoute,
    request: ProviderRequest,
    mut cancel: watch::Receiver<bool>,
    on_chunk: impl Fn(ProviderChunk) + Send,
) -> Result<()> {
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
                    return Err(anyhow!("{}", crate::services::provider_http::transport_error_label("provider stream", &error)));
                }
            },
    };

    let status = response.status();
    if !status.is_success() {
        // The body is parsed only for a sanitized `error.code`-style token;
        // free text never surfaces (see `provider_http`).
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
                    // Stream closed without [DONE]: treat as completion.
                    return Ok(());
                }
            },
        }
    }
}

pub(super) async fn complete(route: &ResolvedModelRoute, prompt: &str) -> Result<String> {
    let client = provider_client(&route.proxy)?;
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
    Ok(payload
        .choices
        .first()
        .and_then(|choice| choice.message.content.clone())
        .unwrap_or_default())
}

fn prepend_system_message(
    system: Option<&str>,
    messages: Vec<ProviderMessage>,
) -> Vec<ProviderMessage> {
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

fn stream_body(route: &ResolvedModelRoute, request: &ProviderRequest) -> serde_json::Value {
    serde_json::json!({
        "model": route.model_id,
        "messages": prepend_system_message(request.system.as_deref(), request.messages.clone()),
        "stream": true,
        "stream_options": { "include_usage": true },
    })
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
}

#[derive(Debug, Default, Deserialize)]
struct Delta {
    #[serde(default)]
    content: Option<String>,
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
}

#[derive(Debug, Default, Deserialize)]
struct CompletionMessage {
    #[serde(default)]
    content: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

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

    fn user_message() -> ProviderMessage {
        ProviderMessage {
            role: "user".to_string(),
            content: "hello".to_string(),
        }
    }
}
