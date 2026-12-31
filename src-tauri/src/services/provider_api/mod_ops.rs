//! Helpers split out of `mod.rs` (#11).
//!
//! Child of `mod`; pub(crate) keeps the parent glob re-export legal.

use super::*;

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
    /// Composer mode (`agent`/`plan`/`ask`), forwarded into system-prompt
    /// guidance and tool filtering.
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
    /// Optional per-model output token cap configured in Provider & Model Settings.
    pub max_tokens: Option<i64>,
    /// The model's configured sampling defaults (`None` = field never sent,
    /// adapter default applies). Both ride the route so every adapter can map
    /// them onto its protocol's top-level keys (§14.10).
    pub temperature: Option<f64>,
    pub top_p: Option<f64>,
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
        let stored_key = Keystore::load_credential(db, &provider.id)?;
        let api_key = if model.protocol.is_cli() {
            stored_key.unwrap_or_default()
        } else {
            stored_key.ok_or_else(|| {
                anyhow!(
                    "provider credential is not configured (provider {}, model {})",
                    provider.id,
                    model.id
                )
            })?
        };
        let proxy = ProviderProxy::resolve(db);
        Ok(Self {
            provider_id: provider.id.clone(),
            model_id: model.id.clone(),
            base_url: provider.base_url.clone(),
            protocol: model.protocol,
            api_key,
            proxy,
            max_tokens: model.max_tokens,
            temperature: model.temperature,
            top_p: model.top_p,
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
            ModelProtocol::ClaudeCodeCli | ModelProtocol::CodexCli => {
                cli_adapter_stream(route, request, cancel, on_chunk).await
            }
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
            ModelProtocol::ClaudeCodeCli | ModelProtocol::CodexCli => {
                cli_adapter_complete(route, prompt, timeout).await
            }
        }
    }
}

async fn cli_adapter_stream(
    route: &ResolvedModelRoute,
    request: ProviderRequest,
    cancel: watch::Receiver<bool>,
    on_chunk: &(dyn Fn(ProviderChunk) + Send + Sync),
) -> Result<(), StreamFailure> {
    use crate::services::cli_harness::{run_cli_turn, CliHarnessKind, CliStreamEvent, CliTurnLaunch};

    let kind = CliHarnessKind::from_protocol(route.protocol)
        .ok_or_else(|| anyhow!("unsupported CLI protocol"))?;
    let prompt = request
        .messages
        .last()
        .map(|m| m.content.clone())
        .unwrap_or_default();
    let cwd = std::env::current_dir()
        .unwrap_or_else(|_| std::path::PathBuf::from("."))
        .to_string_lossy()
        .into_owned();
    let launch = CliTurnLaunch {
        kind,
        base_url: route.base_url.clone(),
        model_id: route.model_id.clone(),
        api_key: route.api_key.clone(),
        workspace_path: cwd,
        mode: request.mode,
        prompt,
        system_append: request.system,
        resume_session_id: None,
        is_delegated_subturn: true,
        image_paths: Vec::new(),
    };
    run_cli_turn(&launch, cancel, |event| match event {
        CliStreamEvent::ThinkingDelta(delta) => on_chunk(ProviderChunk::ThinkingDelta(delta)),
        CliStreamEvent::TextDelta(delta) => on_chunk(ProviderChunk::TextDelta(delta)),
        CliStreamEvent::Usage {
            input_tokens,
            output_tokens,
            total_tokens,
        } => on_chunk(ProviderChunk::Usage {
            input_tokens,
            output_tokens,
            total_tokens,
        }),
        CliStreamEvent::SessionStarted { .. }
        | CliStreamEvent::ToolStarted { .. }
        | CliStreamEvent::ToolFinished { .. } => {}
    })
    .await
    .map_err(StreamFailure::from)?;
    on_chunk(ProviderChunk::Done);
    Ok(())
}

async fn cli_adapter_complete(
    route: &ResolvedModelRoute,
    prompt: &str,
    timeout: Option<Duration>,
) -> Result<CompletionOutcome> {
    use crate::services::cli_harness::{run_cli_turn, CliHarnessKind, CliStreamEvent, CliTurnLaunch};

    let kind = CliHarnessKind::from_protocol(route.protocol)
        .ok_or_else(|| anyhow!("unsupported CLI protocol"))?;
    let cwd = std::env::current_dir()
        .unwrap_or_else(|_| std::path::PathBuf::from("."))
        .to_string_lossy()
        .into_owned();
    let launch = CliTurnLaunch {
        kind,
        base_url: route.base_url.clone(),
        model_id: route.model_id.clone(),
        api_key: route.api_key.clone(),
        workspace_path: cwd,
        mode: "ask".to_string(),
        prompt: prompt.to_string(),
        system_append: None,
        resume_session_id: None,
        is_delegated_subturn: true,
        image_paths: Vec::new(),
    };
    let (_tx, rx) = watch::channel(false);
    let mut text = String::new();
    let mut usage: Option<CompletionUsage> = None;
    let fut = run_cli_turn(&launch, rx, |event| match event {
        CliStreamEvent::TextDelta(delta) => text.push_str(&delta),
        CliStreamEvent::Usage {
            input_tokens,
            output_tokens,
            total_tokens,
        } => {
            usage = Some(CompletionUsage {
                input_tokens,
                output_tokens,
                total_tokens,
            });
        }
        _ => {}
    });
    match timeout {
        Some(limit) => {
            tokio::time::timeout(limit, fut)
                .await
                .map_err(|_| anyhow!("CLI completion timed out"))??;
        }
        None => {
            fut.await?;
        }
    }
    Ok(CompletionOutcome {
        text,
        stop_reason: Some("stop".to_string()),
        usage,
    })
}

/// Trim a trailing slash from an API root address so protocol endpoints do
/// not double up.
pub(crate) fn normalize_base(base_url: &str) -> &str {
    base_url.trim_end_matches('/')
}

/// Whether a transport failure (send-phase) happened before any stream bytes,
/// i.e. is safe to retry. reqwest's code-owned kind flags: a timeout or a
/// connect failure (DNS / refused / proxy CONNECT) means no response arrived
/// at all, so no chunk could have been emitted and a re-run cannot duplicate
/// events.
pub(crate) fn transport_is_retryable(error: &reqwest::Error) -> bool {
    error.is_timeout() || error.is_connect()
}

/// Whether a non-2xx HTTP status means "the provider is temporarily unable to
/// serve this request" as opposed to "this request is wrong". Only the
/// transient set is retried automatically (item 4.2); every other status is a
/// caller-side configuration problem that a retry would only hammer.
pub(crate) fn http_status_is_retryable(status: reqwest::StatusCode) -> bool {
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
pub(crate) async fn next_chunk<S>(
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
