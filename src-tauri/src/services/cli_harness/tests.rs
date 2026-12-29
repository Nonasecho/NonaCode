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
