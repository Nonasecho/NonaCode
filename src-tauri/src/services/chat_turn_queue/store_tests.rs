//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use anyhow::Result;
    use tempfile::TempDir;

    use super::*;
    use crate::{
        db::AppDatabase,
        services::{
            chat_composer::ChatComposerContextDto, conversation::store::ConversationCatalogStore,
            error::ServiceError,
        },
    };

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        store: ChatTurnQueueStore,
        conversation_store: ConversationCatalogStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
            Ok(Self {
                _root: root,
                db,
                store: ChatTurnQueueStore::new(),
                conversation_store,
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

        fn context(&self, workspace: &str) -> ChatComposerContextDto {
            ChatComposerContextDto {
                working_directory: workspace.to_string(),
                model_id: "claude-sonnet".to_string(),
                mode_id: "agent".to_string(),
                task_constraint: None,
                attachments: Vec::new(),
            }
        }
    }

    #[test]
    fn enqueue_creates_queued_item() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);

        let result =
            fixture
                .store
                .enqueue(&fixture.db, &workspace, &conversation_id, "Hello", &context)?;

        assert_eq!(result.item.status, ChatQueuedTurnStatusDto::Queued);
        assert_eq!(result.item.position, 1);
        assert_eq!(result.item.content, "Hello");
        assert_eq!(result.item.workspace_path, workspace);
        assert!(result
            .snapshot
            .items
            .iter()
            .all(|item| item.workspace_path == workspace));
        Ok(())
    }

    #[test]
    fn legacy_and_matching_task_constraints_claim_but_conflicts_block() -> Result<()> {
        use crate::services::auto_work_contract::{RequestedAction, ReviewPolicy, TaskConstraint};

        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;

        // A legacy context with no taskConstraint remains dispatchable.
        let legacy = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "legacy", &legacy)?;
        let claimed = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        assert_eq!(
            claimed.item.as_ref().map(|item| item.content.as_str()),
            Some("legacy")
        );
        assert_eq!(
            claimed
                .item
                .as_ref()
                .and_then(|item| item.context.task_constraint),
            Some(TaskConstraint {
                requested_action: RequestedAction::Auto,
                review_policy: ReviewPolicy::Auto,
            })
        );
        let persisted_context: String = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row(
                "SELECT context_json FROM chat_turn_queue WHERE id = ?1",
                [claimed.item.as_ref().expect("legacy claim").id.as_str()],
                |row| row.get(0),
            )?)
        })?;
        assert_eq!(
            serde_json::from_str::<ChatComposerContextDto>(&persisted_context)?.task_constraint,
            Some(TaskConstraint {
                requested_action: RequestedAction::Auto,
                review_policy: ReviewPolicy::Auto,
            })
        );
        fixture.store.complete(
            &fixture.db,
            &workspace,
            &conversation_id,
            &claimed.item.expect("legacy claim").id,
        )?;

        let mut conflicting = fixture.context(&workspace);
        conflicting.task_constraint = Some(TaskConstraint {
            requested_action: RequestedAction::Execute,
            review_policy: ReviewPolicy::Auto,
        });
        fixture.store.enqueue(
            &fixture.db,
            &workspace,
            &conversation_id,
            "conflict",
            &conflicting,
        )?;
        let blocked = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        assert!(blocked.item.is_none());
        assert!(blocked.snapshot.paused);
        assert_eq!(
            blocked.snapshot.items[0].status,
            ChatQueuedTurnStatusDto::Blocked
        );
        assert!(blocked.snapshot.items[0]
            .error
            .as_deref()
            .is_some_and(|error| error.contains("conflicts")));
        Ok(())
    }

    #[test]
    fn malformed_context_is_persistently_blocked_before_claim() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let cwd_key = workspace_path_key(&workspace)?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "INSERT INTO chat_turn_queue (
                    id, cwd_key, conversation_id, content, context_json,
                    estimated_tokens, status, error, created_at, updated_at
                 ) VALUES ('malformed', ?1, ?2, 'bad', '{', 1, 'queued', NULL, ?3, ?3)",
                params![cwd_key, conversation_id, now_iso()],
            )?;
            Ok(())
        })?;

        fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)
            .expect_err("malformed context must fail closed");
        let (status, paused): (String, i64) = fixture.db.with_chat_history(|conn| {
            Ok((
                conn.query_row(
                    "SELECT status FROM chat_turn_queue WHERE id = 'malformed'",
                    [],
                    |row| row.get(0),
                )?,
                conn.query_row(
                    "SELECT paused FROM chat_turn_queue_paused
                     WHERE cwd_key = ?1 AND conversation_id = ?2",
                    params![cwd_key, conversation_id],
                    |row| row.get(0),
                )?,
            ))
        })?;
        assert_eq!(status, "blocked");
        assert_eq!(paused, 1);

        let snapshot = fixture
            .store
            .list(&fixture.db, &workspace, &conversation_id)?;
        assert!(snapshot.paused);
        assert_eq!(snapshot.items.len(), 1);
        assert_eq!(snapshot.items[0].status, ChatQueuedTurnStatusDto::Blocked);
        assert!(snapshot.items[0]
            .error
            .as_deref()
            .is_some_and(|error| error.contains("malformed")));

        let resumed = fixture
            .store
            .resume(&fixture.db, &workspace, &conversation_id)?;
        assert!(resumed.paused);
        assert_eq!(resumed.items[0].status, ChatQueuedTurnStatusDto::Blocked);
        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        assert!(claim.item.is_none());
        assert!(claim.snapshot.paused);
        Ok(())
    }

    #[test]
    fn enqueue_rejects_a_conversation_owned_by_another_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let other_workspace = fixture
            ._root
            .path()
            .join("other-workspace")
            .to_string_lossy()
            .into_owned();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&other_workspace);

        let error = fixture
            .store
            .enqueue(
                &fixture.db,
                &other_workspace,
                &conversation_id,
                "must not be queued",
                &context,
            )
            .expect_err("cross-workspace queue insertion must fail closed");
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
        ));
        let queue_rows: i64 = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row("SELECT COUNT(*) FROM chat_turn_queue", [], |row| row.get(0))?)
        })?;
        assert_eq!(queue_rows, 0);
        Ok(())
    }

    #[test]
    fn claim_next_advances_head_to_sending() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        let second = fixture.store.enqueue(
            &fixture.db,
            &workspace,
            &conversation_id,
            "second",
            &context,
        )?;

        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;

        let claimed = claim.item.expect("head should be claimed");
        assert_eq!(claimed.status, ChatQueuedTurnStatusDto::Sending);
        assert_eq!(claimed.content, "first");
        assert_eq!(claim.snapshot.items.len(), 2);
        assert_eq!(
            claim.snapshot.items[1].status,
            ChatQueuedTurnStatusDto::Queued
        );
        assert_eq!(claim.snapshot.items[1].id, second.item.id);
        Ok(())
    }

    #[test]
    fn claim_next_rejects_double_claim() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;

        let err = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)
            .expect_err("second claim must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "queue_item_id"
        ));
        Ok(())
    }

    #[test]
    fn claim_next_returns_none_when_empty() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;

        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        assert!(claim.item.is_none());
        assert!(claim.snapshot.items.is_empty());
        Ok(())
    }

    #[test]
    fn complete_removes_head() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "only", &context)?;
        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        let claimed_id = claim.item.as_ref().expect("claimed").id.clone();

        let snapshot =
            fixture
                .store
                .complete(&fixture.db, &workspace, &conversation_id, &claimed_id)?;

        assert!(snapshot.items.is_empty());
        Ok(())
    }

    #[test]
    fn complete_rejects_nonexistent() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "only", &context)?;
        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        let claimed_id = claim.item.as_ref().expect("claimed").id.clone();
        fixture
            .store
            .complete(&fixture.db, &workspace, &conversation_id, &claimed_id)?;

        let err = fixture
            .store
            .complete(&fixture.db, &workspace, &conversation_id, &claimed_id)
            .expect_err("double complete must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "chat_turn_queue_item"
        ));
        Ok(())
    }

    #[test]
    fn complete_rejects_non_sending() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        let enqueued = fixture.store.enqueue(
            &fixture.db,
            &workspace,
            &conversation_id,
            "queued",
            &context,
        )?;

        let err = fixture
            .store
            .complete(&fixture.db, &workspace, &conversation_id, &enqueued.item.id)
            .expect_err("completing a queued item must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "queue_item_id"
        ));
        Ok(())
    }

    #[test]
    fn remove_rejects_sending() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        let enqueued =
            fixture
                .store
                .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;

        let err = fixture
            .store
            .remove(&fixture.db, &workspace, &conversation_id, &enqueued.item.id)
            .expect_err("removing a sending item must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "queue_item_id"
        ));
        Ok(())
    }

    #[test]
    fn remove_deletes_queued_item() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        let enqueued =
            fixture
                .store
                .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;

        let snapshot =
            fixture
                .store
                .remove(&fixture.db, &workspace, &conversation_id, &enqueued.item.id)?;
        assert!(snapshot.items.is_empty());
        Ok(())
    }

    #[test]
    fn block_sets_paused_and_blocked() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        let claimed_id = claim.item.as_ref().expect("claimed").id.clone();

        let snapshot = fixture.store.block(
            &fixture.db,
            &workspace,
            &conversation_id,
            &claimed_id,
            "model overloaded",
        )?;

        assert!(snapshot.paused);
        assert_eq!(snapshot.items.len(), 1);
        assert_eq!(snapshot.items[0].status, ChatQueuedTurnStatusDto::Blocked);
        assert_eq!(snapshot.items[0].error.as_deref(), Some("model overloaded"));
        Ok(())
    }

    #[test]
    fn resume_revives_first_blocked() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;
        let claimed_id = claim.item.as_ref().expect("claimed").id.clone();
        fixture.store.block(
            &fixture.db,
            &workspace,
            &conversation_id,
            &claimed_id,
            "boom",
        )?;

        let snapshot = fixture
            .store
            .resume(&fixture.db, &workspace, &conversation_id)?;

        assert!(!snapshot.paused);
        assert_eq!(snapshot.items.len(), 1);
        assert_eq!(snapshot.items[0].status, ChatQueuedTurnStatusDto::Queued);
        assert!(snapshot.items[0].error.is_none());
        Ok(())
    }

    #[test]
    fn pause_prevents_claim() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        fixture
            .store
            .pause(&fixture.db, &workspace, &conversation_id)?;

        let claim = fixture
            .store
            .claim_next(&fixture.db, &workspace, &conversation_id)?;

        assert!(claim.item.is_none());
        assert!(claim.snapshot.paused);
        assert_eq!(
            claim.snapshot.items[0].status,
            ChatQueuedTurnStatusDto::Queued
        );
        Ok(())
    }

    #[test]
    fn recover_in_flight_resets_sending_to_queued() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);
        let cwd_key = workspace_path_key(&workspace)?;
        fixture
            .store
            .enqueue(&fixture.db, &workspace, &conversation_id, "first", &context)?;
        // Simulate a crash mid-dispatch by writing `sending` directly.
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "UPDATE chat_turn_queue SET status = 'sending'
                 WHERE cwd_key = ?1 AND conversation_id = ?2",
                params![cwd_key, conversation_id],
            )?;
            Ok::<_, anyhow::Error>(())
        })?;

        ChatTurnQueueStore::recover_in_flight(&fixture.db)?;

        let snapshot = fixture
            .store
            .list(&fixture.db, &workspace, &conversation_id)?;
        assert_eq!(snapshot.items.len(), 1);
        assert_eq!(snapshot.items[0].status, ChatQueuedTurnStatusDto::Queued);
        Ok(())
    }

    #[test]
    fn workspace_isolation() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace_a = fixture
            ._root
            .path()
            .join("workspace-a")
            .to_string_lossy()
            .into_owned();
        let workspace_b = fixture
            ._root
            .path()
            .join("workspace-b")
            .to_string_lossy()
            .into_owned();
        let conversation_a = fixture.db.with_chat_history_mut(|conn| {
            fixture.conversation_store.create(conn, &workspace_a, None)
        })?;
        let conversation_b = fixture.db.with_chat_history_mut(|conn| {
            fixture.conversation_store.create(conn, &workspace_b, None)
        })?;
        let context_a = fixture.context(&workspace_a);
        let context_b = fixture.context(&workspace_b);

        let enqueued_a = fixture.store.enqueue(
            &fixture.db,
            &workspace_a,
            &conversation_a.id,
            "in A",
            &context_a,
        )?;
        fixture.store.enqueue(
            &fixture.db,
            &workspace_b,
            &conversation_b.id,
            "in B",
            &context_b,
        )?;

        let snapshot_a = fixture
            .store
            .list(&fixture.db, &workspace_a, &conversation_a.id)?;
        assert_eq!(snapshot_a.items.len(), 1);
        assert_eq!(snapshot_a.items[0].id, enqueued_a.item.id);

        // Cross-workspace remove must not see the other scope's item.
        let err = fixture
            .store
            .remove(
                &fixture.db,
                &workspace_b,
                &conversation_b.id,
                &enqueued_a.item.id,
            )
            .expect_err("cross-workspace remove must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. })
                if *resource == "chat_turn_queue_item"
        ));
        // The item in A is untouched.
        let snapshot_a = fixture
            .store
            .list(&fixture.db, &workspace_a, &conversation_a.id)?;
        assert_eq!(snapshot_a.items.len(), 1);
        Ok(())
    }

    #[test]
    fn enqueue_rejects_empty_and_oversized_content() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.context(&workspace);

        for content in ["", "   "] {
            let err = fixture
                .store
                .enqueue(&fixture.db, &workspace, &conversation_id, content, &context)
                .expect_err("empty content must fail");
            assert!(matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == "content"
            ));
        }

        let oversized = "a".repeat(MAX_CHAT_TURN_CONTENT_LENGTH + 1);
        let err = fixture
            .store
            .enqueue(
                &fixture.db,
                &workspace,
                &conversation_id,
                &oversized,
                &context,
            )
            .expect_err("oversized content must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "content"
        ));
        Ok(())
    }
