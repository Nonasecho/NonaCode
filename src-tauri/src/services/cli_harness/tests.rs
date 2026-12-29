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

