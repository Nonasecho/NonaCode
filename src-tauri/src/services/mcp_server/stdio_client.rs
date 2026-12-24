//! Minimal, zero-extra-dependency MCP JSON-RPC 2.0 stdio client.
//!
//! Launches a configured stdio MCP server using argv-only `tokio::process::Command`
//! (never a shell string), performs the standard MCP handshake
//! (`initialize` -> `notifications/initialized`), invokes `tools/call`, and
//! tears the child process down cleanly (`kill_on_drop(true)`).

use std::{path::Path, process::Stdio, time::Duration};

use serde_json::{json, Value};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::watch,
};

const DEFAULT_MCP_TIMEOUT_MS: u64 = 30_000;
const MIN_MCP_TIMEOUT_MS: u64 = 1_000;
const MAX_MCP_TIMEOUT_MS: u64 = 120_000;
const MAX_JSONRPC_LINE_BYTES: usize = 512 * 1024;
const MAX_SKIPPED_NOTIFICATIONS: usize = 64;

/// Immutable runtime specification for one configured stdio MCP server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpStdioServerSpec {
    pub server_id: String,
    pub command: String,
    pub arguments: Vec<String>,
    pub working_directory: Option<String>,
}

/// Invoke `tools/call` on a stdio MCP server over newline-delimited JSON-RPC 2.0.
pub async fn call_stdio_tool(
    spec: &McpStdioServerSpec,
    fallback_cwd: &Path,
    tool_name: &str,
    arguments: Value,
    timeout_ms: Option<u64>,
    mut cancel_rx: watch::Receiver<bool>,
) -> Result<Value, String> {
    let command = spec.command.trim();
    if command.is_empty() || command.contains('\0') {
        return Err("MCP server command is invalid".to_string());
    }
    if tool_name.trim().is_empty() {
        return Err("MCP tool name must not be empty".to_string());
    }
    if *cancel_rx.borrow() {
        return Err("MCP tool call cancelled".to_string());
    }

    let timeout = Duration::from_millis(
        timeout_ms
            .map(|v| v.clamp(MIN_MCP_TIMEOUT_MS, MAX_MCP_TIMEOUT_MS))
            .unwrap_or(DEFAULT_MCP_TIMEOUT_MS),
    );

    let cwd = spec
        .working_directory
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(Path::new)
        .unwrap_or(fallback_cwd);

    // Argv-only process spawn — never goes through a shell interpreter.
    let mut cmd = Command::new(command);
    cmd.args(&spec.arguments)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);

    let mut child = cmd
        .spawn()
        .map_err(|err| format!("failed to launch MCP server '{}': {err}", spec.server_id))?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "MCP server stdin pipe unavailable".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "MCP server stdout pipe unavailable".to_string())?;
    let mut reader = BufReader::new(stdout);

    let call_future = async {
        // 1. JSON-RPC initialize request (id = 1).
        let init_req = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {
                    "name": "NonaCode",
                    "version": "0.1.0"
                }
            }
        });
        write_jsonrpc_line(&mut stdin, &init_req).await?;
        let init_resp = read_jsonrpc_response(&mut reader, 1).await?;
        if let Some(error) = init_resp.get("error") {
            return Err(format!("MCP initialize failed: {error}"));
        }

        // 2. Client initialized notification (no id, no response expected).
        let initialized_notif = json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        });
        write_jsonrpc_line(&mut stdin, &initialized_notif).await?;

        // 3. tools/call request (id = 2).
        let args_obj = match arguments {
            Value::Object(map) => Value::Object(map),
            _ => json!({}),
        };
        let call_req = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": tool_name,
                "arguments": args_obj,
            }
        });
        write_jsonrpc_line(&mut stdin, &call_req).await?;
        let call_resp = read_jsonrpc_response(&mut reader, 2).await?;
        if let Some(error) = call_resp.get("error") {
            let msg = error
                .get("message")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| error.to_string());
            return Err(format!("MCP tool error: {msg}"));
        }
        let result = call_resp.get("result").cloned().unwrap_or(Value::Null);
        if result
            .get("isError")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            return Err(format!("MCP tool reported an error: {result}"));
        }
        Ok(result)
    };

    let sleep = tokio::time::sleep(timeout);
    tokio::pin!(sleep);

    let outcome = tokio::select! {
        res = call_future => res,
        _ = &mut sleep => Err(format!("MCP tool call timed out after {}ms", timeout.as_millis())),
        _ = wait_cancelled(&mut cancel_rx) => Err("MCP tool call cancelled".to_string()),
    };

    drop(stdin);
    let _ = child.kill().await;
    let _ = child.wait().await;
    outcome
}

async fn write_jsonrpc_line(
    stdin: &mut tokio::process::ChildStdin,
    payload: &Value,
) -> Result<(), String> {
    let mut line = serde_json::to_string(payload)
        .map_err(|err| format!("failed to serialize JSON-RPC request: {err}"))?;
    line.push('\n');
    stdin
        .write_all(line.as_bytes())
        .await
        .map_err(|err| format!("failed to write to MCP server stdin: {err}"))?;
    stdin
        .flush()
        .await
        .map_err(|err| format!("failed to flush MCP server stdin: {err}"))
}

async fn read_jsonrpc_response(
    reader: &mut BufReader<tokio::process::ChildStdout>,
    expected_id: u64,
) -> Result<Value, String> {
    let mut skipped = 0usize;
    let mut line = String::new();
    loop {
        line.clear();
        let read = reader
            .read_line(&mut line)
            .await
            .map_err(|err| format!("failed to read from MCP server stdout: {err}"))?;
        if read == 0 {
            return Err("MCP server closed stdout before responding".to_string());
        }
        if line.len() > MAX_JSONRPC_LINE_BYTES {
            return Err("MCP server response line exceeded size limit".to_string());
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(trimmed) else {
            skipped += 1;
            if skipped > MAX_SKIPPED_NOTIFICATIONS {
                return Err("MCP server emitted too many non-JSON lines".to_string());
            }
            continue;
        };
        if value.get("id").and_then(Value::as_u64) == Some(expected_id) {
            return Ok(value);
        }
        skipped += 1;
        if skipped > MAX_SKIPPED_NOTIFICATIONS {
            return Err("MCP server sent too many messages without matching response id".to_string());
        }
    }
}

async fn wait_cancelled(cancel_rx: &mut watch::Receiver<bool>) {
    loop {
        if *cancel_rx.borrow_and_update() {
            return;
        }
        if cancel_rx.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[tokio::test]
    async fn stdio_client_completes_mcp_handshake_and_tool_call() {
        let dir = TempDir::new().unwrap();
        let script = dir.path().join("fake-mcp.mjs");
        std::fs::write(
            &script,
            r#"
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0' } }
    }) + '\n');
  } else if (msg.method === 'tools/call') {
    if (msg.params.name === 'echo') {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: { content: [{ type: 'text', text: 'echo:' + (msg.params.arguments?.msg ?? '') }] }
      }) + '\n');
    } else {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: 'unknown tool' }
      }) + '\n');
    }
  }
});
"#,
        )
        .unwrap();

        let spec = McpStdioServerSpec {
            server_id: "fake-stdio".to_string(),
            command: "node".to_string(),
            arguments: vec![script.to_string_lossy().into_owned()],
            working_directory: None,
        };
        let (_tx, rx) = watch::channel(false);
        let result = call_stdio_tool(
            &spec,
            dir.path(),
            "echo",
            json!({ "msg": "hello-mcp" }),
            Some(5_000),
            rx.clone(),
        )
        .await
        .expect("echo tool succeeds");
        assert_eq!(result["content"][0]["text"], "echo:hello-mcp");

        let err = call_stdio_tool(&spec, dir.path(), "missing", json!({}), Some(5_000), rx)
            .await
            .expect_err("unknown tool returns JSON-RPC error");
        assert!(err.contains("unknown tool"), "got: {err}");
    }
}
