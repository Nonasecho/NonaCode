//! Headless Remote Host Daemon (`--nonacode-daemon`) and remote CLI client.
//!
//! Enables a desktop NonaCode workbench to drive `claude` / `codex` CLIs on a
//! remote Linux, macOS, or Windows development host over an SSH port-forward
//! (`ssh -L 4190:127.0.0.1:4190 user@host`) or trusted LAN, streaming NDJSON
//! turn events in real time with constant-time Bearer token authentication.

use std::{env, path::PathBuf, sync::Arc, time::Duration};

use anyhow::{anyhow, Context, Result};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::{mpsc, watch},
};
use url::Url;
use uuid::Uuid;

use super::{
    custom_executable_from_base_url, detect_cli_agents, extract_collab_enabled_from_base_url,
    parse_rate_limit_retry_secs, run_cli_turn, CliAgentDetectionDto, CliHarnessKind,
    CliStreamEvent, CliTurnLaunch, CliTurnOutcome,
};

const DEFAULT_LISTEN_ADDR: &str = "127.0.0.1:4190";
const MAX_HTTP_BODY_BYTES: usize = 2 * 1024 * 1024; // 2 MiB
const HEALTH_PROBE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone)]
pub struct RemoteDaemonConfig {
    pub listen_addr: String,
    pub auth_token: String,
    pub default_workspace: Option<String>,
}

impl RemoteDaemonConfig {
    pub fn from_args<I, S>(args: I) -> Option<Self>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        let collected: Vec<String> = args.into_iter().map(|s| s.as_ref().to_string()).collect();
        if !collected.iter().any(|arg| arg == "--nonacode-daemon") {
            return None;
        }

        let mut listen_addr = DEFAULT_LISTEN_ADDR.to_string();
        let mut auth_token: Option<String> = None;
        let mut default_workspace: Option<String> = None;

        let mut idx = 0;
        while idx < collected.len() {
            match collected[idx].as_str() {
                "--listen" => {
                    if let Some(val) = collected.get(idx + 1) {
                        listen_addr = val.trim().to_string();
                        idx += 1;
                    }
                }
                "--token" => {
                    if let Some(val) = collected.get(idx + 1) {
                        let trimmed = val.trim();
                        if !trimmed.is_empty() {
                            auth_token = Some(trimmed.to_string());
                        }
                        idx += 1;
                    }
                }
                "--token-env" => {
                    if let Some(var_name) = collected.get(idx + 1) {
                        if let Ok(val) = env::var(var_name) {
                            let trimmed = val.trim();
                            if !trimmed.is_empty() {
                                auth_token = Some(trimmed.to_string());
                            }
                        }
                        idx += 1;
                    }
                }
                "--workspace" => {
                    if let Some(val) = collected.get(idx + 1) {
                        let trimmed = val.trim();
                        if !trimmed.is_empty() {
                            default_workspace = Some(trimmed.to_string());
                        }
                        idx += 1;
                    }
                }
                _ => {}
            }
            idx += 1;
        }

        let auth_token = auth_token
            .or_else(|| {
                env::var("NONACODE_DAEMON_TOKEN")
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or_else(|| format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()));

        Some(Self {
            listen_addr,
            auth_token,
            default_workspace,
        })
    }
}

/// Target extracted from a `cli://claude?remote=http://...&rwd=/path` URL.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteDaemonTarget {
    pub endpoint_url: String,
    pub remote_workspace: Option<String>,
}

/// Health snapshot returned by `GET /v1/health`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteDaemonHealthDto {
    pub ok: bool,
    pub service: String,
    pub version: String,
    pub hostname: String,
    pub os: String,
    pub default_workspace: Option<String>,
    pub clis: Vec<CliAgentDetectionDto>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteCliTurnRequest {
    kind: CliHarnessKind,
    model_id: String,
    workspace_path: Option<String>,
    mode: String,
    prompt: String,
    system_append: Option<String>,
    resume_session_id: Option<String>,
    #[serde(default)]
    collab_enabled: bool,
    custom_bin: Option<String>,
    api_key: Option<String>,
}

/// Checks `std::env::args()` for `--nonacode-daemon`. When present, starts the
/// headless remote host daemon and blocks until Ctrl-C, returning `true`.
pub fn maybe_run_from_env() -> bool {
    let Some(config) = RemoteDaemonConfig::from_args(env::args()) else {
        return false;
    };

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("failed to build tokio runtime for nonacode-daemon");

    runtime.block_on(async move {
        let listener = match TcpListener::bind(&config.listen_addr).await {
            Ok(l) => l,
            Err(err) => {
                eprintln!("[nonacode-daemon] failed to bind {}: {err}", config.listen_addr);
                return;
            }
        };
        let bound_addr = listener
            .local_addr()
            .map(|a| a.to_string())
            .unwrap_or_else(|_| config.listen_addr.clone());
        eprintln!("[nonacode-daemon] listening on http://{bound_addr}");
        eprintln!("[nonacode-daemon] auth token: {}", config.auth_token);
        if let Some(ws) = &config.default_workspace {
            eprintln!("[nonacode-daemon] default workspace: {ws}");
        }

        let (shutdown_tx, shutdown_rx) = watch::channel(false);
        tokio::spawn(async move {
            let _ = tokio::signal::ctrl_c().await;
            let _ = shutdown_tx.send(true);
        });

        if let Err(err) = serve_remote_daemon(listener, config, shutdown_rx).await {
            eprintln!("[nonacode-daemon] stopped with error: {err:#}");
        }
    });

    true
}

/// Extract optional `?remote=http://...&rwd=/remote/repo` target from a `cli://` URL.
pub fn extract_remote_target_from_base_url(base_url: &str) -> Option<RemoteDaemonTarget> {
    let parsed = Url::parse(base_url).ok()?;
    if parsed.scheme() != "cli" {
        return None;
    }
    let mut endpoint_url: Option<String> = None;
    let mut remote_workspace: Option<String> = None;
    for (k, v) in parsed.query_pairs() {
        let trimmed = v.trim();
        if trimmed.is_empty() {
            continue;
        }
        match k.as_ref() {
            "remote" => {
                let candidate = trimmed.trim_end_matches('/');
                if candidate.starts_with("http://") || candidate.starts_with("https://") {
                    endpoint_url = Some(candidate.to_string());
                }
            }
            "rwd" => {
                remote_workspace = Some(trimmed.to_string());
            }
            _ => {}
        }
    }
    endpoint_url.map(|endpoint_url| RemoteDaemonTarget {
        endpoint_url,
        remote_workspace,
    })
}

/// Probe a remote `nonacode-daemon` instance via `GET /v1/health`.
pub async fn probe_remote_daemon(
    endpoint_url: &str,
    auth_token: &str,
) -> Result<RemoteDaemonHealthDto> {
    let base = normalize_endpoint_url(endpoint_url)?;
    let url = format!("{base}/v1/health");
    let client = reqwest::Client::builder()
        .timeout(HEALTH_PROBE_TIMEOUT)
        .build()
        .context("build remote daemon HTTP client")?;

    let mut req = client.get(&url);
    if !auth_token.trim().is_empty() {
        req = req.bearer_auth(auth_token.trim());
    }

    let resp = req
        .send()
        .await
        .with_context(|| format!("failed to connect to remote daemon at {base}"))?;

    let status = resp.status();
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err(anyhow!(
            "Remote daemon rejected authentication token (HTTP 401)"
        ));
    }
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(anyhow!(
            "Remote daemon health check failed (HTTP {}): {}",
            status.as_u16(),
            body.trim()
        ));
    }

    resp.json::<RemoteDaemonHealthDto>()
        .await
        .context("invalid health payload from remote daemon")
}

/// Execute a CLI turn on a remote `nonacode-daemon` host, streaming NDJSON
/// events back into `on_event` in real time.
pub async fn run_remote_cli_turn(
    target: &RemoteDaemonTarget,
    launch: &CliTurnLaunch,
    mut cancel_rx: watch::Receiver<bool>,
    mut on_event: impl FnMut(CliStreamEvent) + Send,
) -> Result<CliTurnOutcome> {
    if *cancel_rx.borrow() {
        return Err(anyhow!("cancelled"));
    }

    let base = normalize_endpoint_url(&target.endpoint_url)?;
    let url = format!("{base}/v1/cli/turn");
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .context("build remote daemon streaming client")?;

    let payload = json!({
        "kind": launch.kind,
        "modelId": launch.model_id,
        "workspacePath": target.remote_workspace.as_deref().unwrap_or(&launch.workspace_path),
        "mode": launch.mode,
        "prompt": launch.prompt,
        "systemAppend": launch.system_append,
        "resumeSessionId": launch.resume_session_id,
        "collabEnabled": extract_collab_enabled_from_base_url(&launch.base_url),
        "customBin": custom_executable_from_base_url(&launch.base_url),
    });

    let mut req = client.post(&url).json(&payload);
    if !launch.api_key.trim().is_empty() {
        req = req.bearer_auth(launch.api_key.trim());
    }

    let resp = tokio::select! {
        biased;
        res = cancel_rx.wait_for(|&cancelled| cancelled) => {
            if res.is_ok() {
                return Err(anyhow!("cancelled"));
            }
            return Err(anyhow!("remote stream cancelled"));
        }
        sent = req.send() => sent.with_context(|| format!("connect to remote daemon at {base}"))?,
    };

    let status = resp.status();
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err(anyhow!(
            "Remote daemon rejected authentication token (HTTP 401)"
        ));
    }
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(anyhow!(
            "Remote daemon rejected turn (HTTP {}): {}",
            status.as_u16(),
            body.trim()
        ));
    }

    let mut stream = resp.bytes_stream();
    let mut buffer = Vec::<u8>::new();
    let mut outcome = CliTurnOutcome::default();

    loop {
        tokio::select! {
            biased;
            changed = cancel_rx.changed() => {
                if changed.is_ok() && *cancel_rx.borrow() {
                    return Err(anyhow!("cancelled"));
                }
            }
            next = stream.next() => {
                match next {
                    Some(Ok(chunk)) => {
                        buffer.extend_from_slice(&chunk);
                        while let Some(pos) = buffer.iter().position(|&b| b == b'\n') {
                            let line_bytes: Vec<u8> = buffer.drain(..=pos).collect();
                            let line = String::from_utf8_lossy(&line_bytes);
                            if let Some(done) = process_remote_ndjson_line(line.trim(), &mut on_event)? {
                                outcome = done;
                            }
                        }
                    }
                    Some(Err(err)) => {
                        return Err(anyhow!("remote daemon stream error: {err}"));
                    }
                    None => break,
                }
            }
        }
    }

    if !buffer.is_empty() {
        let tail = String::from_utf8_lossy(&buffer);
        if let Some(done) = process_remote_ndjson_line(tail.trim(), &mut on_event)? {
            outcome = done;
        }
    }

    Ok(outcome)
}

fn process_remote_ndjson_line(
    line: &str,
    on_event: &mut impl FnMut(CliStreamEvent),
) -> Result<Option<CliTurnOutcome>> {
    if line.is_empty() {
        return Ok(None);
    }
    let val: Value = serde_json::from_str(line).context("invalid NDJSON frame from remote daemon")?;
    let event_type = val.get("type").and_then(Value::as_str).unwrap_or("");
    match event_type {
        "session_started" => {
            if let Some(id) = val.get("externalSessionId").and_then(Value::as_str) {
                on_event(CliStreamEvent::SessionStarted {
                    external_session_id: id.to_string(),
                });
            }
        }
        "thinking_delta" => {
            if let Some(delta) = val.get("delta").and_then(Value::as_str) {
                on_event(CliStreamEvent::ThinkingDelta(delta.to_string()));
            }
        }
        "text_delta" => {
            if let Some(delta) = val.get("delta").and_then(Value::as_str) {
                on_event(CliStreamEvent::TextDelta(delta.to_string()));
            }
        }
        "tool_started" => {
            on_event(CliStreamEvent::ToolStarted {
                call_id: val
                    .get("callId")
                    .and_then(Value::as_str)
                    .unwrap_or("tool")
                    .to_string(),
                name: val
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("tool")
                    .to_string(),
                arguments_json: val
                    .get("argumentsJson")
                    .and_then(Value::as_str)
                    .unwrap_or("{}")
                    .to_string(),
            });
        }
        "tool_finished" => {
            on_event(CliStreamEvent::ToolFinished {
                call_id: val
                    .get("callId")
                    .and_then(Value::as_str)
                    .unwrap_or("tool")
                    .to_string(),
                output: val
                    .get("output")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                is_error: val.get("isError").and_then(Value::as_bool).unwrap_or(false),
            });
        }
        "usage" => {
            on_event(CliStreamEvent::Usage {
                input_tokens: val.get("inputTokens").and_then(Value::as_i64).unwrap_or(0),
                output_tokens: val.get("outputTokens").and_then(Value::as_i64).unwrap_or(0),
                total_tokens: val.get("totalTokens").and_then(Value::as_i64).unwrap_or(0),
            });
        }
        "done" => {
            return Ok(Some(CliTurnOutcome {
                external_session_id: val
                    .get("externalSessionId")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                rate_limited: val
                    .get("rateLimited")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                retry_after_secs: val.get("retryAfterSecs").and_then(Value::as_u64),
            }));
        }
        "error" => {
            let msg = val
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("remote CLI turn failed");
            return Err(anyhow!("{msg}"));
        }
        _ => {}
    }
    Ok(None)
}

fn normalize_endpoint_url(raw: &str) -> Result<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let parsed = Url::parse(trimmed).context("invalid remote daemon URL")?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(anyhow!(
            "Remote daemon URL must start with http:// or https://"
        ));
    }
    Ok(trimmed.to_string())
}

// ---------------------------------------------------------------------------
// Headless HTTP/1.1 Server Loop (pure Tokio TCP, zero extra crate deps)
// ---------------------------------------------------------------------------

pub async fn serve_remote_daemon(
    listener: TcpListener,
    config: RemoteDaemonConfig,
    mut shutdown_rx: watch::Receiver<bool>,
) -> Result<()> {
    let shared = Arc::new(config);
    loop {
        tokio::select! {
            biased;
            changed = shutdown_rx.changed() => {
                if changed.is_ok() && *shutdown_rx.borrow() {
                    break;
                }
            }
            accepted = listener.accept() => {
                let (stream, _addr) = accepted.context("accept remote daemon tcp connection")?;
                let cfg = Arc::clone(&shared);
                tokio::spawn(async move {
                    let _ = handle_http_connection(stream, cfg).await;
                });
            }
        }
    }
    Ok(())
}

async fn handle_http_connection(
    stream: TcpStream,
    config: Arc<RemoteDaemonConfig>,
) -> Result<()> {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    let n = reader.read_line(&mut request_line).await?;
    if n == 0 {
        return Ok(());
    }
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return write_json_response(
            reader.get_mut(),
            400,
            "Bad Request",
            &json!({ "error": "malformed request line" }),
        )
        .await;
    }
    let method = parts[0];
    let path = parts[1].split('?').next().unwrap_or(parts[1]);

    let mut content_length: usize = 0;
    let mut auth_header: Option<String> = None;
    loop {
        let mut line = String::new();
        let read = reader.read_line(&mut line).await?;
        if read == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((name, val)) = line.split_once(':') {
            let key = name.trim().to_ascii_lowercase();
            let value = val.trim();
            if key == "content-length" {
                content_length = value.parse::<usize>().unwrap_or(0);
            } else if key == "authorization" {
                auth_header = Some(value.to_string());
            }
        }
    }

    if !verify_bearer_token(auth_header.as_deref(), &config.auth_token) {
        return write_json_response(
            reader.get_mut(),
            401,
            "Unauthorized",
            &json!({ "error": "invalid or missing bearer token" }),
        )
        .await;
    }

    if content_length > MAX_HTTP_BODY_BYTES {
        return write_json_response(
            reader.get_mut(),
            413,
            "Payload Too Large",
            &json!({ "error": "request body exceeds limit" }),
        )
        .await;
    }

    let mut body = vec![0u8; content_length];
    if content_length > 0 {
        reader.read_exact(&mut body).await?;
    }

    let mut socket = reader.into_inner();
    match (method, path) {
        ("GET", "/v1/health") => {
            let clis = detect_cli_agents(None, None).await;
            let health = RemoteDaemonHealthDto {
                ok: true,
                service: "nonacode-daemon".to_string(),
                version: env!("CARGO_PKG_VERSION").to_string(),
                hostname: resolve_hostname(),
                os: format!("{}/{}", env::consts::OS, env::consts::ARCH),
                default_workspace: config.default_workspace.clone(),
                clis,
            };
            write_json_response(&mut socket, 200, "OK", &json!(health)).await
        }
        ("POST", "/v1/cli/turn") => handle_remote_cli_turn(&mut socket, &config, &body).await,
        _ => {
            write_json_response(
                &mut socket,
                404,
                "Not Found",
                &json!({ "error": format!("unknown route: {method} {path}") }),
            )
            .await
        }
    }
}

async fn handle_remote_cli_turn(
    socket: &mut TcpStream,
    config: &RemoteDaemonConfig,
    body: &[u8],
) -> Result<()> {
    let req: RemoteCliTurnRequest = match serde_json::from_slice(body) {
        Ok(parsed) => parsed,
        Err(err) => {
            return write_json_response(
                socket,
                400,
                "Bad Request",
                &json!({ "error": format!("invalid turn payload: {err}") }),
            )
            .await;
        }
    };

    let workspace_path = req
        .workspace_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| config.default_workspace.clone())
        .unwrap_or_else(|| {
            env::current_dir()
                .unwrap_or_else(|_| PathBuf::from("."))
                .to_string_lossy()
                .into_owned()
        });

    let mut local_base_url =
        Url::parse(req.kind.default_base_url()).expect("valid default cli url");
    if let Some(bin) = req.custom_bin.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        local_base_url.query_pairs_mut().append_pair("bin", bin);
    }
    if req.collab_enabled {
        local_base_url.query_pairs_mut().append_pair("collab", "1");
    }

    let launch = CliTurnLaunch {
        kind: req.kind,
        base_url: local_base_url.to_string(),
        model_id: req.model_id,
        api_key: req.api_key.unwrap_or_default(),
        workspace_path,
        mode: req.mode,
        prompt: req.prompt,
        system_append: req.system_append,
        resume_session_id: req.resume_session_id,
        is_delegated_subturn: false,
        image_paths: Vec::new(),
    };

    let headers = "HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
    socket.write_all(headers.as_bytes()).await?;
    socket.flush().await?;

    let (cancel_tx, cancel_rx) = watch::channel(false);
    let (ev_tx, mut ev_rx) = mpsc::unbounded_channel::<Value>();

    let worker = tokio::spawn(async move {
        let tx_clone = ev_tx.clone();
        let res = run_cli_turn(&launch, cancel_rx, move |event| {
            let _ = tx_clone.send(encode_cli_stream_event(event));
        })
        .await;
        match res {
            Ok(outcome) => {
                let _ = ev_tx.send(json!({
                    "type": "done",
                    "externalSessionId": outcome.external_session_id,
                    "rateLimited": outcome.rate_limited,
                    "retryAfterSecs": outcome.retry_after_secs,
                }));
            }
            Err(err) => {
                let err_text = err.to_string();
                let retry_after = parse_rate_limit_retry_secs(&err_text);
                let _ = ev_tx.send(json!({
                    "type": "error",
                    "message": err_text,
                    "retryAfterSecs": retry_after,
                }));
            }
        }
    });

    while let Some(frame) = ev_rx.recv().await {
        let mut line = serde_json::to_string(&frame).unwrap_or_default();
        line.push('\n');
        if write_http_chunk(socket, line.as_bytes()).await.is_err() {
            let _ = cancel_tx.send(true);
            break;
        }
    }

    let _ = write_http_chunk(socket, &[]).await;
    let _ = socket.flush().await;
    let _ = worker.await;
    Ok(())
}

fn encode_cli_stream_event(event: CliStreamEvent) -> Value {
    match event {
        CliStreamEvent::SessionStarted {
            external_session_id,
        } => json!({
            "type": "session_started",
            "externalSessionId": external_session_id,
        }),
        CliStreamEvent::ThinkingDelta(delta) => json!({
            "type": "thinking_delta",
            "delta": delta,
        }),
        CliStreamEvent::TextDelta(delta) => json!({
            "type": "text_delta",
            "delta": delta,
        }),
        CliStreamEvent::ToolStarted {
            call_id,
            name,
            arguments_json,
        } => json!({
            "type": "tool_started",
            "callId": call_id,
            "name": name,
            "argumentsJson": arguments_json,
        }),
        CliStreamEvent::ToolFinished {
            call_id,
            output,
            is_error,
        } => json!({
            "type": "tool_finished",
            "callId": call_id,
            "output": output,
            "isError": is_error,
        }),
        CliStreamEvent::Usage {
            input_tokens,
            output_tokens,
            total_tokens,
        } => json!({
            "type": "usage",
            "inputTokens": input_tokens,
            "outputTokens": output_tokens,
            "totalTokens": total_tokens,
        }),
    }
}

async fn write_http_chunk(socket: &mut TcpStream, data: &[u8]) -> Result<()> {
    let prefix = format!("{:x}\r\n", data.len());
    socket.write_all(prefix.as_bytes()).await?;
    if !data.is_empty() {
        socket.write_all(data).await?;
    }
    socket.write_all(b"\r\n").await?;
    socket.flush().await?;
    Ok(())
}

async fn write_json_response(
    socket: &mut TcpStream,
    status_code: u16,
    reason: &str,
    body: &Value,
) -> Result<()> {
    let payload = serde_json::to_vec(body)?;
    let header = format!(
        "HTTP/1.1 {status_code} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        payload.len()
    );
    socket.write_all(header.as_bytes()).await?;
    socket.write_all(&payload).await?;
    socket.flush().await?;
    Ok(())
}

fn verify_bearer_token(header: Option<&str>, expected: &str) -> bool {
    let Some(raw) = header else {
        return false;
    };
    let Some(token) = raw.strip_prefix("Bearer ").or_else(|| raw.strip_prefix("bearer ")) else {
        return false;
    };
    constant_time_eq(token.trim().as_bytes(), expected.as_bytes())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn resolve_hostname() -> String {
    env::var("HOSTNAME")
        .or_else(|_| env::var("COMPUTERNAME"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "remote-host".to_string())
}
