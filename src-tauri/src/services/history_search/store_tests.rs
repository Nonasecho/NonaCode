//! Unit tests for the store in this directory, split out of `store.rs` (#11).
//!
//! Declared from `store.rs` via `#[path]`, so `super` is still the store module and the
//! `use super::*` in here resolves exactly as it did inline.

use super::*;
use rusqlite::Connection;

fn test_workspace(name: &str) -> String {
    std::env::temp_dir()
        .join("nonacode-history-search-tests")
        .join(name)
        .to_string_lossy()
        .into_owned()
}

fn test_cwd_key(workspace: &str) -> String {
    workspace_path_key(workspace).unwrap()
}

fn setup_test_db() -> Arc<Mutex<Connection>> {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.pragma_update(None, "foreign_keys", "ON")
        .expect("enable foreign_keys pragma on test db");
    crate::db::migrations::chat_history_migrations()
        .to_latest(&mut conn)
        .expect("apply chat_history migrations on in-memory test db");
    Arc::new(Mutex::new(conn))
}

/// Inserts a chatHistory row with all NOT NULL production columns populated.
/// `provider_id` and `model` use test defaults since history_search queries
/// do not exercise them.
#[allow(clippy::too_many_arguments)]
fn seed_conversation(
    conn: &Connection,
    id: &str,
    cwd: &str,
    cwd_key: &str,
    title: &str,
    created_at: &str,
    updated_at: &str,
) {
    conn.execute(
        "INSERT INTO chatHistory \
         (id, title, provider_id, model, session_id, cwd, cwd_key, \
          context_meta_json, active_segment_index, total_segment_count, \
          total_message_count, is_pinned, pinned_at, created_at, updated_at) \
         VALUES (?1, ?2, 'test-provider', 'test-model', NULL, ?3, ?4, \
                 NULL, 0, 0, 0, 0, NULL, ?5, ?6)",
        params![id, title, cwd, cwd_key, created_at, updated_at],
    )
    .expect("insert chatHistory row");
}

/// Inserts a chatHistorySegment row matching the production schema
/// (no `id`, no `cwd` — those columns do not exist in `002_chathistory_segment.sql`).
fn seed_segment(conn: &Connection, row: &SegmentSeed<'_>) {
    conn.execute(
        "INSERT INTO chatHistorySegment \
         (conversation_id, segment_index, segment_id, summary_json, \
          messages_json, message_count, created_at, updated_at) \
         VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7)",
        params![
            row.conversation_id,
            row.segment_index,
            row.segment_id,
            row.messages_json,
            row.message_count,
            row.created_at,
            row.updated_at
        ],
    )
    .expect("insert chatHistorySegment row");
}

/// Bundle of SegmentSeed fields, kept short to keep `seed_segment` arg-list
/// under clippy's `too_many_arguments` threshold.
struct SegmentSeed<'a> {
    conversation_id: &'a str,
    segment_index: i64,
    segment_id: &'a str,
    messages_json: &'a str,
    message_count: i64,
    created_at: &'a str,
    updated_at: &'a str,
}

#[test]
fn snippet_offsets_use_tag_free_utf16_code_units() {
    for (raw, text, match_start, match_end) in [
        ("Hello <mark>world</mark>", "Hello world", 6, 11),
        ("前缀<mark>世界</mark>后", "前缀世界后", 2, 4),
        ("A😀<mark>rocket</mark>", "A😀rocket", 3, 9),
        ("A <mark>😀</mark> B", "A 😀 B", 2, 4),
    ] {
        let snippet = parse_snippet(raw);
        assert_eq!(snippet.text, text);
        assert_eq!(snippet.match_start, match_start);
        assert_eq!(snippet.match_end, match_end);
    }
}

#[test]
fn test_search_happy_path() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = test_workspace("search-happy");
    let cwd_key = test_cwd_key(&workspace);

    // Insert test data
    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace,
            &cwd_key,
            "Test Conversation",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        c.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index,
                message_id, role, title, cwd, cwd_key, body, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                "conv1",
                0,
                "seg1",
                0,
                "msg1",
                "user",
                "Test Conversation",
                &workspace,
                &cwd_key,
                "Hello world",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z"
            ],
        )
        .unwrap();
        seed_segment(
            &c,
            &SegmentSeed {
                conversation_id: "conv1",
                segment_index: 0,
                segment_id: "seg1",
                messages_json: r#"[{"id":"msg1","role":"user","content":"Hello world","createdAt":"2024-01-01T00:00:00Z","sequence":7}]"#,
                message_count: 1,
                created_at: "2024-01-01T00:00:00Z",
                updated_at: "2024-01-01T00:00:00Z",
            },
        );
    }

    let result = store.search(&workspace, "world", None, None, None).unwrap();

    assert_eq!(result.workspace_path, workspace);
    assert_eq!(result.query, "world");
    assert_eq!(result.total, 1);
    assert_eq!(result.items.len(), 1);
    assert_eq!(result.items[0].message_id, "msg1");
    assert_eq!(result.items[0].conversation_title, "Test Conversation");
    assert_eq!(result.items[0].role, "user");
    assert_eq!(result.items[0].locator.sequence, 7);
    assert!(result.items[0].snippet.text.contains("world"));
    assert_eq!(result.next_cursor, None);
}

#[test]
fn test_search_validation_workspace_required() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn);

    let result = store.search("", "query", None, None, None);
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().to_string(),
        "workspace path is required"
    );
}

#[test]
fn test_search_validation_query_required() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn);

    let result = store.search(&test_workspace("test"), "", None, None, None);
    assert!(result.is_err());
    assert_eq!(result.unwrap_err().to_string(), "search query is required");
}

#[test]
fn test_search_validation_limit_bounds() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn);

    let result = store.search(&test_workspace("test"), "query", None, None, Some(0));
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().to_string(),
        "History search limit must be between 1 and 50"
    );

    let result = store.search(&test_workspace("test"), "query", None, None, Some(51));
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().to_string(),
        "History search limit must be between 1 and 50"
    );
}

#[test]
fn test_search_validation_cursor_invalid() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn);

    let result = store.search(&test_workspace("test"), "query", None, Some("abc"), None);
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().to_string(),
        "History search cursor is invalid"
    );
}

#[test]
fn test_search_validation_cursor_out_of_range() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = test_workspace("test");
    let cwd_key = test_cwd_key(&workspace);

    // Insert one result
    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace,
            &cwd_key,
            "Test",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );
        c.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index,
                message_id, role, title, cwd, cwd_key, body, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                "conv1",
                0,
                "seg1",
                0,
                "msg1",
                "user",
                "Test",
                &workspace,
                &cwd_key,
                "test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z"
            ],
        )
        .unwrap();
    }

    let result = store.search(&workspace, "test", None, Some("10"), None);
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().to_string(),
        "History search cursor is outside the current result set"
    );
}

#[test]
fn test_search_empty_fts() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn);

    let result = store
        .search(&test_workspace("test"), "query", None, None, None)
        .unwrap();
    assert_eq!(result.items.len(), 0);
    assert_eq!(result.total, 0);
    assert_eq!(result.next_cursor, None);
}

#[test]
fn test_search_pagination() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = test_workspace("test");
    let cwd_key = test_cwd_key(&workspace);

    // Insert multiple results
    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace,
            &cwd_key,
            "Test",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        for i in 0..5 {
            c.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index,
                    message_id, role, title, cwd, cwd_key, body, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    "conv1",
                    0,
                    "seg1",
                    i,
                    format!("msg{}", i),
                    "user",
                    "Test",
                    &workspace,
                    &cwd_key,
                    "test query",
                    "2024-01-01T00:00:00Z",
                    "2024-01-01T00:00:00Z"
                ],
            )
            .unwrap();
        }
    }

    // First page
    let page1 = store
        .search(&workspace, "query", None, None, Some(2))
        .unwrap();
    assert_eq!(page1.items.len(), 2);
    assert_eq!(page1.total, 5);
    assert_eq!(page1.next_cursor, Some("2".to_string()));

    // Second page
    let page2 = store
        .search(
            &workspace,
            "query",
            None,
            page1.next_cursor.as_deref(),
            Some(2),
        )
        .unwrap();
    assert_eq!(page2.items.len(), 2);
    assert_eq!(page2.total, 5);
    assert_eq!(page2.next_cursor, Some("4".to_string()));

    // Last page
    let page3 = store
        .search(
            &workspace,
            "query",
            None,
            page2.next_cursor.as_deref(),
            Some(2),
        )
        .unwrap();
    assert_eq!(page3.items.len(), 1);
    assert_eq!(page3.total, 5);
    assert_eq!(page3.next_cursor, None);
    assert_eq!(
        page1
            .items
            .iter()
            .chain(page2.items.iter())
            .chain(page3.items.iter())
            .map(|item| item.message_id.as_str())
            .collect::<Vec<_>>(),
        ["msg0", "msg1", "msg2", "msg3", "msg4"],
    );
}

#[test]
fn test_search_workspace_isolation() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace1 = test_workspace("workspace1");
    let workspace2 = test_workspace("workspace2");
    let cwd_key1 = test_cwd_key(&workspace1);
    let cwd_key2 = test_cwd_key(&workspace2);

    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace1,
            &cwd_key1,
            "Test1",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );
        seed_conversation(
            &c,
            "conv2",
            &workspace2,
            &cwd_key2,
            "Test2",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        c.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index,
                message_id, role, title, cwd, cwd_key, body, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                "conv1",
                0,
                "seg1",
                0,
                "msg1",
                "user",
                "Test1",
                &workspace1,
                &cwd_key1,
                "test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z"
            ],
        )
        .unwrap();

        c.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index,
                message_id, role, title, cwd, cwd_key, body, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                "conv2",
                0,
                "seg1",
                0,
                "msg2",
                "user",
                "Test2",
                &workspace2,
                &cwd_key2,
                "test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z"
            ],
        )
        .unwrap();
    }

    let result = store.search(&workspace1, "test", None, None, None).unwrap();
    assert_eq!(result.total, 1);
    assert_eq!(result.items[0].message_id, "msg1");
}

#[cfg(target_os = "windows")]
#[test]
fn test_search_workspace_isolation_windows_paths() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = "C:/Users/Test";
    let cwd_key = test_cwd_key(workspace);

    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            workspace,
            &cwd_key,
            "Test",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        // Insert with forward slash path (matches workspace normalization)
        c.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index,
                message_id, role, title, cwd, cwd_key, body, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                "conv1",
                0,
                "seg1",
                0,
                "msg1",
                "user",
                "Test",
                workspace,
                &cwd_key,
                "test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z"
            ],
        )
        .unwrap();
    }

    // Query with backslash path should match (Windows normalization)
    #[cfg(target_os = "windows")]
    {
        let result = store
            .search("C:\\Users\\Test", "test", None, None, None)
            .unwrap();
        assert_eq!(result.total, 1);
        assert_eq!(result.items[0].message_id, "msg1");
    }
}

#[test]
fn test_search_role_filter() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = test_workspace("test");
    let cwd_key = test_cwd_key(&workspace);

    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace,
            &cwd_key,
            "Test",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        c.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index,
                message_id, role, title, cwd, cwd_key, body, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                "conv1",
                0,
                "seg1",
                0,
                "msg1",
                "user",
                "Test",
                &workspace,
                &cwd_key,
                "test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z"
            ],
        )
        .unwrap();

        c.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index,
                message_id, role, title, cwd, cwd_key, body, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                "conv1",
                0,
                "seg1",
                1,
                "msg2",
                "assistant",
                "Test",
                &workspace,
                &cwd_key,
                "test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z"
            ],
        )
        .unwrap();
    }

    let result = store.search(&workspace, "test", None, None, None).unwrap();
    assert_eq!(result.total, 1);
    assert_eq!(result.items[0].role, "user");
}

#[test]
fn test_search_conversation_scoping() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = test_workspace("test");
    let cwd_key = test_cwd_key(&workspace);

    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace,
            &cwd_key,
            "Test1",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );
        seed_conversation(
            &c,
            "conv2",
            &workspace,
            &cwd_key,
            "Test2",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        c.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index,
                message_id, role, title, cwd, cwd_key, body, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                "conv1",
                0,
                "seg1",
                0,
                "msg1",
                "user",
                "Test1",
                &workspace,
                &cwd_key,
                "test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z"
            ],
        )
        .unwrap();

        c.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index,
                message_id, role, title, cwd, cwd_key, body, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                "conv2",
                0,
                "seg1",
                0,
                "msg2",
                "user",
                "Test2",
                &workspace,
                &cwd_key,
                "test",
                "2024-01-01T00:00:00Z",
                "2024-01-01T00:00:00Z"
            ],
        )
        .unwrap();
    }

    let result = store
        .search(&workspace, "test", Some("conv1"), None, None)
        .unwrap();
    assert_eq!(result.total, 1);
    assert_eq!(result.items[0].conversation_id, "conv1");
}

#[test]
fn test_load_segment_happy_path() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = test_workspace("test");
    let cwd_key = test_cwd_key(&workspace);

    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace,
            &cwd_key,
            "Test Conversation",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        let messages_json = r#"[
            {"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0},
            {"id":"msg2","role":"assistant","content":"Hi","createdAt":"2024-01-01T00:01:00Z","sequence":1},
            {"id":"msg3","role":"user","content":"How are you?","createdAt":"2024-01-01T00:02:00Z","sequence":2}
        ]"#;

        seed_segment(
            &c,
            &SegmentSeed {
                conversation_id: "conv1",
                segment_index: 0,
                segment_id: "seg1",
                messages_json,
                message_count: 3,
                created_at: "2024-01-01T00:00:00Z",
                updated_at: "2024-01-01T00:00:00Z",
            },
        );
    }

    let result = store
        .load_segment(&test_workspace("test"), "conv1", "msg2", 1, Some(1))
        .unwrap();
    assert_eq!(result.conversation_title, "Test Conversation");
    assert_eq!(result.target_message_id, "msg2");
    assert_eq!(result.messages.len(), 3); // radius 1: msg1, msg2, msg3
    assert_eq!(result.messages[0].id, "msg1");
    assert_eq!(result.messages[1].id, "msg2");
    assert_eq!(result.messages[2].id, "msg3");
}

#[test]
fn test_load_segment_validation_workspace_required() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn);

    let result = store.load_segment("", "conv1", "msg1", 0, None);
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().to_string(),
        "workspace path is required"
    );
}

#[test]
fn test_load_segment_validation_conversation_required() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn);

    let result = store.load_segment(&test_workspace("test"), "", "msg1", 0, None);
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().to_string(),
        "conversation ID is required"
    );
}

#[test]
fn test_load_segment_validation_message_required() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn);

    let result = store.load_segment(&test_workspace("test"), "conv1", "", 0, None);
    assert!(result.is_err());
    assert_eq!(result.unwrap_err().to_string(), "message ID is required");
}

#[test]
fn test_load_segment_validation_radius_bounds() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn);

    let result = store.load_segment(&test_workspace("test"), "conv1", "msg1", 0, Some(-1));
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().to_string(),
        "History segment radius must be between 0 and 10"
    );

    let result = store.load_segment(&test_workspace("test"), "conv1", "msg1", 0, Some(11));
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().to_string(),
        "History segment radius must be between 0 and 10"
    );
}

#[test]
fn test_load_segment_not_found() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = test_workspace("test");
    let cwd_key = test_cwd_key(&workspace);

    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace,
            &cwd_key,
            "Test",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        let messages_json = r#"[{"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0}]"#;
        seed_segment(
            &c,
            &SegmentSeed {
                conversation_id: "conv1",
                segment_index: 0,
                segment_id: "seg1",
                messages_json,
                message_count: 1,
                created_at: "2024-01-01T00:00:00Z",
                updated_at: "2024-01-01T00:00:00Z",
            },
        );
    }

    let result = store.load_segment(&workspace, "conv1", "nonexistent", 99, None);
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().to_string(),
        "History message not found: nonexistent"
    );
}

#[test]
fn test_load_segment_radius_zero() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = test_workspace("test");
    let cwd_key = test_cwd_key(&workspace);

    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace,
            &cwd_key,
            "Test",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        let messages_json = r#"[
            {"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0},
            {"id":"msg2","role":"assistant","content":"Hi","createdAt":"2024-01-01T00:01:00Z","sequence":1},
            {"id":"msg3","role":"user","content":"How are you?","createdAt":"2024-01-01T00:02:00Z","sequence":2}
        ]"#;

        seed_segment(
            &c,
            &SegmentSeed {
                conversation_id: "conv1",
                segment_index: 0,
                segment_id: "seg1",
                messages_json,
                message_count: 3,
                created_at: "2024-01-01T00:00:00Z",
                updated_at: "2024-01-01T00:00:00Z",
            },
        );
    }

    let result = store
        .load_segment(&workspace, "conv1", "msg2", 1, Some(0))
        .unwrap();
    assert_eq!(result.messages.len(), 1); // Only the target message
    assert_eq!(result.messages[0].id, "msg2");
}

#[test]
fn test_load_segment_radius_clamp_start() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = test_workspace("test");
    let cwd_key = test_cwd_key(&workspace);

    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace,
            &cwd_key,
            "Test",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        let messages_json = r#"[
            {"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0},
            {"id":"msg2","role":"assistant","content":"Hi","createdAt":"2024-01-01T00:01:00Z","sequence":1}
        ]"#;

        seed_segment(
            &c,
            &SegmentSeed {
                conversation_id: "conv1",
                segment_index: 0,
                segment_id: "seg1",
                messages_json,
                message_count: 2,
                created_at: "2024-01-01T00:00:00Z",
                updated_at: "2024-01-01T00:00:00Z",
            },
        );
    }

    let result = store
        .load_segment(&workspace, "conv1", "msg1", 0, Some(5))
        .unwrap();
    assert_eq!(result.messages.len(), 2); // Clamped to available messages
    assert_eq!(result.messages[0].id, "msg1");
}

#[test]
fn test_load_segment_radius_clamp_end() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = test_workspace("test");
    let cwd_key = test_cwd_key(&workspace);

    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace,
            &cwd_key,
            "Test",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        let messages_json = r#"[
            {"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0},
            {"id":"msg2","role":"assistant","content":"Hi","createdAt":"2024-01-01T00:01:00Z","sequence":1}
        ]"#;

        seed_segment(
            &c,
            &SegmentSeed {
                conversation_id: "conv1",
                segment_index: 0,
                segment_id: "seg1",
                messages_json,
                message_count: 2,
                created_at: "2024-01-01T00:00:00Z",
                updated_at: "2024-01-01T00:00:00Z",
            },
        );
    }

    let result = store
        .load_segment(&workspace, "conv1", "msg2", 1, Some(5))
        .unwrap();
    assert_eq!(result.messages.len(), 2); // Clamped to available messages
}

#[test]
fn test_load_segment_radius_max() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace = test_workspace("test");
    let cwd_key = test_cwd_key(&workspace);

    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace,
            &cwd_key,
            "Test",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        let messages_json = r#"[
            {"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0},
            {"id":"msg2","role":"assistant","content":"Hi","createdAt":"2024-01-01T00:01:00Z","sequence":1}
        ]"#;

        seed_segment(
            &c,
            &SegmentSeed {
                conversation_id: "conv1",
                segment_index: 0,
                segment_id: "seg1",
                messages_json,
                message_count: 2,
                created_at: "2024-01-01T00:00:00Z",
                updated_at: "2024-01-01T00:00:00Z",
            },
        );
    }

    let result = store
        .load_segment(&workspace, "conv1", "msg2", 1, Some(10))
        .unwrap();
    assert_eq!(result.messages.len(), 2);
}

#[test]
fn test_load_segment_workspace_isolation() {
    let conn = setup_test_db();
    let store = HistorySearchStore::new(conn.clone());
    let workspace1 = test_workspace("workspace1");
    let cwd_key1 = test_cwd_key(&workspace1);
    let workspace2 = test_workspace("workspace2");
    let cwd_key2 = test_cwd_key(&workspace2);

    {
        let c = conn.lock().unwrap();
        seed_conversation(
            &c,
            "conv1",
            &workspace1,
            &cwd_key1,
            "Test1",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );
        seed_conversation(
            &c,
            "conv2",
            &workspace2,
            &cwd_key2,
            "Test2",
            "2024-01-01T00:00:00Z",
            "2024-01-01T00:00:00Z",
        );

        let messages_json1 = r#"[{"id":"msg1","role":"user","content":"Hello","createdAt":"2024-01-01T00:00:00Z","sequence":0}]"#;
        seed_segment(
            &c,
            &SegmentSeed {
                conversation_id: "conv1",
                segment_index: 0,
                segment_id: "seg1",
                messages_json: messages_json1,
                message_count: 1,
                created_at: "2024-01-01T00:00:00Z",
                updated_at: "2024-01-01T00:00:00Z",
            },
        );

        let messages_json2 = r#"[{"id":"msg2","role":"user","content":"Hi","createdAt":"2024-01-01T00:00:00Z","sequence":0}]"#;
        seed_segment(
            &c,
            &SegmentSeed {
                conversation_id: "conv2",
                segment_index: 0,
                segment_id: "seg2",
                messages_json: messages_json2,
                message_count: 1,
                created_at: "2024-01-01T00:00:00Z",
                updated_at: "2024-01-01T00:00:00Z",
            },
        );
    }

    // Should only find msg1 in workspace1
    let result = store
        .load_segment(&workspace1, "conv1", "msg1", 0, None)
        .unwrap();
    assert_eq!(result.messages.len(), 1);
    assert_eq!(result.messages[0].id, "msg1");

    // Should not find msg1 when querying wrong workspace
    let result = store.load_segment(&workspace2, "conv1", "msg1", 0, None);
    assert!(result.is_err());
}

#[test]
fn setup_uses_real_migration_schema() {
    // Sentinel: prevent drift back to the hand-crafted divergent schema.
    // chatHistorySegment must mirror `002_chathistory_segment.sql`: composite
    // PK on (conversation_id, segment_index), UNIQUE (conversation_id, segment_id),
    // FK to chatHistory(id), and NO legacy `id TEXT PRIMARY KEY` / `cwd TEXT NOT NULL`.
    let conn = setup_test_db();
    let c = conn.lock().unwrap();

    let segment_sql: String = c
        .query_row(
            "SELECT sql FROM sqlite_master \
             WHERE type = 'table' AND name = 'chatHistorySegment'",
            [],
            |row| row.get(0),
        )
        .expect("query chatHistorySegment schema");

    assert!(
        segment_sql.contains("PRIMARY KEY (conversation_id, segment_index)"),
        "chatHistorySegment must have composite PK; got: {segment_sql}"
    );
    assert!(
        segment_sql.contains("UNIQUE (conversation_id, segment_id)"),
        "chatHistorySegment must have UNIQUE on (conversation_id, segment_id); got: {segment_sql}"
    );
    assert!(
        segment_sql.contains("REFERENCES chatHistory(id)"),
        "chatHistorySegment must have FK to chatHistory; got: {segment_sql}"
    );
    assert!(
        !segment_sql.contains("id TEXT PRIMARY KEY"),
        "chatHistorySegment must NOT have legacy `id TEXT PRIMARY KEY` column; got: {segment_sql}"
    );
    assert!(
        !segment_sql.contains("cwd TEXT NOT NULL"),
        "chatHistorySegment must NOT have legacy `cwd TEXT NOT NULL` column; got: {segment_sql}"
    );
    assert!(
        segment_sql.contains("summary_json TEXT"),
        "chatHistorySegment must expose nullable summary_json; got: {segment_sql}"
    );

    // Sanity: chatHistory must carry production NOT NULL columns that the old
    // hand-crafted schema omitted.
    let history_sql: String = c
        .query_row(
            "SELECT sql FROM sqlite_master \
             WHERE type = 'table' AND name = 'chatHistory'",
            [],
            |row| row.get(0),
        )
        .expect("query chatHistory schema");
    for required in [
        "provider_id TEXT NOT NULL",
        "model TEXT NOT NULL",
        "created_at TEXT NOT NULL",
        "updated_at TEXT NOT NULL",
    ] {
        assert!(
            history_sql.contains(required),
            "chatHistory must include `{required}`; got: {history_sql}"
        );
    }
}
