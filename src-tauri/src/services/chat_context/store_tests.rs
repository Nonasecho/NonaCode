//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use anyhow::Result;
    use rusqlite::params;
    use tempfile::TempDir;

    use super::*;
    use crate::{
        db::AppDatabase,
        services::{
            chat_composer::{ChatComposerContextDto, ChatComposerStore, SendMessageRequest},
            conversation::store::ConversationCatalogStore,
            lifecycle::{LifecycleSupervisor, SupervisorConfig},
        },
    };

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        store: ChatContextStore,
        composer: ChatComposerStore,
        conversation_store: ConversationCatalogStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
            let supervisor = LifecycleSupervisor::new(SupervisorConfig::default());
            Ok(Self {
                _root: root,
                db,
                store: ChatContextStore::new(supervisor),
                composer: ChatComposerStore::new(),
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

        fn send_user(&self, workspace: &str, conversation_id: &str, content: &str) -> Result<()> {
            self.composer.send_message(
                &self.db,
                workspace,
                &SendMessageRequest {
                    workspace_path: workspace.to_string(),
                    conversation_id: conversation_id.to_string(),
                    content: content.to_string(),
                    context: self.context(workspace),
                },
            )?;
            Ok(())
        }
    }

    /// Manually insert an assistant message with usage into segment 0 so tests
    /// can exercise the usage-total token path without a live LLM.
    fn append_assistant_with_usage(
        db: &AppDatabase,
        conversation_id: &str,
        sequence: i64,
        total_tokens: i64,
        status: PersistedAssistantStatus,
    ) -> Result<()> {
        db.with_chat_history_mut(|conn| {
            let json: Option<String> = conn
                .query_row(
                    "SELECT messages_json FROM chatHistorySegment
                     WHERE conversation_id = ?1 AND segment_index = 0",
                    params![conversation_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()?;
            let mut messages: Vec<PersistedChatMessage> = match json {
                Some(value) if !value.trim().is_empty() => serde_json::from_str(&value)?,
                _ => Vec::new(),
            };
            messages.push(PersistedChatMessage {
                id: format!("assistant-{sequence}"),
                role: PersistedChatRole::Assistant,
                content: format!("assistant reply {sequence}"),
                created_at: "2026-08-14T00:00:00+00:00".to_string(),
                sequence,
                assistant: Some(
                    crate::services::transcript::store::PersistedAssistantSnapshot {
                        trigger_message_id: format!("trigger-{sequence}"),
                        run_id: format!("run-{sequence}"),
                        attempt: 1,
                        status,
                        thinking: String::new(),
                        model_id: "claude-sonnet".to_string(),
                        mode_id: Some(
                            crate::services::transcript::store::PersistedComposerModeId::Agent,
                        ),
                        task_policy: None,
                        task_constraint: None,
                        start_model_id: None,
                        work_path: None,
                        phase_log: None,
                        usage: Some(
                            crate::services::transcript::store::PersistedAssistantUsage {
                                input_tokens: total_tokens / 2,
                                output_tokens: total_tokens / 2,
                                total_tokens,
                                elapsed_ms: 0,
                            },
                        ),
                        started_at: "2026-08-14T00:00:00+00:00".to_string(),
                        updated_at: "2026-08-14T00:00:00+00:00".to_string(),
                        ended_at: None,
                        error: None,
                        tool_calls: None,
                        request_payload: None,
                        stop_reason: None,
                    },
                ),
                ..Default::default()
            });
            let serialized = serde_json::to_string(&messages)?;
            let now = chrono::Utc::now().to_rfc3339();
            conn.execute(
                "INSERT INTO chatHistorySegment (
                    conversation_id, segment_index, segment_id, summary_json,
                    messages_json, message_count, created_at, updated_at
                 ) VALUES (?1, 0, ?2, '[]', ?3, ?4, ?5, ?5)
                 ON CONFLICT(conversation_id, segment_index) DO UPDATE SET
                    messages_json = excluded.messages_json,
                    message_count = excluded.message_count,
                    updated_at = excluded.updated_at",
                params![
                    conversation_id,
                    format!("segment-0-{conversation_id}"),
                    serialized,
                    messages.len() as i64,
                    now
                ],
            )?;
            Ok(())
        })
    }

    /// Rewrites the model_id of the last assistant message in segment 0 so a
    /// test can point a conversation at a differently configured model.
    fn rewrite_last_assistant_model(
        db: &AppDatabase,
        conversation_id: &str,
        model_id: &str,
    ) -> Result<()> {
        db.with_chat_history_mut(|conn| {
            let json: String = conn
                .query_row(
                    "SELECT messages_json FROM chatHistorySegment
                     WHERE conversation_id = ?1 AND segment_index = 0",
                    params![conversation_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
                .context("segment 0 must exist")?;
            let mut messages: Vec<PersistedChatMessage> = serde_json::from_str(&json)?;
            let last_assistant = messages
                .iter_mut()
                .rev()
                .find(|message| message.role == PersistedChatRole::Assistant)
                .context("an assistant message must exist")?;
            if let Some(snapshot) = last_assistant.assistant.as_mut() {
                snapshot.model_id = model_id.to_string();
            }
            let serialized = serde_json::to_string(&messages)?;
            conn.execute(
                "UPDATE chatHistorySegment
                 SET messages_json = ?2, updated_at = ?3
                 WHERE conversation_id = ?1 AND segment_index = 0",
                params![conversation_id, serialized, chrono::Utc::now().to_rfc3339()],
            )?;
            Ok(())
        })
    }

    #[test]
    fn get_scope_state_projects_tokens_and_budget_is_consistent() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.send_user(&workspace, &conversation_id, "Hello world message")?;
        append_assistant_with_usage(
            &fixture.db,
            &conversation_id,
            2,
            42,
            PersistedAssistantStatus::Completed,
        )?;

        let state = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;

        // Generation starts at 1 with no completed checkpoint.
        assert_eq!(state.generation, 1);
        assert_eq!(state.workspace_path, workspace);
        assert_eq!(state.conversation_id, conversation_id);
        assert_eq!(state.sources.len(), 6);
        assert_eq!(
            state
                .sources
                .iter()
                .map(|source| source.kind)
                .collect::<Vec<_>>(),
            ChatContextSourceKindDto::ORDER.to_vec()
        );

        // History tokens prefer real usage: the assistant reply reports
        // input 21 + output 21 = 42, which already includes the user turn
        // that was sent with the request.
        let history_source = state
            .sources
            .iter()
            .find(|source| source.kind == ChatContextSourceKindDto::History)
            .expect("history source");
        assert_eq!(history_source.tokens, 42);

        // The budget scales to the model's context window (claude-sonnet
        // fixture: 200_000), with thresholds at 60% / 80%.
        assert_eq!(state.budget.max_tokens, 200_000);
        assert_eq!(state.budget.warning_at_tokens, 120_000);
        assert_eq!(state.budget.critical_at_tokens, 160_000);
        // claude-sonnet carries a configured window, so the limit is real.
        assert!(state.context_window_known);

        // Budget invariant: used === sum(sources), remaining === max(0, max-used-reserved).
        let sum_sources: i64 = state.sources.iter().map(|source| source.tokens).sum();
        assert_eq!(state.budget.used_tokens, sum_sources);
        assert_eq!(
            state.budget.remaining_tokens,
            (state.budget.max_tokens - state.budget.used_tokens - state.budget.reserved_tokens)
                .max(0)
        );
        assert_eq!(state.budget.projected_queued_tokens, 0);
        assert!(state.active_checkpoint.is_none());
        assert!(state.checkpoints.is_empty());
        Ok(())
    }

    #[test]
    fn unconfigured_context_window_falls_back_and_is_flagged() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        // Add a model without a context window and make it the conversation's
        // active model through the assistant reply's model_id.
        let settings =
            crate::services::provider_model_settings::store::ProviderModelSettingsStore::new();
        settings.mutate_settings(
            &fixture.db,
            crate::services::provider_model_settings::store::ProviderModelMutationInput::UpsertModel {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                model: crate::services::provider_model_settings::store::ModelDraft {
                    id: "muse-spark".to_owned(),
                    label: "Muse Spark".to_owned(),
                    description: "Window-less fixture model".to_owned(),
                    context_window: None,
                    max_tokens: Some(4_096),
                    temperature: None,
                    top_p: None,
                    enabled: true,
                    protocol: crate::model_protocol_catalog::ModelProtocol::AnthropicMessages,
                },
            },
        )?;
        fixture.send_user(&workspace, &conversation_id, "hi")?;
        append_assistant_with_usage(
            &fixture.db,
            &conversation_id,
            2,
            10,
            PersistedAssistantStatus::Failed,
        )?;
        // Point the assistant at the window-less model.
        rewrite_last_assistant_model(&fixture.db, &conversation_id, "muse-spark")?;

        let state = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;
        // Fallback profile is used and the projection flags it so the UI can
        // show an estimate marker instead of a real limit.
        assert!(!state.context_window_known);
        assert_eq!(state.budget.max_tokens, MAX_TOKENS);
        Ok(())
    }

    #[test]
    fn get_scope_state_reports_empty_budget_for_empty_conversation() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;

        let state = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;

        // No messages: history source = 0, only the fixed system/checkpoint
        // placeholders contribute.
        let history_source = state
            .sources
            .iter()
            .find(|source| source.kind == ChatContextSourceKindDto::History)
            .expect("history source");
        assert_eq!(history_source.tokens, 0);
        assert_eq!(state.generation, 1);
        assert_eq!(state.budget.used_tokens, SYSTEM_SOURCE_TOKENS);
        let sum_sources: i64 = state.sources.iter().map(|source| source.tokens).sum();
        assert_eq!(state.budget.used_tokens, sum_sources);
        Ok(())
    }

    #[test]
    fn context_scope_rejects_a_conversation_owned_by_another_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let other_workspace = fixture
            ._root
            .path()
            .join("other-workspace")
            .to_string_lossy()
            .into_owned();
        let conversation_id = fixture.create_conversation()?;
        fixture.send_user(&workspace, &conversation_id, "private history")?;

        let error = fixture
            .store
            .get_scope_state(&fixture.db, &other_workspace, &conversation_id)
            .expect_err("cross-workspace context projection must fail closed");
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
        ));

        let other_key = workspace_path_key(&other_workspace)?;
        let leaked_checkpoints: i64 = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM chat_context_checkpoint
                 WHERE cwd_key = ?1 AND conversation_id = ?2",
                params![other_key, conversation_id],
                |row| row.get(0),
            )?)
        })?;
        assert_eq!(leaked_checkpoints, 0);
        Ok(())
    }

    #[test]
    fn compact_creates_completed_checkpoint_and_advances_generation() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.send_user(&workspace, &conversation_id, "First message")?;
        fixture.send_user(&workspace, &conversation_id, "Second message")?;

        // No credential is configured, so summarize falls back to the template.
        let before = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;
        assert_eq!(before.generation, 1);

        // The channel path requires a Tauri handle; exercise the pure
        // summarize fallback + checkpoint persistence directly.
        let cwd_key = workspace_path_key(&workspace)?;
        let latest_sequence = 2i64;
        let checkpoint_id = Uuid::new_v4().to_string();
        let checkpoint = ChatContextCheckpointDto {
            id: checkpoint_id.clone(),
            generation: before.generation + 1,
            trigger: ChatContextCompactionTriggerDto::Manual,
            status: ChatContextCheckpointStatusDto::Completed,
            compacted_through_sequence: latest_sequence,
            before_tokens: before.budget.used_tokens,
            after_tokens: Some((fallback_summary(latest_sequence).len() / 4) as i64),
            summary: fallback_summary(latest_sequence),
            retained_facts: Vec::new(),
            sources: before.sources.clone(),
            started_at: chrono::Utc::now().to_rfc3339(),
            ended_at: Some(chrono::Utc::now().to_rfc3339()),
            error: None,
        };
        insert_checkpoint(&fixture.db, &cwd_key, &conversation_id, &checkpoint)?;

        let after = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;
        assert_eq!(after.generation, 2);
        assert_eq!(after.checkpoints.len(), 1);
        assert_eq!(
            after.checkpoints[0].status,
            ChatContextCheckpointStatusDto::Completed
        );
        assert_eq!(after.checkpoints[0].generation, 2);
        assert_eq!(
            after.checkpoints[0].summary,
            fallback_summary(latest_sequence)
        );

        // After compaction the history boundary excludes the compacted
        // messages, so history tokens drop to 0.
        let history_source = after
            .sources
            .iter()
            .find(|source| source.kind == ChatContextSourceKindDto::History)
            .expect("history source");
        assert_eq!(history_source.tokens, 0);

        // The checkpoint source now carries the after_tokens.
        let checkpoint_source = after
            .sources
            .iter()
            .find(|source| source.kind == ChatContextSourceKindDto::Checkpoint)
            .expect("checkpoint source");
        assert_eq!(checkpoint_source.tokens, checkpoint.after_tokens.unwrap());
        Ok(())
    }

    #[test]
    fn compact_rejects_double_compact_via_flight_guard() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let scope_key = ChatContextStore::scope_key(&workspace, &conversation_id);

        // Simulate an already-registered flight.
        fixture
            .store
            .register_flight(
                ActiveFlight {
                    checkpoint_id: "in-flight".to_string(),
                    generation: 2,
                },
                &scope_key,
            )
            .expect("register first flight");

        // A second registration must be rejected.
        let second = fixture.store.register_flight(
            ActiveFlight {
                checkpoint_id: "second".to_string(),
                generation: 2,
            },
            &scope_key,
        );
        assert!(second.is_err(), "double-compact must be rejected");

        // clear_flight only removes the matching id.
        fixture.store.clear_flight(&scope_key, "wrong-id");
        assert!(fixture.store.active_flight(&scope_key).is_some());
        fixture.store.clear_flight(&scope_key, "in-flight");
        assert!(fixture.store.active_flight(&scope_key).is_none());
        Ok(())
    }

    #[test]
    fn flight_guard_marks_an_inserted_checkpoint_failed_and_releases_the_scope() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let cwd_key = workspace_path_key(&workspace)?;
        let scope_key = ChatContextStore::scope_key(&workspace, &conversation_id);
        let checkpoint_id = Uuid::new_v4().to_string();
        let checkpoint = ChatContextCheckpointDto {
            id: checkpoint_id.clone(),
            generation: 2,
            trigger: ChatContextCompactionTriggerDto::Manual,
            status: ChatContextCheckpointStatusDto::Compacting,
            compacted_through_sequence: 1,
            before_tokens: 720,
            after_tokens: None,
            summary: String::new(),
            retained_facts: Vec::new(),
            sources: Vec::new(),
            started_at: Utc::now().to_rfc3339(),
            ended_at: None,
            error: None,
        };
        fixture
            .store
            .register_flight(
                ActiveFlight {
                    checkpoint_id: checkpoint_id.clone(),
                    generation: 2,
                },
                &scope_key,
            )
            .expect("flight registration");
        insert_checkpoint(&fixture.db, &cwd_key, &conversation_id, &checkpoint)?;

        {
            let mut guard = FlightGuard::new(
                &fixture.store,
                &fixture.db,
                scope_key.clone(),
                checkpoint_id.clone(),
            );
            guard.mark_inserted();
        }

        assert!(fixture.store.active_flight(&scope_key).is_none());
        let (status, ended_at, error): (String, Option<String>, Option<String>) = {
            let mut row = None;
            for _ in 0..100 {
                let current = fixture.db.with_chat_history(|conn| {
                    Ok(conn.query_row(
                        "SELECT status, ended_at, error FROM chat_context_checkpoint WHERE id = ?1",
                        params![checkpoint_id],
                        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                    )?)
                })?;
                if current.0 == "failed" {
                    row = Some(current);
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            row.expect("detached cleanup should mark the checkpoint failed")
        };
        assert_eq!(status, "failed");
        assert!(ended_at.is_some());
        assert_eq!(
            error.as_deref(),
            Some("Chat context compaction was interrupted")
        );
        Ok(())
    }

    #[test]
    fn restart_recovery_marks_orphaned_compactions_failed() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let cwd_key = workspace_path_key(&workspace)?;
        let checkpoint_id = Uuid::new_v4().to_string();
        let checkpoint = ChatContextCheckpointDto {
            id: checkpoint_id.clone(),
            generation: 2,
            trigger: ChatContextCompactionTriggerDto::Automatic,
            status: ChatContextCheckpointStatusDto::Compacting,
            compacted_through_sequence: 1,
            before_tokens: 720,
            after_tokens: None,
            summary: String::new(),
            retained_facts: Vec::new(),
            sources: Vec::new(),
            started_at: Utc::now().to_rfc3339(),
            ended_at: None,
            error: None,
        };
        insert_checkpoint(&fixture.db, &cwd_key, &conversation_id, &checkpoint)?;

        ChatContextStore::recover_in_flight(&fixture.db)?;

        let (status, ended_at, error): (String, Option<String>, Option<String>) =
            fixture.db.with_chat_history(|conn| {
                Ok(conn.query_row(
                    "SELECT status, ended_at, error FROM chat_context_checkpoint WHERE id = ?1",
                    params![checkpoint_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )?)
            })?;
        assert_eq!(status, "failed");
        assert!(ended_at.is_some());
        assert_eq!(
            error.as_deref(),
            Some("Chat context compaction was interrupted by application restart")
        );
        Ok(())
    }

    #[test]
    fn follow_scope_returns_completed_result() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.send_user(&workspace, &conversation_id, "compacted message")?;

        // Seed a completed checkpoint directly.
        let before = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;
        let cwd_key = workspace_path_key(&workspace)?;
        let checkpoint = ChatContextCheckpointDto {
            id: Uuid::new_v4().to_string(),
            generation: before.generation + 1,
            trigger: ChatContextCompactionTriggerDto::Automatic,
            status: ChatContextCheckpointStatusDto::Completed,
            compacted_through_sequence: 1,
            before_tokens: before.budget.used_tokens,
            after_tokens: Some(10),
            summary: "summary".to_string(),
            retained_facts: Vec::new(),
            sources: before.sources.clone(),
            started_at: chrono::Utc::now().to_rfc3339(),
            ended_at: Some(chrono::Utc::now().to_rfc3339()),
            error: None,
        };
        insert_checkpoint(&fixture.db, &cwd_key, &conversation_id, &checkpoint)?;

        let result = fixture
            .store
            .follow_scope(&fixture.db, &workspace, &conversation_id)?;
        let result = result.expect("follow should return the completed checkpoint");
        assert_eq!(
            result.checkpoint.status,
            ChatContextCheckpointStatusDto::Completed
        );
        assert_eq!(result.state.generation, 2);
        assert_eq!(result.workspace_path, workspace);
        Ok(())
    }

    #[test]
    fn follow_scope_returns_none_when_idle() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let result = fixture
            .store
            .follow_scope(&fixture.db, &workspace, &conversation_id)?;
        assert!(result.is_none(), "idle scope should yield None");
        Ok(())
    }

    #[test]
    fn budget_remaining_is_max_zero_when_used_exceeds_capacity() -> Result<()> {
        let budget = make_budget(MAX_TOKENS, 0, MAX_TOKENS);
        // used = MAX_TOKENS => remaining = max(0, MAX - MAX - reserved) = 0.
        assert_eq!(budget.remaining_tokens, 0);

        let over = make_budget(MAX_TOKENS + 500, 0, MAX_TOKENS);
        assert_eq!(over.remaining_tokens, 0);
        assert_eq!(over.used_tokens, MAX_TOKENS + 500);
        Ok(())
    }

    #[test]
    fn derive_status_thresholds_match_profile() {
        // Thresholds are 60% / 80% of the model's context window.
        let warning_at = MAX_TOKENS * 60 / 100;
        let critical_at = MAX_TOKENS * 80 / 100;

        let healthy = make_budget(warning_at - 1, 0, MAX_TOKENS);
        assert_eq!(derive_status(&healthy), ChatContextStatusDto::Healthy);

        let warning = make_budget(warning_at, 0, MAX_TOKENS);
        assert_eq!(derive_status(&warning), ChatContextStatusDto::Warning);

        let critical = make_budget(critical_at, 0, MAX_TOKENS);
        assert_eq!(derive_status(&critical), ChatContextStatusDto::Critical);
    }

    #[test]
    fn budget_scales_to_the_model_context_window() {
        // claude-sonnet in the provider fixture carries a 200_000 window.
        let budget = make_budget(1_000, 0, 200_000);
        assert_eq!(budget.max_tokens, 200_000);
        assert_eq!(budget.warning_at_tokens, 120_000);
        assert_eq!(budget.critical_at_tokens, 160_000);
        assert_eq!(budget.reserved_tokens, 1024);

        // Small windows clamp reserved tokens to a quarter of the window.
        let tiny = make_budget(100, 0, 1_024);
        assert_eq!(tiny.reserved_tokens, 256);
        assert_eq!(tiny.warning_at_tokens, 614);
        assert_eq!(tiny.critical_at_tokens, 819);
    }

    #[test]
    fn history_tokens_prefer_real_usage_over_per_reply_totals() {
        let mut user = PersistedChatMessage {
            id: "u1".to_string(),
            role: PersistedChatRole::User,
            content: "Hello world message".to_string(),
            created_at: String::new(),
            sequence: 1,
            assistant: None,
            ..Default::default()
        };
        let assistant = PersistedChatMessage {
            id: "a1".to_string(),
            role: PersistedChatRole::Assistant,
            content: "Hi".to_string(),
            created_at: String::new(),
            sequence: 2,
            assistant: Some(
                crate::services::transcript::store::PersistedAssistantSnapshot {
                    trigger_message_id: "u1".to_string(),
                    run_id: "run-1".to_string(),
                    attempt: 1,
                    status: PersistedAssistantStatus::Completed,
                    thinking: String::new(),
                    model_id: "claude-sonnet".to_string(),
                    mode_id: Some(
                        crate::services::transcript::store::PersistedComposerModeId::Agent,
                    ),
                    task_policy: None,
                    task_constraint: None,
                    start_model_id: None,
                    work_path: None,
                    phase_log: None,
                    usage: Some(
                        crate::services::transcript::store::PersistedAssistantUsage {
                            input_tokens: 21,
                            output_tokens: 21,
                            total_tokens: 42,
                            elapsed_ms: 0,
                        },
                    ),
                    started_at: String::new(),
                    updated_at: String::new(),
                    ended_at: None,
                    error: None,
                    tool_calls: None,
                    request_payload: None,
                    stop_reason: None,
                },
            ),
            ..Default::default()
        };
        // Real usage (input + output) already covers the user turn that was
        // sent with the request, so history = 42 — not 42 + user estimate.
        assert_eq!(history_tokens(&[user.clone(), assistant.clone()], 0), 42);

        // Messages after the last usage-bearing reply are estimated on top.
        user.sequence = 3;
        let later_user_est = estimate_message_tokens(&user);
        assert_eq!(history_tokens(&[assistant, user], 0), 42 + later_user_est);
    }

    #[test]
    fn projected_queued_tokens_sums_queue_items() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let cwd_key = workspace_path_key(&workspace)?;
        // Insert two queue items directly with known token estimates.
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "INSERT INTO chat_turn_queue (
                    id, cwd_key, conversation_id, content, context_json,
                    estimated_tokens, status, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, 'a', '{}', 10, 'queued', '2026-08-14T00:00:00Z', '2026-08-14T00:00:00Z')",
                params![Uuid::new_v4().to_string(), cwd_key, conversation_id],
            )?;
            conn.execute(
                "INSERT INTO chat_turn_queue (
                    id, cwd_key, conversation_id, content, context_json,
                    estimated_tokens, status, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, 'b', '{}', 25, 'queued', '2026-08-14T00:00:00Z', '2026-08-14T00:00:00Z')",
                params![Uuid::new_v4().to_string(), cwd_key, conversation_id],
            )?;
            Ok::<_, anyhow::Error>(())
        })?;

        let state = fixture
            .store
            .get_scope_state(&fixture.db, &workspace, &conversation_id)?;
        assert_eq!(state.budget.projected_queued_tokens, 35);
        Ok(())
    }

    #[test]
    fn compact_rejects_active_assistant_scope() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.send_user(&workspace, &conversation_id, "trigger")?;
        // Insert an assistant message that is still streaming.
        append_assistant_with_usage(
            &fixture.db,
            &conversation_id,
            2,
            5,
            PersistedAssistantStatus::Streaming,
        )?;

        let err = fixture
            .store
            .assert_idle(
                &fixture.db,
                &workspace_path_key(&workspace)?,
                &conversation_id,
            )
            .expect_err("active assistant must block compaction");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "conversation_id"
        ));
        Ok(())
    }
