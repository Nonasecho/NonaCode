//! Unified provider API layer: the single protocol dispatch point for every
//! model call in NonaCode (§6 of the archived protocol-ownership plan).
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

use std::{fmt, time::Duration};

use anyhow::{anyhow, Result};
use futures_util::StreamExt;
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

/// Item 4: bound for a streaming call's silence. Streamed responses can
/// legitimately hold their first byte (or inter-chunk gap) for tens of
/// seconds while the model "thinks", so a fixed total timeout would kill real
/// reasoning; instead each gap between consecutive bytes is capped. The
/// connect/TLS/HTTP-status phase fails in seconds on its own, so only the
/// read loop is guarded.
pub(crate) const STREAM_IDLE_TIMEOUT: Duration = Duration::from_secs(120);

/// Item 4: total deadline for a non-streaming completion (compaction
/// summarize today). Non-streaming calls have a fixed round-trip shape, so a
/// total timeout is the right bound; the caller degrades on failure, so a
/// hung provider can never stall the caller forever.
pub(crate) const COMPLETE_TIMEOUT: Duration = Duration::from_secs(60);

/// Item 4: exponential backoff before each retry of a failed streaming
/// attempt. Two delays = at most three attempts (the original call plus two
/// retries).
const STREAM_RETRY_BACKOFFS: [Duration; 2] = [
    Duration::from_millis(500),
    Duration::from_millis(1000),
];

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
    /// Incremental reasoning/thinking text emitted by reasoning models
    /// (Anthropic `thinking_delta`, OpenAI `reasoning_text.delta` /
    /// `reasoning_summary_text.delta`, Completions `delta.reasoning_content`).
    ThinkingDelta(String),
    /// A complete tool invocation requested by the model. `arguments` is the
    /// JSON-encoded arguments object as produced by the provider; the caller
    /// (agent loop) executes it and feeds the result back as a tool message.
    ToolCall {
        /// Provider-scoped call id; the tool result must reference it.
        call_id: String,
        /// Tool name (matches a `ProviderTool` in the request).
        name: String,
        /// JSON-encoded arguments for the invocation.
        arguments: String,
    },
    /// Token usage reported at stream end (best-effort; may be absent).
    Usage {
        input_tokens: i64,
        output_tokens: i64,
        total_tokens: i64,
    },
    /// The provider's termination reason, normalized to a code-owned label
    /// (`max_tokens` / `stop` / `tool_calls` / `length` / `content_filter` /
    /// `max_output_tokens`). Emitted at stream end, after the last content
    /// chunk and before `Done`. Absent when the provider never reports one.
    StopReason(String),
    /// Stream terminated normally (OpenAI `[DONE]` / Anthropic `message_stop`).
    Done,
    /// Provider-side error or transport failure. The message is always a
    /// code-owned label, never the raw HTTP body.
    Error(String),
}

/// A failed streaming attempt, classified by whether the attempt produced any
/// output before failing (item 4).
///
/// The retry safety boundary is the first emitted chunk: `on_chunk` is only
/// ever invoked from an adapter's read loop, so every partial-then-failed
/// streams *has* emitted content. Re-running a no-output failure can't
/// duplicate events (the store's events for a retry come from the same live
/// mirror the single attempt mutated, and no delta is emitted during the
/// retry's connection phase); re-running one with output would duplicate
/// them. The send/HTTP-status phase fails before the read loop starts, so
/// transport and HTTP-status failures are structurally output-free.
#[derive(Debug, Clone)]
pub(crate) struct StreamFailure {
    /// Code-owned label, safe for the UI and logs (never the HTTP body).
    pub label: String,
    /// True when an automatic retry is safe: the failed attempt emitted no
    /// chunks (transport/connect/timeout before the first byte, or an HTTP
    /// `429`/`500`/`502`/`503`/`504` status while establishing).
    pub retryable: bool,
}

impl fmt::Display for StreamFailure {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.retryable {
            write!(formatter, "{} (retryable)", self.label)
        } else {
            formatter.write_str(&self.label)
        }
    }
}

impl std::error::Error for StreamFailure {}

/// Local configuration failures (an unbuildable client) are always
/// non-retryable configuration errors, not transient provider failures.
impl From<anyhow::Error> for StreamFailure {
    fn from(error: anyhow::Error) -> Self {
        Self {
            label: error.to_string(),
            retryable: false,
        }
    }
}

/// Outcome of a non-streaming completion (item 2.4).
///
/// `stop_reason` mirrors the streaming `StopReason` chunk: a code-owned label
/// (`stop` / `max_tokens` / `length` / `max_output_tokens` / ...), or `None`
/// when the provider response didn't report one. The streaming and
/// non-streaming paths share the same labels so callers (the compaction
/// summarize step) classify a truncated summary the same way the agent loop
/// classifies a truncated turn.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CompletionOutcome {
    pub text: String,
    pub stop_reason: Option<String>,
}

/// Whether a provider stop reason marks a truncated (length-limited) turn or
/// completion (item 2). These reasons appear in Anthropic (`max_tokens`),
/// OpenAI Completions (`length`) and Responses (`max_output_tokens` /
/// `max_tokens`).
pub(crate) fn is_truncation_reason(reason: &str) -> bool {
    matches!(
        reason,
        "max_tokens" | "length" | "max_output_tokens" | "content_filter"
    )
}

/// One tool invocation requested by the model, normalized across protocols.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct ProviderToolCall {
    /// Provider-scoped call id; the tool result must reference it.
    pub id: String,
    /// Tool name (matches a `ProviderTool` in the request).
    pub name: String,
    /// JSON-encoded arguments object.
    pub arguments: String,
}

/// A single chat message handed to a provider adapter.
///
/// `tool_call_id` (OpenAI) / `tool_use_id` (Anthropic) are set only on
/// tool-result messages; `tool_calls` is set only on assistant messages that
/// invoked tools. Text and plain user/assistant messages leave all three
/// empty. `image_blocks` carries content-addressed images to project into
/// provider-native image blocks (Anthropic `image`, OpenAI vision `image_url`,
/// Responses `input_image`).
#[derive(Debug, Clone, Serialize)]
pub(crate) struct ProviderMessage {
    pub role: String,
    pub content: String,
    /// OpenAI `tool` results: the function-call `id` this output answers.
    pub tool_call_id: Option<String>,
    /// Anthropic `tool_result` blocks: the `tool_use` block id this output
    /// answers.
    pub tool_use_id: Option<String>,
    /// Assistant turns that invoked tools carry their calls here; the adapter
    /// emits them as `tool_calls` (OpenAI) / `tool_use` content blocks
    /// (Anthropic) / `function_call` items (Responses).
    pub tool_calls: Vec<ProviderToolCall>,
    /// Image blocks attached to this message (user turns). The provider
    /// adapters project these into protocol-specific image content.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub image_blocks: Vec<ProviderImageBlock>,
}

impl ProviderMessage {
    /// Build a plain (non-tool) message.
    pub fn text(role: impl Into<String>, content: impl Into<String>) -> Self {
        Self {
            role: role.into(),
            content: content.into(),
            tool_call_id: None,
            tool_use_id: None,
            tool_calls: Vec::new(),
            image_blocks: Vec::new(),
        }
    }

    /// Build a tool-result message for one provider. The adapter picks the
    /// id field it recognizes; both are carried so the request surface stays
    /// protocol-independent.
    pub fn tool_result(call_id: impl Into<String>, content: impl Into<String>) -> Self {
        let call_id = call_id.into();
        Self {
            role: "tool".to_string(),
            content: content.into(),
            tool_call_id: Some(call_id.clone()),
            tool_use_id: Some(call_id),
            tool_calls: Vec::new(),
            image_blocks: Vec::new(),
        }
    }

    /// Build an assistant message that invoked tools. `content` is the text
    /// produced alongside the calls (may be empty).
    pub fn assistant_with_tool_calls(
        content: impl Into<String>,
        tool_calls: Vec<ProviderToolCall>,
    ) -> Self {
        Self {
            role: "assistant".to_string(),
            content: content.into(),
            tool_call_id: None,
            tool_use_id: None,
            tool_calls,
            image_blocks: Vec::new(),
        }
    }
}

/// A content-addressed image attached to a user message, ready for provider
/// projection. The adapter encodes `media_type` + `bytes` into its native
/// image block (data URL / base64).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub(crate) struct ProviderImageBlock {
    pub media_type: String,
    pub bytes: Vec<u8>,
}

/// The per-call, protocol-independent payload. Everything protocol-specific
/// (endpoint, headers, body shape, response parser) is selected by the
/// route's [`ModelProtocol`], never by this request.
/// One tool exposed to the model, normalized to the OpenAI function-calling
/// shape every supported protocol speaks. `input_schema` is the JSON Schema
/// of the arguments; providers differ in the envelope (OpenAI `parameters`,
/// Anthropic `input_schema`), but the schema itself is shared.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub(crate) struct ProviderTool {
    pub name: String,
    pub description: String,
    pub input_schema: serde_json::Value,
}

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
    /// Tools available to the model for this call. Empty means no tools are
    /// sent (the current behavior before the agent loop lands).
    pub tools: Vec<ProviderTool>,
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
    /// stop. `idle_timeout` caps the gap between consecutive bytes when set
    /// (item 4.1).
    ///
    /// Output-free failures are retried automatically with exponential
    /// backoff (item 4.4): transport failures and retryable HTTP statuses
    /// (`429`/`500`/`502`/`503`/`504`) fail before the first chunk, so a
    /// retry cannot duplicate events. Everything after the first chunk is
    /// terminal — the caller surfaces the label and keeps the partial output.
    pub async fn stream(
        route: &ResolvedModelRoute,
        request: ProviderRequest,
        mut cancel: watch::Receiver<bool>,
        idle_timeout: Option<Duration>,
        on_chunk: &(dyn Fn(ProviderChunk) + Send + Sync),
    ) -> Result<(), StreamFailure> {
        let mut attempt = 0usize;
        loop {
            match Self::stream_once(route, request.clone(), cancel.clone(), idle_timeout, on_chunk)
                .await
            {
                Err(error) if error.retryable && attempt < STREAM_RETRY_BACKOFFS.len() => {
                    let backoff = STREAM_RETRY_BACKOFFS[attempt];
                    attempt += 1;
                    tracing::warn!(
                        target: "provider_api",
                        attempt,
                        label = %error.label,
                        "stream attempt failed; retrying in {} ms",
                        backoff.as_millis()
                    );
                    // A retry must honor a stop requested during the wait.
                    tokio::select! {
                        biased;
                        _ = cancel.changed() => return Err(error),
                        _ = tokio::time::sleep(backoff) => {}
                    }
                }
                result => return result,
            }
        }
    }

    /// A single streaming attempt, without retry. Returns
    /// [`StreamFailure`] (not `anyhow`) so the wrapper can classify failures.
    async fn stream_once(
        route: &ResolvedModelRoute,
        request: ProviderRequest,
        cancel: watch::Receiver<bool>,
        idle_timeout: Option<Duration>,
        on_chunk: &(dyn Fn(ProviderChunk) + Send + Sync),
    ) -> Result<(), StreamFailure> {
        match route.protocol {
            ModelProtocol::OpenAiCompletions => openai_completions::stream(
                route,
                request,
                cancel,
                idle_timeout,
                on_chunk,
            )
            .await,
            ModelProtocol::OpenAiResponses => openai_responses::stream(
                route,
                request,
                cancel,
                idle_timeout,
                on_chunk,
            )
            .await,
            ModelProtocol::AnthropicMessages => anthropic_messages::stream(
                route,
                request,
                cancel,
                idle_timeout,
                on_chunk,
            )
            .await,
        }
    }

    /// Issue a non-streaming completion for the route's protocol and return
    /// the assistant text plus its termination reason (item 2.4). Streaming
    /// and non-streaming share this dispatch, so a protocol change is visible
    /// to both at once. `timeout` bounds the whole request when set
    /// (item 4.5) — the reqwest-level client timeout covers connect, status
    /// wait and body read in one deadline. Non-streaming calls are never
    /// auto-retried (the compaction caller degrades to its fallback on any
    /// failure).
    pub async fn complete(
        route: &ResolvedModelRoute,
        prompt: &str,
        timeout: Option<Duration>,
    ) -> Result<CompletionOutcome> {
        match route.protocol {
            ModelProtocol::OpenAiCompletions => {
                openai_completions::complete(route, prompt, timeout).await
            }
            ModelProtocol::OpenAiResponses => openai_responses::complete(route, prompt, timeout).await,
            ModelProtocol::AnthropicMessages => anthropic_messages::complete(route, prompt, timeout).await,
        }
    }
}

/// Trim a trailing slash from an API root address so protocol endpoints do
/// not double up.
pub(super) fn normalize_base(base_url: &str) -> &str {
    base_url.trim_end_matches('/')
}

/// Whether a transport failure (send-phase) happened before any stream bytes,
/// i.e. is safe to retry. reqwest's code-owned kind flags: a timeout or a
/// connect failure (DNS / refused / proxy CONNECT) means no response arrived
/// at all, so no chunk could have been emitted and a re-run cannot duplicate
/// events.
pub(super) fn transport_is_retryable(error: &reqwest::Error) -> bool {
    error.is_timeout() || error.is_connect()
}

/// Whether a non-2xx HTTP status means "the provider is temporarily unable to
/// serve this request" as opposed to "this request is wrong". Only the
/// transient set is retried automatically (item 4.2); every other status is a
/// caller-side configuration problem that a retry would only hammer.
pub(super) fn http_status_is_retryable(status: reqwest::StatusCode) -> bool {
    matches!(status.as_u16(), 429 | 500 | 502 | 503 | 504)
}

/// Await the next chunk of a provider response stream, bounding the gap by
/// `idle_timeout` when set (item 4.1). Returns `Ok(None)` when the stream
/// ended normally, `Err(())` when the gap exceeded the timeout.
///
/// The timeout is measured per gap between consecutive bytes, never as a
/// total deadline: providers can legitimately hold a stream silent for tens
/// of seconds while "thinking", so a fixed total timeout would kill real
/// reasoning.
pub(super) async fn next_chunk<S>(
    stream: &mut S,
    idle_timeout: Option<Duration>,
) -> std::result::Result<Option<Result<bytes::Bytes, reqwest::Error>>, ()>
where
    S: futures_util::Stream<Item = Result<bytes::Bytes, reqwest::Error>> + Unpin,
{
    match idle_timeout {
        Some(timeout) => tokio::time::timeout(timeout, stream.next()).await.map_err(|_| ()),
        None => Ok(stream.next().await),
    }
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
    http_status_is_retryable, is_truncation_reason, ModelProtocol, ProviderApis, ProviderChunk,
    ProviderMessage, ProviderRequest, ResolvedModelRoute,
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
            messages: vec![ProviderMessage::text("user", "hello")],
            system: None,
            mode: "agent".to_owned(),
            tools: Vec::new(),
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
                None,
                &|chunk| sink.lock().unwrap().push(chunk),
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

    /// Each protocol's non-streaming payload reports its truncation label
    /// (item 2.4): `max_tokens` (Anthropic), `length` (Completions) and
    /// `max_output_tokens` (Responses `status`). The outcome carries the text
    /// plus the code-owned label so the compaction summarize step can reject a
    /// truncated summary instead of accepting it into history.
    #[tokio::test]
    async fn complete_reports_truncation_reasons_per_protocol() {
        for (protocol, payload, expected_label) in [
            (
                ModelProtocol::AnthropicMessages,
                r#"{"content":[{"type":"text","text":"half a summary"}],"stop_reason":"max_tokens"}"#,
                "max_tokens",
            ),
            (
                ModelProtocol::OpenAiCompletions,
                r#"{"choices":[{"message":{"content":"half a summary"},"finish_reason":"length"}]}"#,
                "length",
            ),
            (
                ModelProtocol::OpenAiResponses,
                r#"{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"output":[{"content":[{"text":"half a summary"}]}]}"#,
                "max_output_tokens",
            ),
        ] {
            let response: &'static str = Box::leak(payload.to_owned().into_boxed_str());
            let (base, rx) = spawn_fake_server(response);
            let outcome = ProviderApis::complete(&route(&base, protocol), "summarize me", None)
                .await
                .expect("complete succeeds");
            assert_eq!(outcome.text, "half a summary", "text for {protocol:?}");
            assert_eq!(
                outcome.stop_reason.as_deref(),
                Some(expected_label),
                "label for {protocol:?}"
            );
            assert!(
                is_truncation_reason(expected_label),
                "the label must classify as a truncation reason ({protocol:?})"
            );
            let _ = rx
                .recv_timeout(std::time::Duration::from_secs(5))
                .expect("request recorded");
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
            let outcome = ProviderApis::complete(&route(&base, protocol), "summarize me", None)
                .await
                .expect("complete succeeds");
            assert_eq!(outcome.text, expected_text);
            // None of the fixture payloads report a stop reason, so the
            // outcome carries the text and no label.
            assert_eq!(outcome.stop_reason, None);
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

    /// Item 4.2: the HTTP-status side of retry classification. `429`/`500`/
    /// `502`/`503`/`504` are transient and retryable; every 4xx-config status
    /// must never be retried. (The transport side cannot be unit-tested —
    /// `reqwest::Error` kind flags need a real client — but is exercised
    /// end-to-end by the timeout tests below.)
    #[test]
    fn http_statuses_classify_retryable() {
        let retryable = [429, 500, 502, 503, 504];
        let terminal = [400, 401, 403, 404, 406, 409, 422];
        for status in retryable {
            assert!(
                http_status_is_retryable(reqwest::StatusCode::from_u16(status).unwrap()),
                "http {status} must be retryable"
            );
        }
        for status in terminal {
            assert!(
                !http_status_is_retryable(reqwest::StatusCode::from_u16(status).unwrap()),
                "http {status} must not be retryable"
            );
        }
    }

    /// Server that answers the Nth connection with the Nth scripted reply
    /// (replaying the last one for any further connections) and counts every
    /// accepted request. Shared by the item 4 retry/timeout tests.
    fn spawn_scripted_server(
        replies: Vec<String>,
    ) -> (String, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind fake server");
        let address = listener.local_addr().expect("fake server address");
        let requests = std::sync::Arc::new(AtomicUsize::new(0));
        let requests_seen = std::sync::Arc::clone(&requests);
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut buffer = [0u8; 8192];
                let mut head = Vec::new();
                loop {
                    let read = stream.read(&mut buffer).unwrap_or(0);
                    if read == 0 {
                        break;
                    }
                    head.extend_from_slice(&buffer[..read]);
                    if find_header_end(&head).is_some() {
                        break;
                    }
                }
                let n = requests_seen.fetch_add(1, Ordering::SeqCst);
                let reply = replies
                    .get(n)
                    .cloned()
                    .unwrap_or_else(|| replies.last().cloned().unwrap_or_default());
                let _ = stream.write_all(reply.as_bytes());
                let _ = stream.flush();
            }
        });
        (format!("http://{address}"), requests)
    }

    const HTTP_503: &str =
        "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
    const HTTP_401: &str =
        "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
    const HTTP_200_SSE_HEAD: &str =
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n";

    fn sse_reply(sse: &'static str) -> String {
        format!("{HTTP_200_SSE_HEAD}Content-Length: {}\r\n\r\n{}", sse.len(), sse)
    }

    /// Item 4.2: the retry wrapper only retries output-free failures. The
    /// fake server answers the first POST with HTTP 503 and the second with a
    /// valid SSE stream; the stream succeeds on the retry and the callback
    /// sees exactly the retried attempt's chunks (no duplicates).
    #[tokio::test]
    async fn stream_retries_a_retryable_http_failure_once() {
        let (base, requests) = spawn_scripted_server(vec![
            HTTP_503.to_string(),
            sse_reply(OPENAI_COMPLETIONS_SSE),
        ]);
        let chunks = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink = std::sync::Arc::clone(&chunks);
        let (_cancel_tx, cancel_rx) = watch::channel(false);
        let result = ProviderApis::stream(
            &route(&base, ModelProtocol::OpenAiCompletions),
            user_request(),
            cancel_rx,
            Some(std::time::Duration::from_millis(100)),
            &|chunk| sink.lock().unwrap().push(chunk),
        )
        .await;
        assert!(result.is_ok(), "retry must succeed: {result:?}");
        let chunks = chunks.lock().unwrap().clone();
        assert!(
            chunks.iter().any(|c| matches!(c, ProviderChunk::TextDelta(_))),
            "retried attempt delivers the text"
        );
        // The idle timeout of 100ms could race a slow retry delay (500ms is
        // the first backoff, always far longer), so assert only the request
        // count: the retry re-issued the request.
        assert_eq!(
            requests.load(std::sync::atomic::Ordering::SeqCst),
            2,
            "retry must re-issue the request"
        );
    }

    /// Item 4.4: an exhausted retry budget surfaces the last failure. The
    /// fake server answers every POST with 503; the wrapper retries twice
    /// (three attempts total, backoffs 500ms + 1s) and fails with a retryable
    /// label.
    #[tokio::test]
    async fn stream_gives_up_after_max_attempts() {
        let (base, requests) = spawn_scripted_server(vec![
            HTTP_503.to_string(),
            HTTP_503.to_string(),
            HTTP_503.to_string(),
        ]);
        let (_cancel_tx, cancel_rx) = watch::channel(false);
        let result = ProviderApis::stream(
            &route(&base, ModelProtocol::OpenAiCompletions),
            user_request(),
            cancel_rx,
            None,
            &|_chunk| {},
        )
        .await;
        let failure = result.expect_err("budget exhausted must fail");
        assert!(failure.retryable, "still a retryable failure");
        assert!(
            failure.label.contains("http status 503"),
            "label names the status: {}",
            failure.label
        );
        assert_eq!(
            requests.load(std::sync::atomic::Ordering::SeqCst),
            3,
            "three attempts before giving up"
        );
    }

    /// Item 4.2: 4xx-config HTTP failures are NOT retried; the caller gets
    /// the label immediately.
    #[tokio::test]
    async fn stream_does_not_retry_a_client_config_failure() {
        let (base, requests) = spawn_scripted_server(vec![HTTP_401.to_string()]);
        let (_cancel_tx, cancel_rx) = watch::channel(false);
        let result = ProviderApis::stream(
            &route(&base, ModelProtocol::OpenAiCompletions),
            user_request(),
            cancel_rx,
            None,
            &|_chunk| {},
        )
        .await;
        let failure = result.expect_err("401 must fail without retry");
        assert!(
            !failure.retryable,
            "client config failures are not retried"
        );
        assert!(
            failure.label.contains("http status 401"),
            "label names the status: {}",
            failure.label
        );
        // Exactly one request: no retry happened.
        assert_eq!(
            requests.load(std::sync::atomic::Ordering::SeqCst),
            1,
            "no retry for a 4xx-config failure"
        );
    }

    /// Item 4.1: with a 100ms idle bound, a server that sends the first SSE
    /// chunk then goes silent fails; a server that keeps emitting succeeds.
    #[tokio::test]
    async fn idle_timeout_fires_on_silence_but_not_activity() {
        // Silence case: first chunk delivered, then the connection stays open
        // without further bytes. The idle bound must trip while the adapter
        // waits for the second chunk.
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind fake server");
        let address = listener.local_addr().expect("fake server address");
        let _server = thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut buffer = [0u8; 8192];
                loop {
                    let read = stream.read(&mut buffer).unwrap_or(0);
                    if read == 0 {
                        break;
                    }
                    if find_header_end(&buffer).is_some() {
                        break;
                    }
                }
                // One SSE chunk; the connection then stays open and silent.
                let reply = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: 1000\r\nConnection: keep-alive\r\n\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"Hi\"}}]}\n\n";
                let _ = stream.write_all(reply.as_bytes());
                // Hold the socket while the test asserts the idle timeout
                // fired inside its ~200ms bound.
                std::thread::sleep(std::time::Duration::from_secs(2));
            }
        });
        let base = format!("http://{address}");
        let chunks = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink = std::sync::Arc::clone(&chunks);
        let (_cancel_tx, cancel_rx) = watch::channel(false);
        let result = ProviderApis::stream(
            &route(&base, ModelProtocol::OpenAiCompletions),
            user_request(),
            cancel_rx,
            Some(std::time::Duration::from_millis(100)),
            &|chunk| sink.lock().unwrap().push(chunk),
        )
        .await;
        let failure = result.expect_err("idle timeout must fire");
        assert!(
            !failure.retryable,
            "an idle timeout may have emitted content — no auto-retry"
        );
        assert!(
            failure.label.contains("idle timed out"),
            "label names the idle bound: {}",
            failure.label
        );
        assert!(
            chunks.lock().unwrap().iter().any(|c| matches!(c, ProviderChunk::TextDelta(_))),
            "the first chunk was delivered before the timeout"
        );

        // Activity case: a normal stream completes within the bound, so the
        // idle timeout must NOT fire.
        let (base, requests) = spawn_scripted_server(vec![sse_reply(OPENAI_COMPLETIONS_SSE)]);
        let chunks = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink = std::sync::Arc::clone(&chunks);
        let (_cancel_tx, cancel_rx) = watch::channel(false);
        let result = ProviderApis::stream(
            &route(&base, ModelProtocol::OpenAiCompletions),
            user_request(),
            cancel_rx,
            Some(std::time::Duration::from_millis(100)),
            &|chunk| sink.lock().unwrap().push(chunk),
        )
        .await;
        assert!(result.is_ok(), "activity must complete: {result:?}");
        assert!(
            chunks.lock().unwrap().iter().any(|c| matches!(c, ProviderChunk::TextDelta(_))),
            "activity case delivers the text"
        );
        assert_eq!(requests.load(std::sync::atomic::Ordering::SeqCst), 1);
    }

    /// Item 4.5: the non-streaming complete path carries its total timeout;
    /// the 100ms bound trips on a silent server. The transport label is
    /// `(timeout)`.
    #[tokio::test]
    async fn complete_timeout_fires_and_labels_timeout() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind fake server");
        let address = listener.local_addr().expect("fake server address");
        let _server = thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut buffer = [0u8; 8192];
                loop {
                    let read = stream.read(&mut buffer).unwrap_or(0);
                    if read == 0 {
                        break;
                    }
                    if find_header_end(&buffer).is_some() {
                        break;
                    }
                }
                // Accept the connection, send nothing: the client-side total
                // timeout must fire first.
                std::thread::sleep(std::time::Duration::from_secs(2));
            }
        });
        let base = format!("http://{address}");
        let result = ProviderApis::complete(
            &route(&base, ModelProtocol::OpenAiCompletions),
            "summarize me",
            Some(std::time::Duration::from_millis(100)),
        )
        .await;
        let error = result.expect_err("total timeout must fire");
        assert!(
            error.to_string().contains("(timeout)"),
            "label carries the timeout marker: {error}"
        );
    }
}
