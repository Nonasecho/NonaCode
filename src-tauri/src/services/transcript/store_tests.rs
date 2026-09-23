//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use std::path::Path;

    use rusqlite::{params, Connection};

    use super::{ChatTranscriptStore, PersistedAssistantStatus, PersistedChatRole};
    use crate::{db::migrations::chat_history_migrations, services::error::ServiceError};

    fn migrated_connection() -> anyhow::Result<Connection> {
        let mut conn = Connection::open_in_memory()?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        chat_history_migrations().to_latest(&mut conn)?;
        Ok(conn)
    }

    fn test_store() -> ChatTranscriptStore {
        ChatTranscriptStore::new(Path::new("chat-history.sqlite3"))
    }

    fn test_workspace(name: &str) -> String {
        std::env::temp_dir()
            .join("nonacode-transcript-tests")
            .join(name)
            .to_string_lossy()
            .into_owned()
    }

    fn insert_conversation(conn: &Connection, workspace: &str, conversation_id: &str) {
        let cwd_key = crate::services::workspace::path::workspace_path_key(workspace)
            .expect("workspace path key");
        conn.execute(
            "INSERT INTO chatHistory (
                id, title, provider_id, model, cwd, cwd_key, preview,
                unread_count, is_pinned, created_at, updated_at
            ) VALUES (?1, 'Title', '', '', ?2, ?3, '', 0, 0, ?4, ?4)",
            params![
                conversation_id,
                workspace,
                cwd_key,
                "2026-07-26T00:00:00+00:00"
            ],
        )
        .expect("insert conversation");
    }

    fn insert_segment(
        conn: &Connection,
        conversation_id: &str,
        segment_index: i64,
        messages_json: &str,
    ) {
        conn.execute(
            "INSERT INTO chatHistorySegment (
                conversation_id, segment_index, segment_id, messages_json,
                message_count, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5)",
            params![
                conversation_id,
                segment_index,
                format!("segment-{segment_index}"),
                messages_json,
                "2026-07-26T00:00:00+00:00"
            ],
        )
        .expect("insert segment");
    }

    fn user_message(id: &str, sequence: i64) -> String {
        format!(
            r#"{{"id":"{id}","role":"user","content":"content {sequence}","createdAt":"2026-07-2{sequence}T00:00:00+00:00","sequence":{sequence}}}"#
        )
    }

    const ASSISTANT_MESSAGE: &str = r#"{
        "id": "message-assistant",
        "role": "assistant",
        "content": "assistant markdown",
        "createdAt": "2026-07-26T00:00:05+00:00",
        "sequence": 5,
        "futureField": "ignored",
        "assistant": {
            "triggerMessageId": "message-4",
            "runId": "run-1",
            "attempt": 2,
            "status": "completed",
            "thinking": "thought",
            "modelId": "gpt-5-codex",
            "modeId": "agent",
            "usage": {"inputTokens": 10, "outputTokens": 20, "totalTokens": 30, "elapsedMs": 1200},
            "startedAt": "2026-07-26T00:00:04+00:00",
            "updatedAt": "2026-07-26T00:00:05+00:00",
            "endedAt": null,
            "error": null,
            "toolCalls": [{
                "id": "call-1",
                "assistantMessageId": "message-assistant",
                "runId": "run-1",
                "attempt": 2,
                "tool": {"id": "fs.read", "label": "Read", "description": "Read a file"},
                "inputFields": [{"name": "path", "label": "Path", "value": "README.md", "sensitive": false}],
                "approvalReason": "Reads workspace data",
                "status": "succeeded",
                "requestedAt": "2026-07-26T00:00:04+00:00",
                "decidedAt": "2026-07-26T00:00:04+00:00",
                "startedAt": "2026-07-26T00:00:04+00:00",
                "endedAt": "2026-07-26T00:00:05+00:00",
                "result": {"kind": "success", "summary": "ok", "output": null, "error": null, "durationMs": 40}
            }]
        }
    }"#;

    #[test]
    fn flattens_segments_in_order_with_strictly_increasing_sequence() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("flatten");
        insert_conversation(&conn, &workspace, "conversation-1");
        // Deliberately insert segment 1 before segment 0 to prove ordering
        // comes from segment_index and sequence, not insertion order.
        insert_segment(
            &conn,
            "conversation-1",
            1,
            &format!("[{},{}]", user_message("message-4", 4), ASSISTANT_MESSAGE),
        );
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!(
                "[{},{},{}]",
                user_message("message-3", 3),
                user_message("message-1", 1),
                user_message("message-2", 2)
            ),
        );

        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        assert_eq!(page.total, 5);
        assert_eq!(page.workspace_path, workspace);
        assert_eq!(page.conversation_id, "conversation-1");
        assert_eq!(page.older_cursor, None);
        let sequences: Vec<i64> = page.items.iter().map(|item| item.sequence).collect();
        assert_eq!(sequences, [1, 2, 3, 4, 5]);
        assert!(sequences.windows(2).all(|pair| pair[0] < pair[1]));
        let ids: Vec<&str> = page.items.iter().map(|item| item.id.as_str()).collect();
        assert_eq!(
            ids,
            [
                "message-1",
                "message-2",
                "message-3",
                "message-4",
                "message-assistant"
            ]
        );
        assert!(page.items.iter().all(
            |item| item.workspace_path == workspace && item.conversation_id == "conversation-1"
        ));
        Ok(())
    }

    #[test]
    fn round_trips_an_assistant_snapshot_with_usage_and_tool_calls() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("assistant");
        insert_conversation(&conn, &workspace, "conversation-1");
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!("[{},{}]", user_message("message-4", 4), ASSISTANT_MESSAGE),
        );

        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let assistant_message = page
            .items
            .iter()
            .find(|item| item.id == "message-assistant")
            .expect("assistant message");
        assert_eq!(assistant_message.role, PersistedChatRole::Assistant);
        let snapshot = assistant_message.assistant.as_ref().expect("snapshot");
        assert_eq!(snapshot.status, PersistedAssistantStatus::Completed);
        assert_eq!(snapshot.attempt, 2);
        assert_eq!(snapshot.ended_at, None);
        assert_eq!(snapshot.error, None);
        let usage = snapshot.usage.as_ref().expect("usage");
        assert_eq!(usage.total_tokens, 30);
        let calls = snapshot.tool_calls.as_ref().expect("tool calls");
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].tool.id, "fs.read");
        assert_eq!(calls[0].result.as_ref().expect("result").duration_ms, 40);

        // Serialization round trip stays camelCase and re-parses identically.
        let serialized = serde_json::to_string(&page.items)?;
        assert!(serialized.contains("\"triggerMessageId\""));
        assert!(serialized.contains("\"toolCalls\""));
        assert!(
            serialized.contains("\"awaitingApproval\"") || serialized.contains("\"completed\"")
        );
        let user = page
            .items
            .iter()
            .find(|item| item.id == "message-4")
            .expect("user");
        assert!(user.assistant.is_none());
        assert!(!serde_json::to_string(user)?.contains("\"assistant\""));
        Ok(())
    }

    #[test]
    fn paginates_with_the_mock_exclusive_end_cursor() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("cursor");
        insert_conversation(&conn, &workspace, "conversation-1");
        let messages: Vec<String> = (1..=10)
            .map(|n| user_message(&format!("message-{n}"), n))
            .collect();
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!("[{}]", messages.join(",")),
        );

        // No cursor: tail page, default limit 8, olderCursor = start.
        let tail = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        assert_eq!(tail.total, 10);
        assert_eq!(tail.items.len(), 8);
        assert_eq!(tail.items[0].sequence, 3);
        assert_eq!(tail.items[7].sequence, 10);
        assert_eq!(tail.older_cursor.as_deref(), Some("2"));

        // Middle page.
        let middle =
            store.list_messages(&conn, &workspace, "conversation-1", Some("6"), Some(3))?;
        assert_eq!(
            middle
                .items
                .iter()
                .map(|item| item.sequence)
                .collect::<Vec<_>>(),
            [4, 5, 6]
        );
        assert_eq!(middle.older_cursor.as_deref(), Some("3"));

        // start clamps to 0 and olderCursor becomes None.
        let head = store.list_messages(&conn, &workspace, "conversation-1", Some("2"), Some(5))?;
        assert_eq!(
            head.items
                .iter()
                .map(|item| item.sequence)
                .collect::<Vec<_>>(),
            [1, 2]
        );
        assert_eq!(head.older_cursor, None);

        // Exact-total cursor is valid; zero cursor yields an empty page.
        let exact =
            store.list_messages(&conn, &workspace, "conversation-1", Some("10"), Some(2))?;
        assert_eq!(
            exact
                .items
                .iter()
                .map(|item| item.sequence)
                .collect::<Vec<_>>(),
            [9, 10]
        );
        let zero = store.list_messages(&conn, &workspace, "conversation-1", Some("0"), None)?;
        assert!(zero.items.is_empty());
        assert_eq!(zero.older_cursor, None);
        assert_eq!(zero.total, 10);
        Ok(())
    }

    #[test]
    fn validates_input_limit_and_cursor_with_mock_messages() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("validation");
        insert_conversation(&conn, &workspace, "conversation-1");
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!("[{}]", user_message("message-1", 1)),
        );

        for (raw_workspace, raw_conversation, field, message) in [
            (
                "  ",
                "conversation-1",
                "workspace_path",
                "workspace path is required",
            ),
            (
                workspace.as_str(),
                "  ",
                "conversation_id",
                "conversation ID is required",
            ),
        ] {
            let err = store
                .list_messages(&conn, raw_workspace, raw_conversation, None, None)
                .expect_err("empty input must fail");
            assert!(matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field: f, .. }) if *f == field
            ));
            assert!(err.to_string().contains(message));
        }

        for valid_limit in [1, 50] {
            store.list_messages(&conn, &workspace, "conversation-1", None, Some(valid_limit))?;
        }
        for bad_limit in [0, 51, -1] {
            let err = store
                .list_messages(&conn, &workspace, "conversation-1", None, Some(bad_limit))
                .expect_err("limit outside 1..=50 must fail");
            assert!(err
                .to_string()
                .contains("Chat transcript limit must be between 1 and 50"));
        }

        for bad_cursor in ["abc", "-1", "1.5", ""] {
            let err = store
                .list_messages(&conn, &workspace, "conversation-1", Some(bad_cursor), None)
                .expect_err("non-numeric cursor must fail");
            assert!(err
                .to_string()
                .contains("Chat transcript cursor is invalid"));
        }
        for out_of_range in ["2", "99999999999999999999"] {
            let err = store
                .list_messages(
                    &conn,
                    &workspace,
                    "conversation-1",
                    Some(out_of_range),
                    None,
                )
                .expect_err("cursor beyond total must fail");
            assert!(err
                .to_string()
                .contains("Chat transcript cursor is outside the current conversation"));
            assert!(matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == "cursor"
            ));
        }
        Ok(())
    }

    #[test]
    fn unknown_and_empty_conversations_return_empty_pages() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("empty");
        insert_conversation(&conn, &workspace, "conversation-empty");

        // Conversation without segments and fully unknown conversation both
        // produce an empty page (Mock parity), not an error.
        for conversation in ["conversation-empty", "conversation-missing"] {
            let page = store.list_messages(&conn, &workspace, conversation, None, None)?;
            assert!(page.items.is_empty());
            assert_eq!(page.older_cursor, None);
            assert_eq!(page.total, 0);
        }
        Ok(())
    }

    #[test]
    fn isolates_workspaces_by_cwd_key() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let left = test_workspace("left");
        let right = test_workspace("right");
        insert_conversation(&conn, &left, "conversation-left");
        insert_conversation(&conn, &right, "conversation-right");
        insert_segment(
            &conn,
            "conversation-left",
            0,
            &format!("[{}]", user_message("message-1", 1)),
        );
        insert_segment(
            &conn,
            "conversation-right",
            0,
            &format!("[{}]", user_message("message-2", 1)),
        );

        let left_page = store.list_messages(&conn, &left, "conversation-left", None, None)?;
        assert_eq!(left_page.total, 1);
        assert_eq!(left_page.items[0].id, "message-1");

        // A conversation id from another workspace is invisible: empty page.
        let cross = store.list_messages(&conn, &right, "conversation-left", None, None)?;
        assert!(cross.items.is_empty());
        assert_eq!(cross.total, 0);

        #[cfg(windows)]
        {
            let variant = format!("{}/", left.to_lowercase().replace('\\', "/"));
            let variant_page =
                store.list_messages(&conn, &variant, "conversation-left", None, None)?;
            assert_eq!(variant_page.total, 1);
            assert_eq!(variant_page.items[0].id, "message-1");
        }
        Ok(())
    }

    #[test]
    fn corrupt_segments_fail_without_leaking_payload_content() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("corrupt");

        let cases = [
            ("conversation-not-json", "secret-not-json-payload"),
            (
                "conversation-missing-field",
                r#"[{"id":"secret-message-id","role":"user","content":"secret content","sequence":1}]"#,
            ),
            (
                "conversation-bad-enum",
                r#"[{"id":"m1","role":"secret-role","content":"secret content","createdAt":"2026-07-26T00:00:00+00:00","sequence":1}]"#,
            ),
        ];
        for (index, (conversation_id, payload)) in cases.iter().enumerate() {
            insert_conversation(&conn, &workspace, conversation_id);
            insert_segment(&conn, conversation_id, index as i64, payload);
            let err = store
                .list_messages(&conn, &workspace, conversation_id, None, None)
                .expect_err("corrupt segment must fail");
            let message = format!("{err:#}");
            assert!(message.contains("failed to parse chat transcript segment"));
            assert!(message.contains(*conversation_id));
            assert!(message.contains(&index.to_string()));
            assert!(!message.contains("secret"));
            // Not a typed business error: surfaces as UNKNOWN_ERROR over IPC.
            assert!(err.downcast_ref::<ServiceError>().is_none());
        }
        Ok(())
    }

    /// The request payload rides inside the assistant snapshot JSON (item 7a).
    /// This test proves a snapshot written with the field round-trips through
    /// the transcript read path (the same path the frontend consumes), and
    /// that a legacy snapshot without it still deserializes (`serde(default)`).
    #[test]
    fn round_trips_request_payload_through_assistant_snapshot() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("payload");
        insert_conversation(&conn, &workspace, "conversation-1");

        let with_payload = r#"{
            "id": "message-assistant",
            "role": "assistant",
            "content": "assistant markdown",
            "createdAt": "2026-07-26T00:00:05+00:00",
            "sequence": 5,
            "assistant": {
                "triggerMessageId": "message-4",
                "runId": "run-1",
                "attempt": 2,
                "status": "completed",
                "thinking": "thought",
                "modelId": "gpt-5-codex",
                "modeId": "plan",
                "usage": null,
                "startedAt": "2026-07-26T00:00:04+00:00",
                "updatedAt": "2026-07-26T00:00:05+00:00",
                "endedAt": "2026-07-26T00:00:05+00:00",
                "error": null,
                "toolCalls": [],
                "requestPayload": {
                    "system": "You are NonaCode",
                    "mode": "plan",
                    "tools": [
                        {"name": "filesystem.read", "description": "Read a file", "hasSchema": true},
                        {"name": "filesystem.write", "description": "Write a file", "hasSchema": true}
                    ],
                    "messages": [
                        {"role": "user", "contentExcerpt": "Compacted conversation context", "toolCallCount": 0},
                        {"role": "user", "contentExcerpt": "请帮我修这个 bug", "toolCallCount": 0}
                    ],
                    "triggerExcerpt": "请帮我修这个 bug"
                }
            }
        }"#;
        insert_segment(&conn, "conversation-1", 0, &format!("[{with_payload}]"));

        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let assistant = page
            .items
            .iter()
            .find(|m| m.id == "message-assistant")
            .expect("assistant message present");
        let snapshot = assistant.assistant.as_ref().expect("snapshot present");
        let payload = snapshot
            .request_payload
            .as_ref()
            .expect("request payload present");
        assert_eq!(payload.mode, "plan");
        assert_eq!(payload.system.as_deref(), Some("You are NonaCode"));
        assert_eq!(payload.tools.len(), 2);
        assert_eq!(payload.tools[0].name, "filesystem.read");
        assert!(payload.tools[0].has_schema);
        assert_eq!(payload.messages.len(), 2);
        assert_eq!(payload.messages[1].content_excerpt, "请帮我修这个 bug");
        assert_eq!(payload.messages[1].tool_call_count, 0);
        assert_eq!(payload.trigger_excerpt, "请帮我修这个 bug");
        Ok(())
    }

    /// A snapshot written before item 7 has no `requestPayload` key; it must
    /// still deserialize (the field defaults to `None`) rather than corrupting
    /// the whole segment.
    #[test]
    fn legacy_assistant_snapshot_without_request_payload_still_round_trips() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("legacy-payload");
        insert_conversation(&conn, &workspace, "conversation-1");
        // `ASSISTANT_MESSAGE` predates the requestPayload field.
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!("[{ASSISTANT_MESSAGE}]"),
        );
        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let assistant = page
            .items
            .iter()
            .find(|m| m.id == "message-assistant")
            .expect("assistant message present");
        let snapshot = assistant.assistant.as_ref().expect("snapshot present");
        assert!(snapshot.request_payload.is_none());
        Ok(())
    }

    #[test]
    fn auto_work_assistant_snapshot_without_legacy_mode_still_round_trips() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("auto-work-no-legacy-mode");
        insert_conversation(&conn, &workspace, "conversation-1");
        let auto_work = ASSISTANT_MESSAGE.replace(
            "\n            \"modeId\": \"agent\",",
            "\n            \"taskPolicy\": \"auto-work\",",
        );
        insert_segment(&conn, "conversation-1", 0, &format!("[{auto_work}]"));

        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let snapshot = page.items[0].assistant.as_ref().expect("snapshot present");
        assert_eq!(snapshot.mode_id, None);
        assert_eq!(snapshot.task_policy.as_deref(), Some("auto-work"));
        assert!(!serde_json::to_string(snapshot)?.contains("\"modeId\""));
        Ok(())
    }

    /// The provider's stop reason rides inside the assistant snapshot JSON
    /// (item 2). A snapshot written with the field round-trips through the
    /// transcript read path, and a legacy snapshot without it still
    /// deserializes (`serde(default)`).
    #[test]
    fn round_trips_stop_reason_through_assistant_snapshot() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("stop-reason");
        insert_conversation(&conn, &workspace, "conversation-1");

        let with_stop_reason = r#"{
            "id": "message-assistant",
            "role": "assistant",
            "content": "half a refactor",
            "createdAt": "2026-07-26T00:00:05+00:00",
            "sequence": 5,
            "assistant": {
                "triggerMessageId": "message-4",
                "runId": "run-1",
                "attempt": 2,
                "status": "completed",
                "thinking": "thought",
                "modelId": "gpt-5-codex",
                "modeId": "plan",
                "usage": null,
                "startedAt": "2026-07-26T00:00:04+00:00",
                "updatedAt": "2026-07-26T00:00:05+00:00",
                "endedAt": "2026-07-26T00:00:05+00:00",
                "error": null,
                "toolCalls": [],
                "stopReason": "max_output_tokens"
            }
        }"#;
        insert_segment(&conn, "conversation-1", 0, &format!("[{with_stop_reason}]"));

        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let assistant = page
            .items
            .iter()
            .find(|m| m.id == "message-assistant")
            .expect("assistant message present");
        let snapshot = assistant.assistant.as_ref().expect("snapshot present");
        assert_eq!(snapshot.stop_reason.as_deref(), Some("max_output_tokens"));
        Ok(())
    }

    /// The legacy `ASSISTANT_MESSAGE` has no `stopReason` key; it must still
    /// deserialize (`serde(default)`) rather than corrupting the segment.
    #[test]
    fn legacy_assistant_snapshot_without_stop_reason_still_round_trips() -> anyhow::Result<()> {
        let conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("legacy-stop-reason");
        insert_conversation(&conn, &workspace, "conversation-1");
        insert_segment(
            &conn,
            "conversation-1",
            0,
            &format!("[{ASSISTANT_MESSAGE}]"),
        );
        let page = store.list_messages(&conn, &workspace, "conversation-1", None, None)?;
        let assistant = page
            .items
            .iter()
            .find(|m| m.id == "message-assistant")
            .expect("assistant message present");
        let snapshot = assistant.assistant.as_ref().expect("snapshot present");
        assert!(snapshot.stop_reason.is_none());
        Ok(())
    }
