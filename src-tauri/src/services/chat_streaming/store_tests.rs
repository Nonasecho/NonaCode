//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use super::*;
    use crate::model_protocol_catalog::ModelProtocol;
    use crate::services::provider_api::ProviderTool;
    use crate::services::conversation::store::ConversationCatalogStore;
    use crate::services::lifecycle::{LifecycleSupervisor, SupervisorConfig};
    use crate::services::transcript::store::ChatTranscriptStore;
    use tempfile::TempDir;

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        inner: ChatStreamingInner,
        conversation_store: ConversationCatalogStore,
        transcript_store: ChatTranscriptStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            // Route resolution loads the decrypted credential up front (it
            // fails closed before any network I/O), so the fixture providers
            // carry test credentials.
            crate::services::keystore::Keystore::store_credential(
                &db,
                "anthropic",
                "streaming-fixture-key",
            )?;
            crate::services::keystore::Keystore::store_credential(
                &db,
                "openai",
                "streaming-fixture-key",
            )?;
            let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
            let transcript_store = ChatTranscriptStore::new(db.chat_history_path());
            let supervisor = LifecycleSupervisor::new(SupervisorConfig::default());
            let inner = ChatStreamingInner::new(
                supervisor,
                crate::services::tool_catalog::ToolCatalogStore::empty(),
            );
            Ok(Self {
                _root: root,
                db,
                inner,
                conversation_store,
                transcript_store,
            })
        }

        fn workspace(&self) -> String {
            self._root
                .path()
                .join("workspace")
                .to_string_lossy()
                .into_owned()
        }

        fn create_conversation(&self) -> Result<String> {
            let workspace = self.workspace();
            let conversation = self.db.with_chat_history_mut(|conn| {
                self.conversation_store.create(conn, &workspace, None)
            })?;
            Ok(conversation.id)
        }
    }

    /// Builds a run-map entry for tests; the completion channel is inert.
    fn test_run_entry(assistant_message_id: &str) -> ActiveRunEntry {
        let (_, completion) = tokio::sync::watch::channel(None);
        let (events, _) = tokio::sync::broadcast::channel(16);
        ActiveRunEntry {
            workspace_path: "/workspace".to_owned(),
            conversation_id: "conversation".to_owned(),
            assistant_message_id: assistant_message_id.to_owned(),
            operation_id: None,
            completion,
            events,
        }
    }

    #[test]
    fn upsert_and_update_assistant_message_round_trips_through_transcript_store() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();

        // Seed a user trigger message via the chat composer path.
        let composer = crate::services::chat_composer::ChatComposerStore::new();
        let send_request = crate::services::chat_composer::SendMessageRequest {
            workspace_path: workspace.clone(),
            conversation_id: conversation_id.clone(),
            content: "hello".to_string(),
            context: crate::services::chat_composer::ChatComposerContextDto {
                working_directory: workspace.clone(),
                model_id: "claude-sonnet".to_string(),
                mode_id: "agent".to_string(),
                task_constraint: None,
                attachments: Vec::new(),
            },
        };
        let sent = composer.send_message(&fixture.db, &workspace, &send_request)?;
        let trigger_id = sent.message.id.clone();

        // Insert an assistant message directly. The snapshot's started_at is
        // backdated 3s so the derived elapsed time is assertable at finalize.
        let assistant_message_id = Uuid::new_v4().to_string();
        let now = (Utc::now() - chrono::Duration::seconds(3)).to_rfc3339();
        let message = PersistedChatMessage {
            id: assistant_message_id.clone(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: trigger_id.clone(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Pending,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(&conn, &conversation_id, &message)?;

        // Update content + status to streaming.
        update_assistant(
            &conn,
            &conversation_id,
            &assistant_message_id,
            PersistedAssistantStatus::Streaming,
            Some("Hello world"),
            None,
            None,
        );

        // Finalize to completed with usage.
        update_assistant(
            &conn,
            &conversation_id,
            &assistant_message_id,
            PersistedAssistantStatus::Completed,
            Some("Hello world"),
            Some((10, 20, 30)),
            None,
        );

        // Read back through the transcript store (independent reader).
        let page = fixture.db.with_chat_history(|c| {
            fixture
                .transcript_store
                .list_messages(c, &workspace, &conversation_id, None, None)
        })?;
        let assistant = page
            .items
            .iter()
            .find(|m| m.id == assistant_message_id)
            .expect("assistant message present");
        assert_eq!(assistant.role, PersistedChatRole::Assistant);
        assert_eq!(assistant.content, "Hello world");
        let snapshot = assistant.assistant.as_ref().expect("snapshot");
        assert_eq!(snapshot.status, PersistedAssistantStatus::Completed);
        assert_eq!(snapshot.trigger_message_id, trigger_id);
        let usage = snapshot.usage.as_ref().expect("usage");
        assert_eq!(usage.total_tokens, 30);
        assert!(snapshot.ended_at.is_some());
        // The elapsed time is derived from the attempt timestamps (the
        // placeholder was written 2.5s before the terminal write).
        assert!(
            usage.elapsed_ms >= 2_400,
            "elapsed was {}",
            usage.elapsed_ms
        );
        Ok(())
    }

    #[tokio::test]
    async fn execute_tool_performs_real_workspace_inspect_read_and_write() -> Result<()> {
        let root = TempDir::new()?;
        let ws = root.path().to_string_lossy().into_owned();
        std::fs::create_dir_all(root.path().join("src"))?;
        std::fs::create_dir_all(root.path().join("node_modules/pkg"))?;
        std::fs::write(root.path().join("src/main.rs"), "fn main() { println!(\"你好\"); }\n")?;
        std::fs::write(root.path().join("node_modules/pkg/index.js"), "ignored")?;
        std::fs::write(root.path().join("bin.dat"), [0u8, 1, 2, 3])?;

        let (_tx, rx) = tokio::sync::watch::channel(false);

        // 1. workspace.inspect walks real files and skips node_modules.
        let inspect = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c1".to_string(),
                name: "workspace.inspect".to_string(),
                arguments: "{}".to_string(),
            },
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&inspect)?;
        assert_eq!(parsed["isGitRepository"], false);
        assert_eq!(parsed["fileCount"], 2);
        assert_eq!(parsed["extensions"]["rs"], 1);
        let entries = parsed["entries"].as_array().unwrap();
        assert!(entries.iter().any(|e| e["path"] == "src/main.rs"));
        assert!(!entries.iter().any(|e| e["path"].as_str().unwrap_or("").contains("node_modules")));

        // 2. filesystem.read reads real UTF-8 content and supports bounded truncation.
        let read = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c2".to_string(),
                name: "filesystem.read".to_string(),
                arguments: r#"{"path":"src/main.rs"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&read)?;
        assert_eq!(parsed["path"], "src/main.rs");
        assert_eq!(parsed["truncated"], false);
        assert!(parsed["content"].as_str().unwrap().contains("你好"));

        let read_trunc = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c2b".to_string(),
                name: "filesystem.read".to_string(),
                arguments: r#"{"path":"src/main.rs","maxBytes":23}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&read_trunc)?;
        assert_eq!(parsed["truncated"], true);
        assert!(parsed["content"].as_str().is_some());

        // 3. Binary file is rejected cleanly.
        let bin = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c2c".to_string(),
                name: "filesystem.read".to_string(),
                arguments: r#"{"path":"bin.dat"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&bin)?;
        assert!(parsed["error"].as_str().unwrap().contains("binary"));

        // 4. filesystem.write creates nested directories and overwrites atomically.
        let write_new = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c3".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"nested/dir/hello.txt","content":"first version"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&write_new)?;
        assert_eq!(parsed["created"], true);
        assert_eq!(parsed["status"], "written");
        assert_eq!(
            std::fs::read_to_string(root.path().join("nested/dir/hello.txt"))?,
            "first version"
        );

        let write_update = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c3b".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"nested/dir/hello.txt","content":"second version"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&write_update)?;
        assert_eq!(parsed["created"], false);
        assert_eq!(
            std::fs::read_to_string(root.path().join("nested/dir/hello.txt"))?,
            "second version"
        );

        // 5. Security: traversal, malformed JSON, unimplemented tools return errors.
        let traversal = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c4".to_string(),
                name: "filesystem.read".to_string(),
                arguments: r#"{"path":"../outside.txt"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        assert!(traversal.contains("parent traversal"));

        let bad_json = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c5".to_string(),
                name: "filesystem.read".to_string(),
                arguments: "not json".to_string(),
            },
            rx.clone(),
        )
        .await;
        assert!(bad_json.contains("invalid tool arguments"));

        let net_loopback = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c6".to_string(),
                name: "network.request".to_string(),
                arguments: r#"{"url":"http://127.0.0.1:8080/secret"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        assert!(net_loopback.contains("SSRF"), "got: {net_loopback}");

        let net_metadata = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c6b".to_string(),
                name: "network.request".to_string(),
                arguments: r#"{"url":"http://169.254.169.254/latest/meta-data/"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        assert!(net_metadata.contains("SSRF"), "got: {net_metadata}");

        let net_scheme = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c6c".to_string(),
                name: "network.request".to_string(),
                arguments: r#"{"url":"file:///etc/passwd"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        assert!(net_scheme.contains("unsupported URL scheme"), "got: {net_scheme}");

        let net_post = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c6d".to_string(),
                name: "network.request".to_string(),
                arguments: r#"{"url":"https://example.com","method":"POST"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        assert!(net_post.contains("GET/HEAD"), "got: {net_post}");

        let mcp_missing = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c6e".to_string(),
                name: "mcp.call".to_string(),
                arguments: r#"{"serverId":"missing-server","tool":"ping"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        assert!(mcp_missing.contains("not found"), "got: {mcp_missing}");

        let unknown = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "c7".to_string(),
                name: "does.not.exist".to_string(),
                arguments: "{}".to_string(),
            },
            rx,
        )
        .await;
        assert!(unknown.contains("not implemented"));
        Ok(())
    }

    #[test]
    fn ssrf_ip_classifier_blocks_private_local_metadata_and_allows_public() {
        use std::net::IpAddr;
        for blocked in [
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "::",
            "fc00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
        ] {
            let ip: IpAddr = blocked.parse().unwrap();
            assert!(is_disallowed_ip(ip), "{blocked} must be blocked");
        }
        for allowed in ["93.184.216.34", "1.1.1.1", "2606:2800:220:1:248:1893:25c8:1946"] {
            let ip: IpAddr = allowed.parse().unwrap();
            assert!(!is_disallowed_ip(ip), "{allowed} should be allowed");
        }
    }

    #[tokio::test]
    async fn execute_tool_with_context_invokes_live_stdio_mcp_server() -> Result<()> {
        let root = TempDir::new()?;
        let script = root.path().join("mcp-echo.mjs");
        std::fs::write(
            &script,
            r#"
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: {} } }) + '\n');
  } else if (msg.method === 'tools/call') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: { content: [{ type: 'text', text: 'tool=' + msg.params.name + ';arg=' + (msg.params.arguments?.x ?? '') }] }
    }) + '\n');
  }
});
"#,
        )?;
        let ws = root.path().to_string_lossy().into_owned();
        let mut mcp_ctx = McpExecutionContext::default();
        mcp_ctx.stdio_servers.insert(
            "demo-mcp".to_string(),
            crate::services::mcp_server::stdio_client::McpStdioServerSpec {
                server_id: "demo-mcp".to_string(),
                command: "node".to_string(),
                arguments: vec![script.to_string_lossy().into_owned()],
                working_directory: None,
            },
        );
        mcp_ctx
            .tool_routes
            .insert("demo.greet".to_string(), "demo-mcp".to_string());
        let (_tx, rx) = tokio::sync::watch::channel(false);

        // 1. Explicit mcp.call
        let out = execute_tool_with_context(
            &ws,
            &ProviderToolCall {
                id: "m1".to_string(),
                name: "mcp.call".to_string(),
                arguments: r#"{"serverId":"demo-mcp","tool":"demo.greet","arguments":{"x":"42"}}"#
                    .to_string(),
            },
            &mcp_ctx,
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&out)?;
        assert_eq!(parsed["serverId"], "demo-mcp");
        assert_eq!(parsed["result"]["content"][0]["text"], "tool=demo.greet;arg=42");

        // 2. Direct MCP-routed tool invocation by discovered tool name
        let direct = execute_tool_with_context(
            &ws,
            &ProviderToolCall {
                id: "m2".to_string(),
                name: "demo.greet".to_string(),
                arguments: r#"{"x":"99"}"#.to_string(),
            },
            &mcp_ctx,
            rx,
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&direct)?;
        assert_eq!(parsed["result"]["content"][0]["text"], "tool=demo.greet;arg=99");
        Ok(())
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn execute_tool_rejects_symlink_escape() -> Result<()> {
        let outside = TempDir::new()?;
        let secret = outside.path().join("secret.txt");
        std::fs::write(&secret, "top-secret")?;

        let root = TempDir::new()?;
        let link = root.path().join("escape.txt");
        std::os::unix::fs::symlink(&secret, &link)?;

        let ws = root.path().to_string_lossy().into_owned();
        let (_tx, rx) = tokio::sync::watch::channel(false);

        let read_out = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "s1".to_string(),
                name: "filesystem.read".to_string(),
                arguments: r#"{"path":"escape.txt"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        assert!(read_out.contains("symlink"), "got: {read_out}");

        let write_out = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "s2".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"escape.txt","content":"pwned"}"#.to_string(),
            },
            rx,
        )
        .await;
        assert!(write_out.contains("error"), "got: {write_out}");
        assert_eq!(std::fs::read_to_string(&secret)?, "top-secret");
        Ok(())
    }

    #[tokio::test]
    async fn execute_tool_runs_terminal_exec_and_honors_cancellation() -> Result<()> {
        let root = TempDir::new()?;
        let ws = root.path().to_string_lossy().into_owned();
        let (tx, rx) = tokio::sync::watch::channel(false);

        let ok_out = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "t1".to_string(),
                name: "terminal.exec".to_string(),
                arguments: r#"{"command":"echo hello-nonacode"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&ok_out)?;
        assert_eq!(parsed["exitCode"], 0);
        assert!(parsed["stdout"].as_str().unwrap().contains("hello-nonacode"));
        assert_eq!(parsed["cancelled"], false);
        assert_eq!(parsed["timedOut"], false);

        // Cancel a long-running command via watch channel.
        let slow_cmd = if cfg!(windows) {
            "ping -n 10 127.0.0.1"
        } else {
            "sleep 10"
        };
        let cancel_task = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(80)).await;
            let _ = tx.send(true);
        });
        let cancelled_out = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "t2".to_string(),
                name: "terminal.exec".to_string(),
                arguments: serde_json::json!({ "command": slow_cmd }).to_string(),
            },
            rx,
        )
        .await;
        cancel_task.await?;
        let parsed: serde_json::Value = serde_json::from_str(&cancelled_out)?;
        assert_eq!(parsed["cancelled"], true);
        assert!(parsed["error"].as_str().unwrap().contains("cancelled"));
        Ok(())
    }

    #[tokio::test]
    async fn execute_tool_repository_inspect_reads_real_git_repo() -> Result<()> {
        let root = TempDir::new()?;
        let _repo = gix::init(root.path())?;
        std::fs::write(root.path().join("README.md"), "# demo\n")?;
        let ws = root.path().to_string_lossy().into_owned();
        let (_tx, rx) = tokio::sync::watch::channel(false);

        let out = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "g1".to_string(),
                name: "repository.inspect".to_string(),
                arguments: "{}".to_string(),
            },
            rx,
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&out)?;
        assert_eq!(parsed["isGitRepository"], true);
        assert!(parsed["branch"].as_str().is_some());
        let changed = parsed["changedFiles"].as_array().unwrap();
        assert!(changed.iter().any(|c| c["path"] == "README.md" && c["status"] == "untracked"));
        Ok(())
    }

    #[tokio::test]
    async fn execute_tool_supports_grep_glob_line_read_and_surgical_patch() -> Result<()> {
        let root = TempDir::new()?;
        let ws = root.path().to_string_lossy().into_owned();
        std::fs::create_dir_all(root.path().join("src"))?;
        std::fs::write(
            root.path().join("src/app.rs"),
            "line one\nlet timeout = 10;\nlet timeout = 10;\n// TODO: verify\nline five\n",
        )?;
        std::fs::write(root.path().join("src/notes.md"), "TODO in markdown\n")?;
        let (_tx, rx) = tokio::sync::watch::channel(false);

        // 1. workspace.inspect with glob filter returns only matching files.
        let globbed = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "g1".to_string(),
                name: "workspace.inspect".to_string(),
                arguments: r#"{"glob":"*.rs"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&globbed)?;
        let entries = parsed["entries"].as_array().unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0]["path"], "src/app.rs");

        // 2. workspace.inspect with query performs case-insensitive grep + glob filtering.
        let grepped = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "g2".to_string(),
                name: "workspace.inspect".to_string(),
                arguments: r#"{"query":"todo","glob":"*.rs"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&grepped)?;
        assert_eq!(parsed["mode"], "grep");
        assert_eq!(parsed["matchCount"], 1);
        assert_eq!(parsed["matches"][0]["path"], "src/app.rs");
        assert_eq!(parsed["matches"][0]["line"], 4);

        // 3. filesystem.read with startLine/endLine and lineNumbers slices accurately.
        let ranged = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "r1".to_string(),
                name: "filesystem.read".to_string(),
                arguments: r#"{"path":"src/app.rs","startLine":2,"endLine":4,"lineNumbers":true}"#
                    .to_string(),
            },
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&ranged)?;
        assert_eq!(parsed["totalLines"], 5);
        assert_eq!(parsed["startLine"], 2);
        assert_eq!(parsed["endLine"], 4);
        assert_eq!(
            parsed["content"],
            "2: let timeout = 10;\n3: let timeout = 10;\n4: // TODO: verify"
        );

        // 4. filesystem.write patch mode rejects ambiguous match unless replaceAll=true.
        let ambiguous = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "p1".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"src/app.rs","oldText":"let timeout = 10;","newText":"let timeout = 30;"}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        assert!(ambiguous.contains("matched 2 times"), "got: {ambiguous}");

        let patched_all = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "p2".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"src/app.rs","oldText":"let timeout = 10;","newText":"let timeout = 30;","replaceAll":true}"#.to_string(),
            },
            rx.clone(),
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&patched_all)?;
        assert_eq!(parsed["mode"], "patch");
        assert_eq!(parsed["replacements"], 2);
        assert_eq!(
            std::fs::read_to_string(root.path().join("src/app.rs"))?,
            "line one\nlet timeout = 30;\nlet timeout = 30;\n// TODO: verify\nline five\n"
        );

        // 5. Unique single patch succeeds cleanly.
        let patched_one = execute_tool(
            &ws,
            &ProviderToolCall {
                id: "p3".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"src/app.rs","oldText":"// TODO: verify","newText":"// verified"}"#.to_string(),
            },
            rx,
        )
        .await;
        let parsed: serde_json::Value = serde_json::from_str(&patched_one)?;
        assert_eq!(parsed["replacements"], 1);
        assert!(std::fs::read_to_string(root.path().join("src/app.rs"))?.contains("// verified"));
        Ok(())
    }

    #[test]
    fn build_system_prompt_discovers_workspace_agents_md() -> Result<()> {
        let root = TempDir::new()?;
        std::fs::write(
            root.path().join("AGENTS.md"),
            "Always run cargo test before committing.\n",
        )?;
        let ws = root.path().to_string_lossy().into_owned();
        let prompt = build_system_prompt(&ws, &[], "agent", None);
        assert!(prompt.contains("Project instructions (AGENTS.md):"));
        assert!(prompt.contains("Always run cargo test before committing."));
        Ok(())
    }

    #[test]
    fn finalized_assistant_reply_is_indexed_for_history_search_and_replaces_on_retry() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();
        let assistant_id = Uuid::new_v4().to_string();
        let message = PersistedChatMessage {
            id: assistant_id.clone(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: now.clone(),
            sequence: 1,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "u1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Pending,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now,
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(&conn, &conversation_id, &message)?;

        update_assistant(
            &conn,
            &conversation_id,
            &assistant_id,
            PersistedAssistantStatus::Completed,
            Some("First unique_alpha_token reply"),
            None,
            None,
        );

        let count_fts = |term: &str| -> Result<i64> {
            let guard = lock_conn(&conn)?;
            let count: i64 = guard.query_row(
                "SELECT COUNT(*) FROM chatHistoryMessageFts
                 WHERE chatHistoryMessageFts MATCH ?1
                   AND conversation_id = ?2
                   AND message_id = ?3
                   AND role = 'assistant'",
                params![term, conversation_id, assistant_id],
                |row| row.get(0),
            )?;
            Ok(count)
        };
        assert_eq!(count_fts("unique_alpha_token")?, 1);

        // Retry finalizing with different content replaces the prior FTS entry.
        update_assistant(
            &conn,
            &conversation_id,
            &assistant_id,
            PersistedAssistantStatus::Completed,
            Some("Second unique_beta_token reply"),
            None,
            None,
        );
        assert_eq!(count_fts("unique_alpha_token")?, 0);
        assert_eq!(count_fts("unique_beta_token")?, 1);
        Ok(())
    }

    #[tokio::test]
    async fn follow_run_events_streams_broadcast_updates_until_terminal() {
        let (completion_tx, completion_rx) = tokio::sync::watch::channel(None);
        let (events_tx, _) = tokio::sync::broadcast::channel(16);
        let entry = ActiveRunEntry {
            workspace_path: "/ws".to_string(),
            conversation_id: "conv-1".to_string(),
            assistant_message_id: "asst-1".to_string(),
            operation_id: None,
            completion: completion_rx,
            events: events_tx.clone(),
        };

        let base_dto = crate::services::chat_streaming::ChatMessageDto {
            id: "asst-1".to_string(),
            workspace_path: "/ws".to_string(),
            conversation_id: "conv-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: "hello".to_string(),
            created_at: Utc::now().to_rfc3339(),
            sequence: 2,
            assistant: None,
            attachments: None,
        };
        let mut final_dto = base_dto.clone();
        final_dto.content = "hello world".to_string();
        let expected_terminal = ChatStreamingResultDto {
            workspace_path: "/ws".to_string(),
            conversation_id: "conv-1".to_string(),
            message: final_dto.clone(),
        };

        let producer = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(25)).await;
            let _ = events_tx.send(StreamEventDto {
                kind: ChatStreamingUpdateKindDto::ContentDelta,
                message: base_dto,
            });
            let _ = events_tx.send(StreamEventDto {
                kind: ChatStreamingUpdateKindDto::Completed,
                message: final_dto,
            });
            let _ = completion_tx.send(Some(expected_terminal));
        });

        let mut received_kinds = Vec::new();
        let terminal = ChatStreamingInner::follow_run_events(&entry, |event| {
            received_kinds.push(event.kind);
        })
        .await;
        producer.await.unwrap();

        assert_eq!(
            received_kinds,
            vec![
                ChatStreamingUpdateKindDto::ContentDelta,
                ChatStreamingUpdateKindDto::Completed,
            ]
        );
        assert_eq!(terminal.unwrap().message.content, "hello world");
    }

    #[test]
    fn bound_tool_output_for_model_caps_large_utf8_payloads_safely() {
        let small = r#"{"ok":true}"#;
        assert_eq!(bound_tool_output_for_model(small, 1024), small);

        let large = "你好".repeat(200);
        let bounded = bound_tool_output_for_model(&large, 300);
        let parsed: serde_json::Value = serde_json::from_str(&bounded).unwrap();
        assert_eq!(parsed["truncated"], true);
        assert_eq!(parsed["originalBytes"], large.len());
        assert!(parsed["preview"].as_str().unwrap().len() <= 300);
    }

    #[test]
    fn parse_tool_result_classifies_success_and_error_and_round_trips() {
        let ok = parse_tool_result(r#"{"path":"a.txt","bytesWritten":12}"#.to_string(), 42);
        assert_eq!(ok.kind, PersistedToolResultKind::Success);
        assert!(ok.error.is_none());
        assert_eq!(ok.duration_ms, 42);
        assert!(ok.output.as_deref().unwrap().contains("a.txt"));

        let err = parse_tool_result(
            r#"{"error":"tool not implemented by the simulated executor: nope"}"#.to_string(),
            7,
        );
        assert_eq!(err.kind, PersistedToolResultKind::Error);
        assert_eq!(err.duration_ms, 7);
        assert!(err.error.as_deref().unwrap().contains("not implemented"));
    }

    #[test]
    fn persisted_tool_call_builds_input_fields_from_arguments() {
        let call = ProviderToolCall {
            id: "toolu_1".to_string(),
            name: "filesystem.write".to_string(),
            arguments: r#"{"path":"src/a.ts","overwrite":true,"   ":"ignored"}"#.to_string(),
        };
        let owner = ToolCallOwner {
            assistant_message_id: "assistant-1",
            run_id: "run-1",
            attempt: 2,
        };
        let persisted = persisted_tool_call(
            owner,
            &call,
            Some("Write a file inside the workspace"),
            "Approval required before writing files",
            PersistedToolCallStatus::Running,
            "2026-08-30T00:00:00.000Z",
        );
        assert_eq!(persisted.id, "toolu_1");
        assert_eq!(persisted.assistant_message_id, "assistant-1");
        assert_eq!(persisted.run_id, "run-1");
        assert_eq!(persisted.attempt, 2);
        assert_eq!(persisted.tool.label, "filesystem.write");
        assert_eq!(persisted.tool.description, "Write a file inside the workspace");
        assert_eq!(persisted.approval_reason, "Approval required before writing files");
        assert_eq!(persisted.status, PersistedToolCallStatus::Running);
        assert_eq!(persisted.input_fields.len(), 2);
        assert!(persisted.input_fields.iter().any(|f| f.name == "path" && f.value.contains("a.ts")));
    }

    /// The request-payload mapping (item 7a) must capture exactly the request
    /// surface that will be sent: system verbatim, mode, tool availability,
    /// and per-message role + excerpt + tool-call count.
    #[test]
    fn request_payload_maps_the_request_surface_with_trigger_excerpt() {
        let request = ProviderRequest {
            messages: vec![
                ProviderMessage::text(
                    "user",
                    "[Compacted conversation context]\nolder history",
                ),
                ProviderMessage::assistant_with_tool_calls(
                    "I will read the file.",
                    vec![ProviderToolCall {
                        id: "toolu_1".to_string(),
                        name: "filesystem.read".to_string(),
                        arguments: r#"{"path":"src/lib/queue.ts"}"#.to_string(),
                    }],
                ),
                ProviderMessage::tool_result(
                    "toolu_1",
                    r#"{"path":"src/lib/queue.ts","content":"..."}"#,
                ),
                ProviderMessage::text("user", "帮我修这个 bug"),
            ],
            system: Some("You are NonaCode, a coding assistant.".to_string()),
            mode: "plan".to_string(),
            tools: vec![
                ProviderTool {
                    name: "filesystem.read".to_string(),
                    description: "Read a file".to_string(),
                    input_schema: serde_json::json!({
                        "type": "object",
                        "properties": { "path": { "type": "string" } },
                        "required": ["path"],
                    }),
                },
                ProviderTool {
                    name: "filesystem.write".to_string(),
                    description: "Write a file".to_string(),
                    input_schema: serde_json::Value::Null,
                },
            ],
        };
        let payload = request_payload(&request, "帮我修这个 bug");
        assert_eq!(payload.system.as_deref(), Some("You are NonaCode, a coding assistant."));
        assert_eq!(payload.mode, "plan");
        assert_eq!(payload.tools.len(), 2);
        assert_eq!(payload.tools[0].name, "filesystem.read");
        assert_eq!(payload.tools[0].description, "Read a file");
        assert!(payload.tools[0].has_schema);
        // Null schema is treated as absent.
        assert!(!payload.tools[1].has_schema);
        assert_eq!(payload.messages.len(), 4);
        assert_eq!(payload.messages[0].role, "user");
        assert!(payload.messages[0].content_excerpt.contains("Compacted"));
        assert_eq!(payload.messages[1].role, "assistant");
        assert_eq!(payload.messages[1].tool_call_count, 1);
        assert_eq!(payload.messages[2].role, "tool");
        assert_eq!(payload.trigger_excerpt, "帮我修这个 bug");
    }

    /// Long content is truncated to a bounded excerpt so the payload never
    /// duplicates the full transcript (and stays small on the write path,
    /// item 3).
    #[test]
    fn request_payload_excerpt_truncates_long_content() {
        let long = "x".repeat(500);
        let request = ProviderRequest {
            messages: vec![ProviderMessage::text("user", long.clone())],
            system: None,
            mode: "agent".to_string(),
            tools: Vec::<ProviderTool>::new(),
        };
        let payload = request_payload(&request, &long);
        assert_eq!(payload.messages[0].content_excerpt.chars().count(), 121);
        assert!(payload.messages[0].content_excerpt.ends_with('…'));
        assert!(payload.trigger_excerpt.ends_with('…'));
    }

    /// The per-turn write must land on the persisted snapshot and be readable
    /// back (the same path the frontend consumes).
    #[test]
    fn update_request_payload_persists_and_status_is_optional() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();
        let message = PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "user-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Streaming,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(&conn, &conversation_id, &message)?;

        let payload = PersistedRequestPayload {
            attempt: None,
            turn_index: None,
            phase: None,
            provider_id: None,
            model_id: None,
            system: Some("You are NonaCode".to_string()),
            mode: "agent".to_string(),
            tools: vec![PersistedRequestTool {
                name: "filesystem.read".to_string(),
                description: "Read a file".to_string(),
                has_schema: true,
            }],
            messages: vec![PersistedRequestMessage {
                role: "user".to_string(),
                content_excerpt: "帮我修这个 bug".to_string(),
                tool_call_count: 0,
            }],
            trigger_excerpt: "帮我修这个 bug".to_string(),
        };
        // No status: pure payload update leaves the streaming status alone.
        update_request_payload(&conn, &conversation_id, "assistant-1", &payload, None)?;
        let stored = read_assistant_message(&conn, &conversation_id, "assistant-1")?
            .expect("assistant message present")
            .assistant
            .expect("snapshot present");
        assert!(stored.request_payload.is_some());
        let stored_payload = stored.request_payload.unwrap();
        assert_eq!(stored_payload.mode, "agent");
        assert_eq!(stored.status, PersistedAssistantStatus::Streaming);
        assert!(stored.ended_at.is_none());

        // With a terminal status the update also finalizes the snapshot.
        update_request_payload(
            &conn,
            &conversation_id,
            "assistant-1",
            &payload,
            Some(PersistedAssistantStatus::Completed),
        )?;
        let stored = read_assistant_message(&conn, &conversation_id, "assistant-1")?
            .expect("assistant message present")
            .assistant
            .expect("snapshot present");
        assert_eq!(stored.status, PersistedAssistantStatus::Completed);
        assert!(stored.ended_at.is_some());
        Ok(())
    }

    /// The stop-reason patch (item 2) must land on the persisted snapshot and
    /// leave everything else untouched — a narrow write that never races the
    /// terminal write or clobbers status / content / usage.
    #[test]
    fn update_stop_reason_persists_without_clobbering_terminal_state() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();
        let message = PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: "half a refactor".to_string(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "user-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Completed,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: Some(now.clone()),
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(&conn, &conversation_id, &message)?;

        update_stop_reason(&conn, &conversation_id, "assistant-1", "max_tokens")?;
        let stored = read_assistant_message(&conn, &conversation_id, "assistant-1")?
            .expect("assistant message present");
        let snapshot = stored.assistant.as_ref().expect("snapshot present");
        assert_eq!(snapshot.stop_reason.as_deref(), Some("max_tokens"));
        // Terminal state is untouched by the narrow patch.
        assert_eq!(snapshot.status, PersistedAssistantStatus::Completed);
        assert_eq!(stored.content, "half a refactor");
        assert!(snapshot.ended_at.is_some());
        Ok(())
    }

    /// The truncation classifier (item 2) recognizes every provider's
    /// length-limited stop reason and nothing else.
    #[test]
    fn is_truncation_reason_classifies_length_limited_stops() {
        assert!(is_truncation_reason("max_tokens"));
        assert!(is_truncation_reason("length"));
        assert!(is_truncation_reason("max_output_tokens"));
        assert!(is_truncation_reason("content_filter"));
        assert!(!is_truncation_reason("stop"));
        assert!(!is_truncation_reason("tool_calls"));
        assert!(!is_truncation_reason("end_turn"));
        assert!(!is_truncation_reason(""));
    }

    /// The truncation void (item 2) persists every collected tool call of the
    /// truncated turn as failed with an error result, and never executes it.
    #[test]
    fn truncated_turn_voids_tool_calls_without_executing_them() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();
        let message = PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: "half a refactor".to_string(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "user-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Streaming,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(&conn, &conversation_id, &message)?;

        let calls = vec![
            ProviderToolCall {
                id: "toolu_1".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"src/lib/a.ts","content":"..."}"#.to_string(),
            },
            ProviderToolCall {
                id: "toolu_2".to_string(),
                name: "bash.run".to_string(),
                arguments: r#"{"command":"npm test"}"#.to_string(),
            },
        ];
        let owner = ToolCallOwner {
            assistant_message_id: "assistant-1",
            run_id: "run-1",
            attempt: 1,
        };
        let mut descriptions = HashMap::new();
        descriptions.insert("filesystem.write".to_string(), "Write workspace file".to_string());
        void_tool_calls_on_truncation(
            &conn,
            &conversation_id,
            owner,
            &descriptions,
            &calls,
            Some("max_tokens"),
        );

        let snapshot = read_assistant_message(&conn, &conversation_id, "assistant-1")?
            .expect("assistant message present")
            .assistant
            .expect("snapshot present");
        let persisted = snapshot
            .tool_calls
            .as_deref()
            .expect("voided calls persisted");
        assert_eq!(persisted.len(), 2, "every collected call is recorded");
        for call in persisted {
            assert_eq!(call.assistant_message_id, "assistant-1");
            assert_eq!(call.run_id, "run-1");
            assert_eq!(call.attempt, 1);
            assert!(!call.tool.description.trim().is_empty());
            assert!(!call.approval_reason.trim().is_empty());
            assert_eq!(call.status, PersistedToolCallStatus::Failed);
            assert!(call.decided_at.is_some());
            assert!(call.started_at.is_some());
            assert!(call.ended_at.is_some());
            let result = call.result.as_ref().expect("voided call has a result");
            assert_eq!(result.kind, PersistedToolResultKind::Error);
            assert_eq!(
                result.error.as_deref(),
                Some("turn truncated: tool call voided")
            );
            assert!(
                result.output.as_deref().unwrap_or_default().contains("max_tokens"),
                "code-owned label only: {}",
                result.output.as_deref().unwrap_or_default()
            );
            assert_eq!(result.duration_ms, 0, "voided calls never ran");
        }
        Ok(())
    }

    #[test]
    fn upsert_tool_call_appends_then_replaces_by_call_id() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();
        let message = PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: "draft".to_string(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "u1".to_string(),
                run_id: "run".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Streaming,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(&conn, &conversation_id, &message)?;

        let call = ProviderToolCall {
            id: "toolu_1".to_string(),
            name: "filesystem.read".to_string(),
            arguments: "{}".to_string(),
        };
        let owner = ToolCallOwner {
            assistant_message_id: "assistant-1",
            run_id: "run",
            attempt: 1,
        };
        // First upsert appends and updates assistant status atomically.
        upsert_tool_call(
            &conn,
            &conversation_id,
            "assistant-1",
            persisted_tool_call(
                owner,
                &call,
                Some("Read file"),
                "Approval required",
                PersistedToolCallStatus::AwaitingApproval,
                &now,
            ),
            Some(PersistedAssistantStatus::AwaitingApproval),
        );
        let messages = read_segment_zero(&conn, &conversation_id)?;
        let snapshot = messages[0].assistant.as_ref().unwrap();
        assert_eq!(snapshot.status, PersistedAssistantStatus::AwaitingApproval);
        let calls = snapshot.tool_calls.as_ref().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].status, PersistedToolCallStatus::AwaitingApproval);

        // Second upsert with the same call id replaces (not duplicates).
        upsert_tool_call(
            &conn,
            &conversation_id,
            "assistant-1",
            persisted_tool_call(
                owner,
                &call,
                Some("Read file"),
                "Approval required",
                PersistedToolCallStatus::Succeeded,
                &now,
            ),
            Some(PersistedAssistantStatus::Streaming),
        );
        let messages = read_segment_zero(&conn, &conversation_id)?;
        let snapshot = messages[0].assistant.as_ref().unwrap();
        assert_eq!(snapshot.status, PersistedAssistantStatus::Streaming);
        let calls = snapshot.tool_calls.as_ref().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].status, PersistedToolCallStatus::Succeeded);
        Ok(())
    }

    #[test]
    fn recover_orphaned_approvals_downgrades_stuck_messages_but_keeps_completed() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();

        let make_assistant = |id: &str, status: PersistedAssistantStatus, with_pending_tool: bool| {
            let tool_calls = with_pending_tool.then(|| {
                vec![persisted_tool_call(
                    ToolCallOwner {
                        assistant_message_id: id,
                        run_id: "run",
                        attempt: 1,
                    },
                    &ProviderToolCall {
                        id: format!("call-{id}"),
                        name: "filesystem.write".to_string(),
                        arguments: "{}".to_string(),
                    },
                    Some("Write file"),
                    "Approval required",
                    PersistedToolCallStatus::AwaitingApproval,
                    &now,
                )]
            });
            PersistedChatMessage {
                id: id.to_string(),
                role: PersistedChatRole::Assistant,
                content: "draft".to_string(),
                created_at: now.clone(),
                sequence: 2,
                assistant: Some(PersistedAssistantSnapshot {
                    trigger_message_id: "u1".to_string(),
                    run_id: "run".to_string(),
                    attempt: 1,
                    status,
                    thinking: String::new(),
                    model_id: "claude-sonnet".to_string(),
                    mode_id: Some(PersistedComposerModeId::Agent),
                    task_policy: None,
                    task_constraint: None,
                    start_model_id: None,
                    work_path: None,
                    phase_log: None,
                    usage: None,
                    started_at: now.clone(),
                    updated_at: now.clone(),
                    ended_at: None,
                    error: None,
                    tool_calls,
                    request_payload: None,
                    stop_reason: None,
                }),
                attachments: None,
            }
        };
        let messages = vec![
            make_assistant("a-stuck-approval", PersistedAssistantStatus::AwaitingApproval, true),
            make_assistant("a-stuck-tool", PersistedAssistantStatus::ToolRunning, false),
            make_assistant("a-stuck-streaming", PersistedAssistantStatus::Streaming, false),
            make_assistant("a-stuck-pending", PersistedAssistantStatus::Pending, false),
            make_assistant("a-completed", PersistedAssistantStatus::Completed, false),
        ];
        {
            let guard = lock_conn(&conn)?;
            guard.execute(
                "INSERT INTO chatHistorySegment
                 (conversation_id, segment_index, segment_id, summary_json, messages_json,
                  message_count, created_at, updated_at)
                 VALUES (?1, 0, ?2, '[]', ?3, ?4, ?5, ?5)
                 ON CONFLICT(conversation_id, segment_index) DO UPDATE SET
                   messages_json = excluded.messages_json,
                   message_count = excluded.message_count,
                   updated_at = excluded.updated_at",
                params![
                    conversation_id,
                    format!("segment-0-{conversation_id}"),
                    serde_json::to_string(&messages)?,
                    messages.len() as i64,
                    now,
                ],
            )?;
        }

        let recovered = ChatStreamingInner::recover_orphaned_approvals(&fixture.db)?;
        assert_eq!(recovered, 4, "all active messages are downgraded on restart");

        let messages = read_segment_zero(&conn, &conversation_id)?;
        let status_of = |id: &str| {
            messages
                .iter()
                .find(|m| m.id == id)
                .and_then(|m| m.assistant.as_ref())
                .map(|s| s.status)
                .unwrap()
        };
        assert_eq!(status_of("a-stuck-approval"), PersistedAssistantStatus::Stopped);
        assert_eq!(status_of("a-stuck-tool"), PersistedAssistantStatus::Stopped);
        assert_eq!(status_of("a-stuck-streaming"), PersistedAssistantStatus::Stopped);
        assert_eq!(status_of("a-stuck-pending"), PersistedAssistantStatus::Stopped);
        assert_eq!(
            status_of("a-completed"),
            PersistedAssistantStatus::Completed,
            "terminal messages are untouched"
        );
        let recovered_tool = messages
            .iter()
            .find(|m| m.id == "a-stuck-approval")
            .unwrap()
            .assistant
            .as_ref()
            .unwrap()
            .tool_calls
            .as_ref()
            .unwrap()[0]
            .clone();
        assert_eq!(recovered_tool.status, PersistedToolCallStatus::Cancelled);
        assert!(recovered_tool.ended_at.is_some());
        assert_eq!(
            recovered_tool.result.as_ref().map(|r| r.kind),
            Some(PersistedToolResultKind::Cancelled)
        );
        Ok(())
    }

    #[test]
    fn elapsed_milliseconds_derives_from_attempt_timestamps() {
        let started = "2026-08-27T07:30:00.000+00:00";
        // Terminal write 3.25s later.
        assert_eq!(
            elapsed_milliseconds(started, Some("2026-08-27T07:30:03.250+00:00")),
            3_250
        );
        // Still streaming (no end yet), garbage, and inverted clocks all
        // degrade to 0.
        assert_eq!(elapsed_milliseconds(started, None), 0);
        assert_eq!(elapsed_milliseconds(started, Some("not a timestamp")), 0);
        assert_eq!(
            elapsed_milliseconds("2026-08-27T07:30:00.000+00:00", Some(started)),
            0
        );
    }

    #[test]
    fn request_surface_includes_history_and_places_trigger_once() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let conn = fixture.db.chat_history_conn();
        let now = Utc::now().to_rfc3339();
        let messages = vec![
            PersistedChatMessage {
                id: "u1".to_string(),
                role: PersistedChatRole::User,
                content: "first".to_string(),
                created_at: now.clone(),
                sequence: 1,
                assistant: None,
                attachments: None,
            },
            PersistedChatMessage {
                id: "a1".to_string(),
                role: PersistedChatRole::Assistant,
                content: "answer".to_string(),
                created_at: now.clone(),
                sequence: 2,
                assistant: Some(PersistedAssistantSnapshot {
                    trigger_message_id: "u1".to_string(),
                    run_id: "run".to_string(),
                    attempt: 1,
                    status: PersistedAssistantStatus::Completed,
                    thinking: String::new(),
                    model_id: "gpt-5-codex".to_string(),
                    mode_id: Some(PersistedComposerModeId::Agent),
                    task_policy: None,
                    task_constraint: None,
                    start_model_id: None,
                    work_path: None,
                    phase_log: None,
                    usage: None,
                    started_at: now.clone(),
                    updated_at: now.clone(),
                    ended_at: Some(now.clone()),
                    error: None,
                    tool_calls: None,
                    request_payload: None,
                    stop_reason: None,
                }),
                attachments: None,
            },
            PersistedChatMessage {
                id: "u2".to_string(),
                role: PersistedChatRole::User,
                content: "second".to_string(),
                created_at: now.clone(),
                sequence: 3,
                assistant: None,
                attachments: None,
            },
        ];
        {
            let guard = lock_conn(&conn)?;
            guard.execute(
                "INSERT INTO chatHistorySegment
                 (conversation_id, segment_index, segment_id, summary_json, messages_json,
                  message_count, created_at, updated_at)
                 VALUES (?1, 0, ?2, '[]', ?3, ?4, ?5, ?5)
                 ON CONFLICT(conversation_id, segment_index) DO UPDATE SET
                   messages_json = excluded.messages_json,
                   message_count = excluded.message_count,
                   updated_at = excluded.updated_at",
                params![
                    conversation_id,
                    format!("segment-0-{conversation_id}"),
                    serde_json::to_string(&messages)?,
                    messages.len() as i64,
                    now,
                ],
            )?;
        }
        let empty_catalog = crate::services::tool_catalog::ToolCatalog {
            workspace_path: String::new(),
            tools: Vec::new(),
            catalog_tools: Vec::new(),
        };
        let attachment_store = AttachmentStore::new(
            &std::path::Path::new(&std::env::temp_dir()).join("nonacode-test-attachments"),
        );
        let request = build_request_messages(
            &conn,
            &attachment_store,
            &conversation_id,
            "u2",
            None,
            &empty_catalog,
            "agent",
            None,
        )?;
        assert_eq!(
            request
                .messages
                .iter()
                .map(|message| message.content.as_str())
                .collect::<Vec<_>>(),
            vec!["first", "answer", "second"]
        );
        assert_eq!(
            request
                .messages
                .iter()
                .filter(|message| message.content == "second")
                .count(),
            1
        );

        // A completed checkpoint replaces the compacted prefix with its
        // summary; only post-boundary messages remain live. Retained facts
        // ride below the summary as `- fact` lines (item 5c).
        {
            let guard = lock_conn(&conn)?;
            guard.execute(
                "INSERT INTO chat_context_checkpoint
                 (id, cwd_key, conversation_id, generation, trigger, status,
                  compacted_through_sequence, before_tokens, after_tokens, summary,
                  retained_facts_json, sources_json, started_at, ended_at, error)
                 VALUES (?1, 'fixture', ?2, 1, 'manual', 'completed', 2,
                         100, 20, 'prior facts', ?4, '[]', ?3, ?3, NULL)",
                params![
                    "checkpoint-1",
                    conversation_id,
                    now,
                    serde_json::json!(["src/main.rs defines the entry", "the migration is applied"]).to_string(),
                ],
            )?;
        }
        let compacted = build_request_messages(
            &conn,
            &attachment_store,
            &conversation_id,
            "u2",
            None,
            &empty_catalog,
            "agent",
            None,
        )?;
        assert_eq!(compacted.messages.len(), 2);
        assert!(compacted.messages[0].content.contains("prior facts"));
        assert!(compacted.messages[0].content.contains("- src/main.rs defines the entry"));
        assert!(compacted.messages[0].content.contains("- the migration is applied"));
        assert_eq!(compacted.messages[1].content, "second");
        // The tool catalog rides through the seam: empty here, but the shape
        // is the full request surface.
        assert!(compacted.tools.is_empty());

        // Plan/Ask modes strip mutating tools and inject mode + custom instructions.
        let full_catalog = crate::services::tool_catalog::ToolCatalog {
            workspace_path: "/ws".to_string(),
            tools: vec![
                ProviderTool {
                    name: "filesystem.read".to_string(),
                    description: "Read file".to_string(),
                    input_schema: serde_json::json!({ "type": "object" }),
                },
                ProviderTool {
                    name: "filesystem.write".to_string(),
                    description: "Write file".to_string(),
                    input_schema: serde_json::json!({ "type": "object" }),
                },
                ProviderTool {
                    name: "terminal.exec".to_string(),
                    description: "Run shell".to_string(),
                    input_schema: serde_json::json!({ "type": "object" }),
                },
            ],
            catalog_tools: vec![
                crate::services::tool_catalog::CatalogTool::test(
                    "filesystem.read",
                    crate::services::auto_work_contract::ToolSafety::ReadOnly,
                    crate::services::auto_work_contract::ToolPermission::Ask,
                ),
                crate::services::tool_catalog::CatalogTool::test(
                    "filesystem.write",
                    crate::services::auto_work_contract::ToolSafety::Mutating,
                    crate::services::auto_work_contract::ToolPermission::Ask,
                ),
                crate::services::tool_catalog::CatalogTool::test(
                    "terminal.exec",
                    crate::services::auto_work_contract::ToolSafety::Unknown,
                    crate::services::auto_work_contract::ToolPermission::Ask,
                ),
            ],
        };
        let plan_req = build_request_messages(
            &conn,
            &attachment_store,
            &conversation_id,
            "u2",
            None,
            &full_catalog,
            "plan",
            Some("Always prefer minimal diffs."),
        )?;
        assert_eq!(plan_req.mode, "plan");
        let plan_tool_names: Vec<_> = plan_req.tools.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(plan_tool_names, vec!["filesystem.read"]);
        let plan_system = plan_req.system.as_deref().unwrap();
        assert!(plan_system.contains("Mode: plan"));
        assert!(plan_system.contains("Always prefer minimal diffs."));
        assert!(!plan_system.contains("filesystem.write"));

        let agent_req = build_request_messages(
            &conn,
            &attachment_store,
            &conversation_id,
            "u2",
            None,
            &full_catalog,
            "agent",
            Some("Always prefer minimal diffs."),
        )?;
        assert_eq!(agent_req.mode, "agent");
        assert_eq!(agent_req.tools.len(), 3);
        assert!(agent_req.system.as_deref().unwrap().contains("Mode: agent"));
        Ok(())
    }

    #[test]
    fn resolve_route_uses_the_models_own_protocol() -> Result<()> {
        let fixture = Fixture::new()?;
        let resolved = fixture.inner.resolve_route(&fixture.db, "claude-sonnet")?;
        assert_eq!(resolved.provider_id, "anthropic");
        assert_eq!(resolved.protocol, ModelProtocol::AnthropicMessages);
        // gpt-5-codex is an openai model whose saved protocol is Responses —
        // the same provider can host multiple protocols.
        let resolved_openai = fixture.inner.resolve_route(&fixture.db, "gpt-5-codex")?;
        assert_eq!(resolved_openai.provider_id, "openai");
        assert_eq!(resolved_openai.protocol, ModelProtocol::OpenAiResponses);
        Ok(())
    }

    #[test]
    fn resolve_route_rejects_unknown_model() -> Result<()> {
        let fixture = Fixture::new()?;
        let err = fixture
            .inner
            .resolve_route(&fixture.db, "missing-model")
            .expect_err("unknown model must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "modelId"
        ));
        Ok(())
    }

    #[test]
    fn retry_uses_the_current_default_model_not_the_failed_attempts_model() -> Result<()> {
        let fixture = Fixture::new()?;
        // The fixture default is claude-sonnet; point the default at
        // gpt-5-codex to simulate the user switching models after a failure.
        let settings =
            crate::services::provider_model_settings::store::ProviderModelSettingsStore::new();
        settings.mutate_settings(
            &fixture.db,
            crate::services::provider_model_settings::store::ProviderModelMutationInput::SetDefaultModel {
                expected_revision: 1,
                model_id: "gpt-5-codex".to_owned(),
            },
        )?;
        let snapshot = fixture.db.with_config(load_snapshot)?;
        let resolved = ResolvedModelRoute::resolve_default(&fixture.db, &snapshot)?;
        // The retry resolves the NEW default, never the recorded attempt model.
        assert_eq!(resolved.model_id, "gpt-5-codex");
        assert_eq!(resolved.provider_id, "openai");
        Ok(())
    }

    #[test]
    fn retry_falls_back_when_the_default_model_is_disabled() -> Result<()> {
        let fixture = Fixture::new()?;
        // Disabling the default model makes the provider store normalize the
        // default onto the first enabled model; the retry must follow that
        // fallback instead of failing on (or silently reusing) the disabled
        // model.
        let settings =
            crate::services::provider_model_settings::store::ProviderModelSettingsStore::new();
        settings.mutate_settings(
            &fixture.db,
            crate::services::provider_model_settings::store::ProviderModelMutationInput::UpsertModel {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                model: crate::services::provider_model_settings::store::ModelDraft {
                    id: "claude-sonnet".to_owned(),
                    label: "Claude Sonnet".to_owned(),
                    description: "Balanced reasoning and implementation".to_owned(),
                    context_window: Some(200_000),
                    max_tokens: Some(8_192),
                    temperature: None,
                    top_p: None,
                    enabled: false,
                    protocol: ModelProtocol::AnthropicMessages,
                },
            },
        )?;
        let snapshot = fixture.db.with_config(load_snapshot)?;
        assert_eq!(snapshot.default_model_id, "gpt-5-codex");
        let resolved = ResolvedModelRoute::resolve_default(&fixture.db, &snapshot)?;
        assert_eq!(resolved.model_id, "gpt-5-codex");
        Ok(())
    }

    #[test]
    fn streaming_scope_rejects_a_conversation_owned_by_another_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let other_workspace = fixture
            ._root
            .path()
            .join("other-workspace")
            .to_string_lossy()
            .into_owned();
        let error = fixture
            .inner
            .get_scope_state(
                &fixture.db,
                &other_workspace,
                &other_workspace,
                &conversation_id,
            )
            .expect_err("cross-workspace streaming scope must fail closed");
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
        ));
        assert!(fixture
            .inner
            .active_run_for_scope(&other_workspace, &conversation_id)
            .is_none());
        Ok(())
    }

    #[test]
    fn resolve_provider_rejects_disabled_model() -> Result<()> {
        let fixture = Fixture::new()?;
        let settings =
            crate::services::provider_model_settings::store::ProviderModelSettingsStore::new();
        settings.mutate_settings(
            &fixture.db,
            crate::services::provider_model_settings::store::ProviderModelMutationInput::UpsertModel {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                model: crate::services::provider_model_settings::store::ModelDraft {
                    id: "claude-sonnet".to_owned(),
                    label: "Claude Sonnet".to_owned(),
                    description: "Balanced reasoning and implementation".to_owned(),
                    context_window: Some(200_000),
                    max_tokens: Some(8_192),
                    temperature: None,
                    top_p: None,
                    enabled: false,
                    protocol: ModelProtocol::AnthropicMessages,
                },
            },
        )?;
        let err = fixture
            .inner
            .resolve_route(&fixture.db, "claude-sonnet")
            .expect_err("disabled model must not be streamable");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "modelId"
        ));
        Ok(())
    }

    #[test]
    fn run_reservation_closes_the_scope_race_before_spawn() -> Result<()> {
        let fixture = Fixture::new()?;
        let first = fixture.inner.reserve_run(test_run_entry("assistant-1"))?;
        let second = fixture.inner.reserve_run(test_run_entry("assistant-2"));
        assert!(matches!(
            second
                .expect_err("a second response must be rejected while the first is starting")
                .downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "scope"
        ));
        drop(first);
        assert!(fixture
            .inner
            .reserve_run(test_run_entry("assistant-3"))
            .is_ok());
        Ok(())
    }

    #[test]
    fn run_cleanup_releases_scope_and_approvals_after_supervised_exit() -> Result<()> {
        let fixture = Fixture::new()?;
        let assistant_message_id = "assistant-cleanup".to_owned();
        fixture.inner.runs.lock().unwrap().insert(
            assistant_message_id.clone(),
            test_run_entry(&assistant_message_id),
        );
        let (tx, _rx) = tokio::sync::watch::channel(None);
        fixture.inner.approvals.lock().unwrap().insert(
            assistant_message_id.clone(),
            ApprovalGate {
                workspace_path: "/workspace".to_owned(),
                conversation_id: "conversation".to_owned(),
                run_id: "run-1".to_owned(),
                attempt: 1,
                call_id: "call-1".to_owned(),
                settled: false,
                sender: tx,
            },
        );
        {
            let _cleanup = RunCleanup {
                runs: Arc::clone(&fixture.inner.runs),
                approvals: Arc::clone(&fixture.inner.approvals),
                assistant_message_id: assistant_message_id.clone(),
            };
        }
        assert!(fixture
            .inner
            .active_run_for_scope("/workspace", "conversation")
            .is_none());
        assert!(!fixture
            .inner
            .approvals
            .lock()
            .unwrap()
            .contains_key(&assistant_message_id));
        Ok(())
    }

    #[test]
    fn decide_tool_call_validates_identity_and_returns_acked_snapshot() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let workspace = fixture.workspace();
        let (tx, mut rx) = tokio::sync::watch::channel(None);
        fixture.inner.approvals.lock().unwrap().insert(
            "assistant-1".to_string(),
            ApprovalGate {
                workspace_path: workspace.clone(),
                conversation_id: conversation_id.clone(),
                run_id: "run-1".to_string(),
                attempt: 1,
                call_id: "call-1".to_string(),
                settled: false,
                sender: tx,
            },
        );

        let wrong_call = fixture.inner.decide_tool_call(
            &fixture.db,
            &workspace,
            &ChatToolDecisionRequest {
                workspace_path: workspace.clone(),
                conversation_id: conversation_id.clone(),
                assistant_message_id: "assistant-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                call_id: "wrong-call".to_string(),
                decision: ChatToolDecisionDto::Approve,
            },
        );
        assert!(wrong_call.is_err());

        let now = Utc::now().to_rfc3339();
        let expected_msg = PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "user-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::ToolRunning,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now.clone(),
                ended_at: None,
                error: None,
                tool_calls: Some(vec![PersistedToolCall {
                    decided_at: Some(now.clone()),
                    ..persisted_tool_call(
                        ToolCallOwner {
                            assistant_message_id: "assistant-1",
                            run_id: "run-1",
                            attempt: 1,
                        },
                        &ProviderToolCall {
                            id: "call-1".to_string(),
                            name: "filesystem.write".to_string(),
                            arguments: "{}".to_string(),
                        },
                        Some("Write file"),
                        "Approval required",
                        PersistedToolCallStatus::Approved,
                        &now,
                    )
                }]),
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        let ack_msg = expected_msg.clone();
        let responder = std::thread::spawn(move || {
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            rt.block_on(async move {
                loop {
                    if let Some((approved, ack_tx)) = rx.borrow().clone() {
                        assert!(approved);
                        let _ = ack_tx.send(ack_msg);
                        break;
                    }
                    rx.changed().await.unwrap();
                }
            });
        });

        let decided = fixture.inner.decide_tool_call(
            &fixture.db,
            &workspace,
            &ChatToolDecisionRequest {
                workspace_path: workspace.clone(),
                conversation_id: conversation_id.clone(),
                assistant_message_id: "assistant-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                call_id: "call-1".to_string(),
                decision: ChatToolDecisionDto::Approve,
            },
        )?;
        responder.join().unwrap();
        let call = &decided.message.assistant.as_ref().unwrap().tool_calls.as_ref().unwrap()[0];
        assert_eq!(call.status, PersistedToolCallStatus::Approved);

        let duplicate = fixture.inner.decide_tool_call(
            &fixture.db,
            &workspace,
            &ChatToolDecisionRequest {
                workspace_path: workspace.clone(),
                conversation_id,
                assistant_message_id: "assistant-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                call_id: "call-1".to_string(),
                decision: ChatToolDecisionDto::Reject,
            },
        );
        assert!(duplicate.is_err());
        Ok(())
    }

    #[test]
    fn cancelled_provider_stream_is_persisted_as_stopped() {
        let mut state = (PersistedAssistantStatus::Completed, None);
        settle_terminal_state(
            &mut state,
            true,
            Some("provider stream read failed".to_string()),
        );
        assert_eq!(state.0, PersistedAssistantStatus::Stopped);
        assert_eq!(state.1, None);
    }

    #[test]
    fn transport_failure_is_persisted_as_failed_even_without_error_chunk() {
        let mut state = (PersistedAssistantStatus::Completed, None);
        settle_terminal_state(
            &mut state,
            false,
            Some("provider stream returned http status 401".to_string()),
        );
        assert_eq!(state.0, PersistedAssistantStatus::Failed);
        // The concrete adapter label surfaces so the UI can tell a transport
        // failure from an HTTP 401 / 404.
        assert_eq!(
            state.1.as_deref(),
            Some("provider stream returned http status 401")
        );
    }

    /// Seed an assistant message into a fresh conversation and return the
    /// assistant message id.
    fn seed_conversation_with_assistant(
        fixture: &Fixture,
        conn: &Arc<Mutex<Connection>>,
    ) -> Result<(String, String)> {
        let conversation_id = fixture.create_conversation()?;
        let now = Utc::now().to_rfc3339();
        let id = Uuid::new_v4().to_string();
        let message = PersistedChatMessage {
            id: id.clone(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: now.clone(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: "user-1".to_string(),
                run_id: "run-1".to_string(),
                attempt: 1,
                status: PersistedAssistantStatus::Pending,
                thinking: String::new(),
                model_id: "claude-sonnet".to_string(),
                mode_id: Some(PersistedComposerModeId::Agent),
                task_policy: None,
                task_constraint: None,
                start_model_id: None,
                work_path: None,
                phase_log: None,
                usage: None,
                started_at: now.clone(),
                updated_at: now,
                ended_at: None,
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            attachments: None,
        };
        upsert_assistant_message(conn, &conversation_id, &message)?;
        Ok((conversation_id, id))
    }

    /// Drive the exact `PendingWindow::record_delta` helper used by `on_chunk`.
    fn push_and_maybe_fire_at(
        delta: &str,
        now: Instant,
        window_cell: &Arc<Mutex<PendingWindow>>,
        live_cell: &Arc<Mutex<PersistedChatMessage>>,
    ) -> Option<WindowWrite> {
        let mut live = live_cell.lock().unwrap();
        live.content.push_str(delta);
        let mut window = window_cell.lock().unwrap();
        if window.record_delta(delta.as_bytes().len(), now) {
            Some(WindowWrite {
                content: Some(live.content.clone()),
                thinking: None,
                usage: window.usage.take(),
            })
        } else {
            None
        }
    }

    fn push_and_maybe_fire(
        delta: &str,
        window_cell: &Arc<Mutex<PendingWindow>>,
        live_cell: &Arc<Mutex<PersistedChatMessage>>,
    ) -> Option<WindowWrite> {
        push_and_maybe_fire_at(delta, Instant::now(), window_cell, live_cell)
    }

    /// The on_chunk window gate opens the first window on the first delta and
    /// fires once `WRITE_BATCH_MAX_DELAY` has elapsed since opening — even
    /// when small deltas keep arriving faster than 200ms apart.
    #[test]
    fn streaming_window_gate_opens_on_first_delta_and_fires_after_max_delay() {
        let live = Arc::new(Mutex::new(PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: String::new(),
            sequence: 2,
            assistant: None,
            attachments: None,
        }));
        let window = Arc::new(Mutex::new(PendingWindow::default()));
        let t0 = Instant::now();

        assert!(
            push_and_maybe_fire_at("Hello", t0, &window, &live).is_none(),
            "opening a window does not fire"
        );
        assert!(
            push_and_maybe_fire_at(" ", t0 + Duration::from_millis(80), &window, &live).is_none(),
            "delta within 200ms of opening does not fire"
        );
        assert!(
            push_and_maybe_fire_at("world", t0 + Duration::from_millis(160), &window, &live)
                .is_none(),
            "delta still within 200ms of opening does not fire"
        );
        let fired = push_and_maybe_fire_at("!", t0 + Duration::from_millis(240), &window, &live)
            .expect("slow stream must fire once 200ms elapsed since window opened");
        assert_eq!(fired.content.as_deref(), Some("Hello world!"));
        assert!(window.lock().unwrap().started.is_none());
    }

    /// The byte cap forces a window even when the time budget has not elapsed
    /// (item 3.1 time-or-bytes, first-to-fire).
    #[test]
    fn streaming_window_gate_fires_on_byte_budget_alone() {
        let live = Arc::new(Mutex::new(PersistedChatMessage {
            id: "assistant-1".to_string(),
            role: PersistedChatRole::Assistant,
            content: String::new(),
            created_at: String::new(),
            sequence: 2,
            assistant: None,
            attachments: None,
        }));
        let window = Arc::new(Mutex::new(PendingWindow::default()));
        push_and_maybe_fire("seed", &window, &live); // opens the window

        let big = "x".repeat(WRITE_BATCH_MAX_BYTES);
        let fired = push_and_maybe_fire(&big, &window, &live)
            .expect("byte cap fires the window");
        assert_eq!(fired.content.unwrap().len(), 4 + WRITE_BATCH_MAX_BYTES);
        // A fresh window starts: the next delta does not fire again.
        assert!(push_and_maybe_fire("y", &window, &live).is_none());
    }

    /// The windowed write persists content AND usage; writer failure paths
    /// must leave the DB unchanged (nothing is half-written).
    #[test]
    fn update_window_persists_content_usage_and_does_not_clobber_other_fields() -> Result<()> {
        let fixture = Fixture::new()?;
        let conn = fixture.db.chat_history_conn();
        let (conversation_id, assistant_message_id) =
            seed_conversation_with_assistant(&fixture, &conn)?;

        update_window(
            &conn,
            &conversation_id,
            &assistant_message_id,
            WindowWrite {
                content: Some("partial text".to_string()),
                thinking: Some("reasoning step".to_string()),
                usage: Some((10, 20, 30)),
            },
        );
        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, "partial text");
        let snapshot = stored.assistant.as_ref().expect("snapshot present");
        assert_eq!(snapshot.status, PersistedAssistantStatus::Streaming);
        assert!(snapshot.ended_at.is_none());
        assert_eq!(snapshot.usage.as_ref().map(|u| u.total_tokens), Some(30));
        assert_eq!(snapshot.thinking, "reasoning step");

        // A content-only window leaves the persisted usage AND thinking in
        // place.
        update_window(
            &conn,
            &conversation_id,
            &assistant_message_id,
            WindowWrite {
                content: Some("partial text extended".to_string()),
                thinking: None,
                usage: None,
            },
        );
        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, "partial text extended");
        assert_eq!(
            stored
                .assistant
                .as_ref()
                .and_then(|s| s.usage.as_ref())
                .map(|u| u.total_tokens),
            Some(30),
            "usage must survive a content-only window"
        );
        assert_eq!(
            stored.assistant.as_ref().map(|s| s.thinking.as_str()),
            Some("reasoning step"),
            "thinking must survive a content-only window"
        );

        // A usage-only window leaves the persisted content in place (the
        // writer processes windows in order, so a usage update after content
        // must not reset it).
        update_window(
            &conn,
            &conversation_id,
            &assistant_message_id,
            WindowWrite {
                content: None,
                thinking: None,
                usage: Some((11, 22, 33)),
            },
        );
        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, "partial text extended");
        assert_eq!(
            stored.assistant.as_ref().and_then(|s| s.usage.as_ref()).map(|u| u.total_tokens),
            Some(33)
        );
        Ok(())
    }

    /// A WriteMsg::Flush barrier acks only after the writer has processed the
    /// window messages ahead of it (dsh `flush()` semantics): after the ack,
    /// the database reflects the content for reads that follow the barrier.
    #[tokio::test]
    async fn flush_barrier_acks_after_pending_window_lands_on_disk() -> Result<()> {
        let fixture = Fixture::new()?;
        let conn = fixture.db.chat_history_conn();
        let conversation_id_holder;
        let assistant_message_id_holder;
        {
            let (conversation_id, assistant_message_id) =
                seed_conversation_with_assistant(&fixture, &conn)?;
            conversation_id_holder = conversation_id;
            assistant_message_id_holder = assistant_message_id;
        }
        let (write_tx, write_rx) = mpsc::unbounded_channel::<WriteMsg>();
        let writer = tokio::spawn({
            let conn = Arc::clone(&conn);
            let conversation_id = conversation_id_holder.clone();
            let assistant_message_id = assistant_message_id_holder.clone();
            async move {
                let mut write_rx = write_rx;
                while let Some(message) = write_rx.recv().await {
                    match message {
                        WriteMsg::Window(w) => update_window(
                            &conn,
                            &conversation_id,
                            &assistant_message_id,
                            w,
                        ),
                        WriteMsg::Flush(done) => {
                            let _ = done.send(());
                        }
                    }
                }
            }
        });

        // Send a window, then a flush barrier, and wait for the ack.
        write_tx
            .send(WriteMsg::Window(WindowWrite {
                content: Some("flushed content".to_string()),
                thinking: None,
                usage: None,
            }))
            .map_err(|_| anyhow!("window send failed"))?;
        flush_barrier(&write_tx).await;

        // The ack means the writer drained the window before it: the DB
        // reflects the write for anything read after the barrier.
        let stored = read_assistant_message(&conn, &conversation_id_holder, &assistant_message_id_holder)?
            .expect("assistant message present");
        assert_eq!(stored.content, "flushed content");
        assert_eq!(
            stored.assistant.as_ref().map(|s| s.status),
            Some(PersistedAssistantStatus::Streaming)
        );

        drop(write_tx);
        let _ = writer.await;
        Ok(())
    }

    /// Flush barrier with nothing queued still acks (the durable
    /// checkpoint is a no-op barrier when there is no pending work).
    #[tokio::test]
    async fn empty_flush_barrier_acks_without_pending_work() -> Result<()> {
        let fixture = Fixture::new()?;
        let conn = fixture.db.chat_history_conn();
        let (conversation_id, assistant_message_id) =
            seed_conversation_with_assistant(&fixture, &conn)?;
        let (write_tx, write_rx) = mpsc::unbounded_channel::<WriteMsg>();
        let writer = tokio::spawn({
            let conn = Arc::clone(&conn);
            let conversation_id = conversation_id.clone();
            let assistant_message_id = assistant_message_id.clone();
            async move {
                let mut write_rx = write_rx;
                while let Some(message) = write_rx.recv().await {
                    match message {
                        WriteMsg::Window(w) => {
                            update_window(&conn, &conversation_id, &assistant_message_id, w)
                        }
                        WriteMsg::Flush(done) => {
                            let _ = done.send(());
                        }
                    }
                }
            }
        });

        // No window queued: the barrier still acks immediately.
        flush_barrier(&write_tx).await;
        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, String::new());
        assert_eq!(
            stored.assistant.as_ref().map(|s| s.status),
            Some(PersistedAssistantStatus::Pending)
        );

        drop(write_tx);
        let _ = writer.await;
        Ok(())
    }

    /// Dropping the sender drains the pending window before the writer exits
    /// (the terminal path relies on this: after `drop(write_tx)` + `await`,
    /// nothing is left unwritten).
    #[tokio::test]
    async fn channel_close_drains_pending_window_before_writer_exits() -> Result<()> {
        let fixture = Fixture::new()?;
        let conn = fixture.db.chat_history_conn();
        let (conversation_id, assistant_message_id) =
            seed_conversation_with_assistant(&fixture, &conn)?;
        let (write_tx, write_rx) = mpsc::unbounded_channel::<WriteMsg>();
        let writer = tokio::spawn({
            let conn = Arc::clone(&conn);
            let conversation_id = conversation_id.clone();
            let assistant_message_id = assistant_message_id.clone();
            async move {
                let mut write_rx = write_rx;
                while let Some(message) = write_rx.recv().await {
                    match message {
                        WriteMsg::Window(w) => {
                            update_window(&conn, &conversation_id, &assistant_message_id, w)
                        }
                        WriteMsg::Flush(done) => {
                            let _ = done.send(());
                        }
                    }
                }
            }
        });

        write_tx
            .send(WriteMsg::Window(WindowWrite {
                content: Some("drained on close".to_string()),
                thinking: None,
                usage: None,
            }))
            .map_err(|_| anyhow!("window send failed"))?;
        drop(write_tx);
        let _ = writer.await;

        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, "drained on close");
        Ok(())
    }

    /// A usage-only window must not emit an empty content write: absent
    /// content keeps the previously persisted content (the writer is
    /// merge-free by always replacing the whole snapshot, but only the
    /// fields present in the write).
    #[tokio::test]
    async fn usage_only_window_preserves_persisted_content() -> Result<()> {
        let fixture = Fixture::new()?;
        let conn = fixture.db.chat_history_conn();
        let (conversation_id, assistant_message_id) =
            seed_conversation_with_assistant(&fixture, &conn)?;
        let (write_tx, write_rx) = mpsc::unbounded_channel::<WriteMsg>();
        let writer = tokio::spawn({
            let conn = Arc::clone(&conn);
            let conversation_id = conversation_id.clone();
            let assistant_message_id = assistant_message_id.clone();
            async move {
                let mut write_rx = write_rx;
                while let Some(message) = write_rx.recv().await {
                    match message {
                        WriteMsg::Window(w) => {
                            update_window(&conn, &conversation_id, &assistant_message_id, w)
                        }
                        WriteMsg::Flush(done) => {
                            let _ = done.send(());
                        }
                    }
                }
            }
        });

        write_tx
            .send(WriteMsg::Window(WindowWrite {
                content: None,
                thinking: None,
                usage: Some((1, 2, 3)),
            }))
            .map_err(|_| anyhow!("window send failed"))?;
        flush_barrier(&write_tx).await;

        let stored = read_assistant_message(&conn, &conversation_id, &assistant_message_id)?
            .expect("assistant message present");
        assert_eq!(stored.content, String::new(), "content stays untouched");
        assert_eq!(
            stored.assistant.as_ref().and_then(|s| s.usage.as_ref()).map(|u| u.total_tokens),
            Some(3)
        );
        drop(write_tx);
        let _ = writer.await;
        Ok(())
    }

    #[test]
    fn parse_mode_id_accepts_seeded_modes() -> Result<()> {
        assert_eq!(parse_mode_id("agent")?, PersistedComposerModeId::Agent);
        assert_eq!(parse_mode_id("plan")?, PersistedComposerModeId::Plan);
        assert_eq!(parse_mode_id("ask")?, PersistedComposerModeId::Ask);
        let err = parse_mode_id("bogus").expect_err("bad mode must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "modeId"
        ));
        Ok(())
    }
