//! Self-hosted headless MCP stdio bridge (`--nonacode-collab-mcp`) enabling
//! autonomous multi-CLI collaboration (`Claude Code <-> Codex CLI`).
//!
//! Invoked as a subprocess by Claude Code via `--mcp-config`, using the running
//! NonaCode binary itself (`std::env::current_exe()`) so Windows/macOS/Linux
//! require zero Node.js or Python runtime dependencies.

use std::{env, path::PathBuf, time::Duration};

use anyhow::{Context, Result};
use serde_json::{json, Value};
use tokio::{
    io::{AsyncBufRead, AsyncBufReadExt, AsyncWrite, AsyncWriteExt, BufReader},
    sync::watch,
};

use super::{run_cli_turn, CliHarnessKind, CliStreamEvent, CliTurnLaunch};

const MCP_PROTOCOL_VERSION: &str = "2024-11-05";
const DELEGATION_TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Debug, Clone)]
pub struct CollabMcpConfig {
    pub workspace_path: String,
    pub force_readonly: bool,
    pub codex_bin: Option<String>,
    pub claude_bin: Option<String>,
}

impl CollabMcpConfig {
    pub fn from_args<I, S>(args: I) -> Option<Self>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        let collected: Vec<String> = args.into_iter().map(|s| s.as_ref().to_string()).collect();
        if !collected.iter().any(|arg| arg == "--nonacode-collab-mcp") {
            return None;
        }

        let mut workspace_path = env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .to_string_lossy()
            .into_owned();
        let mut force_readonly = false;
        let mut codex_bin = None;
        let mut claude_bin = None;

        let mut idx = 0;
        while idx < collected.len() {
            match collected[idx].as_str() {
                "--workspace" => {
                    if let Some(val) = collected.get(idx + 1) {
                        workspace_path = val.clone();
                        idx += 1;
                    }
                }
                "--readonly" => {
                    force_readonly = true;
                }
                "--codex-bin" => {
                    if let Some(val) = collected.get(idx + 1) {
                        codex_bin = Some(val.clone());
                        idx += 1;
                    }
                }
                "--claude-bin" => {
                    if let Some(val) = collected.get(idx + 1) {
                        claude_bin = Some(val.clone());
                        idx += 1;
                    }
                }
                _ => {}
            }
            idx += 1;
        }

        Some(Self {
            workspace_path,
            force_readonly,
            codex_bin,
            claude_bin,
        })
    }
}

/// Checks `std::env::args()` for `--nonacode-collab-mcp`. When present, runs
/// the headless JSON-RPC 2.0 MCP server on `stdin`/`stdout` and returns `true`
/// so `main` exits without booting the Tauri GUI or writing tracing logs to stdout.
pub fn maybe_run_from_env() -> bool {
    let Some(config) = CollabMcpConfig::from_args(env::args()) else {
        return false;
    };

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("failed to build tokio runtime for nonacode-collab-mcp");

    runtime.block_on(async move {
        let stdin = BufReader::new(tokio::io::stdin());
        let stdout = tokio::io::stdout();
        let _ = serve_collab_mcp_stdio(config, stdin, stdout).await;
    });
    true
}

/// Build the inline `--mcp-config` JSON string passed to `claude` so it can
/// invoke `mcp__nonacode_collab__delegate_to_codex`.
pub fn build_claude_collab_mcp_config_json(
    exe_path: &std::path::Path,
    workspace_path: &str,
    force_readonly: bool,
    codex_bin: Option<&str>,
) -> String {
    let mut args = vec![
        "--nonacode-collab-mcp".to_string(),
        "--workspace".to_string(),
        workspace_path.to_string(),
    ];
    if force_readonly {
        args.push("--readonly".to_string());
    }
    if let Some(bin) = codex_bin.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("--codex-bin".to_string());
        args.push(bin.to_string());
    }

    json!({
        "mcpServers": {
            "nonacode_collab": {
                "command": exe_path.to_string_lossy(),
                "args": args
            }
        }
    })
    .to_string()
}

/// Serve newline-delimited JSON-RPC 2.0 MCP requests over any async reader/writer
/// pair (used both in production stdio and in deterministic unit tests).
pub async fn serve_collab_mcp_stdio<R, W>(
    config: CollabMcpConfig,
    mut reader: R,
    mut writer: W,
) -> Result<()>
where
    R: AsyncBufRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let mut line = String::new();
    loop {
        line.clear();
        let read = reader
            .read_line(&mut line)
            .await
            .context("read MCP stdio line")?;
        if read == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let parsed: Value = match serde_json::from_str(trimmed) {
            Ok(val) => val,
            Err(err) => {
                let err_resp = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": {
                        "code": -32700,
                        "message": format!("Parse error: {err}")
                    }
                });
                write_json_line(&mut writer, &err_resp).await?;
                continue;
            }
        };

        if let Some(response) = handle_rpc_message(&config, parsed).await {
            write_json_line(&mut writer, &response).await?;
        }
    }
    Ok(())
}

async fn write_json_line<W: AsyncWrite + Unpin>(writer: &mut W, payload: &Value) -> Result<()> {
    let encoded = serde_json::to_string(payload).context("serialize MCP JSON-RPC response")?;
    writer.write_all(encoded.as_bytes()).await?;
    writer.write_all(b"\n").await?;
    writer.flush().await?;
    Ok(())
}

async fn handle_rpc_message(config: &CollabMcpConfig, msg: Value) -> Option<Value> {
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let id = msg.get("id").cloned();

    // Notifications carry no `id` and expect no response frame.
    let id = id?;

    match method {
        "initialize" => {
            let requested_version = msg
                .pointer("/params/protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or(MCP_PROTOCOL_VERSION);
            Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": requested_version,
                    "capabilities": {
                        "tools": {}
                    },
                    "serverInfo": {
                        "name": "nonacode-collab",
                        "version": env!("CARGO_PKG_VERSION")
                    }
                }
            }))
        }
        "ping" => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {}
        })),
        "tools/list" => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "tools": tool_definitions(config.force_readonly)
            }
        })),
        "tools/call" => {
            let tool_name = msg
                .pointer("/params/name")
                .and_then(Value::as_str)
                .unwrap_or("");
            let arguments = msg
                .pointer("/params/arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));

            let result = execute_collab_tool(config, tool_name, &arguments).await;
            Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": result
            }))
        }
        _ => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": {
                "code": -32601,
                "message": format!("Method not found: {method}")
            }
        })),
    }
}

fn tool_definitions(force_readonly: bool) -> Vec<Value> {
    let modes = if force_readonly {
        json!(["analyze", "review"])
    } else {
        json!(["analyze", "review", "implement"])
    };
    vec![
        json!({
            "name": "delegate_to_codex",
            "description": "Delegate a focused code analysis, second-opinion code review, debugging investigation, or implementation sub-task to OpenAI Codex CLI in the current workspace.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "task": {
                        "type": "string",
                        "description": "Clear, self-contained task description including relevant file paths and acceptance criteria."
                    },
                    "mode": {
                        "type": "string",
                        "enum": modes,
                        "description": "Use 'analyze' or 'review' for read-only inspection, or 'implement' to let Codex edit files."
                    }
                },
                "required": ["task"]
            }
        }),
        json!({
            "name": "delegate_to_claude",
            "description": "Delegate an architectural review, root-cause analysis, or implementation sub-task to Claude Code CLI in the current workspace.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "task": {
                        "type": "string",
                        "description": "Clear, self-contained task description including relevant file paths and acceptance criteria."
                    },
                    "mode": {
                        "type": "string",
                        "enum": modes,
                        "description": "Use 'analyze' or 'review' for read-only inspection, or 'implement' to let Claude Code edit files."
                    }
                },
                "required": ["task"]
            }
        }),
    ]
}

async fn execute_collab_tool(
    config: &CollabMcpConfig,
    tool_name: &str,
    arguments: &Value,
) -> Value {
    let target_kind = match tool_name {
        "delegate_to_codex" => CliHarnessKind::Codex,
        "delegate_to_claude" => CliHarnessKind::ClaudeCode,
        other => {
            return json!({
                "content": [{
                    "type": "text",
                    "text": format!("Unknown collaboration tool: {other}")
                }],
                "isError": true
            });
        }
    };

    let Some(task) = arguments
        .get("task")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return json!({
            "content": [{
                "type": "text",
                "text": "Missing required string parameter 'task'"
            }],
            "isError": true
        });
    };

    let requested_mode = arguments
        .get("mode")
        .and_then(Value::as_str)
        .unwrap_or("analyze");
    let effective_mode = if config.force_readonly || requested_mode != "implement" {
        "plan".to_string()
    } else {
        "agent".to_string()
    };

    let custom_bin = match target_kind {
        CliHarnessKind::Codex => config
            .codex_bin
            .clone()
            .or_else(|| env::var("NONACODE_CODEX_BIN").ok()),
        CliHarnessKind::ClaudeCode => config
            .claude_bin
            .clone()
            .or_else(|| env::var("NONACODE_CLAUDE_BIN").ok()),
    };
    let base_url = match custom_bin.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(bin) => {
            let mut url =
                url::Url::parse(target_kind.default_base_url()).expect("valid default cli url");
            url.query_pairs_mut().append_pair("bin", bin);
            url.to_string()
        }
        None => target_kind.default_base_url().to_string(),
    };

    let launch = CliTurnLaunch {
        kind: target_kind,
        base_url,
        model_id: target_kind.id().to_string(),
        api_key: String::new(),
        workspace_path: config.workspace_path.clone(),
        mode: effective_mode,
        prompt: format!(
            "[Delegated Sub-Task via NonaCode Multi-Agent Bridge]\nMode: {requested_mode}\n\n{task}"
        ),
        system_append: None,
        resume_session_id: None,
        is_delegated_subturn: true,
        image_paths: Vec::new(),
    };

    let (_cancel_tx, cancel_rx) = watch::channel(false);
    let mut text_out = String::new();
    let mut tool_summaries: Vec<String> = Vec::new();

    let run_res = tokio::time::timeout(
        DELEGATION_TIMEOUT,
        run_cli_turn(&launch, cancel_rx, |event| match event {
            CliStreamEvent::TextDelta(delta) => text_out.push_str(&delta),
            CliStreamEvent::ToolStarted { name, .. } => {
                if tool_summaries.len() < 20 {
                    tool_summaries.push(name);
                }
            }
            _ => {}
        }),
    )
    .await;

    match run_res {
        Ok(Ok(_outcome)) => {
            let mut report = String::new();
            report.push_str(&format!(
                "### {} Delegation Result ({})\n",
                target_kind.display_name(),
                if config.force_readonly || requested_mode != "implement" {
                    "read-only"
                } else {
                    "implement"
                }
            ));
            if !tool_summaries.is_empty() {
                report.push_str(&format!(
                    "Tools executed: {}\n\n",
                    tool_summaries.join(", ")
                ));
            }
            if text_out.trim().is_empty() {
                report.push_str("(Completed with no text output)");
            } else {
                report.push_str(text_out.trim());
            }
            json!({
                "content": [{
                    "type": "text",
                    "text": report
                }],
                "isError": false
            })
        }
        Ok(Err(err)) => json!({
            "content": [{
                "type": "text",
                "text": format!("{} delegation failed: {err}", target_kind.display_name())
            }],
            "isError": true
        }),
        Err(_) => json!({
            "content": [{
                "type": "text",
                "text": format!("{} delegation timed out after {}s", target_kind.display_name(), DELEGATION_TIMEOUT.as_secs())
            }],
            "isError": true
        }),
    }
}
