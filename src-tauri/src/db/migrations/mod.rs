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
        M::up(include_str!("chat_history/019_cli_session_binding.sql")),
        M::up(include_str!("chat_history/020_conversation_git_binding.sql")),
        M::up(include_str!("chat_history/021_cli_session_cwd.sql")),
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
        M::up(include_str!("config/030_model_sampling.sql")),
        M::up(include_str!("config/031_cli_harness_protocol.sql")),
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
#[path = "mod_tests.rs"] mod tests; 
