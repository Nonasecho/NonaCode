//! Chat Runtime integration gate (Task 5.5.1).
//!
//! Verifies that `ChatComposerStore`, `ChatTurnQueueStore` and
//! `ChatContextStore` cooperate on the same chat-history database and
//! workspace scope. No production code is modified by this gate.

use anyhow::Result;

use crate::db::AppDatabase;
use crate::services::chat_composer::{ChatComposerStore, SendMessageRequest};
use crate::services::chat_context::ChatContextStore;
use crate::services::chat_turn_queue::ChatTurnQueueStore;
use crate::services::conversation::store::ConversationCatalogStore;
use crate::services::workspace::path::normalize_observed_path;

fn migrated_db() -> AppDatabase {
    let data_dir = tempfile::tempdir().expect("tempdir for db");
    let db = AppDatabase::open_at(data_dir.path().to_path_buf()).expect("migrated AppDatabase");
    crate::services::provider_model_settings::store::seed_provider_fixture(&db)
        .expect("seed provider fixture");
    db
}

fn default_context(workspace_path: &str) -> crate::services::chat_composer::ChatComposerContextDto {
    use crate::services::chat_composer::{ChatComposerAttachmentDto, ChatComposerContextDto};
    ChatComposerContextDto {
        working_directory: workspace_path.to_string(),
        model_id: "claude-sonnet".into(),
        mode_id: "agent".into(),
        task_constraint: None,
        attachments: Vec::<ChatComposerAttachmentDto>::new(),
    }
}

#[test]
fn compose_then_queue_then_context_shares_one_database() -> Result<()> {
    let db = migrated_db();
    let workspace = tempfile::tempdir()?;
    let workspace_path = workspace
        .path()
        .canonicalize()?
        .to_string_lossy()
        .into_owned();
    let identity = normalize_observed_path(&workspace_path)?;

    // Create a conversation first (compose requires the chatHistory row).
    let conversation = db.with_chat_history_mut(|conn| {
        let store = ConversationCatalogStore::new(db.chat_history_path());
        store.create(conn, &identity.path, Some("Integration test"))
    })?;
    let conversation_id = conversation.id.clone();

    let composer = ChatComposerStore::new();
    let queue = ChatTurnQueueStore::new();
    let context = ChatContextStore::new(crate::services::lifecycle::LifecycleSupervisor::new(
        crate::services::lifecycle::SupervisorConfig::default(),
    ));

    // --- compose: write a user message ---
    let send_result = composer.send_message(
        &db,
        &identity.path,
        &SendMessageRequest {
            workspace_path: identity.path.clone(),
            conversation_id: conversation_id.clone(),
            content: "Hello integration test".into(),
            context: default_context(&identity.path),
        },
    )?;
    use crate::services::transcript::store::PersistedChatRole;
    assert_eq!(send_result.message.role, PersistedChatRole::User);
    assert_eq!(send_result.message.sequence, 1);

    // --- queue: enqueue the same content ---
    let enqueue_result = queue.enqueue(
        &db,
        &identity.path,
        &conversation_id,
        "Hello integration test",
        &default_context(&identity.path),
    )?;
    assert_eq!(enqueue_result.snapshot.items.len(), 1);
    assert!(enqueue_result.snapshot.items[0].estimated_tokens > 0);
    let queue_item_id = enqueue_result.item.id.clone();
    let queued_tokens = enqueue_result.item.estimated_tokens;

    // --- context: should see the queue item's tokens projected ---
    let scope_state = context.get_scope_state(&db, &identity.path, &conversation_id)?;
    assert_eq!(
        scope_state.budget.projected_queued_tokens, queued_tokens,
        "context must project the queued item's estimated tokens"
    );
    assert!(
        scope_state.budget.used_tokens > 0,
        "context must report nonzero used tokens (history message present)"
    );

    // --- queue: claim the head ---
    let claim = queue.claim_next(&db, &identity.path, &conversation_id)?;
    assert!(claim.item.is_some(), "claim should return the head item");
    use crate::services::chat_turn_queue::ChatQueuedTurnStatusDto;
    assert_eq!(
        claim.item.as_ref().unwrap().status,
        ChatQueuedTurnStatusDto::Sending
    );

    // --- queue: complete removes the head ---
    queue.complete(&db, &identity.path, &conversation_id, &queue_item_id)?;
    let after_complete = queue.list(&db, &identity.path, &conversation_id)?;
    assert_eq!(
        after_complete.items.len(),
        0,
        "queue must be empty after complete"
    );

    // --- context: projectedQueuedTokens should now be 0 ---
    let scope_after = context.get_scope_state(&db, &identity.path, &conversation_id)?;
    assert_eq!(
        scope_after.budget.projected_queued_tokens, 0,
        "projected queued tokens must be 0 after queue is drained"
    );

    // --- workspace isolation is enforced at compose/queue layer (cwd_key check);
    //     context is per-conversation and naturally isolated by conversation_id. ---

    Ok(())
}

#[test]
fn queue_recovery_resets_sending_to_queued() -> Result<()> {
    let db = migrated_db();
    let workspace = tempfile::tempdir()?;
    let workspace_path = workspace
        .path()
        .canonicalize()?
        .to_string_lossy()
        .into_owned();
    let identity = normalize_observed_path(&workspace_path)?;

    // Create a conversation + enqueue + claim (item is now 'sending').
    let conversation = db.with_chat_history_mut(|conn| {
        let store = ConversationCatalogStore::new(db.chat_history_path());
        store.create(conn, &identity.path, Some("Recovery test"))
    })?;
    let conversation_id = conversation.id.clone();

    let queue = ChatTurnQueueStore::new();
    queue.enqueue(
        &db,
        &identity.path,
        &conversation_id,
        "Recovery test message",
        &default_context(&identity.path),
    )?;
    queue.claim_next(&db, &identity.path, &conversation_id)?;

    // Simulate a restart: recover in-flight items.
    ChatTurnQueueStore::recover_in_flight(&db)?;

    // The item should be back to 'queued'.
    let snapshot = queue.list(&db, &identity.path, &conversation_id)?;
    assert_eq!(snapshot.items.len(), 1);
    assert_eq!(
        snapshot.items[0].status,
        crate::services::chat_turn_queue::ChatQueuedTurnStatusDto::Queued,
        "sending item must be recovered as queued after restart"
    );

    Ok(())
}
