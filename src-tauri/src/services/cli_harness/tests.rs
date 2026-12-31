use super::*;

#[test]
fn parses_claude_code_stream_json_turn_with_tools_and_usage() {
    let mut parser = CliJsonStreamParser::new(CliHarnessKind::ClaudeCode);

    let init_events = parser.feed_line(
        r#"{"type":"system","subtype":"init","session_id":"sess-claude-01","tools":["Bash","Edit"]}"#,
    );
    assert_eq!(
        init_events,
        vec![CliStreamEvent::SessionStarted {
            external_session_id: "sess-claude-01".to_string()
        }]
    );

    let assistant_tool = parser.feed_line(
        r#"{"type":"assistant","session_id":"sess-claude-01","message":{"content":[{"type":"thinking","thinking":"Inspecting auth module"},{"type":"tool_use","id":"toolu_01","name":"Edit","input":{"file_path":"src/auth.ts"}}],"usage":{"input_tokens":120,"cache_read_input_tokens":80,"output_tokens":45}}}"#,
    );
    assert_eq!(
        assistant_tool,
        vec![
            CliStreamEvent::ThinkingDelta("Inspecting auth module".to_string()),
            CliStreamEvent::ToolStarted {
                call_id: "toolu_01".to_string(),
                name: "Edit".to_string(),
                arguments_json: r#"{"file_path":"src/auth.ts"}"#.to_string(),
            },
            CliStreamEvent::Usage {
                input_tokens: 200,
                output_tokens: 45,
                total_tokens: 245,
            },
        ]
    );

    let tool_res = parser.feed_line(
        r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_01","content":"Updated src/auth.ts","is_error":false}]}}"#,
    );
    assert_eq!(
        tool_res,
        vec![CliStreamEvent::ToolFinished {
            call_id: "toolu_01".to_string(),
            output: "Updated src/auth.ts".to_string(),
            is_error: false,
        }]
    );

    let final_text = parser.feed_line(
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Refactored PKCE refresh token handler."}]}}"#,
    );
    assert_eq!(
        final_text,
        vec![CliStreamEvent::TextDelta(
            "Refactored PKCE refresh token handler.".to_string()
        )]
    );

    let result_line = parser.feed_line(
        r#"{"type":"result","subtype":"success","is_error":false,"result":"Refactored PKCE refresh token handler.","session_id":"sess-claude-01","usage":{"input_tokens":300,"output_tokens":90}}"#,
    );
    // Does not duplicate result text when assistant content was already emitted.
    assert_eq!(
        result_line,
        vec![CliStreamEvent::Usage {
            input_tokens: 300,
            output_tokens: 90,
            total_tokens: 390,
        }]
    );
}

#[test]
fn parses_codex_exec_json_turn_with_command_and_file_changes() {
    let mut parser = CliJsonStreamParser::new(CliHarnessKind::Codex);

    let started = parser.feed_line(r#"{"type":"thread.started","thread_id":"thr-codex-99"}"#);
    assert_eq!(
        started,
        vec![CliStreamEvent::SessionStarted {
            external_session_id: "thr-codex-99".to_string()
        }]
    );

    let reasoning = parser.feed_line(
        r#"{"type":"item.completed","item":{"id":"item_0","type":"reasoning","text":"Checking failing test suite"}}"#,
    );
    assert_eq!(
        reasoning,
        vec![CliStreamEvent::ThinkingDelta(
            "Checking failing test suite".to_string()
        )]
    );

    let cmd_start = parser.feed_line(
        r#"{"type":"item.started","item":{"id":"item_1","type":"command_execution","command":"pnpm test","status":"in_progress"}}"#,
    );
    assert_eq!(
        cmd_start,
        vec![CliStreamEvent::ToolStarted {
            call_id: "item_1".to_string(),
            name: "Bash".to_string(),
            arguments_json: r#"{"command":"pnpm test"}"#.to_string(),
        }]
    );

    let cmd_done = parser.feed_line(
        r#"{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"pnpm test","aggregated_output":"14 passed","exit_code":0,"status":"completed"}}"#,
    );
    assert_eq!(
        cmd_done,
        vec![CliStreamEvent::ToolFinished {
            call_id: "item_1".to_string(),
            output: "14 passed".to_string(),
            is_error: false,
        }]
    );

    let msg = parser.feed_line(
        r#"{"type":"item.completed","item":{"id":"item_2","type":"agent_message","text":"All 14 unit tests pass."}}"#,
    );
    assert_eq!(
        msg,
        vec![CliStreamEvent::TextDelta(
            "All 14 unit tests pass.".to_string()
        )]
    );

    let usage = parser.feed_line(
        r#"{"type":"turn.completed","usage":{"input_tokens":512,"cached_input_tokens":128,"output_tokens":64}}"#,
    );
    assert_eq!(
        usage,
        vec![CliStreamEvent::Usage {
            input_tokens: 640,
            output_tokens: 64,
            total_tokens: 704,
        }]
    );
}

#[test]
fn extracts_custom_executable_from_cli_base_url() {
    assert_eq!(custom_executable_from_base_url("cli://claude"), None);
    assert_eq!(
        custom_executable_from_base_url("cli://claude?bin=/usr/local/bin/claude"),
        Some("/usr/local/bin/claude".to_string())
    );
    assert_eq!(
        custom_executable_from_base_url("https://api.anthropic.com?bin=/tmp/x"),
        None
    );
}

#[test]
fn parses_collab_flag_and_injects_mcp_config_unless_delegated_subturn() {
    assert!(!extract_collab_enabled_from_base_url("cli://claude"));
    assert!(extract_collab_enabled_from_base_url("cli://claude?collab=1"));
    assert!(extract_collab_enabled_from_base_url(
        "cli://claude?bin=/usr/local/bin/claude&collab=1"
    ));

    let top_launch = CliTurnLaunch {
        kind: CliHarnessKind::ClaudeCode,
        base_url: "cli://claude?collab=1".to_string(),
        model_id: "claude".to_string(),
        api_key: String::new(),
        workspace_path: "/tmp/ws".to_string(),
        mode: "agent".to_string(),
        prompt: "Review parser".to_string(),
        system_append: None,
        resume_session_id: None,
        is_delegated_subturn: false,
        image_paths: Vec::new(),
    };
    let top_args = build_cli_arguments(&top_launch, false);
    assert!(top_args.iter().any(|a| a == "--mcp-config"));
    assert!(top_args
        .iter()
        .any(|a| a == "mcp__nonacode_collab__delegate_to_codex"));

    // Delegated subturn must NOT recursively inject `--mcp-config`.
    let sub_launch = CliTurnLaunch {
        is_delegated_subturn: true,
        ..top_launch
    };
    let sub_args = build_cli_arguments(&sub_launch, false);
    assert!(!sub_args.iter().any(|a| a == "--mcp-config"));
}

#[test]
fn parses_rate_limit_retry_durations_from_cli_errors() {
    assert_eq!(parse_rate_limit_retry_secs("syntax error in main.rs"), None);
    assert_eq!(
        parse_rate_limit_retry_secs("Claude AI usage limit reached. Please try again in 15 minutes."),
        Some(900)
    );
    assert_eq!(
        parse_rate_limit_retry_secs("HTTP 429 Too Many Requests | Retry-After: 45"),
        Some(45)
    );
    assert_eq!(
        parse_rate_limit_retry_secs("OpenAI Codex quota exceeded, wait 2 hours"),
        Some(7200)
    );
    assert_eq!(
        parse_rate_limit_retry_secs("Error: rate limit exceeded"),
        Some(300)
    );
}

#[cfg(unix)]
#[tokio::test]
async fn collab_mcp_stdio_round_trips_delegate_to_codex_against_mock_binary() {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use tempfile::TempDir;
    use tokio::io::BufReader;

    let tmp = TempDir::new().expect("tempdir");
    let fake_codex = tmp.path().join("fake-codex");
    fs::write(
        &fake_codex,
        "#!/bin/sh\n\
         echo '{\"type\":\"thread.started\",\"thread_id\":\"thr-sub-1\"}'\n\
         echo '{\"type\":\"item.started\",\"item\":{\"id\":\"it1\",\"type\":\"command_execution\",\"command\":\"cargo check\"}}'\n\
         echo '{\"type\":\"item.completed\",\"item\":{\"id\":\"it2\",\"type\":\"agent_message\",\"text\":\"Codex verified race condition fix.\"}}'\n",
    )
    .expect("write fake codex");
    let mut perms = fs::metadata(&fake_codex).expect("meta").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&fake_codex, perms).expect("chmod");

    let config = collab_mcp::CollabMcpConfig {
        workspace_path: tmp.path().to_string_lossy().into_owned(),
        force_readonly: false,
        codex_bin: Some(fake_codex.to_string_lossy().into_owned()),
        claude_bin: None,
    };

    let requests = concat!(
        r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05"}}"#,
        "\n",
        r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
        "\n",
        r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#,
        "\n",
        r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"delegate_to_codex","arguments":{"task":"Check race condition","mode":"review"}}}"#,
        "\n"
    );

    let reader = BufReader::new(requests.as_bytes());
    let mut output = Vec::new();
    collab_mcp::serve_collab_mcp_stdio(config, reader, &mut output)
        .await
        .expect("serve mcp stdio");

    let lines: Vec<Value> = String::from_utf8(output)
        .expect("utf8")
        .lines()
        .map(|l| serde_json::from_str(l).expect("valid json-rpc line"))
        .collect();

    assert_eq!(lines.len(), 3, "notification produces no response");
    assert_eq!(lines[0]["id"], 1);
    assert_eq!(lines[0]["result"]["serverInfo"]["name"], "nonacode-collab");

    assert_eq!(lines[1]["id"], 2);
    let tools = lines[1]["result"]["tools"].as_array().expect("tools array");
    assert!(tools.iter().any(|t| t["name"] == "delegate_to_codex"));

    assert_eq!(lines[2]["id"], 3);
    assert_eq!(lines[2]["result"]["isError"], false);
    let text = lines[2]["result"]["content"][0]["text"]
        .as_str()
        .expect("result text");
    assert!(text.contains("Codex verified race condition fix."));
    assert!(text.contains("Bash"));
}

#[cfg(unix)]
#[tokio::test]
async fn remote_daemon_enforces_bearer_auth_serves_health_and_streams_cli_turns() {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use tempfile::TempDir;
    use tokio::net::TcpListener;

    let tmp = TempDir::new().expect("tempdir");
    let fake_claude = tmp.path().join("fake-claude");
    fs::write(
        &fake_claude,
        "#!/bin/sh\n\
         echo '{\"type\":\"system\",\"subtype\":\"init\",\"session_id\":\"sess-remote-42\"}'\n\
         echo '{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"thinking\",\"thinking\":\"Checking remote repo\"},{\"type\":\"text\",\"text\":\"Hello from remote nonacode-daemon!\"}],\"usage\":{\"input_tokens\":10,\"output_tokens\":7}}}'\n",
    )
    .expect("write fake claude");
    let mut perms = fs::metadata(&fake_claude).expect("meta").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&fake_claude, perms).expect("chmod");

    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind loopback");
    let addr = listener.local_addr().expect("local addr");
    let endpoint = format!("http://{addr}");
    let token = "secret-daemon-token-9988";

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let config = remote_daemon::RemoteDaemonConfig {
        listen_addr: addr.to_string(),
        auth_token: token.to_string(),
        default_workspace: Some(tmp.path().to_string_lossy().into_owned()),
    };
    let server = tokio::spawn(async move {
        let _ = remote_daemon::serve_remote_daemon(listener, config, shutdown_rx).await;
    });

    // 1. Wrong bearer token must be rejected with HTTP 401.
    let unauthorized = remote_daemon::probe_remote_daemon(&endpoint, "wrong-token")
        .await
        .expect_err("wrong token must fail");
    assert!(unauthorized.to_string().contains("401"));

    // 2. Valid bearer token returns health metadata.
    let health = remote_daemon::probe_remote_daemon(&endpoint, token)
        .await
        .expect("health probe should succeed");
    assert!(health.ok);
    assert_eq!(health.service, "nonacode-daemon");
    assert_eq!(
        health.default_workspace.as_deref(),
        Some(tmp.path().to_string_lossy().as_ref())
    );

    // 3. `run_cli_turn` transparently routes `?remote=...` URLs through the daemon.
    let mut base_url = url::Url::parse("cli://claude").expect("url");
    base_url.query_pairs_mut()
        .append_pair("remote", &endpoint)
        .append_pair("rwd", &tmp.path().to_string_lossy())
        .append_pair("bin", &fake_claude.to_string_lossy());

    let launch = CliTurnLaunch {
        kind: CliHarnessKind::ClaudeCode,
        base_url: base_url.to_string(),
        model_id: "claude".to_string(),
        api_key: token.to_string(),
        workspace_path: "/unused/local/path".to_string(),
        mode: "plan".to_string(),
        prompt: "Inspect remote workspace".to_string(),
        system_append: None,
        resume_session_id: None,
        is_delegated_subturn: false,
        image_paths: Vec::new(),
    };

    let (_cancel_tx, cancel_rx) = watch::channel(false);
    let mut events = Vec::new();
    let outcome = run_cli_turn(&launch, cancel_rx, |ev| events.push(ev))
        .await
        .expect("remote cli turn should succeed");

    assert_eq!(outcome.external_session_id.as_deref(), Some("sess-remote-42"));
    assert!(events.iter().any(|e| matches!(
        e,
        CliStreamEvent::TextDelta(t) if t.contains("Hello from remote nonacode-daemon!")
    )));
    assert!(events.iter().any(|e| matches!(
        e,
        CliStreamEvent::ThinkingDelta(t) if t.contains("Checking remote repo")
    )));

    let _ = shutdown_tx.send(true);
    let _ = server.await;
}

#[test]
fn unwraps_windows_cmd_shims_for_both_native_exe_and_node_js_entrypoints() {
    use std::fs;
    use tempfile::TempDir;

    let tmp = TempDir::new().expect("tempdir");
    let npm_dir = tmp.path().join("npm");

    // Case 1: claude-code 2.x native `.exe` shim (`%~dp0\node_modules\@anthropic-ai\claude-code\bin\claude.exe`).
    let native_bin_dir = npm_dir
        .join("node_modules")
        .join("@anthropic-ai")
        .join("claude-code")
        .join("bin");
    fs::create_dir_all(&native_bin_dir).expect("mkdir native");
    let claude_exe = native_bin_dir.join("claude.exe");
    fs::write(&claude_exe, b"MZ-fake-native").expect("write claude.exe");

    let claude_cmd = npm_dir.join("claude.cmd");
    fs::write(
        &claude_cmd,
        "@ECHO off\r\n\"%~dp0\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe\" %*\r\n",
    )
    .expect("write claude.cmd");

    let (unwrapped_exe, args) =
        unwrap_windows_cmd_shim(&claude_cmd).expect("unwrap native .exe shim");
    assert_eq!(unwrapped_exe, claude_exe);
    assert!(args.is_empty());

    // Case 2: classic npm JS shim (`"%~dp0\node.exe" "%~dp0\node_modules\@openai\codex\bin\codex.js" %*`).
    let codex_bin_dir = npm_dir
        .join("node_modules")
        .join("@openai")
        .join("codex")
        .join("bin");
    fs::create_dir_all(&codex_bin_dir).expect("mkdir codex");
    let node_exe = npm_dir.join("node.exe");
    fs::write(&node_exe, b"MZ-fake-node").expect("write node.exe");
    let codex_js = codex_bin_dir.join("codex.js");
    fs::write(&codex_js, "console.log('codex');\n").expect("write codex.js");

    let codex_cmd = npm_dir.join("codex.cmd");
    fs::write(
        &codex_cmd,
        "@ECHO off\r\n\"%~dp0\\node.exe\"  \"%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js\" %*\r\n",
    )
    .expect("write codex.cmd");

    let (unwrapped_node, js_args) =
        unwrap_windows_cmd_shim(&codex_cmd).expect("unwrap node js shim");
    assert_eq!(unwrapped_node, node_exe);
    assert_eq!(js_args, vec![codex_js.to_string_lossy().into_owned()]);
}

#[cfg(unix)]
#[tokio::test]
async fn auto_heals_stale_resume_session_id_by_retrying_fresh_session() {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use tempfile::TempDir;

    let tmp = TempDir::new().expect("tempdir");
    let fake_claude = tmp.path().join("fake-claude-resume");
    // Script fails with exit 1 if `--resume` appears in argv, and succeeds otherwise.
    fs::write(
        &fake_claude,
        "#!/bin/sh\n\
         for arg in \"$@\"; do\n\
           if [ \"$arg\" = \"--resume\" ]; then\n\
             echo 'Error: No conversation found with session ID stale-999' >&2\n\
             exit 1\n\
           fi\n\
         done\n\
         echo '{\"type\":\"system\",\"subtype\":\"init\",\"session_id\":\"sess-healed-02\"}'\n\
         echo '{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"Recovered cleanly without stale resume!\"}]}}'\n",
    )
    .expect("write fake claude");
    let mut perms = fs::metadata(&fake_claude).expect("meta").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&fake_claude, perms).expect("chmod");

    let mut base_url = url::Url::parse("cli://claude").expect("url");
    base_url
        .query_pairs_mut()
        .append_pair("bin", &fake_claude.to_string_lossy());

    let launch = CliTurnLaunch {
        kind: CliHarnessKind::ClaudeCode,
        base_url: base_url.to_string(),
        model_id: "claude".to_string(),
        api_key: String::new(),
        workspace_path: tmp.path().to_string_lossy().into_owned(),
        mode: "agent".to_string(),
        prompt: "Continue task".to_string(),
        system_append: None,
        resume_session_id: Some("stale-999".to_string()),
        is_delegated_subturn: false,
        image_paths: Vec::new(),
    };

    let (_cancel_tx, cancel_rx) = watch::channel(false);
    let mut events = Vec::new();
    let outcome = run_cli_turn(&launch, cancel_rx, |ev| events.push(ev))
        .await
        .expect("stale --resume should self-heal automatically");

    assert_eq!(
        outcome.external_session_id.as_deref(),
        Some("sess-healed-02")
    );
    assert!(events.iter().any(|e| matches!(
        e,
        CliStreamEvent::TextDelta(t) if t.contains("Recovered cleanly without stale resume!")
    )));
}

#[test]
fn builds_image_arguments_for_claude_add_dir_and_codex_image_flag() {
    let claude_launch = CliTurnLaunch {
        kind: CliHarnessKind::ClaudeCode,
        base_url: "cli://claude".to_string(),
        model_id: "claude".to_string(),
        api_key: String::new(),
        workspace_path: "/repo/app".to_string(),
        mode: "agent".to_string(),
        prompt: "Fix button alignment".to_string(),
        system_append: None,
        resume_session_id: None,
        is_delegated_subturn: false,
        image_paths: vec![
            "/repo/app/assets/in-workspace.png".to_string(),
            "/data/attachments/clipboard/clipboard-a1b2c3d4.png".to_string(),
        ],
    };
    let claude_args = build_cli_arguments(&claude_launch, false);
    // In-workspace images need no `--add-dir`; external clipboard staging dir gets `--add-dir`.
    let add_dir_positions: Vec<usize> = claude_args
        .iter()
        .enumerate()
        .filter_map(|(i, a)| (a == "--add-dir").then_some(i))
        .collect();
    assert_eq!(add_dir_positions.len(), 1);
    assert_eq!(
        claude_args[add_dir_positions[0] + 1],
        "/data/attachments/clipboard"
    );

    let codex_launch = CliTurnLaunch {
        kind: CliHarnessKind::Codex,
        base_url: "cli://codex".to_string(),
        model_id: "codex".to_string(),
        api_key: String::new(),
        workspace_path: "/repo/app".to_string(),
        mode: "agent".to_string(),
        prompt: "Fix button alignment".to_string(),
        system_append: None,
        resume_session_id: None,
        is_delegated_subturn: false,
        image_paths: vec!["/data/attachments/clipboard/clipboard-a1b2c3d4.png".to_string()],
    };
    let codex_args = build_cli_arguments(&codex_launch, false);
    let img_idx = codex_args
        .iter()
        .position(|a| a == "-i")
        .expect("Codex must pass -i for attached images");
    assert_eq!(
        codex_args[img_idx + 1],
        "/data/attachments/clipboard/clipboard-a1b2c3d4.png"
    );
}

#[test]
fn reset_cli_sessions_clears_resume_id_and_advances_handoff_watermark() {
    let conn = Connection::open_in_memory().expect("in-memory sqlite");
    conn.execute_batch(
        "CREATE TABLE cli_conversation_session (
             conversation_id TEXT NOT NULL,
             cli_kind TEXT NOT NULL,
             external_session_id TEXT NOT NULL,
             last_sequence INTEGER NOT NULL DEFAULT 0,
             working_directory TEXT NOT NULL DEFAULT '',
             updated_at TEXT NOT NULL,
             PRIMARY KEY (conversation_id, cli_kind)
         );",
    )
    .expect("create table");

    save_cli_session(
        &conn,
        "conv-reset-1",
        CliHarnessKind::ClaudeCode,
        "claude-sess-old",
        4,
        "/repo/app",
    )
    .expect("save claude session");

    reset_cli_sessions(&conn, "conv-reset-1", 12).expect("reset cli sessions");

    let claude_after = load_cli_session(&conn, "conv-reset-1", CliHarnessKind::ClaudeCode)
        .expect("load claude")
        .expect("sentinel row exists");
    assert_eq!(claude_after.external_session_id, "");
    assert_eq!(claude_after.last_sequence, 12);

    let codex_after = load_cli_session(&conn, "conv-reset-1", CliHarnessKind::Codex)
        .expect("load codex")
        .expect("sentinel row exists");
    assert_eq!(codex_after.external_session_id, "");
    assert_eq!(codex_after.last_sequence, 12);
}



