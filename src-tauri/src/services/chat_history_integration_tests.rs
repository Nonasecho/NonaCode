use std::{
    path::Path,
    sync::{Arc, Mutex},
};

use rusqlite::{params, Connection};

use super::{
    conversation::store::ConversationCatalogStore,
    history_search::store::HistorySearchStore,
    transcript::store::{
        ChatTranscriptStore, PersistedAssistantSnapshot, PersistedAssistantStatus,
        PersistedChatMessage, PersistedChatRole, PersistedComposerModeId,
    },
    workspace::path::workspace_path_key,
};
use crate::db::migrations::chat_history_migrations;

const USER_MESSAGE_ID: &str = "message-integration-user";
const ASSISTANT_MESSAGE_ID: &str = "message-integration-assistant";
const SEGMENT_ID: &str = "segment-integration";
const CREATED_AT: &str = "2026-07-27T00:00:00+00:00";
const ASSISTANT_CREATED_AT: &str = "2026-07-27T00:00:01+00:00";
const SEARCH_BODY: &str = "Integration gate proves the shared history database.";

#[test]
fn conversation_transcript_and_search_share_one_migrated_database() -> anyhow::Result<()> {
    let conn = migrated_connection()?;
    let shared = Arc::new(Mutex::new(conn));
    let conversation_store = ConversationCatalogStore::new(Path::new("chat-history.sqlite3"));
    let transcript_store = ChatTranscriptStore::new(Path::new("chat-history.sqlite3"));
    let search_store = HistorySearchStore::new(Arc::clone(&shared));
    let workspace = test_workspace("shared-database");
    let other_workspace = test_workspace("other-workspace");

    let conversation = {
        let mut conn = shared.lock().expect("lock shared chat history database");
        conversation_store.create(&mut conn, &workspace, Some("Integration Gate"))?
    };

    {
        let mut conn = shared.lock().expect("lock shared chat history database");
        write_history_fixture(&mut conn, &workspace, &conversation.id)?;
    }

    {
        let conn = shared.lock().expect("lock shared chat history database");
        let transcript =
            transcript_store.list_messages(&conn, &workspace, &conversation.id, None, Some(50))?;
        assert_eq!(transcript.total, 2);
        assert_eq!(transcript.items[0].id, USER_MESSAGE_ID);
        assert_eq!(transcript.items[0].role, PersistedChatRole::User);
        assert_eq!(transcript.items[0].workspace_path, workspace);
        assert_eq!(transcript.items[0].conversation_id, conversation.id);
        assert_eq!(transcript.items[0].content, SEARCH_BODY);
        assert_eq!(transcript.items[0].created_at, CREATED_AT);
        assert_eq!(transcript.items[0].sequence, 1);
        assert_eq!(transcript.items[1].id, ASSISTANT_MESSAGE_ID);
        assert_eq!(transcript.items[1].role, PersistedChatRole::Assistant);
        assert_eq!(transcript.items[1].workspace_path, workspace);
        assert_eq!(transcript.items[1].conversation_id, conversation.id);
        assert_eq!(transcript.items[1].created_at, ASSISTANT_CREATED_AT);
        assert_eq!(transcript.items[1].sequence, 2);
        let assistant = transcript.items[1]
            .assistant
            .as_ref()
            .expect("assistant fixture snapshot");
        assert_eq!(assistant.status, PersistedAssistantStatus::Completed);
        assert_eq!(assistant.model_id, "gpt-5-codex");
        assert_eq!(assistant.mode_id, Some(PersistedComposerModeId::Agent));

        let isolated = transcript_store.list_messages(
            &conn,
            &other_workspace,
            &conversation.id,
            None,
            Some(50),
        )?;
        assert_eq!(isolated.total, 0);
        assert!(isolated.items.is_empty());
    }

    let search = search_store.search(
        &workspace,
        "shared history",
        Some(&conversation.id),
        None,
        Some(10),
    )?;
    assert_eq!(search.total, 1);
    assert_eq!(search.items.len(), 1);
    assert_eq!(search.items[0].message_id, USER_MESSAGE_ID);
    assert_eq!(search.items[0].conversation_id, conversation.id);
    assert_eq!(search.items[0].conversation_title, "Integration Gate");
    assert_eq!(search.items[0].locator.sequence, 1);

    let isolated_search = search_store.search(
        &other_workspace,
        "shared history",
        Some(&conversation.id),
        None,
        Some(10),
    )?;
    assert_eq!(isolated_search.total, 0);
    assert!(isolated_search.items.is_empty());

    let segment = search_store.load_segment(
        &workspace,
        &search.items[0].locator.conversation_id,
        &search.items[0].locator.message_id,
        search.items[0].locator.sequence,
        Some(2),
    )?;
    assert_eq!(segment.target_message_id, USER_MESSAGE_ID);
    assert_eq!(segment.messages.len(), 2);
    assert_eq!(segment.messages[0].id, USER_MESSAGE_ID);
    assert_eq!(segment.messages[1].id, ASSISTANT_MESSAGE_ID);

    let deleted = {
        let mut conn = shared.lock().expect("lock shared chat history database");
        conversation_store.delete(&mut conn, &workspace, &conversation.id)?
    };
    assert_eq!(deleted.removed_conversation_id, conversation.id);
    assert_eq!(deleted.active_conversation_id, None);

    {
        let conn = shared.lock().expect("lock shared chat history database");
        let transcript =
            transcript_store.list_messages(&conn, &workspace, &conversation.id, None, Some(50))?;
        assert_eq!(transcript.total, 0);
        assert!(transcript.items.is_empty());

        for (table, id_column) in [
            ("chatHistory", "id"),
            ("chatHistorySegment", "conversation_id"),
            ("chatHistoryMessageFts", "conversation_id"),
            ("chatHistorySegmentFts", "conversation_id"),
            ("chatHistoryFtsSegmentIndex", "conversation_id"),
            ("chatHistoryShare", "conversation_id"),
            ("chatHistoryActiveConversation", "conversation_id"),
        ] {
            assert_eq!(
                conversation_row_count(&conn, table, id_column, &conversation.id)?,
                0,
                "expected {table} rows to be removed"
            );
        }
    }

    let search = search_store.search(
        &workspace,
        "shared history",
        Some(&conversation.id),
        None,
        Some(10),
    )?;
    assert_eq!(search.total, 0);
    assert!(search.items.is_empty());

    Ok(())
}

fn migrated_connection() -> anyhow::Result<Connection> {
    let mut conn = Connection::open_in_memory()?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    chat_history_migrations().to_latest(&mut conn)?;
    Ok(conn)
}

fn test_workspace(name: &str) -> String {
    std::env::temp_dir()
        .join("nonacode-chat-history-integration-tests")
        .join(name)
        .to_string_lossy()
        .into_owned()
}

fn write_history_fixture(
    conn: &mut Connection,
    workspace: &str,
    conversation_id: &str,
) -> anyhow::Result<()> {
    let cwd_key = workspace_path_key(workspace)?;
    let messages_json = serde_json::to_string(&vec![
        PersistedChatMessage {
            id: USER_MESSAGE_ID.to_string(),
            role: PersistedChatRole::User,
            content: SEARCH_BODY.to_string(),
            created_at: CREATED_AT.to_string(),
            sequence: 1,
            assistant: None,
            ..Default::default()
        },
        PersistedChatMessage {
            id: ASSISTANT_MESSAGE_ID.to_string(),
            role: PersistedChatRole::Assistant,
            content: "The integration gate observed both projections.".to_string(),
            created_at: ASSISTANT_CREATED_AT.to_string(),
            sequence: 2,
            assistant: Some(PersistedAssistantSnapshot {
                trigger_message_id: USER_MESSAGE_ID.to_string(),
                run_id: "run-integration".to_string(),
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
                started_at: CREATED_AT.to_string(),
                updated_at: ASSISTANT_CREATED_AT.to_string(),
                ended_at: Some(ASSISTANT_CREATED_AT.to_string()),
                error: None,
                tool_calls: None,
                request_payload: None,
                stop_reason: None,
            }),
            ..Default::default()
        },
    ])?;

    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO chatHistorySegment (
            conversation_id, segment_index, segment_id, messages_json,
            message_count, created_at, updated_at
         ) VALUES (?1, 0, ?2, ?3, 2, ?4, ?5)",
        params![
            conversation_id,
            SEGMENT_ID,
            messages_json,
            CREATED_AT,
            ASSISTANT_CREATED_AT
        ],
    )?;
    tx.execute(
        "INSERT INTO chatHistoryMessageFts (
            conversation_id, segment_index, segment_id, message_index, message_id,
            role, title, cwd, cwd_key, body, created_at, updated_at
         ) VALUES (?1, 0, ?2, 0, ?3, 'user', 'Integration Gate', ?4, ?5, ?6, ?7, ?7)",
        params![
            conversation_id,
            SEGMENT_ID,
            USER_MESSAGE_ID,
            workspace,
            cwd_key,
            SEARCH_BODY,
            CREATED_AT
        ],
    )?;
    tx.execute(
        "INSERT INTO chatHistorySegmentFts (
            conversation_id, segment_index, segment_id, title, cwd, body,
            created_at, updated_at
         ) VALUES (?1, 0, ?2, 'Integration Gate', ?3, ?4, ?5, ?5)",
        params![
            conversation_id,
            SEGMENT_ID,
            workspace,
            SEARCH_BODY,
            CREATED_AT
        ],
    )?;
    tx.execute(
        "INSERT INTO chatHistoryFtsSegmentIndex (
            conversation_id, segment_index, segment_updated_at,
            conversation_updated_at, indexed_at
         ) VALUES (?1, 0, ?2, ?2, ?2)",
        params![conversation_id, ASSISTANT_CREATED_AT],
    )?;
    tx.execute(
        "INSERT INTO chatHistoryShare (conversation_id, share_token, shared_at)
         VALUES (?1, ?2, ?3)",
        params![conversation_id, "share-integration", CREATED_AT],
    )?;
    tx.commit()?;
    Ok(())
}

fn conversation_row_count(
    conn: &Connection,
    table: &str,
    id_column: &str,
    conversation_id: &str,
) -> anyhow::Result<i64> {
    let sql = format!("SELECT COUNT(*) FROM {table} WHERE {id_column} = ?1");
    Ok(conn.query_row(&sql, params![conversation_id], |row| row.get(0))?)
}
