//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use std::path::Path;

    use rusqlite::{params, Connection};

    use super::{conversation_title_from_first_message, ConversationCatalogStore};
    use crate::{db::migrations::chat_history_migrations, services::error::ServiceError};

    #[test]
    fn conversation_title_from_first_message_trims_and_truncates() {
        assert_eq!(
            conversation_title_from_first_message("  移除右侧边栏重复的工具选项  "),
            "移除右侧边栏重复的工具选项"
        );
        assert_eq!(
            conversation_title_from_first_message("hello\n\nworld"),
            "hello world"
        );
        assert_eq!(conversation_title_from_first_message("   "), "新建会话");
        let long = format!(
            "围绕当前功能继续头脑风暴，收敛到可实现的 MVP 步骤并且补充更多细节{}",
            "。".repeat(20)
        );
        let title = conversation_title_from_first_message(&long);
        assert_eq!(title.chars().count(), 41);
        assert!(title.ends_with('…'));
        assert!(title.starts_with("围绕当前功能继续头脑风暴"));
    }

    fn migrated_connection() -> anyhow::Result<Connection> {
        let mut conn = Connection::open_in_memory()?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        chat_history_migrations().to_latest(&mut conn)?;
        Ok(conn)
    }

    fn test_store() -> ConversationCatalogStore {
        ConversationCatalogStore::new(Path::new("chat-history.sqlite3"))
    }

    fn test_workspace(name: &str) -> String {
        std::env::temp_dir()
            .join("nonacode-conversation-tests")
            .join(name)
            .to_string_lossy()
            .into_owned()
    }

    fn set_updated_at(conn: &Connection, conversation_id: &str, updated_at: &str) {
        conn.execute(
            "UPDATE chatHistory SET updated_at = ?2 WHERE id = ?1",
            params![conversation_id, updated_at],
        )
        .expect("set updated_at");
    }

    #[test]
    fn create_defaults_and_round_trips() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("create");

        let created = store.create(&mut conn, &workspace, None)?;
        assert_eq!(created.title, "新建会话");
        assert_eq!(created.preview, "从这里开始新的工作记录");
        assert_eq!(created.workspace_path, workspace);
        assert!(!created.pinned);
        assert_eq!(created.unread_count, 0);
        assert_eq!(created.share_state, "private");
        assert_eq!(created.created_at, created.updated_at);

        let page = store.list(&conn, &workspace, None, None)?;
        assert_eq!(page.total, 1);
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].id, created.id);
        assert_eq!(page.active_conversation_id.as_deref(), Some(&*created.id));
        assert_eq!(page.next_cursor, None);

        let titled = store.create(&mut conn, &workspace, Some("  自定义标题  "))?;
        assert_eq!(titled.title, "自定义标题");
        Ok(())
    }

    #[test]
    fn create_rejects_explicit_empty_title() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("empty-title");

        let err = store
            .create(&mut conn, &workspace, Some("   "))
            .expect_err("empty title must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "title"
        ));
        let err = store
            .create(&mut conn, "  ", None)
            .expect_err("empty workspace path must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "workspace_path"
        ));
        Ok(())
    }

    #[test]
    fn list_paginates_with_offset_cursor_and_mock_sort_order() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("pagination");

        let a = store.create(&mut conn, &workspace, Some("A"))?;
        let b = store.create(&mut conn, &workspace, Some("B"))?;
        let c = store.create(&mut conn, &workspace, Some("C"))?;
        let d = store.create(&mut conn, &workspace, Some("D"))?;
        let e = store.create(&mut conn, &workspace, Some("E"))?;
        set_updated_at(&conn, &a.id, "2026-07-20T00:00:00+00:00");
        set_updated_at(&conn, &b.id, "2026-07-21T00:00:00+00:00");
        set_updated_at(&conn, &c.id, "2026-07-22T00:00:00+00:00");
        set_updated_at(&conn, &d.id, "2026-07-23T00:00:00+00:00");
        set_updated_at(&conn, &e.id, "2026-07-24T00:00:00+00:00");
        store.set_pinned(&mut conn, &workspace, &a.id, true)?;
        set_updated_at(&conn, &a.id, "2026-07-20T00:00:00+00:00");

        // Pinned first, then updated_at DESC. Default page size 4.
        let first = store.list(&conn, &workspace, None, None)?;
        assert_eq!(first.total, 5);
        assert_eq!(
            first
                .items
                .iter()
                .map(|item| item.title.as_str())
                .collect::<Vec<_>>(),
            ["A", "E", "D", "C"]
        );
        assert_eq!(first.next_cursor.as_deref(), Some("4"));

        let second = store.list(&conn, &workspace, Some("4"), None)?;
        assert_eq!(
            second
                .items
                .iter()
                .map(|item| item.title.as_str())
                .collect::<Vec<_>>(),
            ["B"]
        );
        assert_eq!(second.next_cursor, None);

        // Exact-end cursor is valid and yields an empty page.
        let end = store.list(&conn, &workspace, Some("5"), None)?;
        assert!(end.items.is_empty());
        assert_eq!(end.next_cursor, None);
        Ok(())
    }

    #[test]
    fn list_validates_limit_and_cursor() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("list-validation");
        store.create(&mut conn, &workspace, Some("Only"))?;

        for bad_limit in [0, 51, -1] {
            let err = store
                .list(&conn, &workspace, None, Some(bad_limit))
                .expect_err("limit outside 1..=50 must fail");
            assert!(err
                .to_string()
                .contains("Conversation page limit must be between 1 and 50"));
        }

        for bad_cursor in ["abc", "-1", "1.5", ""] {
            let err = store
                .list(&conn, &workspace, Some(bad_cursor), None)
                .expect_err("non-numeric cursor must fail");
            assert!(err.to_string().contains("Conversation cursor is invalid"));
        }

        let err = store
            .list(&conn, &workspace, Some("2"), None)
            .expect_err("cursor beyond total must fail");
        assert!(err
            .to_string()
            .contains("Conversation cursor is outside the current catalog"));
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "cursor"
        ));

        // Unknown workspace behaves like an empty catalog rather than failing.
        let unknown = store.list(&conn, &test_workspace("missing"), None, None)?;
        assert_eq!(unknown.total, 0);
        assert!(unknown.items.is_empty());
        assert_eq!(unknown.active_conversation_id, None);
        Ok(())
    }

    #[test]
    fn select_sets_active_and_resets_unread_idempotently() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("select");
        let first = store.create(&mut conn, &workspace, Some("First"))?;
        let second = store.create(&mut conn, &workspace, Some("Second"))?;
        conn.execute(
            "UPDATE chatHistory SET unread_count = 3 WHERE id = ?1",
            params![first.id],
        )?;

        let selected = store.select(&mut conn, &workspace, &first.id)?;
        assert_eq!(selected.id, first.id);
        assert_eq!(selected.unread_count, 0);
        let page = store.list(&conn, &workspace, None, None)?;
        assert_eq!(page.active_conversation_id.as_deref(), Some(&*first.id));

        // Selecting the already-active conversation is idempotent.
        let reselected = store.select(&mut conn, &workspace, &first.id)?;
        assert_eq!(reselected.unread_count, 0);

        let err = store
            .select(&mut conn, &workspace, "missing-conversation")
            .expect_err("missing conversation must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
        ));
        assert!(err
            .to_string()
            .contains("Conversation not found: missing-conversation"));
        let _ = second;
        Ok(())
    }

    #[test]
    fn rename_pin_share_bump_updated_at() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("mutations");
        let created = store.create(&mut conn, &workspace, Some("Original"))?;
        set_updated_at(&conn, &created.id, "2020-01-01T00:00:00+00:00");

        let renamed = store.rename(&mut conn, &workspace, &created.id, "  Renamed  ")?;
        assert_eq!(renamed.title, "Renamed");
        assert!(renamed.updated_at.as_str() > "2020-01-01T00:00:00+00:00");

        set_updated_at(&conn, &created.id, "2020-01-01T00:00:00+00:00");
        let pinned = store.set_pinned(&mut conn, &workspace, &created.id, true)?;
        assert!(pinned.pinned);
        assert!(pinned.updated_at.as_str() > "2020-01-01T00:00:00+00:00");
        let unpinned = store.set_pinned(&mut conn, &workspace, &created.id, false)?;
        assert!(!unpinned.pinned);

        set_updated_at(&conn, &created.id, "2020-01-01T00:00:00+00:00");
        let shared = store.set_shared(&mut conn, &workspace, &created.id, true)?;
        assert_eq!(shared.share_state, "shared");
        assert!(shared.updated_at.as_str() > "2020-01-01T00:00:00+00:00");
        // Re-sharing keeps a single share row.
        store.set_shared(&mut conn, &workspace, &created.id, true)?;
        let share_rows: i64 = conn.query_row(
            "SELECT COUNT(*) FROM chatHistoryShare WHERE conversation_id = ?1",
            params![created.id],
            |row| row.get(0),
        )?;
        assert_eq!(share_rows, 1);
        let unshared = store.set_shared(&mut conn, &workspace, &created.id, false)?;
        assert_eq!(unshared.share_state, "private");
        let share_rows: i64 = conn.query_row(
            "SELECT COUNT(*) FROM chatHistoryShare WHERE conversation_id = ?1",
            params![created.id],
            |row| row.get(0),
        )?;
        assert_eq!(share_rows, 0);

        let err = store
            .rename(&mut conn, &workspace, &created.id, "   ")
            .expect_err("empty rename title must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "title"
        ));
        for result in [
            store.rename(&mut conn, &workspace, "missing", "Title"),
            store.set_pinned(&mut conn, &workspace, "missing", true),
            store.set_shared(&mut conn, &workspace, "missing", true),
        ] {
            let err = result.expect_err("missing conversation must fail");
            assert!(matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
            ));
        }
        Ok(())
    }

    #[test]
    fn delete_cascades_and_recomputes_active() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("delete");
        let keep = store.create(&mut conn, &workspace, Some("Keep"))?;
        let target = store.create(&mut conn, &workspace, Some("Target"))?;
        set_updated_at(&conn, &keep.id, "2026-07-20T00:00:00+00:00");
        set_updated_at(&conn, &target.id, "2026-07-21T00:00:00+00:00");

        conn.execute(
            "INSERT INTO chatHistorySegment (
                conversation_id, segment_index, segment_id, messages_json,
                message_count, created_at, updated_at
            ) VALUES (?1, 0, 'segment-1', '[]', 0, ?2, ?2)",
            params![target.id, "2026-07-21T00:00:00+00:00"],
        )?;
        conn.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index, message_id,
                role, title, cwd, body, created_at, updated_at
            ) VALUES (?1, 0, 'segment-1', 0, 'message-1', 'user', 'Target', ?2, 'body', ?3, ?3)",
            params![target.id, workspace, "2026-07-21T00:00:00+00:00"],
        )?;
        conn.execute(
            "INSERT INTO chatHistorySegmentFts (
                conversation_id, segment_index, segment_id, title, cwd, body,
                created_at, updated_at
            ) VALUES (?1, 0, 'segment-1', 'Target', ?2, 'summary body', ?3, ?3)",
            params![target.id, workspace, "2026-07-21T00:00:00+00:00"],
        )?;
        conn.execute(
            "INSERT INTO chatHistoryFtsSegmentIndex (
                conversation_id, segment_index, segment_updated_at,
                conversation_updated_at, indexed_at
            ) VALUES (?1, 0, ?2, ?2, ?2)",
            params![target.id, "2026-07-21T00:00:00+00:00"],
        )?;
        store.set_shared(&mut conn, &workspace, &target.id, true)?;
        store.select(&mut conn, &workspace, &target.id)?;

        let result = store.delete(&mut conn, &workspace, &target.id)?;
        assert_eq!(result.removed_conversation_id, target.id);
        assert_eq!(result.active_conversation_id.as_deref(), Some(&*keep.id));
        for table in [
            "chatHistorySegment",
            "chatHistoryMessageFts",
            "chatHistorySegmentFts",
            "chatHistoryFtsSegmentIndex",
            "chatHistoryShare",
            "chatHistoryActiveConversation",
        ] {
            let count: i64 = conn.query_row(
                &format!("SELECT COUNT(*) FROM {table} WHERE conversation_id = ?1"),
                params![target.id],
                |row| row.get(0),
            )?;
            assert_eq!(count, 0, "expected {table} rows to be removed");
        }
        let page = store.list(&conn, &workspace, None, None)?;
        assert_eq!(page.active_conversation_id.as_deref(), Some(&*keep.id));

        // Deleting the last conversation clears the active pointer.
        let final_result = store.delete(&mut conn, &workspace, &keep.id)?;
        assert_eq!(final_result.active_conversation_id, None);
        let page = store.list(&conn, &workspace, None, None)?;
        assert_eq!(page.total, 0);
        assert_eq!(page.active_conversation_id, None);

        let err = store
            .delete(&mut conn, &workspace, &keep.id)
            .expect_err("second delete must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { .. })
        ));
        Ok(())
    }

    #[test]
    fn delete_of_inactive_conversation_keeps_current_active() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("delete-inactive");
        let first = store.create(&mut conn, &workspace, Some("First"))?;
        let second = store.create(&mut conn, &workspace, Some("Second"))?;
        store.select(&mut conn, &workspace, &second.id)?;

        let result = store.delete(&mut conn, &workspace, &first.id)?;
        assert_eq!(result.active_conversation_id.as_deref(), Some(&*second.id));
        Ok(())
    }

    #[test]
    fn returned_summaries_echo_the_requested_workspace_display_path() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = test_store();
        let workspace = test_workspace("display-path");
        let stored_alias = format!("{workspace}{}", std::path::MAIN_SEPARATOR);
        let created = store.create(&mut conn, &stored_alias, Some("Aliased"))?;
        assert_eq!(created.workspace_path, stored_alias);

        let page = store.list(&conn, &workspace, None, None)?;
        assert_eq!(page.workspace_path, workspace);
        assert_eq!(page.items[0].workspace_path, workspace);

        let selected = store.select(&mut conn, &workspace, &created.id)?;
        assert_eq!(selected.workspace_path, workspace);
        let renamed = store.rename(&mut conn, &workspace, &created.id, "Renamed")?;
        assert_eq!(renamed.workspace_path, workspace);
        let pinned = store.set_pinned(&mut conn, &workspace, &created.id, true)?;
        assert_eq!(pinned.workspace_path, workspace);
        let shared = store.set_shared(&mut conn, &workspace, &created.id, true)?;
        assert_eq!(shared.workspace_path, workspace);
        Ok(())
    }

    #[test]
    fn workspaces_are_isolated_by_cwd_key() -> anyhow::Result<()> {
        let mut conn = migrated_connection()?;
        let store = test_store();
        let left = test_workspace("left");
        let right = test_workspace("right");
        let left_conversation = store.create(&mut conn, &left, Some("Left"))?;
        store.create(&mut conn, &right, Some("Right"))?;

        let left_page = store.list(&conn, &left, None, None)?;
        assert_eq!(left_page.total, 1);
        assert_eq!(left_page.items[0].title, "Left");
        let right_page = store.list(&conn, &right, None, None)?;
        assert_eq!(right_page.total, 1);
        assert_eq!(right_page.items[0].title, "Right");

        // Scoped mutations cannot reach another workspace's conversation.
        let err = store
            .select(&mut conn, &right, &left_conversation.id)
            .expect_err("cross-workspace select must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { .. })
        ));
        let err = store
            .delete(&mut conn, &right, &left_conversation.id)
            .expect_err("cross-workspace delete must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { .. })
        ));

        #[cfg(windows)]
        {
            let variant = format!("{}/", left.to_lowercase().replace('\\', "/"));
            let variant_page = store.list(&conn, &variant, None, None)?;
            assert_eq!(variant_page.total, 1);
            assert_eq!(variant_page.items[0].title, "Left");
            let selected = store.select(&mut conn, &variant, &left_conversation.id)?;
            assert_eq!(selected.id, left_conversation.id);
        }
        Ok(())
    }
