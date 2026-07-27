use rusqlite_migration::{Migrations, M};

pub fn chat_history_migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(include_str!("chat_history/001_chathistory.sql")),
        M::up(include_str!("chat_history/002_chathistory_segment.sql")),
        M::up(include_str!("chat_history/003_chathistory_share.sql")),
        M::up(include_str!("chat_history/004_chathistory_fts.sql")),
        M::up(include_str!("chat_history/005_chathistory_segment_fts.sql")),
        M::up(include_str!("chat_history/006_subagent_identity.sql")),
        M::up(include_str!("chat_history/007_subagent_run.sql")),
        M::up(include_str!("chat_history/008_subagent_run_segment.sql")),
        M::up(include_str!("chat_history/009_subagent_message.sql")),
        M::up(include_str!("chat_history/010_pipeline_ledger.sql")),
        M::up(include_str!("chat_history/011_pipeline_ledger_entry.sql")),
        M::up(include_str!("chat_history/012_workspace_cwd_key.sql")),
        M::up(include_str!("chat_history/013_conversation_catalog.sql")),
    ])
}

pub fn config_migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(include_str!("config/001_workspace_catalog.sql")),
        M::up(include_str!("config/002_provider_model_settings.sql")),
    ])
}

pub fn memory_migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(include_str!("memory/001_memory_meta.sql")),
        M::up(include_str!("memory/002_memory_fts.sql")),
        M::up(include_str!("memory/003_memory_fts_tri.sql")),
    ])
}

#[cfg(test)]
mod tests {
    use rusqlite::{params, Connection};

    use super::{chat_history_migrations, config_migrations, memory_migrations};

    #[test]
    fn chat_history_migrations_create_expected_schema() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");

        chat_history_migrations()
            .to_latest(&mut conn)
            .expect("run chat history migrations");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version");
        assert_eq!(version, 13);

        for table in [
            "chatHistory",
            "chatHistorySegment",
            "chatHistoryMessageFts",
            "chatHistorySegmentFts",
            "subagentRun",
            "pipeline_ledger",
            "pipeline_ledger_entry",
            "chatHistoryActiveConversation",
        ] {
            assert!(
                table_exists(&conn, table),
                "expected table or virtual table {table} to exist"
            );
        }
        assert!(column_exists(&conn, "chatHistory", "cwd_key"));
        assert!(column_exists(&conn, "pipeline_ledger", "cwd_key"));
        assert!(column_exists(&conn, "chatHistory", "preview"));
        assert!(column_exists(&conn, "chatHistory", "unread_count"));
    }

    #[test]
    fn chat_history_v12_fixture_upgrades_to_v13_preserving_rows() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");

        chat_history_migrations()
            .to_version(&mut conn, 12)
            .expect("create chat history v12 fixture");
        conn.execute(
            "INSERT INTO chatHistory (
                id, title, provider_id, model, cwd, cwd_key, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![
                "conversation-v12",
                "Existing conversation",
                "openai",
                "gpt",
                "E:/repo",
                "e:/repo",
                "2026-07-25T00:00:00Z"
            ],
        )
        .expect("insert v12 conversation");

        chat_history_migrations()
            .to_latest(&mut conn)
            .expect("upgrade chat history to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version");
        assert_eq!(version, 13);

        let (preview, unread_count): (String, i64) = conn
            .query_row(
                "SELECT preview, unread_count FROM chatHistory WHERE id = ?1",
                params!["conversation-v12"],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read upgraded conversation defaults");
        assert_eq!(preview, "");
        assert_eq!(unread_count, 0);

        conn.execute(
            "INSERT INTO chatHistoryActiveConversation (cwd_key, conversation_id)
             VALUES (?1, ?2)",
            params!["e:/repo", "conversation-v12"],
        )
        .expect("active conversation table is writable");
        conn.execute(
            "DELETE FROM chatHistory WHERE id = ?1",
            params!["conversation-v12"],
        )
        .expect("delete conversation");
        let active_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM chatHistoryActiveConversation",
                [],
                |row| row.get(0),
            )
            .expect("count active rows after cascade");
        assert_eq!(active_count, 0);
    }

    #[test]
    fn chat_history_contracts_match_downstream_requirements() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        chat_history_migrations()
            .to_latest(&mut conn)
            .expect("run chat history migrations");

        conn.execute(
            "INSERT INTO chatHistory (
                id, title, provider_id, model, cwd, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![
                "conversation-a",
                "Task",
                "openai",
                "gpt",
                "E:/repo",
                "2026-07-17T00:00:00Z"
            ],
        )
        .expect("insert conversation");
        conn.execute(
            "INSERT INTO chatHistorySegment (
                conversation_id, segment_index, segment_id, messages_json, message_count, created_at, updated_at
            ) VALUES (?1, 0, ?2, ?3, 1, ?4, ?4)",
            params!["conversation-a", "segment-a", "[]", "2026-07-17T00:00:00Z"],
        )
        .expect("insert segment");

        conn.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index, message_id, role, title, cwd, body, created_at, updated_at
            ) VALUES (?1, 0, ?2, 0, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
            params![
                "conversation-a",
                "segment-a",
                "message-user",
                "user",
                "Task",
                "E:/repo",
                "hello from user",
                "2026-07-17T00:00:00Z"
            ],
        )
        .expect("insert user fts row");
        conn.execute(
            "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index, message_id, role, title, cwd, body, created_at, updated_at
            ) VALUES (?1, 0, ?2, 1, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
            params![
                "conversation-a",
                "segment-a",
                "message-assistant",
                "assistant",
                "Task",
                "E:/repo",
                "hello from assistant",
                "2026-07-17T00:00:00Z"
            ],
        )
        .expect("insert assistant fts row");

        let user_match_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM chatHistoryMessageFts WHERE role = 'user' AND body MATCH 'hello'",
                [],
                |row| row.get(0),
            )
            .expect("query fts role filter");
        assert_eq!(user_match_count, 1);

        conn.execute(
            "INSERT INTO subagentRun (
                id, parent_conversation_id, mode, status, started_at
            ) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                "orphan-run",
                "missing-conversation",
                "readonly",
                "running",
                "2026-07-17T00:00:00Z"
            ],
        )
        .expect("subagentRun intentionally has no chatHistory foreign key");

        conn.execute(
            "DELETE FROM chatHistory WHERE id = ?1",
            params!["conversation-a"],
        )
        .expect("delete conversation");
        let segment_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM chatHistorySegment WHERE conversation_id = ?1",
                params!["conversation-a"],
                |row| row.get(0),
            )
            .expect("count remaining segments");
        assert_eq!(segment_count, 0);
    }

    #[test]
    fn config_migrations_create_workspace_and_provider_model_schema() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");

        config_migrations()
            .to_latest(&mut conn)
            .expect("run config migrations");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read config user_version");
        assert_eq!(version, 2);
        assert!(table_exists(&conn, "workspace_project"));
        assert!(table_exists(&conn, "workspace_state"));
        assert!(table_exists(&conn, "provider_model_provider"));
        assert!(table_exists(&conn, "provider_model_model"));
        assert!(table_exists(&conn, "provider_model_settings_state"));

        let (revision, default_model_id): (i64, String) = conn
            .query_row(
                "SELECT revision, default_model_id
                 FROM provider_model_settings_state WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read seeded provider settings state");
        assert_eq!(revision, 1);
        assert_eq!(default_model_id, "claude-sonnet");
        let provider_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM provider_model_provider", [], |row| {
                row.get(0)
            })
            .expect("count seeded providers");
        let model_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM provider_model_model", [], |row| {
                row.get(0)
            })
            .expect("count seeded models");
        assert_eq!(provider_count, 4);
        assert_eq!(model_count, 5);
    }

    #[test]
    fn config_v1_fixture_upgrades_to_v2_preserving_workspace_rows() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 1)
            .expect("create config v1 fixture");
        conn.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, 'managed', ?5, ?5)",
            params![
                "workspace-v1",
                "Workspace v1",
                "fixture-path",
                "fixture-path-key",
                "2026-07-27T00:00:00Z"
            ],
        )
        .expect("insert config v1 workspace");
        conn.execute(
            "INSERT INTO workspace_state (singleton_id, active_workspace_id, updated_at)
             VALUES (1, ?1, ?2)",
            params!["workspace-v1", "2026-07-27T00:00:00Z"],
        )
        .expect("insert config v1 state");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config user_version");
        let workspace_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_project WHERE id = 'workspace-v1'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved workspace");
        let active_workspace_id: String = conn
            .query_row(
                "SELECT active_workspace_id FROM workspace_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read preserved workspace state");
        assert_eq!(version, 2);
        assert_eq!(workspace_count, 1);
        assert_eq!(active_workspace_id, "workspace-v1");
        assert!(table_exists(&conn, "provider_model_settings_state"));
    }

    #[test]
    fn memory_migrations_create_expected_schema() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");

        memory_migrations()
            .to_latest(&mut conn)
            .expect("run memory migrations");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version");
        assert_eq!(version, 3);

        for table in ["memory_meta", "memory_fts", "memory_fts_tri"] {
            assert!(
                table_exists(&conn, table),
                "expected table or virtual table {table} to exist"
            );
        }
    }

    fn table_exists(conn: &Connection, table: &str) -> bool {
        conn.query_row(
            "SELECT EXISTS(
                SELECT 1 FROM sqlite_master
                WHERE name = ?1 AND type IN ('table', 'view')
            )",
            params![table],
            |row| row.get::<_, i64>(0),
        )
        .map(|exists| exists == 1)
        .unwrap_or(false)
    }

    fn column_exists(conn: &Connection, table: &str, column: &str) -> bool {
        let sql = format!("SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name = ?1");
        conn.query_row(&sql, params![column], |row| row.get::<_, i64>(0))
            .map(|count| count == 1)
            .unwrap_or(false)
    }
}
