//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use anyhow::{Context as _, Error, Result};
    use rusqlite::params;
    use serde_json::json;
    use tempfile::TempDir;

    use super::{
        load_messages, load_todos, mutate_todo, send_message, ExecutionCoordinationStore,
        MAX_MESSAGE_PAGE,
    };
    use crate::{
        db::AppDatabase,
        services::{
            error::ServiceError,
            execution_coordination::{
                LoadMessageBusRequest, LoadTodosRequest, MessageBusSnapshotDto, SendMessageRequest,
                TodoMutationRequest, TodoSnapshotDto, TodoStatusDto,
            },
            workspace::path::workspace_path_key,
        },
    };

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        _store: ExecutionCoordinationStore,
        workspace_path: String,
        second_workspace_path: String,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            let workspace_path = root.path().join("workspace");
            std::fs::create_dir_all(&workspace_path)?;
            let second_workspace_path = root.path().join("workspace-2");
            std::fs::create_dir_all(&second_workspace_path)?;
            Ok(Self {
                _root: root,
                db,
                _store: ExecutionCoordinationStore::new(),
                workspace_path: workspace_path.to_string_lossy().to_string(),
                second_workspace_path: second_workspace_path.to_string_lossy().to_string(),
            })
        }

        fn load_messages(&self) -> Result<MessageBusSnapshotDto> {
            load_messages(&self.db, &self.workspace_path)
        }

        fn send(&self, expected_revision: i64, body: &str) -> Result<MessageBusSnapshotDto> {
            send_message(
                &self.db,
                SendMessageRequest {
                    workspace_path: self.workspace_path.clone(),
                    expected_revision,
                    expected_agent_catalog_revision: 1,
                    source_agent_id: "orchestrator-main".to_owned(),
                    target_agent_id: "research-specialist".to_owned(),
                    body: body.to_owned(),
                },
                format!("message-{}", uuid::Uuid::new_v4()),
                "2026-07-18T00:00:00.000Z".to_owned(),
            )
        }

        fn load_todos(&self) -> Result<TodoSnapshotDto> {
            load_todos(&self.db, &self.workspace_path)
        }

        fn mutate(&self, input: TodoMutationRequest) -> Result<TodoSnapshotDto> {
            mutate_todo(
                &self.db,
                input,
                Some(format!("todo-{}", uuid::Uuid::new_v4())),
                "2026-07-18T00:00:05.000Z".to_owned(),
            )
        }
    }

    fn create_todo(
        workspace_path: &str,
        expected_revision: i64,
        title: &str,
        description: &str,
    ) -> TodoMutationRequest {
        TodoMutationRequest::CreateTodo {
            workspace_path: workspace_path.to_owned(),
            expected_revision,
            title: title.to_owned(),
            description: description.to_owned(),
        }
    }

    fn set_status(
        workspace_path: &str,
        expected_revision: i64,
        todo_id: &str,
        status: TodoStatusDto,
    ) -> TodoMutationRequest {
        TodoMutationRequest::SetStatus {
            workspace_path: workspace_path.to_owned(),
            expected_revision,
            todo_id: todo_id.to_owned(),
            status,
        }
    }

    fn assert_validation(error: &Error, expected_field: &str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == expected_field
            ),
            "expected validation error on {expected_field}, got {error:?}"
        );
    }

    fn assert_not_found(error: &Error, expected_resource: &str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::NotFound { resource, .. }) if *resource == expected_resource
            ),
            "expected not-found on {expected_resource}, got {error:?}"
        );
    }

    #[test]
    fn load_messages_seeds_fixture_history_on_first_access() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load_messages()?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.agent_catalog_revision, 1);
        assert_eq!(snapshot.workspace_path, fixture.workspace_path);
        assert_eq!(snapshot.capabilities.delivery, "simulated");
        assert_eq!(snapshot.capabilities.execution, "unavailable");
        assert_eq!(snapshot.capabilities.persistence, "config");
        assert_eq!(snapshot.capabilities.scope, "workspace");
        assert_eq!(snapshot.messages.len(), 2);
        assert_eq!(snapshot.messages[0].id, "message-fixture-1");
        assert_eq!(snapshot.messages[0].outcome, "simulated");
        assert_eq!(snapshot.messages[0].source.id, "orchestrator-main");
        assert_eq!(snapshot.messages[1].target.id, "orchestrator-main");
        assert!(snapshot
            .participants
            .iter()
            .any(|participant| participant.id == "orchestrator-main"));
        assert!(snapshot
            .participants
            .iter()
            .any(|participant| participant.id == "research-specialist"));
        Ok(())
    }

    #[test]
    fn send_message_appends_and_bumps_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load_messages()?;
        let sent = fixture.send(initial.revision, "Inspect the policy boundary.")?;
        assert_eq!(sent.revision, 2);
        assert_eq!(sent.messages.len(), 3);
        let last = sent.messages.last().expect("appended message");
        assert_eq!(last.body, "Inspect the policy boundary.");
        assert_eq!(last.outcome, "simulated");
        assert_eq!(last.sent_at, "2026-07-18T00:00:00.000Z");
        assert_eq!(last.source.id, "orchestrator-main");
        assert_eq!(last.target.id, "research-specialist");
        assert_eq!(last.target.display_name, "Research Specialist");

        let reloaded = fixture.load_messages()?;
        assert_eq!(reloaded.revision, 2);
        assert_eq!(reloaded.messages.len(), 3);
        Ok(())
    }

    #[test]
    fn load_messages_bounds_the_page_to_the_newest_messages() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load_messages()?;
        // Two fixture messages plus 60 seeded ones = 62, i.e. more than one page.
        seed_bulk_messages(&fixture.db, &fixture.workspace_path, 60)?;
        let snapshot = fixture.load_messages()?;

        assert_eq!(snapshot.messages.len(), MAX_MESSAGE_PAGE);
        assert!(snapshot.has_more);
        // The page keeps the newest 50 rows, i.e. the 12 oldest are dropped:
        // message-fixture-1/2 and message-bulk-0..9.
        assert_eq!(
            snapshot.messages[0].id, "message-bulk-10",
            "the page must start at the oldest *kept* message"
        );
        assert_eq!(
            snapshot.messages.last().expect("newest message").id,
            "message-bulk-59",
            "the newest message must survive the bound"
        );
        assert!(
            !snapshot
                .messages
                .iter()
                .any(|message| message.id == "message-fixture-1"),
            "the oldest fixture message must be the one dropped"
        );
        assert!(
            !snapshot
                .messages
                .iter()
                .any(|message| message.id == "message-bulk-9"),
            "the message just older than the page must be dropped"
        );
        // The selection is newest-first in SQL and reversed back to the
        // oldest-first order the UI and every consumer expect.
        assert!(
            snapshot
                .messages
                .windows(2)
                .all(|pair| pair[0].sent_at <= pair[1].sent_at),
            "the bounded page must stay in chronological insertion order"
        );
        Ok(())
    }

    #[test]
    fn load_messages_reports_a_complete_page_at_the_message_bound() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load_messages()?;
        // Exactly the page bound: two fixture messages plus 48 seeded ones = 50.
        seed_bulk_messages(&fixture.db, &fixture.workspace_path, 48)?;
        let snapshot = fixture.load_messages()?;

        assert_eq!(snapshot.messages.len(), MAX_MESSAGE_PAGE);
        assert!(!snapshot.has_more);
        assert_eq!(
            snapshot.messages[0].id, "message-fixture-1",
            "a page at the bound must keep the whole history in order"
        );
        assert_eq!(
            snapshot.messages.last().expect("newest message").id,
            "message-bulk-47"
        );
        Ok(())
    }

    #[test]
    fn send_message_keeps_history_older_than_the_bounded_page() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load_messages()?;
        seed_bulk_messages(&fixture.db, &fixture.workspace_path, 60)?;
        assert_eq!(stored_message_ids(&fixture.db, &fixture.workspace_path)?.len(), 62);

        let before = fixture.load_messages()?;
        assert_eq!(before.messages.len(), MAX_MESSAGE_PAGE);
        assert!(before.has_more);

        // Seeding directly does not bump the persisted state revision.
        let sent = fixture.send(1, "Inspect the policy boundary.")?;
        assert_eq!(sent.revision, 2);
        assert_eq!(sent.messages.len(), MAX_MESSAGE_PAGE);
        assert!(sent.has_more);
        assert_eq!(
            sent.messages.last().expect("appended message").body,
            "Inspect the policy boundary."
        );

        // The bounded page is a projection only. `send_message` must still read
        // the *whole* history before appending, otherwise writing the list back
        // would silently delete every message that fell outside the page.
        let ids = stored_message_ids(&fixture.db, &fixture.workspace_path)?;
        assert_eq!(
            ids.len(),
            63,
            "sending must not drop messages that fall outside the projection page"
        );
        assert_eq!(
            ids.first().map(String::as_str),
            Some("message-fixture-1"),
            "the oldest message must still be persisted after a send"
        );

        let reloaded = fixture.load_messages()?;
        assert_eq!(reloaded.messages.len(), MAX_MESSAGE_PAGE);
        assert!(reloaded.has_more);
        assert_eq!(
            reloaded.messages[0].id, "message-bulk-11",
            "the page advanced by exactly one message after the send"
        );
        assert_eq!(
            reloaded.messages.last().expect("appended message").body,
            "Inspect the policy boundary."
        );
        Ok(())
    }

    /// Seeds `count` extra messages directly after the fixture history, so the
    /// page bound can be exercised past its limit. The helper spans one minute
    /// because the state validator requires canonical, non-decreasing send times
    /// and the fixture history already occupies 2026-07-17T23:58/23:59.
    fn seed_bulk_messages(db: &AppDatabase, workspace_path: &str, count: usize) -> Result<()> {
        assert!(count <= 60, "the bulk message helper spans one minute");
        let workspace_key = workspace_path_key(workspace_path)?;
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start bulk message seed")?;
            for index in 0..count {
                transaction
                    .execute(
                        "INSERT INTO execution_coordination_message (
                            workspace_path_key, id, sent_at,
                            source_agent_id, source_kind, source_display_name, source_role,
                            target_agent_id, target_kind, target_display_name, target_role,
                            body, sort_order
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                        params![
                            workspace_key,
                            format!("message-bulk-{index}"),
                            format!("2026-07-17T23:59:{index:02}.000Z"),
                            "orchestrator-main",
                            "orchestrator",
                            "Nona Orchestrator",
                            "Coordinates work",
                            "research-specialist",
                            "subagent",
                            "Research Specialist",
                            "Collects evidence",
                            format!("Bulk message {index}"),
                            2 + index as i64,
                        ],
                    )
                    .context("seed bulk message")?;
            }
            transaction.commit().context("commit bulk message seed")?;
            Ok(())
        })
    }

    /// Reads the persisted message ids in storage order, so a test can prove both
    /// how many rows a workspace holds and that a specific one survived.
    fn stored_message_ids(db: &AppDatabase, workspace_path: &str) -> Result<Vec<String>> {
        let workspace_key = workspace_path_key(workspace_path)?;
        db.with_config(|connection| {
            let mut statement = connection
                .prepare(
                    "SELECT id FROM execution_coordination_message
                     WHERE workspace_path_key = ?1
                     ORDER BY sort_order ASC",
                )
                .context("prepare stored message id query")?;
            let ids = statement
                .query_map(params![workspace_key], |row| row.get::<_, String>(0))
                .context("query stored message ids")?
                .collect::<rusqlite::Result<Vec<_>>>()
                .context("map stored message ids")?;
            Ok(ids)
        })
    }

    #[test]
    fn send_message_rejects_stale_revisions_without_writes() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load_messages()?;
        let stale_message = fixture
            .send(initial.revision + 10, "Body")
            .expect_err("stale message revision must fail");
        assert_validation(&stale_message, "expectedRevision");

        let stale_catalog = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: initial.revision,
                expected_agent_catalog_revision: 99,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "research-specialist".to_owned(),
                body: "Body".to_owned(),
            },
            "message-stale".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("stale agent catalog revision must fail");
        assert_validation(&stale_catalog, "expectedAgentCatalogRevision");

        let after = fixture.load_messages()?;
        assert_eq!(after.revision, 1);
        assert_eq!(after.messages.len(), 2);
        Ok(())
    }

    #[test]
    fn send_message_rejects_missing_or_disabled_participants() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load_messages()?;
        let missing = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: initial.revision,
                expected_agent_catalog_revision: 1,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "ghost-agent".to_owned(),
                body: "Body".to_owned(),
            },
            "message-missing".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("missing participant must fail");
        assert_validation(&missing, "participant");

        let same = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: initial.revision,
                expected_agent_catalog_revision: 1,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "orchestrator-main".to_owned(),
                body: "Body".to_owned(),
            },
            "message-same".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("same source and target must fail");
        assert_validation(&same, "participant");

        // Disable the research specialist, then sending to it must fail.
        fixture.db.with_config_mut(|connection| {
            connection
                .execute(
                    "UPDATE agent_settings_template SET enabled = 0 WHERE id = 'research-specialist'",
                    [],
                )
                .context("disable research specialist")
        })?;
        let disabled = fixture
            .send(initial.revision, "This must not send.")
            .expect_err("disabled participant must fail");
        assert_validation(&disabled, "participant");

        let after = fixture.load_messages()?;
        assert_eq!(after.revision, 1);
        assert_eq!(after.messages.len(), 2);
        Ok(())
    }

    #[test]
    fn message_history_stays_frozen_across_agent_catalog_changes() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load_messages()?;
        let sent = fixture.send(initial.revision, "Record one simulated handoff.")?;
        assert_eq!(sent.revision, 2);

        fixture.db.with_config_mut(|connection| {
            connection
                .execute(
                    "UPDATE agent_settings_template
                     SET display_name = 'Research Lead', role = 'Collects source-backed technical evidence'
                     WHERE id = 'research-specialist'",
                    [],
                )
                .context("rename research specialist")
        })?;

        let renamed = fixture.load_messages()?;
        assert_eq!(renamed.revision, 2);
        // The raw SQL rename does not bump the agent settings revision; the
        // projection still picks up the new identity from the live catalog.
        assert_eq!(renamed.agent_catalog_revision, 1);
        assert_eq!(
            renamed
                .participants
                .iter()
                .find(|participant| participant.id == "research-specialist")
                .expect("research participant")
                .display_name,
            "Research Lead"
        );
        assert_eq!(
            renamed
                .messages
                .last()
                .expect("sent message")
                .target
                .display_name,
            "Research Specialist",
            "message identities are frozen at send time"
        );
        Ok(())
    }

    #[test]
    fn participants_exclude_disabled_agents_without_rewriting_history() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load_messages()?;
        fixture.db.with_config_mut(|connection| {
            connection
                .execute(
                    "UPDATE agent_settings_template SET enabled = 0
                     WHERE id IN ('research-specialist', 'implementation-specialist', 'release-notes-specialist')",
                    [],
                )
                .context("disable subagents")
        })?;
        let snapshot = load_messages(&fixture.db, &fixture.second_workspace_path)?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.messages.len(), 2);
        assert_eq!(
            snapshot
                .participants
                .iter()
                .map(|participant| participant.id.as_str())
                .collect::<Vec<_>>(),
            vec!["orchestrator-main"]
        );
        assert_eq!(initial.messages.len(), 2);
        Ok(())
    }

    #[test]
    fn message_bus_is_isolated_per_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let first = fixture.load_messages()?;
        let second = load_messages(&fixture.db, &fixture.second_workspace_path)?;
        assert_eq!(second.revision, 1);

        send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.second_workspace_path.clone(),
                expected_revision: 1,
                expected_agent_catalog_revision: 1,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "research-specialist".to_owned(),
                body: "Only in workspace two.".to_owned(),
            },
            "message-second".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )?;

        let first_after = fixture.load_messages()?;
        assert_eq!(first_after.revision, first.revision);
        assert_eq!(first_after.messages.len(), 2);
        let second_after = load_messages(&fixture.db, &fixture.second_workspace_path)?;
        assert_eq!(second_after.revision, 2);
        assert_eq!(second_after.messages.len(), 3);
        Ok(())
    }

    #[test]
    fn message_bus_state_survives_db_reopen() -> Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        let workspace_dir = root.path().join("workspace");
        std::fs::create_dir_all(&workspace_dir)?;
        let workspace_path = workspace_dir.to_string_lossy().to_string();
        {
            let db = AppDatabase::open_at(data_dir.clone())?;
            let initial = load_messages(&db, &workspace_path)?;
            send_message(
                &db,
                SendMessageRequest {
                    workspace_path: workspace_path.clone(),
                    expected_revision: initial.revision,
                    expected_agent_catalog_revision: 1,
                    source_agent_id: "orchestrator-main".to_owned(),
                    target_agent_id: "research-specialist".to_owned(),
                    body: "Persisted handoff.".to_owned(),
                },
                "message-persisted".to_owned(),
                "2026-07-18T00:00:00.000Z".to_owned(),
            )?;
        }
        let reopened = AppDatabase::open_at(data_dir)?;
        let snapshot = load_messages(&reopened, &workspace_path)?;
        assert_eq!(snapshot.revision, 2);
        assert_eq!(snapshot.messages.len(), 3);
        assert_eq!(
            snapshot.messages.last().expect("persisted message").body,
            "Persisted handoff."
        );
        Ok(())
    }

    #[test]
    fn send_request_validation_rejects_bad_input() -> Result<()> {
        let fixture = Fixture::new()?;
        let empty_body = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_agent_catalog_revision: 1,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "research-specialist".to_owned(),
                body: "  ".to_owned(),
            },
            "message-empty".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("untriimmed body must fail");
        assert_validation(&empty_body, "body");

        let bad_id = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_agent_catalog_revision: 1,
                source_agent_id: "UPPER-CASE".to_owned(),
                target_agent_id: "research-specialist".to_owned(),
                body: "Body".to_owned(),
            },
            "message-bad-id".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("invalid agent id must fail");
        assert_validation(&bad_id, "agentId");

        let relative = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: "relative/workspace".to_owned(),
                expected_revision: 1,
                expected_agent_catalog_revision: 1,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "research-specialist".to_owned(),
                body: "Body".to_owned(),
            },
            "message-relative".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("relative workspace must fail");
        assert_validation(&relative, "path");

        let after = fixture.load_messages()?;
        assert_eq!(after.revision, 1);
        assert_eq!(after.messages.len(), 2);
        Ok(())
    }

    #[test]
    fn load_todos_seeds_fixture_items_on_first_access() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load_todos()?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.workspace_path, fixture.workspace_path);
        assert_eq!(snapshot.capabilities.mutations, "simulated");
        assert_eq!(snapshot.capabilities.execution, "unavailable");
        assert_eq!(snapshot.capabilities.persistence, "config");
        assert_eq!(snapshot.capabilities.scope, "workspace");
        assert_eq!(snapshot.items.len(), 2);
        assert_eq!(snapshot.items[0].id, "todo-fixture-1");
        assert_eq!(snapshot.items[0].status, TodoStatusDto::Pending);
        assert_eq!(snapshot.items[1].status, TodoStatusDto::InProgress);
        Ok(())
    }

    #[test]
    fn mutate_todo_runs_full_crud_with_revision_bumps() -> Result<()> {
        let fixture = Fixture::new()?;
        let mut snapshot = fixture.load_todos()?;

        snapshot = fixture.mutate(set_status(
            &fixture.workspace_path,
            snapshot.revision,
            "todo-fixture-1",
            TodoStatusDto::InProgress,
        ))?;
        assert_eq!(snapshot.revision, 2);
        assert_eq!(
            snapshot
                .items
                .iter()
                .find(|item| item.id == "todo-fixture-1")
                .expect("fixture todo")
                .status,
            TodoStatusDto::InProgress
        );

        snapshot = fixture.mutate(set_status(
            &fixture.workspace_path,
            snapshot.revision,
            "todo-fixture-1",
            TodoStatusDto::Completed,
        ))?;
        assert_eq!(snapshot.revision, 3);

        snapshot = fixture.mutate(TodoMutationRequest::UpdateTodo {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: snapshot.revision,
            todo_id: "todo-fixture-2".to_owned(),
            title: "Updated Todo".to_owned(),
            description: "New description".to_owned(),
        })?;
        assert_eq!(snapshot.revision, 4);
        let updated = snapshot
            .items
            .iter()
            .find(|item| item.id == "todo-fixture-2")
            .expect("fixture todo two");
        assert_eq!(updated.title, "Updated Todo");
        assert_eq!(
            updated.status,
            TodoStatusDto::InProgress,
            "update keeps status"
        );

        snapshot = fixture.mutate(create_todo(
            &fixture.workspace_path,
            snapshot.revision,
            "Verify isolation",
            "",
        ))?;
        assert_eq!(snapshot.revision, 5);
        let created = snapshot.items.last().expect("created todo");
        assert_eq!(created.status, TodoStatusDto::Pending);
        assert_eq!(created.created_at, "2026-07-18T00:00:05.000Z");
        assert_eq!(created.updated_at, "2026-07-18T00:00:05.000Z");

        snapshot = fixture.mutate(TodoMutationRequest::RemoveTodo {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: snapshot.revision,
            todo_id: "todo-fixture-1".to_owned(),
        })?;
        assert_eq!(snapshot.revision, 6);
        assert!(!snapshot
            .items
            .iter()
            .any(|item| item.id == "todo-fixture-1"));
        Ok(())
    }

    #[test]
    fn mutate_todo_no_op_does_not_bump_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load_todos()?;
        let same_status = fixture.mutate(set_status(
            &fixture.workspace_path,
            1,
            "todo-fixture-1",
            TodoStatusDto::Pending,
        ))?;
        assert_eq!(same_status.revision, 1);

        let same_content = fixture.mutate(TodoMutationRequest::UpdateTodo {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            todo_id: "todo-fixture-2".to_owned(),
            title: "Inspect simulated coordination state".to_owned(),
            description: "Verify Message Bus history and Todo state remain in session memory."
                .to_owned(),
        })?;
        assert_eq!(same_content.revision, 1);
        Ok(())
    }

    #[test]
    fn mutate_todo_rejects_invalid_transitions_and_stale_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load_todos()?;
        // pending -> in-progress -> completed is legal.
        let in_progress = fixture.mutate(set_status(
            &fixture.workspace_path,
            1,
            "todo-fixture-1",
            TodoStatusDto::InProgress,
        ))?;
        assert_eq!(in_progress.revision, 2);
        let completed = fixture.mutate(set_status(
            &fixture.workspace_path,
            in_progress.revision,
            "todo-fixture-1",
            TodoStatusDto::Completed,
        ))?;
        assert_eq!(completed.revision, 3);

        // completed -> cancelled is not a legal transition.
        let cancelled_from_completed = fixture.mutate(set_status(
            &fixture.workspace_path,
            completed.revision,
            "todo-fixture-1",
            TodoStatusDto::Cancelled,
        ));
        assert_validation(
            &cancelled_from_completed.expect_err("invalid transition must fail"),
            "status",
        );

        // A stale revision is rejected without touching the state.
        let stale = fixture.mutate(set_status(
            &fixture.workspace_path,
            99,
            "todo-fixture-1",
            TodoStatusDto::Pending,
        ));
        assert_validation(
            &stale.expect_err("stale revision must fail"),
            "expectedRevision",
        );

        let after = fixture.load_todos()?;
        assert_eq!(
            after.revision, 3,
            "failed mutations must not bump the revision"
        );
        Ok(())
    }

    #[test]
    fn mutate_todo_missing_item_is_not_found() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load_todos()?;
        let missing = fixture.mutate(TodoMutationRequest::RemoveTodo {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            todo_id: "todo-ghost".to_owned(),
        });
        assert_not_found(&missing.expect_err("missing todo must fail"), "todo_item");
        Ok(())
    }

    #[test]
    fn todo_state_is_isolated_per_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let first = fixture.load_todos()?;
        let second = load_todos(&fixture.db, &fixture.second_workspace_path)?;
        assert_eq!(second.revision, 1);

        mutate_todo(
            &fixture.db,
            create_todo(&fixture.second_workspace_path, 1, "Second workspace", ""),
            Some("todo-second".to_owned()),
            "2026-07-18T00:00:05.000Z".to_owned(),
        )?;
        let first_after = fixture.load_todos()?;
        assert_eq!(first_after.revision, first.revision);
        assert_eq!(first_after.items.len(), 2);
        Ok(())
    }

    #[test]
    fn todo_state_survives_db_reopen() -> Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        let workspace_dir = root.path().join("workspace");
        std::fs::create_dir_all(&workspace_dir)?;
        let workspace_path = workspace_dir.to_string_lossy().to_string();
        {
            let db = AppDatabase::open_at(data_dir.clone())?;
            mutate_todo(
                &db,
                create_todo(&workspace_path, 1, "Persisted todo", "Still here"),
                Some("todo-persisted".to_owned()),
                "2026-07-18T00:00:05.000Z".to_owned(),
            )?;
        }
        let reopened = AppDatabase::open_at(data_dir)?;
        let snapshot = load_todos(&reopened, &workspace_path)?;
        assert_eq!(snapshot.revision, 2);
        assert_eq!(snapshot.items.len(), 3);
        assert_eq!(
            snapshot.items.last().expect("persisted todo").id,
            "todo-persisted"
        );
        Ok(())
    }

    #[test]
    fn todo_mutation_validation_rejects_bad_input() -> Result<()> {
        let fixture = Fixture::new()?;
        let blank_title = mutate_todo(
            &fixture.db,
            create_todo(&fixture.workspace_path, 1, "  ", ""),
            Some("todo-blank".to_owned()),
            "2026-07-18T00:00:05.000Z".to_owned(),
        );
        assert_validation(&blank_title.expect_err("blank title must fail"), "title");

        let untrimmed_description = mutate_todo(
            &fixture.db,
            create_todo(&fixture.workspace_path, 1, "Title", "  not trimmed  "),
            Some("todo-untrimmed".to_owned()),
            "2026-07-18T00:00:05.000Z".to_owned(),
        );
        assert_validation(
            &untrimmed_description.expect_err("untrimmed description must fail"),
            "description",
        );

        let bad_id = mutate_todo(
            &fixture.db,
            create_todo(&fixture.workspace_path, 1, "Title", ""),
            Some("UPPER-ID".to_owned()),
            "2026-07-18T00:00:05.000Z".to_owned(),
        );
        assert_validation(&bad_id.expect_err("invalid new id must fail"), "todoId");

        let zero_revision = mutate_todo(
            &fixture.db,
            create_todo(&fixture.workspace_path, 0, "Title", ""),
            Some("todo-zero".to_owned()),
            "2026-07-18T00:00:05.000Z".to_owned(),
        );
        assert_validation(
            &zero_revision.expect_err("zero revision must fail"),
            "expectedRevision",
        );
        Ok(())
    }

    #[test]
    fn snapshot_uses_camel_case_wire_shape() -> Result<()> {
        let fixture = Fixture::new()?;
        let messages = fixture.load_messages()?;
        let message_wire = serde_json::to_value(&messages)?;
        assert_eq!(message_wire["revision"], 1);
        assert_eq!(message_wire["agentCatalogRevision"], 1);
        assert_eq!(message_wire["capabilities"]["persistence"], "config");
        assert_eq!(
            message_wire["participants"][0]["displayName"],
            "Nona Orchestrator"
        );
        assert_eq!(
            message_wire["messages"][0]["sentAt"],
            "2026-07-17T23:58:00.000Z"
        );
        assert_eq!(
            message_wire["messages"][0]["source"]["displayName"],
            "Nona Orchestrator"
        );
        assert_eq!(message_wire["messages"][0]["outcome"], "simulated");
        assert!(message_wire.get("agent_catalog_revision").is_none());
        assert!(message_wire.get("sent_at").is_none());

        let todos = fixture.load_todos()?;
        let todo_wire = serde_json::to_value(&todos)?;
        assert_eq!(todo_wire["revision"], 1);
        assert_eq!(todo_wire["capabilities"]["mutations"], "simulated");
        assert_eq!(
            todo_wire["items"][0]["createdAt"],
            "2026-07-17T23:56:00.000Z"
        );
        assert_eq!(todo_wire["items"][1]["status"], "in-progress");
        assert!(todo_wire.get("created_at").is_none());
        Ok(())
    }

    #[test]
    fn requests_decode_camel_case() -> Result<()> {
        let send: SendMessageRequest = serde_json::from_value(json!({
            "workspacePath": "E:/repo",
            "expectedRevision": 3,
            "expectedAgentCatalogRevision": 2,
            "sourceAgentId": "orchestrator-main",
            "targetAgentId": "research-specialist",
            "body": "Hello"
        }))?;
        assert_eq!(send.workspace_path, "E:/repo");
        assert_eq!(send.expected_revision, 3);
        assert_eq!(send.expected_agent_catalog_revision, 2);
        assert_eq!(send.target_agent_id, "research-specialist");

        let create: TodoMutationRequest = serde_json::from_value(json!({
            "action": "create-todo",
            "workspacePath": "E:/repo",
            "expectedRevision": 1,
            "title": "Title",
            "description": ""
        }))?;
        assert!(matches!(
            create,
            TodoMutationRequest::CreateTodo {
                expected_revision: 1,
                ..
            }
        ));

        let set: TodoMutationRequest = serde_json::from_value(json!({
            "action": "set-status",
            "workspacePath": "E:/repo",
            "expectedRevision": 2,
            "todoId": "todo-fixture-1",
            "status": "in-progress"
        }))?;
        assert!(matches!(
            set,
            TodoMutationRequest::SetStatus {
                todo_id,
                status: TodoStatusDto::InProgress,
                ..
            } if todo_id == "todo-fixture-1"
        ));

        let remove: TodoMutationRequest = serde_json::from_value(json!({
            "action": "remove-todo",
            "workspacePath": "E:/repo",
            "expectedRevision": 3,
            "todoId": "todo-fixture-1"
        }))?;
        assert!(matches!(remove, TodoMutationRequest::RemoveTodo { .. }));

        let update: TodoMutationRequest = serde_json::from_value(json!({
            "action": "update-todo",
            "workspacePath": "E:/repo",
            "expectedRevision": 4,
            "todoId": "todo-fixture-1",
            "title": "New",
            "description": "Desc"
        }))?;
        assert!(matches!(
            update,
            TodoMutationRequest::UpdateTodo { title, .. } if title == "New"
        ));

        let load_messages_request = LoadMessageBusRequest {
            workspace_path: "E:/repo".to_owned(),
        };
        assert_eq!(load_messages_request.workspace_path, "E:/repo");
        let load_todos_request = LoadTodosRequest {
            workspace_path: "E:/repo".to_owned(),
        };
        assert_eq!(load_todos_request.workspace_path, "E:/repo");
        Ok(())
    }
