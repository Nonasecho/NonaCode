//! Unified provider API layer: the single protocol dispatch point for every
//! model call in NonaCode (MODEL_PROTOCOL_OVERRIDE_PLAN §6).
//!
//! Protocol belongs to the Model. Callers resolve a [`ResolvedModelRoute`]
//! (provider connection facts + the model's own protocol) from the settings
//! snapshot and hand it to [`ProviderApis`]; `stream`/`complete` perform the
//! one exhaustive `ModelProtocol` match in the codebase. There is no default
//! adapter and no OpenAI fallback: an unresolvable configuration fails before
//! any network request is made.
//!
//! Three adapters live here — OpenAI Chat Completions, OpenAI Responses and
//! Anthropic Messages — sharing the route's base URL, credential and proxy.
//! Non-streaming consumers (context compaction today) must call
//! [`ProviderApis::complete`] instead of re-implementing protocol branches.
//!
//! # Secret redaction
//!
//! Tracing on this boundary only carries code-owned values (`operation`,
//! `kind`, `status`). URLs, headers, request bodies and chunk text are never
//! logged, and HTTP error bodies are replaced with code-owned labels before
//! they reach caller-visible errors, so provider diagnostics cannot leak.

use anyhow::{anyhow, Result};
use serde::Serialize;
use tokio::sync::watch;

use crate::{
    db::AppDatabase,
    model_protocol_catalog::ModelProtocol,
    services::{
        error::ServiceError, keystore::Keystore, provider_http::ProviderProxy,
        provider_model_settings::store::ProviderModelSettingsSnapshot,
    },
};

pub(crate) mod anthropic_messages;
pub(crate) mod openai_completions;
pub(crate) mod openai_responses;
mod sse;

pub(crate) use sse::SseFrame;

/// Builds the shared provider client from the resolved proxy policy: a real
/// `User-Agent` is mandatory — CDN-fronted providers (Cloudflare) answer a
/// headerless client with 403 — and the app-level proxy (system / custom /
/// direct) routes the connection.
pub(super) fn provider_client(proxy: &ProviderProxy) -> Result<reqwest::Client> {
    crate::services::provider_http::provider_client(proxy, None)
}

/// Normalized chunk emitted to streaming consumers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ProviderChunk {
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
pub(crate) struct ProviderMessage {
    pub role: String,
    pub content: String,
}

/// The per-call, protocol-independent payload. Everything protocol-specific
/// (endpoint, headers, body shape, response parser) is selected by the
/// route's [`ModelProtocol`], never by this request.
#[derive(Debug, Clone)]
pub(crate) struct ProviderRequest {
    pub messages: Vec<ProviderMessage>,
    /// Stable system instructions kept separate for protocols with a
    /// dedicated system/instructions field (Anthropic, Responses).
    pub system: Option<String>,
    /// Composer mode (`agent`/`plan`/`ask`). Does not currently alter the
    /// request; reserved for system-prompt routing in a follow-up.
    #[allow(dead_code)]
    pub mode: String,
}

/// A frozen snapshot of everything one model call needs: the provider's
/// shared connection (API root address, decrypted credential, proxy policy)
/// plus the model's own protocol.
///
/// The route is resolved once per request and then cloned into the executing
/// task — changing a model's protocol mid-flight only affects the next
/// request. Resolution failures are configuration errors and surface before
/// any socket is opened.
#[derive(Debug, Clone)]
pub(crate) struct ResolvedModelRoute {
    /// Owner identity for logs and configuration errors (never the key).
    #[allow(dead_code)]
    pub provider_id: String,
    pub model_id: String,
    /// API ROOT address; the adapter appends its protocol endpoint.
    pub base_url: String,
    pub protocol: ModelProtocol,
    /// Decrypted credential snapshot (never logged, never in error text).
    pub api_key: String,
    pub proxy: ProviderProxy,
}

impl ResolvedModelRoute {
    /// Resolves the route for an explicit model id. Fails when the model is
    /// missing/disabled, its provider has no stored credential, or the
    /// protocol is unresolvable — all before any network I/O.
    pub fn resolve(
        db: &AppDatabase,
        snapshot: &ProviderModelSettingsSnapshot,
        model_id: &str,
    ) -> Result<Self> {
        let (provider, model) = snapshot
            .providers
            .iter()
            .find_map(|provider| {
                provider
                    .models
                    .iter()
                    .find(|model| model.id == model_id && model.enabled)
                    .map(|model| (provider, model))
            })
            .ok_or_else(|| {
                ServiceError::validation("modelId", "Assistant response model is not available")
            })?;
        Self::from_provider_model(db, provider, model)
    }

    /// Resolves the route for the snapshot's configured default model.
    pub fn resolve_default(
        db: &AppDatabase,
        snapshot: &ProviderModelSettingsSnapshot,
    ) -> Result<Self> {
        let (provider, model) = snapshot
            .providers
            .iter()
            .find_map(|provider| {
                provider
                    .models
                    .iter()
                    .find(|model| model.id == snapshot.default_model_id)
                    .map(|model| (provider, model))
            })
            .ok_or_else(|| anyhow!("default model is not configured"))?;
        if !model.enabled {
            return Err(anyhow!("default model is disabled"));
        }
        Self::from_provider_model(db, provider, model)
    }

    fn from_provider_model(
        db: &AppDatabase,
        provider: &crate::services::provider_model_settings::store::ProviderDefinition,
        model: &crate::services::provider_model_settings::store::ProviderModelDefinition,
    ) -> Result<Self> {
        // The protocol is the model's own field: typed, required and validated
        // at save time, so it cannot be missing here. No provider fallback.
        let api_key = Keystore::load_credential(db, &provider.id)?.ok_or_else(|| {
            anyhow!(
                "provider credential is not configured (provider {}, model {})",
                provider.id,
                model.id
            )
        })?;
        let proxy = ProviderProxy::resolve(db);
        Ok(Self {
            provider_id: provider.id.clone(),
            model_id: model.id.clone(),
            base_url: provider.base_url.clone(),
            protocol: model.protocol,
            api_key,
            proxy,
        })
    }
}

/// The single dispatch surface over the three registered adapters. Rust's
/// exhaustive enum match is this project's "API map": adding a protocol means
/// adding a variant plus an adapter, and the compiler enforces registration.
pub(crate) struct ProviderApis;

impl ProviderApis {
    /// Drive a live SSE stream for the route's protocol, invoking `on_chunk`
    /// for each normalized chunk. `cancel` fires when the caller requests a
    /// stop. Returns `Ok(())` on normal completion or cooperative cancel.
    pub async fn stream(
        route: &ResolvedModelRoute,
        request: ProviderRequest,
        cancel: watch::Receiver<bool>,
        on_chunk: impl Fn(ProviderChunk) + Send,
    ) -> Result<()> {
        match route.protocol {
            ModelProtocol::OpenAiCompletions => {
                openai_completions::stream(route, request, cancel, on_chunk).await
            }
            ModelProtocol::OpenAiResponses => {
                openai_responses::stream(route, request, cancel, on_chunk).await
            }
            ModelProtocol::AnthropicMessages => {
                anthropic_messages::stream(route, request, cancel, on_chunk).await
            }
        }
    }

    /// Issue a non-streaming completion for the route's protocol and return
    /// the assistant text. Streaming and non-streaming share this dispatch,
    /// so a protocol change is visible to both at once.
    pub async fn complete(route: &ResolvedModelRoute, prompt: &str) -> Result<String> {
        match route.protocol {
            ModelProtocol::OpenAiCompletions => openai_completions::complete(route, prompt).await,
            ModelProtocol::OpenAiResponses => openai_responses::complete(route, prompt).await,
            ModelProtocol::AnthropicMessages => anthropic_messages::complete(route, prompt).await,
        }
    }
}

/// Trim a trailing slash from an API root address so protocol endpoints do
/// not double up.
pub(super) fn normalize_base(base_url: &str) -> &str {
    base_url.trim_end_matches('/')
}

#[cfg(test)]
mod dispatch_tests {
    use std::{
        io::{Read, Write},
        net::TcpListener,
        sync::mpsc::{self, Receiver},
        thread,
    };

    use tokio::sync::watch;

    use super::{
        ModelProtocol, ProviderApis, ProviderChunk, ProviderMessage, ProviderRequest,
        ResolvedModelRoute,
    };
    use crate::services::provider_http::ProviderProxy;

    /// One recorded fake-server request.
    #[derive(Debug, Clone)]
    struct RecordedRequest {
        path: String,
        authorization: Option<String>,
        x_api_key: Option<String>,
        anthropic_version: Option<String>,
        body: String,
    }

    /// Minimal HTTP/1.1 fake server: answers every POST with `response`
    /// (SSE or JSON, chosen by the test) and records method/path/headers/body.
    fn spawn_fake_server(response: &'static str) -> (String, Receiver<RecordedRequest>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind fake server");
        let address = listener.local_addr().expect("fake server address");
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut buffer = [0u8; 8192];
                let mut head = Vec::new();
                // Read until the end of the header block.
                loop {
                    let read = stream.read(&mut buffer).unwrap_or(0);
                    if read == 0 {
                        break;
                    }
                    head.extend_from_slice(&buffer[..read]);
                    if let Some(split) = find_header_end(&head) {
                        let content_length = extract_content_length(&head[..split]);
                        if head.len() >= split + 4 + content_length {
                            break;
                        }
                    }
                }
                let request = decode_request(&head);
                let _ = tx.send(request);
                let reply = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    response.len(),
                    response
                );
                let _ = stream.write_all(reply.as_bytes());
                let _ = stream.flush();
            }
        });
        (format!("http://{address}"), rx)
    }

    fn find_header_end(bytes: &[u8]) -> Option<usize> {
        bytes.windows(4).position(|window| window == b"\r\n\r\n")
    }

    fn extract_content_length(head: &[u8]) -> usize {
        let text = String::from_utf8_lossy(head);
        text.lines()
            .find_map(|line| {
                let (name, value) = line.split_once(':')?;
                name.trim()
                    .eq_ignore_ascii_case("content-length")
                    .then(|| value.trim().parse::<usize>().ok())?
            })
            .unwrap_or(0)
    }

    fn decode_request(raw: &[u8]) -> RecordedRequest {
        let split = find_header_end(raw).expect("header end");
        let head = String::from_utf8_lossy(&raw[..split]).to_string();
        let body = String::from_utf8_lossy(&raw[split + 4..]).to_string();
        let header = |name: &str| {
            head.lines().skip(1).find_map(|line| {
                let (key, value) = line.split_once(':')?;
                key.trim()
                    .eq_ignore_ascii_case(name)
                    .then(|| value.trim().to_owned())
            })
        };
        let path = head
            .lines()
            .next()
            .and_then(|request_line| request_line.split_whitespace().nth(1))
            .unwrap_or_default()
            .to_owned();
        RecordedRequest {
            path,
            authorization: header("Authorization"),
            x_api_key: header("x-api-key"),
            anthropic_version: header("anthropic-version"),
            body,
        }
    }

    fn route(base_url: &str, protocol: ModelProtocol) -> ResolvedModelRoute {
        ResolvedModelRoute {
            provider_id: "shared-provider".to_owned(),
            model_id: format!("model-{protocol:?}").to_lowercase(),
            base_url: base_url.to_owned(),
            protocol,
            api_key: "shared-secret".to_owned(),
            // Direct: the fake server lives on loopback, no proxy hop.
            proxy: ProviderProxy::Direct,
        }
    }

    fn user_request() -> ProviderRequest {
        ProviderRequest {
            messages: vec![ProviderMessage {
                role: "user".to_owned(),
                content: "hello".to_owned(),
            }],
            system: None,
            mode: "agent".to_owned(),
        }
    }

    const OPENAI_COMPLETIONS_SSE: &str = concat!(
        r#"data: {"choices":[{"delta":{"content":"Hello"}}]}"#,
        "\n\n",
        r#"data: {"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}"#,
        "\n\n",
        "data: [DONE]\n\n",
    );

    const OPENAI_RESPONSES_SSE: &str = concat!(
        r#"data: {"type":"response.output_text.delta","delta":"Hi"}"#,
        "\n\n",
        r#"data: {"type":"response.completed","response":{"usage":{"input_tokens":2,"output_tokens":1}}}"#,
        "\n\n",
    );

    const ANTHROPIC_SSE: &str = concat!(
        r#"event: message_start"#,
        "\n",
        r#"data: {"type":"message_start","message":{"usage":{"input_tokens":4,"output_tokens":0}}}"#,
        "\n\n",
        r#"event: content_block_delta"#,
        "\n",
        r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hey"}}"#,
        "\n\n",
        r#"event: message_stop"#,
        "\n",
        r#"data: {"type":"message_stop"}"#,
        "\n\n",
    );

    /// Three models on ONE provider (same root address + same credential) hit
    /// three different endpoints with the right headers and bodies through the
    /// single dispatch layer — streaming side.
    #[tokio::test]
    async fn one_provider_streams_three_protocols_through_distinct_endpoints() {
        for (protocol, sse, expected_path, expect_bearer) in [
            (
                ModelProtocol::OpenAiCompletions,
                OPENAI_COMPLETIONS_SSE,
                "/chat/completions",
                true,
            ),
            (
                ModelProtocol::OpenAiResponses,
                OPENAI_RESPONSES_SSE,
                "/responses",
                true,
            ),
            (
                ModelProtocol::AnthropicMessages,
                ANTHROPIC_SSE,
                "/v1/messages",
                false,
            ),
        ] {
            let response: &'static str = Box::leak(sse.to_owned().into_boxed_str());
            let (base, rx) = spawn_fake_server(response);
            // The adapter takes `Fn + Send` (not `FnMut`), so route through a
            // shared mutex — the same pattern the streaming store uses.
            let chunks = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
            let sink = std::sync::Arc::clone(&chunks);
            let (_cancel_tx, cancel_rx) = watch::channel(false);
            ProviderApis::stream(
                &route(&base, protocol),
                user_request(),
                cancel_rx,
                move |chunk| sink.lock().unwrap().push(chunk),
            )
            .await
            .expect("stream completes");

            let chunks = chunks.lock().unwrap().clone();
            let request = rx
                .recv_timeout(std::time::Duration::from_secs(5))
                .expect("request recorded");
            assert_eq!(request.path, expected_path, "endpoint for {protocol:?}");
            assert!(
                request
                    .body
                    .contains(&format!("model-{}", format!("{protocol:?}").to_lowercase())),
                "body carries the model id for {protocol:?}: {}",
                request.body
            );
            if expect_bearer {
                assert_eq!(
                    request.authorization.as_deref(),
                    Some("Bearer shared-secret"),
                    "bearer auth for {protocol:?}"
                );
            } else {
                assert_eq!(request.authorization, None, "no bearer for {protocol:?}");
                assert_eq!(request.x_api_key.as_deref(), Some("shared-secret"));
                assert_eq!(
                    request.anthropic_version.as_deref(),
                    Some("2023-06-01"),
                    "anthropic-version header for {protocol:?}"
                );
            }
            // The provider-specific parser decoded text and usage.
            assert!(chunks.iter().any(|chunk| matches!(
                chunk,
                ProviderChunk::TextDelta(text) if !text.is_empty()
            )));
            assert!(chunks
                .iter()
                .any(|chunk| matches!(chunk, ProviderChunk::Usage { .. })));
        }
    }

    /// The same three models through the same dispatch, non-streaming side:
    /// endpoints agree with the streaming paths and each parser extracts its
    /// own response shape.
    #[tokio::test]
    async fn one_provider_completes_three_protocols_through_the_same_dispatch() {
        for (protocol, payload, expected_path, expected_text) in [
            (
                ModelProtocol::OpenAiCompletions,
                r#"{"choices":[{"message":{"content":"done-completions"}}]}"#,
                "/chat/completions",
                "done-completions",
            ),
            (
                ModelProtocol::OpenAiResponses,
                r#"{"output":[{"content":[{"text":"done-responses"}]}]}"#,
                "/responses",
                "done-responses",
            ),
            (
                ModelProtocol::AnthropicMessages,
                r#"{"content":[{"type":"text","text":"done-anthropic"}]}"#,
                "/v1/messages",
                "done-anthropic",
            ),
        ] {
            let response: &'static str = Box::leak(payload.to_owned().into_boxed_str());
            let (base, rx) = spawn_fake_server(response);
            let text = ProviderApis::complete(&route(&base, protocol), "summarize me")
                .await
                .expect("complete succeeds");
            assert_eq!(text, expected_text);
            let request = rx
                .recv_timeout(std::time::Duration::from_secs(5))
                .expect("request recorded");
            assert_eq!(request.path, expected_path, "endpoint for {protocol:?}");
            assert!(
                request.body.contains("summarize me"),
                "prompt rides the body for {protocol:?}"
            );
        }
    }
}
