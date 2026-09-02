use rusqlite::{OptionalExtension, Transaction};
use rusqlite_migration::{HookError, HookResult, Migrations, M};

const CURRENT_MESSAGE_FTS_COLUMNS: &[&str] = &[
    "conversation_id",
    "segment_index",
    "segment_id",
    "message_index",
    "message_id",
    "role",
    "title",
    "cwd",
    "cwd_key",
    "body",
    "created_at",
    "updated_at",
];

const LEGACY_MESSAGE_FTS_COLUMNS: &[&str] = &[
    "conversation_id",
    "segment_index",
    "segment_id",
    "message_index",
    "message_id",
    "role",
    "title",
    "cwd",
    "body",
    "created_at",
    "updated_at",
];

const CURRENT_MESSAGE_FTS_SCHEMA_SQL: &str = "
    CREATE VIRTUAL TABLE chatHistoryMessageFts USING fts5(
        conversation_id UNINDEXED,
        segment_index UNINDEXED,
        segment_id UNINDEXED,
        message_index UNINDEXED,
        message_id UNINDEXED,
        role UNINDEXED,
        title,
        cwd,
        cwd_key UNINDEXED,
        body,
        created_at UNINDEXED,
        updated_at UNINDEXED,
        tokenize='trigram'
    )
";

const LEGACY_MESSAGE_FTS_SCHEMA_SQL: &str = "
    CREATE VIRTUAL TABLE chatHistoryMessageFts USING fts5(
        conversation_id UNINDEXED,
        segment_index UNINDEXED,
        segment_id UNINDEXED,
        message_index UNINDEXED,
        message_id UNINDEXED,
        role UNINDEXED,
        title,
        cwd,
        body,
        created_at UNINDEXED,
        updated_at UNINDEXED,
        tokenize='trigram'
    )
";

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
        M::up_with_hook("SELECT 1;", ensure_message_fts_cwd_key),
        M::up(include_str!(
            "chat_history/015_pipeline_ledger_status_index.sql"
        )),
        M::up(include_str!("chat_history/016_chat_turn_queue.sql")),
        M::up(include_str!("chat_history/017_chat_context_checkpoint.sql")),
        M::up(include_str!("chat_history/018_pipeline_lifecycle.sql")),
    ])
}

fn ensure_message_fts_cwd_key(tx: &Transaction<'_>) -> HookResult {
    let schema_sql = tx
        .query_row(
            "SELECT sql FROM sqlite_master
             WHERE type = 'table' AND name = 'chatHistoryMessageFts'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    let Some(schema_sql) = schema_sql else {
        return Err(HookError::Hook(
            "chatHistoryMessageFts is missing before migration 14".to_string(),
        ));
    };

    let columns = {
        let mut statement = tx.prepare("PRAGMA table_info('chatHistoryMessageFts')")?;
        let columns = statement
            .query_map([], |row| row.get::<_, String>(1))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        columns
    };
    let compact_schema = compact_schema_sql(&schema_sql);
    if !message_fts_uses_trigram_tokenizer(&compact_schema) {
        return Err(HookError::Hook(
            "chatHistoryMessageFts has an unsupported tokenizer before migration 14".to_string(),
        ));
    }

    let has_current_columns = columns
        .iter()
        .map(String::as_str)
        .eq(CURRENT_MESSAGE_FTS_COLUMNS.iter().copied());
    let has_legacy_columns = columns
        .iter()
        .map(String::as_str)
        .eq(LEGACY_MESSAGE_FTS_COLUMNS.iter().copied());
    let current_schema = compact_schema_sql(CURRENT_MESSAGE_FTS_SCHEMA_SQL);
    let legacy_schema = compact_schema_sql(LEGACY_MESSAGE_FTS_SCHEMA_SQL);

    if has_current_columns && compact_schema == current_schema {
        return Ok(());
    }
    if has_legacy_columns && compact_schema == legacy_schema {
        tx.execute_batch(include_str!(
            "chat_history/014_chathistory_message_fts_cwd_key.sql"
        ))?;
        return Ok(());
    }

    Err(HookError::Hook(
        "chatHistoryMessageFts has an unsupported schema before migration 14".to_string(),
    ))
}

fn compact_schema_sql(schema_sql: &str) -> String {
    let compact = schema_sql
        .chars()
        .filter(|character| !character.is_ascii_whitespace())
        .map(|character| character.to_ascii_lowercase())
        .collect::<String>();
    compact
        .replacen("createvirtualtableifnotexists", "createvirtualtable", 1)
        .trim_end_matches(';')
        .to_string()
}

fn message_fts_uses_trigram_tokenizer(compact_schema: &str) -> bool {
    compact_schema.starts_with("createvirtualtablechathistorymessageftsusingfts5(")
        && compact_schema.ends_with("tokenize='trigram')")
}

#[cfg(test)]
pub(crate) fn replace_message_fts_with_legacy_v13_shape(
    conn: &rusqlite::Connection,
) -> rusqlite::Result<()> {
    conn.execute_batch(
        "DROP TABLE chatHistoryMessageFts;
         CREATE VIRTUAL TABLE chatHistoryMessageFts USING fts5(
             conversation_id UNINDEXED,
             segment_index UNINDEXED,
             segment_id UNINDEXED,
             message_index UNINDEXED,
             message_id UNINDEXED,
             role UNINDEXED,
             title,
             cwd,
             body,
             created_at UNINDEXED,
             updated_at UNINDEXED,
             tokenize='trigram'
         );",
    )
}

pub fn config_migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(include_str!("config/001_workspace_catalog.sql")),
        M::up(include_str!("config/002_provider_model_settings.sql")),
        M::up(include_str!("config/003_agent_settings.sql")),
        M::up(include_str!("config/004_skill_library.sql")),
        M::up(include_str!("config/005_skill_library_source.sql")),
        M::up(include_str!("config/006_skill_library_validation.sql")),
        M::up(include_str!("config/007_organizer_settings_history.sql")),
        M::up(include_str!("config/008_workspace_file_state.sql")),
        M::up(include_str!("config/009_provider_credential.sql")),
        M::up(include_str!("config/010_stage_workflow.sql")),
        M::up(include_str!("config/011_execution_policy.sql")),
        M::up(include_str!("config/012_execution_coordination.sql")),
        M::up(include_str!("config/013_cron_task_catalog.sql")),
        M::up(include_str!("config/014_cron_run_history.sql")),
        M::up(include_str!("config/015_mcp_hub_catalog.sql")),
        M::up(include_str!("config/016_mcp_server_catalog.sql")),
        M::up(include_str!("config/017_clawhub_catalog.sql")),
        M::up(include_str!("config/018_terminal_jobs.sql")),
        M::up(include_str!("config/019_tunnel_workspace_state.sql")),
        M::up(include_str!("config/020_system_tool_settings_hooks.sql")),
        M::up(include_str!("config/021_app_settings.sql")),
        M::up(include_str!("config/022_provider_model_capacity.sql")),
        M::up(include_str!("config/023_provider_model_protocol.sql")),
        M::up(include_str!("config/024_provider_model_empty_default.sql")),
        M::up(include_str!("config/025_provider_remove_enabled.sql")),
        M::up(include_str!("config/026_proxy_credential.sql")),
        M::up(include_str!("config/027_model_protocol_override.sql")),
        M::up_with_hook(
            include_str!("config/028_model_owned_protocol.sql"),
            backfill_model_protocols_from_catalog,
        ),
        M::up(include_str!("config/029_auto_model_routing.sql")),
    ])
}

/// Migration 028 hook: salvage NULL-protocol models through the locked v1
/// catalog snapshot, then drop the shadow tables.
///
/// A model survives only when the deterministic resolver (`provider-model-
/// exact`, `provider-catalog-uniform` or `global-model-consensus`) yields a
/// supported protocol. Everything else is removed — the old Provider protocol
/// never participates — and a default reference to a removed model is
/// cleared. Providers, base URLs and credentials are untouched.
fn backfill_model_protocols_from_catalog(tx: &Transaction<'_>) -> HookResult {
    use rusqlite::params;

    /// One shadow-table row awaiting a protocol decision:
    /// (id, provider_id, sort_order, label, description, context_window,
    /// max_tokens, enabled).
    type UnresolvedModelRow = (
        String,
        String,
        i64,
        String,
        String,
        Option<i64>,
        Option<i64>,
        i64,
    );

    let catalog = crate::model_protocol_catalog::migration_028_catalog();
    let unresolved: Vec<UnresolvedModelRow> = {
        let mut statement = tx.prepare(
            "SELECT id, provider_id, sort_order, label, description,
                    context_window, max_tokens, enabled
             FROM provider_model_model__migration028
             WHERE protocol IS NULL
             ORDER BY provider_id ASC, sort_order ASC",
        )?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                    row.get(7)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    };

    for (id, provider_id, sort_order, label, description, context_window, max_tokens, enabled) in
        unresolved
    {
        let Some(suggestion) =
            crate::model_protocol_catalog::suggest_model_protocol(catalog, &provider_id, &id)
        else {
            // The catalog cannot classify this model: it is dropped. The
            // user re-adds it with an explicit protocol.
            tracing::warn!(
                target: "db::migrations",
                operation = "migration028_backfill",
                status = "model_dropped",
                provider_id = %provider_id,
                model_id = %id,
            );
            continue;
        };
        tx.execute(
            "INSERT INTO provider_model_model (
                id, provider_id, sort_order, label, description,
                context_window, max_tokens, enabled, protocol
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                provider_id,
                sort_order,
                label,
                description,
                context_window,
                max_tokens,
                enabled,
                suggestion.protocol.as_str(),
            ],
        )?;
    }

    // Restore defaults whose model survived via the catalog backfill.
    tx.execute(
        "UPDATE provider_model_settings_state
         SET default_model_id = (
             SELECT shadow.default_model_id
             FROM provider_model_settings_state__migration028 shadow
             WHERE shadow.singleton_id = provider_model_settings_state.singleton_id
         )
         WHERE EXISTS (
             SELECT 1
             FROM provider_model_settings_state__migration028 shadow
             WHERE shadow.singleton_id = provider_model_settings_state.singleton_id
               AND shadow.default_model_id IS NOT NULL
               AND shadow.default_model_id IN (SELECT id FROM provider_model_model)
         )",
        [],
    )?;

    tx.execute_batch(
        "DROP TABLE provider_model_model__migration028;
         DROP TABLE provider_model_provider__migration028;
         DROP TABLE provider_model_settings_state__migration028;
         DROP TABLE provider_credential__migration028;",
    )?;
    Ok(())
}

pub fn memory_migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(include_str!("memory/001_memory_meta.sql")),
        M::up(include_str!("memory/002_memory_fts.sql")),
        M::up(include_str!("memory/003_memory_fts_tri.sql")),
        M::up(include_str!("memory/004_memory_catalog.sql")),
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
        assert_eq!(version, 18);

        for table in [
            "chatHistory",
            "chatHistorySegment",
            "chatHistoryMessageFts",
            "chatHistorySegmentFts",
            "subagentRun",
            "pipeline_ledger",
            "pipeline_ledger_entry",
            "pipeline_lifecycle",
            "chatHistoryActiveConversation",
            "chat_context_checkpoint",
        ] {
            assert!(
                table_exists(&conn, table),
                "expected table or virtual table {table} to exist"
            );
        }
        assert!(column_exists(&conn, "chatHistory", "cwd_key"));
        assert!(column_exists(&conn, "pipeline_ledger", "cwd_key"));
        assert!(column_exists(&conn, "pipeline_lifecycle", "cwd_key"));
        assert!(column_exists(&conn, "pipeline_lifecycle", "phase"));
        assert!(column_exists(&conn, "pipeline_lifecycle", "revision"));
        assert!(column_exists(&conn, "chatHistoryMessageFts", "cwd_key"));
        assert!(column_exists(&conn, "chatHistory", "preview"));
        assert!(column_exists(&conn, "chatHistory", "unread_count"));
    }

    #[test]
    fn chat_history_v12_fixture_upgrades_to_v14_preserving_rows() {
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
            .expect("read upgraded user_version");
        assert_eq!(version, 18);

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
    fn chat_history_v17_fixture_upgrades_to_v18_preserving_pipeline_rows() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        chat_history_migrations()
            .to_version(&mut conn, 17)
            .expect("create chat history v17 fixture");
        conn.execute(
            "INSERT INTO pipeline_ledger (
                pipeline_id, cwd, cwd_key, task_summary, pipeline_status,
                stages_snapshot_json, created_at
             ) VALUES (?1, ?2, ?3, ?4, 'running', ?5, ?6)",
            params![
                "pipeline-v17",
                "E:/legacy",
                "e:/legacy",
                "Legacy pipeline",
                r#"[{"id":"intake"},{"id":"design"}]"#,
                "2026-08-10T00:00:00Z"
            ],
        )
        .expect("insert v17 pipeline");
        conn.execute(
            "INSERT INTO pipeline_ledger_entry (
                pipeline_id, stage_id, started_at, outcome
             ) VALUES (?1, 'intake', ?2, 'running')",
            params!["pipeline-v17", "2026-08-10T00:00:00Z"],
        )
        .expect("insert v17 pipeline entry");

        chat_history_migrations()
            .to_latest(&mut conn)
            .expect("upgrade chat history to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded user_version");
        assert_eq!(version, 18);
        let pipeline_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pipeline_ledger WHERE pipeline_id = 'pipeline-v17'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved v17 pipeline");
        let entry_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pipeline_ledger_entry WHERE pipeline_id = 'pipeline-v17'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved v17 pipeline entry");
        assert_eq!(pipeline_count, 1);
        assert_eq!(entry_count, 1);
        assert!(table_exists(&conn, "pipeline_lifecycle"));
        assert!(column_exists(
            &conn,
            "pipeline_lifecycle",
            "active_stage_id"
        ));
        // The lifecycle table is writable after the upgrade.
        conn.execute(
            "INSERT INTO pipeline_lifecycle (
                pipeline_id, cwd_key, phase, revision, active_stage_id
             ) VALUES ('pipeline-v17', 'e:/legacy', 'executing', 1, 'intake')",
            [],
        )
        .expect("lifecycle table is writable after upgrade");
    }

    #[test]
    fn chat_history_legacy_v13_fts_upgrades_to_v14_preserving_rows() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        chat_history_migrations()
            .to_version(&mut conn, 13)
            .expect("create chat history v13 fixture");
        conn.execute(
            "INSERT INTO chatHistory (
                id, title, provider_id, model, cwd, cwd_key, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![
                "legacy-v13-conversation",
                "Legacy v13",
                "local",
                "model",
                "E:/repo",
                "e:/repo",
                "2026-07-27T00:00:00Z"
            ],
        )
        .expect("insert legacy v13 conversation");
        super::replace_message_fts_with_legacy_v13_shape(&conn)
            .expect("replace FTS with the legacy v13 shape");
        conn.execute(
            "INSERT INTO chatHistoryMessageFts (
                rowid, conversation_id, segment_index, segment_id, message_index, message_id,
                role, title, cwd, body, created_at, updated_at
             ) VALUES (42, ?1, 0, 'legacy-segment', 0, 'legacy-message', 'user',
                       'Legacy v13', 'E:/repo', 'legacyfts sentinel', ?2, ?2)",
            params!["legacy-v13-conversation", "2026-07-27T00:00:00Z"],
        )
        .expect("insert legacy v13 FTS row");

        chat_history_migrations()
            .to_latest(&mut conn)
            .expect("upgrade legacy v13 FTS to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded user_version");
        assert_eq!(version, 18);
        assert!(column_exists(&conn, "chatHistoryMessageFts", "cwd_key"));
        let (rowid, cwd_key, body): (i64, String, String) = conn
            .query_row(
                "SELECT rowid, cwd_key, body
                 FROM chatHistoryMessageFts
                 WHERE body MATCH 'legacyfts'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("query migrated legacy FTS row");
        assert_eq!(rowid, 42);
        assert_eq!(cwd_key, "e:/repo");
        assert_eq!(body, "legacyfts sentinel");
    }

    #[test]
    fn chat_history_malformed_v13_fts_fails_closed_and_leaves_version_13() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        chat_history_migrations()
            .to_version(&mut conn, 13)
            .expect("create chat history v13 fixture");
        conn.execute_batch(
            "DROP TABLE chatHistoryMessageFts;
             CREATE VIRTUAL TABLE chatHistoryMessageFts USING fts5(
                 conversation_id UNINDEXED,
                 segment_index UNINDEXED,
                 segment_id UNINDEXED,
                 message_index UNINDEXED,
                 message_id UNINDEXED,
                 role UNINDEXED,
                 title,
                 cwd,
                 cwd_key UNINDEXED,
                 created_at UNINDEXED,
                 updated_at UNINDEXED,
                 tokenize='trigram'
             );",
        )
        .expect("replace FTS with a malformed current-like shape");

        let error = chat_history_migrations()
            .to_latest(&mut conn)
            .expect_err("malformed v13 FTS must fail closed");
        assert!(matches!(
            error,
            rusqlite_migration::Error::Hook(message)
                if message.contains("unsupported schema")
        ));
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version after failed migration");
        assert_eq!(version, 13);
        assert!(!column_exists(&conn, "chatHistoryMessageFts", "body"));
    }

    #[test]
    fn chat_history_wrong_v13_fts_options_fail_closed_and_leave_version_13() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        chat_history_migrations()
            .to_version(&mut conn, 13)
            .expect("create chat history v13 fixture");
        conn.execute_batch(
            "DROP TABLE chatHistoryMessageFts;
             CREATE VIRTUAL TABLE chatHistoryMessageFts USING fts5(
                 conversation_id UNINDEXED,
                 segment_index UNINDEXED,
                 segment_id UNINDEXED,
                 message_index UNINDEXED,
                 message_id UNINDEXED,
                 role UNINDEXED,
                 title,
                 cwd,
                 cwd_key UNINDEXED,
                 body UNINDEXED,
                 created_at UNINDEXED,
                 updated_at UNINDEXED,
                 tokenize='trigram'
             );",
        )
        .expect("replace FTS with malformed indexing options");

        let error = chat_history_migrations()
            .to_latest(&mut conn)
            .expect_err("malformed FTS indexing options must fail closed");
        assert!(matches!(
            error,
            rusqlite_migration::Error::Hook(message)
                if message.contains("unsupported schema")
        ));
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version after failed migration");
        assert_eq!(version, 13);
    }

    #[test]
    fn chat_history_extra_v13_fts_option_fails_closed_and_leaves_version_13() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        chat_history_migrations()
            .to_version(&mut conn, 13)
            .expect("create chat history v13 fixture");
        conn.execute_batch(
            "DROP TABLE chatHistoryMessageFts;
             CREATE VIRTUAL TABLE chatHistoryMessageFts USING fts5(
                 conversation_id UNINDEXED,
                 segment_index UNINDEXED,
                 segment_id UNINDEXED,
                 message_index UNINDEXED,
                 message_id UNINDEXED,
                 role UNINDEXED,
                 title,
                 cwd,
                 cwd_key UNINDEXED,
                 body,
                 created_at UNINDEXED,
                 updated_at UNINDEXED,
                 prefix='2',
                 tokenize='trigram'
             );",
        )
        .expect("replace FTS with an extra table option");

        let error = chat_history_migrations()
            .to_latest(&mut conn)
            .expect_err("extra FTS options must fail closed");
        assert!(matches!(
            error,
            rusqlite_migration::Error::Hook(message)
                if message.contains("unsupported schema")
        ));
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version after failed migration");
        assert_eq!(version, 13);
    }

    #[test]
    fn chat_history_non_trigram_v13_fts_fails_closed_and_leaves_version_13() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        chat_history_migrations()
            .to_version(&mut conn, 13)
            .expect("create chat history v13 fixture");
        conn.execute_batch(
            "DROP TABLE chatHistoryMessageFts;
             CREATE VIRTUAL TABLE chatHistoryMessageFts USING fts5(
                 conversation_id UNINDEXED,
                 segment_index UNINDEXED,
                 segment_id UNINDEXED,
                 message_index UNINDEXED,
                 message_id UNINDEXED,
                 role UNINDEXED,
                 title,
                 cwd,
                 body,
                 created_at UNINDEXED,
                 updated_at UNINDEXED,
                 tokenize='porter'
             );",
        )
        .expect("replace FTS with a non-trigram legacy shape");

        let error = chat_history_migrations()
            .to_latest(&mut conn)
            .expect_err("non-trigram v13 FTS must fail closed");
        assert!(matches!(
            error,
            rusqlite_migration::Error::Hook(message)
                if message.contains("unsupported tokenizer")
        ));
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version after failed migration");
        assert_eq!(version, 13);
        assert!(!column_exists(&conn, "chatHistoryMessageFts", "cwd_key"));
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
    fn config_migrations_create_workspace_provider_and_agent_schema() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");

        config_migrations()
            .to_latest(&mut conn)
            .expect("run config migrations");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read config user_version");
        assert_eq!(version, 29);
        assert!(table_exists(&conn, "workspace_project"));
        assert!(table_exists(&conn, "workspace_state"));
        assert!(table_exists(&conn, "workspace_file_state"));
        assert!(table_exists(&conn, "provider_model_provider"));
        assert!(table_exists(&conn, "provider_model_model"));
        assert!(table_exists(&conn, "provider_model_settings_state"));
        assert!(table_exists(&conn, "provider_model_role"));
        assert!(table_exists(&conn, "agent_settings_template"));
        assert!(table_exists(&conn, "agent_settings_route"));
        assert!(table_exists(&conn, "agent_settings_state"));
        assert!(table_exists(&conn, "skill_library_state"));
        assert!(table_exists(&conn, "skill_library_entry_state"));
        assert!(table_exists(&conn, "stage_workflow_state"));
        assert!(table_exists(&conn, "stage_workflow_stage"));
        assert!(table_exists(&conn, "stage_workflow_stage_skill"));
        assert!(table_exists(&conn, "execution_policy_state"));
        assert!(table_exists(&conn, "execution_policy_preference"));
        assert!(table_exists(&conn, "execution_coordination_message_state"));
        assert!(table_exists(&conn, "execution_coordination_message"));
        assert!(table_exists(&conn, "execution_coordination_todo_state"));
        assert!(table_exists(&conn, "execution_coordination_todo_item"));
        assert!(table_exists(&conn, "cron_task_catalog_state"));
        assert!(table_exists(&conn, "cron_task"));
        assert!(table_exists(&conn, "cron_run_history_state"));
        assert!(table_exists(&conn, "cron_run"));
        assert!(table_exists(&conn, "mcp_hub_catalog_state"));
        assert!(table_exists(&conn, "mcp_hub_category"));
        assert!(table_exists(&conn, "mcp_hub_entry"));
        assert!(column_exists(&conn, "mcp_hub_entry", "installation_status"));
        assert!(column_exists(&conn, "mcp_hub_entry", "staging_path"));
        let (hub_revision, hub_category_count, hub_entry_count): (i64, i64, i64) = conn
            .query_row(
                "SELECT state.catalog_revision,
                        (SELECT COUNT(*) FROM mcp_hub_category),
                        (SELECT COUNT(*) FROM mcp_hub_entry)
                 FROM mcp_hub_catalog_state state WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("read seeded MCP Hub catalog state");
        assert_eq!(hub_revision, 1);
        assert_eq!(hub_category_count, 4);
        assert_eq!(hub_entry_count, 6);
        let (schema_status, schema_installed_at): (String, Option<String>) = conn
            .query_row(
                "SELECT installation_status, installed_at
                 FROM mcp_hub_entry WHERE id = 'schema-lens'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read seeded MCP Hub schema entry");
        assert_eq!(schema_status, "installed");
        assert_eq!(
            schema_installed_at.as_deref(),
            Some("2026-07-18T00:00:00.000Z")
        );
        assert!(table_exists(&conn, "mcp_server_catalog_state"));
        assert!(table_exists(&conn, "mcp_server"));
        assert!(column_exists(&conn, "mcp_server", "transport_kind"));
        assert!(column_exists(&conn, "mcp_server", "lifecycle_status"));
        assert!(column_exists(&conn, "mcp_server", "health_status"));
        assert!(column_exists(&conn, "mcp_server", "last_test_json"));
        assert!(column_exists(&conn, "mcp_server", "last_diagnostics_json"));
        assert!(column_exists(&conn, "mcp_server", "tools_json"));
        let (server_revision, server_count): (i64, i64) = conn
            .query_row(
                "SELECT state.catalog_revision, (SELECT COUNT(*) FROM mcp_server)
                 FROM mcp_server_catalog_state state WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read seeded MCP Server catalog state");
        assert_eq!(server_revision, 1);
        assert_eq!(server_count, 3);
        let (kind, command, lifecycle, health): (String, Option<String>, String, String) = conn
            .query_row(
                "SELECT transport_kind, command, lifecycle_status, health_status
                 FROM mcp_server WHERE id = 'local-fixture'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .expect("read seeded MCP Server local fixture");
        assert_eq!(kind, "stdio");
        assert_eq!(command.as_deref(), Some("nona-mcp-fixture"));
        assert_eq!(lifecycle, "disabled");
        assert_eq!(health, "untested");
        let (stream_kind, stream_url, stream_lifecycle): (String, String, String) = conn
            .query_row(
                "SELECT transport_kind, url, lifecycle_status
                 FROM mcp_server WHERE id = 'knowledge-stream'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("read seeded MCP Server knowledge fixture");
        assert_eq!(stream_kind, "streamable-http");
        assert_eq!(stream_url, "https://knowledge-stream.invalid/mcp");
        assert_eq!(stream_lifecycle, "running");
        assert!(table_exists(&conn, "clawhub_catalog_state"));
        assert!(table_exists(&conn, "clawhub_catalog_entry"));
        assert!(table_exists(&conn, "clawhub_detail_content"));
        assert!(table_exists(&conn, "terminal_jobs_workspace_state"));
        assert!(column_exists(
            &conn,
            "terminal_jobs_workspace_state",
            "terminal_revision"
        ));
        assert!(column_exists(
            &conn,
            "terminal_jobs_workspace_state",
            "jobs_revision"
        ));
        // The Terminal/Jobs state table accepts valid rows and rejects invalid
        // JSON or non-positive revisions.
        conn.execute(
            "INSERT INTO terminal_jobs_workspace_state (
                workspace_path_key, terminal_revision, jobs_revision,
                terminal_json, jobs_json, updated_at
             ) VALUES ('e:/workspace', 1, 1, '[]', '[]', '2026-08-16T00:00:00.000Z')",
            [],
        )
        .expect("seed terminal jobs state row");
        assert!(conn
            .execute(
                "INSERT INTO terminal_jobs_workspace_state (
                    workspace_path_key, terminal_revision, jobs_revision,
                    terminal_json, jobs_json, updated_at
                 ) VALUES ('e:/bad-json', 1, 1, 'not-json', '[]', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO terminal_jobs_workspace_state (
                    workspace_path_key, terminal_revision, jobs_revision,
                    terminal_json, jobs_json, updated_at
                 ) VALUES ('e:/zero-revision', 0, 1, '[]', '[]', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        assert!(table_exists(&conn, "tunnel_workspace_state"));
        assert!(column_exists(&conn, "tunnel_workspace_state", "revision"));
        // The Tunnel state table accepts valid rows and rejects invalid JSON or
        // non-positive revisions.
        conn.execute(
            "INSERT INTO tunnel_workspace_state (
                workspace_path_key, revision, tunnel_json, updated_at
             ) VALUES ('e:/workspace', 1, 'null', '2026-08-16T00:00:00.000Z')",
            [],
        )
        .expect("seed tunnel state row");
        assert!(conn
            .execute(
                "INSERT INTO tunnel_workspace_state (
                    workspace_path_key, revision, tunnel_json, updated_at
                 ) VALUES ('e:/bad-json', 1, 'not-json', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO tunnel_workspace_state (
                    workspace_path_key, revision, tunnel_json, updated_at
                 ) VALUES ('e:/zero-revision', 0, 'null', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        // The System tool settings + Hooks singleton table (Task 9.3.1)
        // accepts valid rows and rejects invalid JSON or non-positive
        // revisions.
        assert!(table_exists(&conn, "system_tool_hooks_state"));
        assert!(column_exists(
            &conn,
            "system_tool_hooks_state",
            "system_tools_revision"
        ));
        assert!(column_exists(
            &conn,
            "system_tool_hooks_state",
            "hooks_revision"
        ));
        conn.execute(
            "INSERT INTO system_tool_hooks_state (
                singleton_id, system_tools_revision, hooks_revision,
                system_tools_json, hooks_json, updated_at
             ) VALUES (1, 1, 1, '[]', '[]', '2026-08-16T00:00:00.000Z')",
            [],
        )
        .expect("seed system tools state row");
        assert!(conn
            .execute(
                "INSERT INTO system_tool_hooks_state (
                    singleton_id, system_tools_revision, hooks_revision,
                    system_tools_json, hooks_json, updated_at
                 ) VALUES (2, 1, 1, '[]', '[]', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO system_tool_hooks_state (
                    singleton_id, system_tools_revision, hooks_revision,
                    system_tools_json, hooks_json, updated_at
                 ) VALUES (1, 0, 1, '[]', '[]', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO system_tool_hooks_state (
                    singleton_id, system_tools_revision, hooks_revision,
                    system_tools_json, hooks_json, updated_at
                 ) VALUES (1, 1, 1, 'not-json', '[]', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        // The App Settings + reserved App Updates singleton table (Task
        // 10.1.1) accepts valid rows and rejects invalid JSON, non-positive
        // revisions, or a non-singleton id.
        assert!(table_exists(&conn, "app_settings_state"));
        assert!(column_exists(
            &conn,
            "app_settings_state",
            "settings_revision"
        ));
        assert!(column_exists(
            &conn,
            "app_settings_state",
            "updates_revision"
        ));
        conn.execute(
            "INSERT INTO app_settings_state (
                singleton_id, settings_revision, updates_revision,
                settings_json, updates_json, updated_at
             ) VALUES (1, 1, 1, '{}', '{}', '2026-08-16T00:00:00.000Z')",
            [],
        )
        .expect("seed app settings state row");
        assert!(conn
            .execute(
                "INSERT INTO app_settings_state (
                    singleton_id, settings_revision, updates_revision,
                    settings_json, updates_json, updated_at
                 ) VALUES (2, 1, 1, '{}', '{}', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO app_settings_state (
                    singleton_id, settings_revision, updates_revision,
                    settings_json, updates_json, updated_at
                 ) VALUES (1, 0, 1, '{}', '{}', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO app_settings_state (
                    singleton_id, settings_revision, updates_revision,
                    settings_json, updates_json, updated_at
                 ) VALUES (1, 1, 1, 'not-json', '{}', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        // The keystore-protected proxy password singleton (migration 026)
        // rejects non-empty-text-less rows and non-singleton ids.
        assert!(table_exists(&conn, "proxy_credential"));
        assert!(conn
            .execute(
                "INSERT INTO proxy_credential (singleton_id, ciphertext, nonce, updated_at)
                 VALUES (1, X'00', X'00', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_ok());
        assert!(conn
            .execute(
                "INSERT INTO proxy_credential (singleton_id, ciphertext, nonce, updated_at)
                 VALUES (2, X'00', X'00', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        // The ClawHub catalog is lazily seeded by the store, so the schema
        // test only asserts the tables exist and the state starts empty.
        let clawhub_state_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM clawhub_catalog_state", [], |row| {
                row.get(0)
            })
            .expect("count ClawHub catalog state");
        assert_eq!(clawhub_state_count, 0);
        assert!(column_exists(&conn, "cron_task", "kind"));
        assert!(column_exists(&conn, "cron_task", "headers_json"));
        assert!(column_exists(&conn, "cron_run", "trigger"));
        assert!(column_exists(&conn, "cron_run", "logs_json"));
        assert!(column_exists(&conn, "cron_run", "handoff_json"));
        assert!(column_exists(&conn, "skill_library_entry_state", "source"));
        assert!(column_exists(
            &conn,
            "skill_library_entry_state",
            "validation_fingerprint"
        ));
        assert!(column_exists(
            &conn,
            "skill_library_entry_state",
            "validation_status"
        ));
        assert!(column_exists(
            &conn,
            "skill_library_entry_state",
            "validation_checked_at"
        ));
        assert!(table_exists(&conn, "memory_organizer_settings"));
        assert!(table_exists(&conn, "memory_organizer_run"));
        assert!(table_exists(&conn, "memory_organizer_history_state"));
        let (organizer_revision, organizer_enabled, organizer_frequency): (i64, i64, String) = conn
            .query_row(
                "SELECT revision, enabled, frequency
                 FROM memory_organizer_settings WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("read seeded organizer settings state");
        assert_eq!(organizer_revision, 1);
        assert_eq!(organizer_enabled, 0);
        assert_eq!(organizer_frequency, "none");
        let history_revision: i64 = conn
            .query_row(
                "SELECT history_revision FROM memory_organizer_history_state WHERE key = 'singleton'",
                [],
                |row| row.get(0),
            )
            .expect("read seeded organizer history revision");
        assert_eq!(history_revision, 1);

        let (revision, default_model_id): (i64, Option<String>) = conn
            .query_row(
                "SELECT revision, default_model_id
                 FROM provider_model_settings_state WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read seeded provider settings state");
        assert_eq!(revision, 1);
        // Migration 024 removes the Provider/Model fixtures, so a fresh
        // database starts with nothing configured and no default Model.
        assert_eq!(default_model_id, None);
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
        assert_eq!(provider_count, 0);
        assert_eq!(model_count, 0);
        // The capacity columns added by migration 022 survive migration 024.
        assert!(column_exists(
            &conn,
            "provider_model_model",
            "context_window"
        ));
        assert!(column_exists(&conn, "provider_model_model", "max_tokens"));
        // Migration 028 completes the model-owned protocol schema: the
        // Provider table has no protocol column and the model protocol is
        // NOT NULL with the three-value CHECK.
        assert!(!column_exists(&conn, "provider_model_provider", "protocol"));
        assert!(column_exists(&conn, "provider_model_model", "protocol"));
        conn.execute(
            "INSERT INTO provider_model_provider (
                id, sort_order, kind, display_name, base_url, credential_status
             ) VALUES ('schema-check-provider', 0, 'custom', 'Schema Check',
                       'https://schema-check.example.test', 'missing')",
            [],
        )
        .expect("seed provider for model schema checks");
        assert!(conn
            .execute(
                "INSERT INTO provider_model_model (
                    id, provider_id, sort_order, label, description,
                    context_window, max_tokens, enabled, protocol
                 ) VALUES (
                    'protocol-less', 'schema-check-provider', 0, 'X', '', NULL, NULL, 1, NULL
                 )",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO provider_model_model (
                    id, provider_id, sort_order, label, description,
                    context_window, max_tokens, enabled, protocol
                 ) VALUES (
                    'bad-protocol', 'schema-check-provider', 0, 'X', '', NULL, NULL, 1,
                    'azure-openai-responses'
                 )",
                [],
            )
            .is_err());
        let (agent_revision, default_orchestrator_id): (i64, String) = conn
            .query_row(
                "SELECT revision, default_orchestrator_id
                 FROM agent_settings_state WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read seeded agent settings state");
        let template_ids = conn
            .prepare("SELECT id FROM agent_settings_template ORDER BY sort_order ASC")
            .expect("prepare seeded agent template query")
            .query_map([], |row| row.get::<_, String>(0))
            .expect("query seeded agent templates")
            .collect::<rusqlite::Result<Vec<_>>>()
            .expect("collect seeded agent templates");
        let route_ids = conn
            .prepare("SELECT id FROM agent_settings_route ORDER BY sort_order ASC")
            .expect("prepare seeded delegation route query")
            .query_map([], |row| row.get::<_, String>(0))
            .expect("query seeded delegation routes")
            .collect::<rusqlite::Result<Vec<_>>>()
            .expect("collect seeded delegation routes");
        assert_eq!(agent_revision, 1);
        assert_eq!(default_orchestrator_id, "orchestrator-main");
        assert_eq!(template_ids.len(), 5);
        assert_eq!(template_ids[0], "orchestrator-main");
        assert_eq!(
            route_ids,
            ["route-research", "route-implementation", "route-review"]
        );

        // Execution policy schema accepts valid rows and rejects invalid modes.
        conn.execute(
            "INSERT INTO execution_policy_state (workspace_path_key) VALUES ('policy-key')",
            [],
        )
        .expect("seed execution policy state with default revision");
        conn.execute(
            "INSERT INTO execution_policy_preference (
                workspace_path_key, stage_id, mode, apply_policy, allowed_output_path, sort_order
             ) VALUES ('policy-key', 'coding', 'worktree', 'explicit', 'src/**', 0)",
            [],
        )
        .expect("seed execution policy preference row");
        assert!(conn
            .execute(
                "INSERT INTO execution_policy_preference (
                    workspace_path_key, stage_id, mode, apply_policy, allowed_output_path, sort_order
                 ) VALUES ('policy-key', 'coding', 'sandbox', 'explicit', 'src/other', 1)",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO execution_policy_preference (
                    workspace_path_key, stage_id, mode, apply_policy, allowed_output_path, sort_order
                 ) VALUES ('policy-key', 'coding', 'worktree', 'explicit', 'src/**', 1)",
                [],
            )
            .is_err());
    }

    #[test]
    fn config_v1_fixture_upgrades_to_latest_preserving_workspace_rows() {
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
        assert_eq!(version, 29);
        assert_eq!(workspace_count, 1);
        assert_eq!(active_workspace_id, "workspace-v1");
        assert!(table_exists(&conn, "provider_model_settings_state"));
        assert!(table_exists(&conn, "agent_settings_state"));
        assert!(table_exists(&conn, "memory_organizer_settings"));
        let (organizer_revision, organizer_enabled): (i64, i64) = conn
            .query_row(
                "SELECT revision, enabled
                 FROM memory_organizer_settings WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read v1-upgraded organizer state");
        assert_eq!(organizer_revision, 1);
        assert_eq!(organizer_enabled, 0);
        let (agent_revision, default_orchestrator_id): (i64, String) = conn
            .query_row(
                "SELECT revision, default_orchestrator_id
                 FROM agent_settings_state WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read v1-upgraded Agent state");
        let agent_template_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM agent_settings_template", [], |row| {
                row.get(0)
            })
            .expect("count v1-upgraded Agent templates");
        let agent_route_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM agent_settings_route", [], |row| {
                row.get(0)
            })
            .expect("count v1-upgraded delegation routes");
        assert_eq!(agent_revision, 1);
        assert_eq!(default_orchestrator_id, "orchestrator-main");
        assert_eq!(agent_template_count, 5);
        assert_eq!(agent_route_count, 3);
    }

    #[test]
    fn config_v2_fixture_upgrades_to_latest_preserving_workspace_and_provider_rows() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 2)
            .expect("create config v2 fixture");
        conn.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
             ) VALUES ('workspace-v2', 'Workspace v2', 'fixture-v2', 'fixture-v2-key',
                       'managed', '2026-07-28T00:00:00Z', '2026-07-28T00:00:00Z')",
            [],
        )
        .expect("insert config v2 workspace");
        conn.execute(
            "UPDATE provider_model_provider SET display_name = 'Anthropic preserved'
             WHERE id = 'anthropic'",
            [],
        )
        .expect("customize config v2 provider row");
        conn.execute(
            "UPDATE provider_model_settings_state SET revision = 7 WHERE singleton_id = 1",
            [],
        )
        .expect("customize config v2 provider revision");

        // Migration 024 deletes seed Providers that were never given a
        // credential, so the row whose survival this test asserts is stopped
        // at v9 (where provider_credential first exists) and marked as
        // configured before the upgrade continues.
        config_migrations()
            .to_version(&mut conn, 9)
            .expect("upgrade config v2 fixture to v9");
        conn.execute(
            "INSERT INTO provider_credential (provider_id, ciphertext, nonce, updated_at)
             VALUES ('anthropic', X'01', X'02', '2026-08-22T00:00:00Z')",
            [],
        )
        .expect("configure the preserved v2 provider");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v2 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        let workspace_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_project WHERE id = 'workspace-v2'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved v2 workspace");
        let (provider_name, provider_revision): (String, i64) = conn
            .query_row(
                "SELECT provider.display_name, state.revision
                 FROM provider_model_provider provider
                 CROSS JOIN provider_model_settings_state state
                 WHERE provider.id = 'anthropic' AND state.singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read preserved provider rows");
        let agent_template_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM agent_settings_template", [], |row| {
                row.get(0)
            })
            .expect("count seeded agent templates");
        let (agent_revision, default_orchestrator_id): (i64, String) = conn
            .query_row(
                "SELECT revision, default_orchestrator_id
                 FROM agent_settings_state WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read seeded Agent state");
        let route_ids = conn
            .prepare("SELECT id FROM agent_settings_route ORDER BY sort_order ASC")
            .expect("prepare seeded v3 delegation routes")
            .query_map([], |row| row.get::<_, String>(0))
            .expect("query seeded v3 delegation routes")
            .collect::<rusqlite::Result<Vec<_>>>()
            .expect("collect seeded v3 delegation routes");
        assert_eq!(version, 29);
        assert_eq!(workspace_count, 1);
        assert_eq!(provider_name, "Anthropic preserved");
        assert_eq!(provider_revision, 7);
        // The remaining unconfigured seed Providers are cleared by 024.
        let preserved_provider_ids = conn
            .prepare("SELECT id FROM provider_model_provider ORDER BY id ASC")
            .expect("prepare preserved provider query")
            .query_map([], |row| row.get::<_, String>(0))
            .expect("query preserved providers")
            .collect::<rusqlite::Result<Vec<_>>>()
            .expect("collect preserved providers");
        assert_eq!(preserved_provider_ids, ["anthropic"]);
        let preserved_default: Option<String> = conn
            .query_row(
                "SELECT default_model_id FROM provider_model_settings_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read preserved default model");
        assert_eq!(preserved_default.as_deref(), Some("claude-sonnet"));
        assert_eq!(agent_template_count, 5);
        assert_eq!(agent_revision, 1);
        assert_eq!(default_orchestrator_id, "orchestrator-main");
        assert_eq!(
            route_ids,
            ["route-research", "route-implementation", "route-review"]
        );
        assert!(table_exists(&conn, "memory_organizer_settings"));
        let (organizer_revision, organizer_enabled): (i64, i64) = conn
            .query_row(
                "SELECT revision, enabled
                 FROM memory_organizer_settings WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read v2-upgraded organizer state");
        assert_eq!(organizer_revision, 1);
        assert_eq!(organizer_enabled, 0);
    }

    #[test]
    fn config_v7_fixture_upgrades_to_v8_adding_workspace_file_state() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 7)
            .expect("create config v7 fixture");
        conn.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
             ) VALUES ('workspace-v7', 'Workspace v7', 'fixture-v7', 'fixture-v7-key',
                       'managed', '2026-07-30T00:00:00Z', '2026-07-30T00:00:00Z')",
            [],
        )
        .expect("insert config v7 workspace");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v7 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        let workspace_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_project WHERE id = 'workspace-v7'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved v7 workspace");
        assert_eq!(version, 29);
        assert_eq!(workspace_count, 1);
        assert!(table_exists(&conn, "workspace_file_state"));

        conn.execute(
            "INSERT INTO workspace_file_state (workspace_path_key) VALUES ('fixture-v7-key')",
            [],
        )
        .expect("seed workspace file revision with the column default");
        let revision: i64 = conn
            .query_row(
                "SELECT revision FROM workspace_file_state
                 WHERE workspace_path_key = 'fixture-v7-key'",
                [],
                |row| row.get(0),
            )
            .expect("read default workspace file revision");
        assert_eq!(revision, 1);
        assert!(conn
            .execute(
                "INSERT INTO workspace_file_state (workspace_path_key, revision)
                 VALUES ('  ', 1)",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO workspace_file_state (workspace_path_key, revision)
                 VALUES ('zero-revision', 0)",
                [],
            )
            .is_err());
    }

    #[test]
    fn config_v8_fixture_upgrades_to_v9_adding_provider_credential_and_keystore_source() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 8)
            .expect("create config v8 fixture");
        // 'keystore' must be rejected before migration 009 rebuilds the CHECK.
        assert!(conn
            .execute(
                "UPDATE provider_model_provider SET credential_source = 'keystore'
                 WHERE id = 'anthropic'",
                [],
            )
            .is_err());

        config_migrations()
            .to_version(&mut conn, 9)
            .expect("upgrade config v8 fixture to v9");
        assert!(table_exists(&conn, "provider_credential"));

        // All seeded providers/models survive the v9 table rebuild. This is
        // asserted at v9 because migration 024 later clears the seeds.
        let provider_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM provider_model_provider", [], |row| {
                row.get(0)
            })
            .expect("count preserved providers");
        let model_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM provider_model_model", [], |row| {
                row.get(0)
            })
            .expect("count preserved models");
        assert_eq!(provider_count, 4);
        assert_eq!(model_count, 5);
        // The settings-state RESTRICT FK still resolves by model id.
        let default_model_id: String = conn
            .query_row(
                "SELECT default_model_id FROM provider_model_settings_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read preserved default model");
        assert_eq!(default_model_id, "claude-sonnet");

        // After migration 009 the 'keystore' source value is accepted.
        conn.execute(
            "UPDATE provider_model_provider SET credential_source = 'keystore'
             WHERE id = 'anthropic'",
            [],
        )
        .expect("'keystore' is an accepted credential_source after migration 009");

        // A credential row can be written and cascade-removed with its provider.
        // 'openai' is safe to delete: none of its models is the default
        // (provider_model_settings_state.default_model_id RESTRICTs 'claude-sonnet').
        conn.execute(
            "INSERT INTO provider_credential (provider_id, ciphertext, nonce, updated_at)
             VALUES ('openai', X'01', X'02', '2026-08-13T00:00:00Z')",
            [],
        )
        .expect("insert provider credential row");
        conn.execute(
            "DELETE FROM provider_model_provider WHERE id = 'openai'",
            [],
        )
        .expect("delete provider cascades to credential");
        let credential_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM provider_credential WHERE provider_id = 'openai'",
                [],
                |row| row.get(0),
            )
            .expect("count cascade-deleted credential rows");
        assert_eq!(credential_count, 0);

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v8 fixture to latest");
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 29);
        // Every remaining seed Provider is unconfigured, so 024 clears them
        // all and drops the dangling default.
        let remaining_providers: i64 = conn
            .query_row("SELECT COUNT(*) FROM provider_model_provider", [], |row| {
                row.get(0)
            })
            .expect("count providers after 024");
        let remaining_default: Option<String> = conn
            .query_row(
                "SELECT default_model_id FROM provider_model_settings_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read default model after 024");
        assert_eq!(remaining_providers, 0);
        assert_eq!(remaining_default, None);
    }

    #[test]
    fn config_v12_fixture_upgrades_to_v13_adding_cron_task_catalog() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 12)
            .expect("create config v12 fixture");
        conn.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
             ) VALUES ('workspace-v12', 'Workspace v12', 'fixture-v12', 'fixture-v12-key',
                       'managed', '2026-08-14T00:00:00Z', '2026-08-14T00:00:00Z')",
            [],
        )
        .expect("insert config v12 workspace");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v12 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 29);
        let workspace_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_project WHERE id = 'workspace-v12'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved v12 workspace");
        assert_eq!(workspace_count, 1);

        assert!(table_exists(&conn, "cron_task_catalog_state"));
        assert!(table_exists(&conn, "cron_task"));
        assert!(table_exists(&conn, "cron_run_history_state"));
        assert!(table_exists(&conn, "cron_run"));
        let catalog_revision: i64 = conn
            .query_row(
                "SELECT catalog_revision FROM cron_task_catalog_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read seeded cron catalog revision");
        assert_eq!(catalog_revision, 1);
        let task_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM cron_task", [], |row| row.get(0))
            .expect("count seeded cron tasks");
        assert_eq!(task_count, 3);
        let (enabled, remaining_runs, next_run_at): (i64, Option<i64>, Option<String>) = conn
            .query_row(
                "SELECT enabled, remaining_runs, next_run_at
                 FROM cron_task WHERE id = 'cron-workspace-check'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("read seeded cron workspace task");
        assert_eq!(enabled, 1);
        assert_eq!(remaining_runs, Some(6));
        assert_eq!(next_run_at.as_deref(), Some("2026-07-18T00:30:00.000Z"));

        // The catalog is writable after the upgrade: membership and target
        // mutations both land.
        conn.execute(
            "INSERT INTO cron_task (
                id, revision, enabled, name, description, cron_expression, remaining_runs,
                next_run_at, created_at, updated_at, kind, script, working_directory,
                method, url, headers_json, body, prompt
             ) VALUES (
                'cron-after-upgrade', 1, 0, 'After upgrade', NULL, '0 0 * * *', NULL,
                NULL, '2026-08-14T00:00:00.000Z', '2026-08-14T00:00:00.000Z',
                'bash', 'printf upgrade', NULL, NULL, NULL, NULL, NULL, NULL
             )",
            [],
        )
        .expect("cron task table is writable after upgrade");
        conn.execute(
            "UPDATE cron_task_catalog_state SET catalog_revision = 2 WHERE singleton_id = 1",
            [],
        )
        .expect("cron catalog state is writable after upgrade");
    }

    #[test]
    fn config_v13_fixture_upgrades_to_v14_adding_cron_run_history() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 13)
            .expect("create config v13 fixture");
        conn.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
             ) VALUES ('workspace-v13', 'Workspace v13', 'fixture-v13', 'fixture-v13-key',
                       'managed', '2026-08-15T00:00:00Z', '2026-08-15T00:00:00Z')",
            [],
        )
        .expect("insert config v13 workspace");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v13 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 29);
        let workspace_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_project WHERE id = 'workspace-v13'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved v13 workspace");
        assert_eq!(workspace_count, 1);

        // The run history state and rows are seeded with the fixture values.
        let history_revision: i64 = conn
            .query_row(
                "SELECT history_revision FROM cron_run_history_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read seeded cron run history revision");
        assert_eq!(history_revision, 1);
        let run_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM cron_run", [], |row| row.get(0))
            .expect("count seeded cron runs");
        assert_eq!(run_count, 3);
        let (status, trigger, duration_ms): (String, String, i64) = conn
            .query_row(
                "SELECT status, trigger, duration_ms
                 FROM cron_run WHERE id = 'cron-run-bash-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("read seeded cron bash run");
        assert_eq!(status, "succeeded");
        assert_eq!(trigger, "manual");
        assert_eq!(duration_ms, 18);

        // The history is writable after the upgrade and rejects invalid rows.
        conn.execute(
            "INSERT INTO cron_run (
                id, task_id, task_revision, attempt, trigger, retry_of, status,
                started_at, completed_at, duration_ms, logs_json, result_json,
                failure_json, handoff_json
             ) VALUES (
                'cron-run-after-upgrade', 'cron-workspace-check', 2, 2, 'manual', NULL,
                'succeeded', '2026-08-15T00:00:00.000Z', '2026-08-15T00:00:00.000Z', 18,
                '[{\"timestamp\":\"2026-08-15T00:00:00.000Z\",\"level\":\"info\",\"message\":\"after upgrade\"}]',
                '{\"kind\":\"bash\",\"exitCode\":0,\"summary\":\"after upgrade\"}', NULL, NULL
             )",
            [],
        )
        .expect("cron run table is writable after upgrade");
        assert!(conn
            .execute(
                "INSERT INTO cron_run (
                    id, task_id, task_revision, attempt, trigger, retry_of, status,
                    started_at, completed_at, duration_ms, logs_json, result_json,
                    failure_json, handoff_json
                 ) VALUES (
                    'cron-run-invalid', 'cron-workspace-check', 1, 1, 'scheduled', NULL,
                    'succeeded', '2026-08-15T00:00:00.000Z', '2026-08-15T00:00:00.000Z', 18,
                    '[]', NULL, NULL, NULL
                 )",
                [],
            )
            .is_err());
        conn.execute(
            "UPDATE cron_run_history_state SET history_revision = 2 WHERE singleton_id = 1",
            [],
        )
        .expect("cron run history state is writable after upgrade");
    }

    #[test]
    fn config_v14_fixture_upgrades_to_v15_adding_mcp_hub_catalog() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 14)
            .expect("create config v14 fixture");
        conn.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
             ) VALUES ('workspace-v14', 'Workspace v14', 'fixture-v14', 'fixture-v14-key',
                       'managed', '2026-08-15T00:00:00Z', '2026-08-15T00:00:00Z')",
            [],
        )
        .expect("insert config v14 workspace");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v14 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 29);
        let workspace_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_project WHERE id = 'workspace-v14'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved v14 workspace");
        assert_eq!(workspace_count, 1);

        // The catalog cache is seeded with the Mock fixture values.
        let catalog_revision: i64 = conn
            .query_row(
                "SELECT catalog_revision FROM mcp_hub_catalog_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read seeded MCP Hub catalog revision");
        assert_eq!(catalog_revision, 1);
        let category_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM mcp_hub_category", [], |row| {
                row.get(0)
            })
            .expect("count seeded MCP Hub categories");
        let entry_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM mcp_hub_entry", [], |row| row.get(0))
            .expect("count seeded MCP Hub entries");
        assert_eq!(category_count, 4);
        assert_eq!(entry_count, 6);
        let (status, installed_at): (String, Option<String>) = conn
            .query_row(
                "SELECT installation_status, installed_at
                 FROM mcp_hub_entry WHERE id = 'schema-lens'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read seeded schema entry");
        assert_eq!(status, "installed");
        assert_eq!(installed_at.as_deref(), Some("2026-07-18T00:00:00.000Z"));

        // The catalog is writable after the upgrade and rejects invalid rows.
        conn.execute(
            "INSERT INTO mcp_hub_entry (
                id, sort_order, name, publisher, summary, tags_json, category_ids_json,
                installation_status, installed_at, staging_path
             ) VALUES (
                'after-upgrade', 70, 'After Upgrade', 'Fixture Co', 'Post-upgrade entry.',
                '[\"upgrade\"]', '[\"developer-tools\"]',
                'available', NULL, NULL
             )",
            [],
        )
        .expect("MCP Hub catalog is writable after upgrade");
        conn.execute(
            "UPDATE mcp_hub_catalog_state SET catalog_revision = 2 WHERE singleton_id = 1",
            [],
        )
        .expect("MCP Hub catalog state is writable after upgrade");
        assert!(conn
            .execute(
                "INSERT INTO mcp_hub_entry (
                    id, sort_order, name, publisher, summary, tags_json, category_ids_json,
                    installation_status, installed_at, staging_path
                 ) VALUES (
                    'broken-status', 80, 'Broken', 'Fixture Co', 'Invalid status row.',
                    '[\"upgrade\"]', '[\"developer-tools\"]',
                    'executing', NULL, NULL
                 )",
                [],
            )
            .is_err());
    }

    #[test]
    fn config_v15_fixture_upgrades_to_v16_adding_mcp_server_catalog() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 15)
            .expect("create config v15 fixture");
        conn.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
             ) VALUES ('workspace-v15', 'Workspace v15', 'fixture-v15', 'fixture-v15-key',
                       'managed', '2026-08-15T00:00:00Z', '2026-08-15T00:00:00Z')",
            [],
        )
        .expect("insert config v15 workspace");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v15 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 29);
        let workspace_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_project WHERE id = 'workspace-v15'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved v15 workspace");
        assert_eq!(workspace_count, 1);
        // The pre-existing MCP Hub catalog is preserved by the v16 migration.
        let hub_revision: i64 = conn
            .query_row(
                "SELECT catalog_revision FROM mcp_hub_catalog_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read preserved MCP Hub catalog revision");
        assert_eq!(hub_revision, 1);
        let hub_entry_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM mcp_hub_entry", [], |row| row.get(0))
            .expect("count preserved MCP Hub entries");
        assert_eq!(hub_entry_count, 6);

        // The server catalog is seeded with the Mock fixture values.
        let (server_revision, server_count): (i64, i64) = conn
            .query_row(
                "SELECT state.catalog_revision, (SELECT COUNT(*) FROM mcp_server)
                 FROM mcp_server_catalog_state state WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read seeded MCP Server catalog state");
        assert_eq!(server_revision, 1);
        assert_eq!(server_count, 3);
        let (source_entry_id, transport_kind, command): (Option<String>, String, Option<String>) =
            conn.query_row(
                "SELECT source_entry_id, transport_kind, command
                 FROM mcp_server WHERE id = 'local-fixture'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("read seeded MCP Server local fixture");
        assert_eq!(source_entry_id.as_deref(), Some("schema-lens"));
        assert_eq!(transport_kind, "stdio");
        assert_eq!(command.as_deref(), Some("nona-mcp-fixture"));

        // The catalog is writable after the upgrade and rejects invalid rows.
        conn.execute(
            "INSERT INTO mcp_server (
                id, revision, sort_order, name, description, source_entry_id,
                transport_kind, command, arguments_json, working_directory,
                environment_json, url, headers_json, lifecycle_status, health_status,
                created_at, updated_at, last_started_at, last_restarted_at,
                last_test_json, last_diagnostics_json, tools_revision, tools_json
             ) VALUES (
                'after-upgrade', 1, 40, 'After Upgrade', NULL, NULL,
                'stdio', 'upgrade-fixture', '[]', NULL, '[]', NULL, NULL,
                'disabled', 'untested', '2026-08-15T00:00:00.000Z',
                '2026-08-15T00:00:00.000Z', NULL, NULL, NULL, NULL, NULL, NULL
             )",
            [],
        )
        .expect("MCP Server catalog is writable after upgrade");
        conn.execute(
            "UPDATE mcp_server_catalog_state SET catalog_revision = 2 WHERE singleton_id = 1",
            [],
        )
        .expect("MCP Server catalog state is writable after upgrade");
        assert!(conn
            .execute(
                "INSERT INTO mcp_server (
                    id, revision, sort_order, name, description, source_entry_id,
                    transport_kind, command, arguments_json, working_directory,
                    environment_json, url, headers_json, lifecycle_status, health_status,
                    created_at, updated_at, last_started_at, last_restarted_at,
                    last_test_json, last_diagnostics_json, tools_revision, tools_json
                 ) VALUES (
                    'broken-kind', 1, 50, 'Broken', NULL, NULL,
                    'spawn', 'upgrade-fixture', '[]', NULL, '[]', NULL, NULL,
                    'disabled', 'untested', '2026-08-15T00:00:00.000Z',
                    '2026-08-15T00:00:00.000Z', NULL, NULL, NULL, NULL, NULL, NULL
                 )",
                [],
            )
            .is_err());
    }

    #[test]
    fn config_v16_fixture_upgrades_to_v17_adding_clawhub_catalog() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 16)
            .expect("create config v16 fixture");
        conn.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
             ) VALUES ('workspace-v16', 'Workspace v16', 'fixture-v16', 'fixture-v16-key',
                       'managed', '2026-08-15T00:00:00Z', '2026-08-15T00:00:00Z')",
            [],
        )
        .expect("insert config v16 workspace");
        conn.execute(
            "UPDATE mcp_server_catalog_state SET catalog_revision = 3 WHERE singleton_id = 1",
            [],
        )
        .expect("customize config v16 MCP Server catalog revision");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v16 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 29);
        let workspace_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_project WHERE id = 'workspace-v16'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved v16 workspace");
        assert_eq!(workspace_count, 1);
        let server_revision: i64 = conn
            .query_row(
                "SELECT catalog_revision FROM mcp_server_catalog_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read preserved MCP Server catalog revision");
        assert_eq!(server_revision, 3);
        // The ClawHub catalog schema exists after the upgrade; the store seeds
        // the fixture lazily, so the state table starts empty here.
        for table in [
            "clawhub_catalog_state",
            "clawhub_catalog_entry",
            "clawhub_detail_content",
        ] {
            assert!(
                table_exists(&conn, table),
                "expected ClawHub table {table} to exist"
            );
        }
        let state_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM clawhub_catalog_state", [], |row| {
                row.get(0)
            })
            .expect("count ClawHub catalog state");
        assert_eq!(state_count, 0);
        // The schema is writable with a representative row and enforces the
        // id grammar and detail ownership.
        conn.execute(
            "INSERT INTO clawhub_catalog_state (singleton_id, catalog_revision) VALUES (1, 1)",
            [],
        )
        .expect("ClawHub catalog state is writable after upgrade");
        conn.execute(
            "INSERT INTO clawhub_catalog_entry (
                id, sort_order, slug, name, publisher, summary, tags_json,
                versions_json, latest_version, updated_at, downloads
             ) VALUES (
                'after-upgrade', 10, 'after-upgrade', 'After Upgrade', 'Fixture Co',
                'A representative ClawHub entry.', '[\"fixture\"]', '[\"1.0.0\"]',
                '1.0.0', '2026-08-15T00:00:00.000Z', 0
             )",
            [],
        )
        .expect("ClawHub catalog entry is writable after upgrade");
        conn.execute(
            "INSERT INTO clawhub_detail_content (entry_id, description, markdown)
             VALUES ('after-upgrade', 'A representative description.', '# After Upgrade')",
            [],
        )
        .expect("ClawHub detail content is writable after upgrade");
        assert!(conn
            .execute(
                "INSERT INTO clawhub_catalog_entry (
                    id, sort_order, slug, name, publisher, summary, tags_json,
                    versions_json, latest_version, updated_at, downloads
                 ) VALUES (
                    'Broken ID', 20, 'broken', 'Broken', 'Fixture Co',
                    'An invalid id row.', '[\"fixture\"]', '[\"1.0.0\"]',
                    '1.0.0', '2026-08-15T00:00:00.000Z', 0
                 )",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO clawhub_detail_content (entry_id, description, markdown)
                 VALUES ('missing-entry', 'A dangling detail.', '# Missing')",
                [],
            )
            .is_err());
    }

    #[test]
    fn config_v17_fixture_upgrades_to_v18_adding_terminal_jobs_state() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 17)
            .expect("create config v17 fixture");
        conn.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
             ) VALUES ('workspace-v17', 'Workspace v17', 'fixture-v17', 'fixture-v17-key',
                       'managed', '2026-08-16T00:00:00Z', '2026-08-16T00:00:00Z')",
            [],
        )
        .expect("insert config v17 workspace");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v17 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 29);
        let workspace_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_project WHERE id = 'workspace-v17'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved v17 workspace");
        assert_eq!(workspace_count, 1);
        // The Terminal Jobs state table exists after the upgrade; the store
        // seeds rows lazily, so it starts empty.
        assert!(table_exists(&conn, "terminal_jobs_workspace_state"));
        let state_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM terminal_jobs_workspace_state",
                [],
                |row| row.get(0),
            )
            .expect("count Terminal Jobs state rows");
        assert_eq!(state_count, 0);
        // The schema is writable with a representative row and enforces the
        // revision and JSON invariants.
        conn.execute(
            "INSERT INTO terminal_jobs_workspace_state (
                workspace_path_key, terminal_revision, jobs_revision,
                terminal_json, jobs_json, updated_at
             ) VALUES ('fixture-v17-key', 1, 1, '[]', '[]', '2026-08-16T00:00:00.000Z')",
            [],
        )
        .expect("Terminal Jobs state is writable after upgrade");
        assert!(conn
            .execute(
                "INSERT INTO terminal_jobs_workspace_state (
                    workspace_path_key, terminal_revision, jobs_revision,
                    terminal_json, jobs_json, updated_at
                 ) VALUES ('fixture-v17-bad', 0, 1, '[]', '[]', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
    }

    #[test]
    fn config_v18_fixture_upgrades_to_v19_adding_tunnel_state() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 18)
            .expect("create config v18 fixture");
        conn.execute(
            "INSERT INTO workspace_project (
                id, name, path, path_key, kind, created_at, updated_at
             ) VALUES ('workspace-v18', 'Workspace v18', 'fixture-v18', 'fixture-v18-key',
                       'managed', '2026-08-16T00:00:00Z', '2026-08-16T00:00:00Z')",
            [],
        )
        .expect("insert config v18 workspace");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v18 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 29);
        let workspace_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_project WHERE id = 'workspace-v18'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved v18 workspace");
        assert_eq!(workspace_count, 1);
        // The pre-existing Terminal Jobs state is preserved by the v19
        // migration (additive), and the Tunnel state table starts empty
        // because the store seeds rows lazily.
        assert!(table_exists(&conn, "terminal_jobs_workspace_state"));
        assert!(table_exists(&conn, "tunnel_workspace_state"));
        let state_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tunnel_workspace_state", [], |row| {
                row.get(0)
            })
            .expect("count Tunnel state rows");
        assert_eq!(state_count, 0);
        // The schema is writable with a representative row and enforces the
        // revision and JSON invariants.
        conn.execute(
            "INSERT INTO tunnel_workspace_state (
                workspace_path_key, revision, tunnel_json, updated_at
             ) VALUES ('fixture-v18-key', 1, 'null', '2026-08-16T00:00:00.000Z')",
            [],
        )
        .expect("Tunnel state is writable after upgrade");
        assert!(conn
            .execute(
                "INSERT INTO tunnel_workspace_state (
                    workspace_path_key, revision, tunnel_json, updated_at
                 ) VALUES ('fixture-v18-bad', 0, 'null', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO tunnel_workspace_state (
                    workspace_path_key, revision, tunnel_json, updated_at
                 ) VALUES ('fixture-v18-bad-json', 1, 'not-json', '2026-08-16T00:00:00.000Z')",
                [],
            )
            .is_err());
    }

    #[test]
    fn config_v22_fixture_upgrades_to_v23_adding_provider_protocol() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 22)
            .expect("create config v22 fixture");

        config_migrations()
            .to_version(&mut conn, 23)
            .expect("upgrade config v22 fixture to v23");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 23);

        let mut statement = conn
            .prepare("SELECT id, protocol FROM provider_model_provider ORDER BY id ASC")
            .expect("prepare provider protocol query");
        let protocols: Vec<(String, String)> = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .expect("query provider protocols")
            .collect::<rusqlite::Result<Vec<_>>>()
            .expect("collect provider protocols");
        assert_eq!(
            protocols,
            vec![
                ("anthropic".to_owned(), "anthropic-messages".to_owned()),
                ("google".to_owned(), "openai-completions".to_owned()),
                ("local-gateway".to_owned(), "openai-completions".to_owned()),
                ("openai".to_owned(), "openai-completions".to_owned()),
            ]
        );

        // The CHECK constraint rejects any value outside the allow-list.
        assert!(conn
            .execute(
                "UPDATE provider_model_provider SET protocol = 'invalid-protocol'
                 WHERE id = 'openai'",
                [],
            )
            .is_err());
    }

    #[test]
    fn config_v23_fixture_upgrades_to_v24_clearing_unconfigured_seed_providers() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 23)
            .expect("create config v23 fixture");
        // Only 'anthropic' was ever given a credential, so only it counts as
        // configured by the user.
        conn.execute(
            "INSERT INTO provider_credential (provider_id, ciphertext, nonce, updated_at)
             VALUES ('anthropic', X'01', X'02', '2026-08-22T00:00:00Z')",
            [],
        )
        .expect("configure the anthropic seed provider");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v23 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 29);

        let provider_ids = conn
            .prepare("SELECT id FROM provider_model_provider ORDER BY id ASC")
            .expect("prepare surviving provider query")
            .query_map([], |row| row.get::<_, String>(0))
            .expect("query surviving providers")
            .collect::<rusqlite::Result<Vec<_>>>()
            .expect("collect surviving providers");
        let model_ids = conn
            .prepare("SELECT id FROM provider_model_model ORDER BY id ASC")
            .expect("prepare surviving model query")
            .query_map([], |row| row.get::<_, String>(0))
            .expect("query surviving models")
            .collect::<rusqlite::Result<Vec<_>>>()
            .expect("collect surviving models");
        assert_eq!(provider_ids, ["anthropic"]);
        assert_eq!(model_ids, ["claude-opus", "claude-sonnet"]);
        // The configured provider keeps its credential row.
        let credential_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM provider_credential WHERE provider_id = 'anthropic'",
                [],
                |row| row.get(0),
            )
            .expect("count preserved credential rows");
        assert_eq!(credential_count, 1);
        // The default still resolves, because its owning provider survived.
        let default_model_id: Option<String> = conn
            .query_row(
                "SELECT default_model_id FROM provider_model_settings_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read default model after upgrade");
        assert_eq!(default_model_id.as_deref(), Some("claude-sonnet"));

        // The rebuilt state table accepts NULL: "no default Model" is legal.
        conn.execute(
            "UPDATE provider_model_settings_state SET default_model_id = NULL
             WHERE singleton_id = 1",
            [],
        )
        .expect("default_model_id is nullable after migration 024");
        let cleared_default: Option<String> = conn
            .query_row(
                "SELECT default_model_id FROM provider_model_settings_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read cleared default model");
        assert_eq!(cleared_default, None);
        // The remaining invariants of the rebuilt table still hold.
        assert!(conn
            .execute(
                "UPDATE provider_model_settings_state SET default_model_id = 'missing-model'
                 WHERE singleton_id = 1",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "UPDATE provider_model_settings_state SET revision = 0 WHERE singleton_id = 1",
                [],
            )
            .is_err());
    }

    #[test]
    fn config_v26_fixture_upgrades_to_v27_adding_model_protocol_override() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 26)
            .expect("create config v26 fixture");
        conn.execute(
            "INSERT INTO provider_model_provider (
                id, sort_order, kind, display_name, base_url, protocol, credential_status
             ) VALUES ('relay', 0, 'custom', 'Relay', 'https://relay.example.com/v1',
                       'openai-completions', 'missing')",
            [],
        )
        .expect("seed a relay provider");
        conn.execute(
            "INSERT INTO provider_model_model (id, provider_id, sort_order, label, description, enabled)
             VALUES ('model-a', 'relay', 0, 'Model A', '', 1)",
            [],
        )
        .expect("seed a relay model");

        config_migrations()
            .to_version(&mut conn, 27)
            .expect("upgrade config v26 fixture to v27");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 27);

        // Existing models inherit the provider protocol (NULL = follow).
        let model_protocol: Option<String> = conn
            .query_row(
                "SELECT protocol FROM provider_model_model WHERE id = 'model-a'",
                [],
                |row| row.get(0),
            )
            .expect("read model protocol after upgrade");
        assert_eq!(model_protocol, None);

        // The CHECK constraint accepts the allow-list and rejects anything else.
        assert!(conn
            .execute(
                "UPDATE provider_model_model SET protocol = 'openai-responses'
                 WHERE id = 'model-a'",
                [],
            )
            .is_ok());
        assert!(conn
            .execute(
                "UPDATE provider_model_model SET protocol = 'invalid-protocol'
                 WHERE id = 'model-a'",
                [],
            )
            .is_err());
    }

    /// Shared seeding for migration 028 tests: one custom relay provider with
    /// an explicit-protocol model, a catalog-resolvable NULL-protocol model
    /// and an unresolvable NULL-protocol model; one built-in anthropic
    /// provider with an exact catalog hit; one openai provider whose catalog
    /// is mixed so an unknown model cannot be salvaged.
    fn seed_v27_protocol_fixture(conn: &Connection) {
        conn.execute(
            "INSERT INTO provider_model_provider (
                id, sort_order, kind, display_name, base_url, protocol, credential_status
             ) VALUES
                ('relay', 0, 'custom', 'Relay', 'https://relay.example.com/v1',
                 'anthropic-messages', 'missing'),
                ('anthropic', 1, 'built-in', 'Anthropic', 'https://api.anthropic.com',
                 'anthropic-messages', 'missing'),
                ('xai', 2, 'built-in', 'xAI', 'https://api.x.ai/v1',
                 'openai-completions', 'missing')",
            [],
        )
        .expect("seed v27 providers");
        conn.execute(
            "INSERT INTO provider_model_model (
                id, provider_id, sort_order, label, description, enabled, protocol
             ) VALUES
                ('relay-explicit', 'relay', 0, 'Relay Explicit', '', 1, 'openai-responses'),
                ('claude-sonnet-4-5', 'relay', 1, 'Sonnet via Relay', '', 1, NULL),
                ('mystery-model', 'relay', 2, 'Mystery', '', 1, NULL),
                ('claude-opus-4-5', 'anthropic', 0, 'Opus', '', 1, NULL),
                ('grok-future', 'xai', 0, 'Future', '', 1, NULL)",
            [],
        )
        .expect("seed v27 models");
        conn.execute(
            "INSERT INTO provider_credential (provider_id, ciphertext, nonce, updated_at)
             VALUES ('relay', X'01', X'02', '2026-08-27T00:00:00Z')",
            [],
        )
        .expect("seed v27 relay credential");
    }

    #[test]
    fn config_v27_fixture_upgrades_to_v28_materializing_model_protocols() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 27)
            .expect("create config v27 fixture");
        seed_v27_protocol_fixture(&conn);
        // The default is a NULL-protocol model that only the catalog can
        // classify ('relay' is not a catalog provider, so the global model
        // consensus applies): it survives and the default is restored.
        conn.execute(
            "UPDATE provider_model_settings_state SET default_model_id = 'claude-sonnet-4-5'
             WHERE singleton_id = 1",
            [],
        )
        .expect("point the default at a backfillable model");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v27 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        assert_eq!(version, 29);

        // Provider protocol column is gone; providers and credentials stay.
        assert!(!column_exists(&conn, "provider_model_provider", "protocol"));
        let provider_ids = conn
            .prepare("SELECT id FROM provider_model_provider ORDER BY id ASC")
            .expect("prepare provider query")
            .query_map([], |row| row.get::<_, String>(0))
            .expect("query providers")
            .collect::<rusqlite::Result<Vec<_>>>()
            .expect("collect providers");
        assert_eq!(provider_ids, ["anthropic", "relay", "xai"]);
        let relay_credential: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM provider_credential WHERE provider_id = 'relay'",
                [],
                |row| row.get(0),
            )
            .expect("count relay credential");
        assert_eq!(relay_credential, 1);

        // Explicit protocols round-trip verbatim; the old provider protocol
        // value ('anthropic-messages' on 'relay') is NOT copied onto
        // 'relay-explicit'.
        let protocol: String = conn
            .query_row(
                "SELECT protocol FROM provider_model_model WHERE id = 'relay-explicit'",
                [],
                |row| row.get(0),
            )
            .expect("read explicit model protocol");
        assert_eq!(protocol, "openai-responses");

        // Catalog backfill: global consensus for the relay's known model,
        // exact hit for the built-in anthropic model.
        let sonnet: String = conn
            .query_row(
                "SELECT protocol FROM provider_model_model WHERE id = 'claude-sonnet-4-5'",
                [],
                |row| row.get(0),
            )
            .expect("read backfilled sonnet protocol");
        assert_eq!(sonnet, "anthropic-messages");
        let opus: String = conn
            .query_row(
                "SELECT protocol FROM provider_model_model WHERE id = 'claude-opus-4-5'",
                [],
                |row| row.get(0),
            )
            .expect("read backfilled opus protocol");
        assert_eq!(opus, "anthropic-messages");

        // Unresolvable models are dropped: unknown id on a custom relay, and
        // an unknown model under the mixed openai catalog.
        let remaining: Vec<String> = conn
            .prepare("SELECT id FROM provider_model_model ORDER BY id ASC")
            .expect("prepare model query")
            .query_map([], |row| row.get(0))
            .expect("query models")
            .collect::<rusqlite::Result<Vec<_>>>()
            .expect("collect models");
        assert_eq!(
            remaining,
            ["claude-opus-4-5", "claude-sonnet-4-5", "relay-explicit"]
        );

        // The default survives because its model was salvaged.
        let default_model_id: Option<String> = conn
            .query_row(
                "SELECT default_model_id FROM provider_model_settings_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read default model");
        assert_eq!(default_model_id.as_deref(), Some("claude-sonnet-4-5"));
    }

    #[test]
    fn config_v28_fixture_upgrades_to_v29_with_empty_model_roles() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 28)
            .expect("create config v28 fixture");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v28 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded config version");
        let role_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM provider_model_role", [], |row| {
                row.get(0)
            })
            .expect("count model roles");
        assert_eq!(version, 29);
        assert_eq!(role_count, 0);

        conn.execute(
            "INSERT INTO provider_model_provider (
                id, sort_order, kind, display_name, base_url,
                credential_status, credential_source, credential_updated_at
             ) VALUES ('role-provider', 0, 'custom', 'Role Provider',
                       'https://roles.example.test/v1', 'missing', NULL, NULL)",
            [],
        )
        .expect("insert role provider");
        conn.execute(
            "INSERT INTO provider_model_model (
                id, provider_id, sort_order, label, description,
                context_window, max_tokens, enabled, protocol
             ) VALUES ('role-model', 'role-provider', 0, 'Role Model', '',
                       NULL, NULL, 1, 'openai-completions')",
            [],
        )
        .expect("insert role model");
        conn.execute(
            "INSERT INTO provider_model_role (role, model_id) VALUES ('review', 'role-model')",
            [],
        )
        .expect("bind role model");
        assert!(conn
            .execute(
                "INSERT INTO provider_model_role (role, model_id) VALUES ('unknown', 'role-model')",
                [],
            )
            .is_err());
        conn.execute(
            "DELETE FROM provider_model_model WHERE id = 'role-model'",
            [],
        )
        .expect("delete bound model");
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM provider_model_role", [], |row| {
                row.get(0)
            })
            .expect("count cascaded roles");
        assert_eq!(remaining, 0);
    }

    #[test]
    fn config_v27_fixture_clears_defaults_of_unsalvageable_models() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("enable foreign keys");
        config_migrations()
            .to_version(&mut conn, 27)
            .expect("create config v27 fixture");
        seed_v27_protocol_fixture(&conn);
        conn.execute(
            "UPDATE provider_model_settings_state SET default_model_id = 'mystery-model'
             WHERE singleton_id = 1",
            [],
        )
        .expect("point the default at an unresolvable model");

        config_migrations()
            .to_latest(&mut conn)
            .expect("upgrade config v27 fixture to latest");

        let default_model_id: Option<String> = conn
            .query_row(
                "SELECT default_model_id FROM provider_model_settings_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read cleared default model");
        // The model was dropped by the catalog backfill, so the dangling
        // reference is cleared instead of blocking the migration.
        assert_eq!(default_model_id, None);
        let mystery: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM provider_model_model WHERE id = 'mystery-model'",
                [],
                |row| row.get(0),
            )
            .expect("count mystery model");
        assert_eq!(mystery, 0);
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
        assert_eq!(version, 4);

        for table in [
            "memory_meta",
            "memory_fts",
            "memory_fts_tri",
            "memory_catalog_state",
        ] {
            assert!(
                table_exists(&conn, table),
                "expected table or virtual table {table} to exist"
            );
        }
        for column in [
            "id",
            "revision",
            "workspace_path",
            "review_status",
            "confidence_auto_downgraded",
        ] {
            assert!(
                column_exists(&conn, "memory_meta", column),
                "expected memory_meta.{column} to exist"
            );
        }
        let catalog_revision: i64 = conn
            .query_row(
                "SELECT catalog_revision FROM memory_catalog_state WHERE key = 'singleton'",
                [],
                |row| row.get(0),
            )
            .expect("read catalog revision");
        assert_eq!(catalog_revision, 1);
    }

    #[test]
    fn memory_v3_fixture_upgrades_to_v4_adding_catalog_columns() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        memory_migrations()
            .to_version(&mut conn, 3)
            .expect("create memory v3 fixture");
        conn.execute(
            "INSERT INTO memory_meta (
                slug, type, scope, description, confidence, body_path, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![
                "memory-v3",
                "fact",
                "workspace",
                "Memory v3",
                "high",
                "memory-v3.md",
                "2026-08-15T00:00:00Z"
            ],
        )
        .expect("insert memory v3 metadata");
        conn.execute(
            "INSERT INTO memory_fts (slug, description, body, aliases)
             VALUES (?1, ?2, ?3, ?4)",
            params!["memory-v3", "Memory v3", "v3 sentinel", "fixture"],
        )
        .expect("insert memory v3 FTS row");

        memory_migrations()
            .to_latest(&mut conn)
            .expect("upgrade memory v3 fixture to latest");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded memory user_version");
        assert_eq!(version, 4);
        for column in [
            "id",
            "revision",
            "workspace_path",
            "review_status",
            "confidence_auto_downgraded",
        ] {
            assert!(
                column_exists(&conn, "memory_meta", column),
                "expected memory_meta.{column} to exist after v4 upgrade"
            );
        }
        // The v4 migration backfills id from slug for pre-existing rows so every
        // memory stays addressable through the domain identifier grammar.
        let (id, revision, review_status, auto_downgraded): (String, i64, String, i64) = conn
            .query_row(
                "SELECT id, revision, review_status, confidence_auto_downgraded
                 FROM memory_meta WHERE slug = 'memory-v3'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .expect("read upgraded v3 metadata row");
        assert_eq!(id, "memory-v3");
        assert_eq!(revision, 1);
        assert_eq!(review_status, "reviewed");
        assert_eq!(auto_downgraded, 0);
        let fts_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM memory_fts WHERE slug = 'memory-v3' AND body MATCH 'v3'",
                [],
                |row| row.get(0),
            )
            .expect("query preserved memory FTS row");
        assert_eq!(fts_count, 1);
        assert!(table_exists(&conn, "memory_catalog_state"));
        let catalog_revision: i64 = conn
            .query_row(
                "SELECT catalog_revision FROM memory_catalog_state WHERE key = 'singleton'",
                [],
                |row| row.get(0),
            )
            .expect("read seeded memory catalog revision");
        assert_eq!(catalog_revision, 1);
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
