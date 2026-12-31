//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use anyhow::Result;
    use tempfile::TempDir;

    use super::*;
    use crate::{
        db::AppDatabase,
        services::{
            auto_work_contract::{RequestedAction, ReviewPolicy, TaskConstraint},
            chat_composer::{
                ChatComposerScopeRequest, CreateAndSendMessageRequest, SendMessageRequest,
            },
            conversation::store::ConversationCatalogStore,
            error::ServiceError,
        },
    };

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        store: ChatComposerStore,
        conversation_store: ConversationCatalogStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
            Ok(Self {
                _root: root,
                db,
                store: ChatComposerStore::new(),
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

        fn default_context(&self, workspace: &str) -> ChatComposerContextDto {
            ChatComposerContextDto {
                working_directory: workspace.to_string(),
                model_id: "claude-sonnet".to_string(),
                mode_id: "agent".to_string(),
                task_constraint: None,
                attachments: Vec::new(),
            }
        }

        fn send_request(
            &self,
            workspace: &str,
            conversation_id: &str,
            content: &str,
            context: ChatComposerContextDto,
        ) -> SendMessageRequest {
            SendMessageRequest {
                workspace_path: workspace.to_string(),
                conversation_id: conversation_id.to_string(),
                content: content.to_string(),
                context,
            }
        }

        fn atomic_request(
            &self,
            workspace: &str,
            content: &str,
            context: ChatComposerContextDto,
        ) -> CreateAndSendMessageRequest {
            CreateAndSendMessageRequest {
                workspace_path: workspace.to_string(),
                content: content.to_string(),
                context,
            }
        }
    }

    #[test]
    fn load_configuration_serves_the_pending_scope_before_any_conversation_exists() -> Result<()> {
        // The composer opens on a workspace with no conversation yet and asks
        // for the pending scope. Requiring the conversation row here is what
        // surfaced as "conversation context failed to load" on a fresh install.
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id: super::PENDING_CONVERSATION_ID.to_string(),
        };

        let configuration = fixture
            .store
            .load_configuration(&fixture.db, &workspace, &input)?;

        assert_eq!(
            configuration.conversation_id,
            super::PENDING_CONVERSATION_ID
        );
        // A real but unknown id is still rejected, so a stale scope cannot slip
        // through on the back of this allowance.
        let unknown = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id: "conversation-that-does-not-exist".to_string(),
        };
        assert!(fixture
            .store
            .load_configuration(&fixture.db, &workspace, &unknown)
            .is_err());
        Ok(())
    }

    #[test]
    fn load_configuration_succeeds_with_no_provider_configured() -> Result<()> {
        // Reproduces a fresh install after migration 024: zero Providers, zero
        // Models, and a NULL default. The read path must answer with an empty
        // catalog so the composer can guide the user to Provider settings; an
        // error here surfaces as "conversation context failed to load".
        let root = tempfile::tempdir()?;
        let db = AppDatabase::open_at(root.path().join("data"))?;
        let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
        let store = ChatComposerStore::new();
        let workspace = root.path().join("workspace").to_string_lossy().into_owned();
        let conversation_id = db.with_chat_history_mut(|conn| {
            conversation_store
                .create(conn, &workspace, None)
                .map(|conversation| conversation.id)
        })?;
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id: conversation_id.clone(),
        };

        let configuration = store.load_configuration(&db, &workspace, &input)?;

        assert!(configuration.models.is_empty());
        assert_eq!(configuration.default_model_id, "");
        assert_eq!(configuration.default_context.model_id, "");
        Ok(())
    }

    #[test]
    fn load_configuration_projects_enabled_catalog_and_default_context() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id: conversation_id.clone(),
        };

        let configuration = fixture
            .store
            .load_configuration(&fixture.db, &workspace, &input)?;

        assert_eq!(configuration.workspace_path, workspace);
        assert_eq!(configuration.conversation_id, conversation_id);
        // Seeded enabled models: claude-sonnet (anthropic), gpt-5-codex (openai),
        // gemini-pro (google), local-code (local-gateway). claude-opus is the
        // only disabled Model in the fixture.
        let model_ids: Vec<&str> = configuration.models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(
            model_ids,
            ["claude-sonnet", "gpt-5-codex", "gemini-pro", "local-code"]
        );
        // No keystore credentials in a fresh fixture: every model is listed but
        // none is usable, so the aggregate default is echoed unchanged.
        assert!(configuration
            .models
            .iter()
            .all(|model| !model.credential_ready));
        assert_eq!(configuration.default_model_id, "claude-sonnet");
        // The legacy mode catalog is gone: Auto Work requests carry a
        // `taskConstraint` and an unspecified default context instead.
        assert!(configuration.modes.is_empty());
        assert!(configuration.default_context.mode_id.is_empty());
        assert_eq!(
            configuration.working_directories,
            vec![ChatComposerWorkingDirectoryOptionDto {
                path: workspace.clone(),
                label: "Workspace root".to_string(),
            }]
        );
        assert!(configuration.attachment_candidates.is_empty());
        assert_eq!(configuration.default_context.model_id, "claude-sonnet");
        assert_eq!(configuration.default_context.working_directory, workspace);
        assert!(configuration.default_context.attachments.is_empty());
        Ok(())
    }

    #[test]
    fn load_configuration_defaults_to_first_model_with_credential() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        // Credential for google only: the configured default (claude-sonnet,
        // anthropic) is not usable, so the projection falls back to gemini-pro.
        Keystore::store_credential(&fixture.db, "google", "gemini-key")?;
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id: conversation_id.clone(),
        };

        let configuration = fixture
            .store
            .load_configuration(&fixture.db, &workspace, &input)?;

        let ready: Vec<&str> = configuration
            .models
            .iter()
            .filter(|model| model.credential_ready)
            .map(|model| model.id.as_str())
            .collect();
        assert_eq!(ready, ["gemini-pro"]);
        assert_eq!(configuration.default_model_id, "gemini-pro");
        assert_eq!(configuration.default_context.model_id, "gemini-pro");
        Ok(())
    }

    #[test]
    fn load_configuration_prefers_default_model_when_credential_ready() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        Keystore::store_credential(&fixture.db, "anthropic", "anthropic-key")?;
        Keystore::store_credential(&fixture.db, "google", "gemini-key")?;
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id,
        };

        let configuration = fixture
            .store
            .load_configuration(&fixture.db, &workspace, &input)?;

        assert_eq!(configuration.default_model_id, "claude-sonnet");
        assert_eq!(configuration.default_context.model_id, "claude-sonnet");
        Ok(())
    }

    #[test]
    fn load_configuration_rejects_workspace_mismatch() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id,
        };
        let err = fixture
            .store
            .load_configuration(&fixture.db, "other-workspace", &input)
            .expect_err("workspace mismatch must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "workspace_path"
        ));
        Ok(())
    }

    #[test]
    fn send_message_writes_user_message_with_sequence_one() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.default_context(&workspace);
        let request = fixture.send_request(&workspace, &conversation_id, "Hello", context);

        let result = fixture
            .store
            .send_message(&fixture.db, &workspace, &request)?;

        assert_eq!(result.workspace_path, workspace);
        assert_eq!(result.conversation_id, conversation_id);
        assert!(!result.message.id.is_empty());
        assert_eq!(result.message.role, PersistedChatRole::User);
        assert_eq!(result.message.content, "Hello");
        assert_eq!(result.message.sequence, 1);
        assert!(result.message.assistant.is_none());
        assert_eq!(result.accepted_context.model_id, "claude-sonnet");
        Ok(())
    }

    #[test]
    fn create_and_send_message_atomically_persists_conversation_and_first_message() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let request = fixture.atomic_request(
            &workspace,
            "  atomic first turn  ",
            fixture.default_context(&workspace),
        );

        let result = fixture
            .store
            .create_and_send_message(&fixture.db, &workspace, &request)?;

        assert_eq!(result.conversation.workspace_path, workspace);
        assert_eq!(result.conversation.title, "atomic first turn");
        assert_eq!(result.conversation.preview, "atomic first turn");
        assert_eq!(result.send_result.conversation_id, result.conversation.id);
        assert_eq!(
            result.send_result.message.conversation_id,
            result.conversation.id
        );
        assert_eq!(result.send_result.message.content, "atomic first turn");
        assert_eq!(result.send_result.message.sequence, 1);

        fixture.db.with_chat_history(|conn| {
            let conversation_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM chatHistory WHERE id = ?1",
                params![result.conversation.id],
                |row| row.get(0),
            )?;
            let segment_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM chatHistorySegment
                 WHERE conversation_id = ?1 AND segment_index = 0",
                params![result.conversation.id],
                |row| row.get(0),
            )?;
            let active: String = conn.query_row(
                "SELECT conversation_id FROM chatHistoryActiveConversation
                 WHERE cwd_key = ?1",
                params![workspace_path_key(&workspace)?],
                |row| row.get(0),
            )?;
            assert_eq!(conversation_count, 1);
            assert_eq!(segment_count, 1);
            assert_eq!(active, result.conversation.id);
            Ok::<_, anyhow::Error>(())
        })?;
        Ok(())
    }

    #[test]
    fn create_and_send_message_validation_failures_leave_catalog_empty() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let bad_model = ChatComposerContextDto {
            model_id: "missing-model".to_string(),
            ..fixture.default_context(&workspace)
        };
        let request = fixture.atomic_request(&workspace, "first turn", bad_model);

        fixture
            .store
            .create_and_send_message(&fixture.db, &workspace, &request)
            .expect_err("invalid model must fail before conversation creation");
        fixture
            .store
            .create_and_send_message(&fixture.db, "other-workspace", &request)
            .expect_err("unauthorized workspace must fail before conversation creation");

        fixture.db.with_chat_history(|conn| {
            let conversations: i64 =
                conn.query_row("SELECT COUNT(*) FROM chatHistory", [], |row| row.get(0))?;
            let segments: i64 =
                conn.query_row("SELECT COUNT(*) FROM chatHistorySegment", [], |row| {
                    row.get(0)
                })?;
            assert_eq!(conversations, 0);
            assert_eq!(segments, 0);
            Ok::<_, anyhow::Error>(())
        })?;
        Ok(())
    }

    #[test]
    fn create_and_send_message_rolls_back_conversation_when_segment_write_fails() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let previous_conversation_id = fixture.create_conversation()?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute_batch(
                "CREATE TRIGGER fail_atomic_first_message
                 BEFORE INSERT ON chatHistorySegment
                 BEGIN
                   SELECT RAISE(ABORT, 'injected segment failure');
                 END;",
            )?;
            Ok::<_, anyhow::Error>(())
        })?;
        let request = fixture.atomic_request(
            &workspace,
            "first turn must roll back",
            fixture.default_context(&workspace),
        );

        let error = fixture
            .store
            .create_and_send_message(&fixture.db, &workspace, &request)
            .expect_err("injected segment write must fail");
        assert!(format!("{error:#}").contains("injected segment failure"));

        fixture.db.with_chat_history(|conn| {
            let conversations: i64 =
                conn.query_row("SELECT COUNT(*) FROM chatHistory", [], |row| row.get(0))?;
            let segments: i64 =
                conn.query_row("SELECT COUNT(*) FROM chatHistorySegment", [], |row| {
                    row.get(0)
                })?;
            let active: String = conn.query_row(
                "SELECT conversation_id FROM chatHistoryActiveConversation
                 WHERE cwd_key = ?1",
                params![workspace_path_key(&workspace)?],
                |row| row.get(0),
            )?;
            assert_eq!(conversations, 1);
            assert_eq!(segments, 0);
            assert_eq!(active, previous_conversation_id);
            Ok::<_, anyhow::Error>(())
        })?;
        Ok(())
    }

    #[test]
    fn send_message_increments_sequence_across_messages() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let first = fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(
                &workspace,
                &conversation_id,
                "first",
                fixture.default_context(&workspace),
            ),
        )?;
        let second = fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(
                &workspace,
                &conversation_id,
                "second",
                fixture.default_context(&workspace),
            ),
        )?;
        assert_eq!(first.message.sequence, 1);
        assert_eq!(second.message.sequence, 2);
        assert_ne!(first.message.id, second.message.id);
        Ok(())
    }

    #[test]
    fn send_message_back_fills_provider_and_model() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(
                &workspace,
                &conversation_id,
                "Hello",
                fixture.default_context(&workspace),
            ),
        )?;

        let (provider_id, model): (String, String) = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row(
                "SELECT provider_id, model FROM chatHistory WHERE id = ?1",
                params![conversation_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )?)
        })?;
        assert_eq!(provider_id, "anthropic");
        assert_eq!(model, "claude-sonnet");
        Ok(())
    }

    #[test]
    fn send_message_does_not_overwrite_existing_provider_or_model() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "UPDATE chatHistory SET provider_id = ?2, model = ?3 WHERE id = ?1",
                params![conversation_id, "preset-provider", "preset-model"],
            )?;
            Ok::<_, anyhow::Error>(())
        })?;
        fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(
                &workspace,
                &conversation_id,
                "Hello",
                fixture.default_context(&workspace),
            ),
        )?;
        let (provider_id, model): (String, String) = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row(
                "SELECT provider_id, model FROM chatHistory WHERE id = ?1",
                params![conversation_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )?)
        })?;
        assert_eq!(provider_id, "preset-provider");
        assert_eq!(model, "preset-model");
        Ok(())
    }

    #[test]
    fn send_message_fails_when_conversation_is_missing() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let context = fixture.default_context(&workspace);
        let request = fixture.send_request(&workspace, "missing-conversation", "Hi", context);
        let err = fixture
            .store
            .send_message(&fixture.db, &workspace, &request)
            .expect_err("missing conversation must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
        ));
        Ok(())
    }

    #[test]
    fn send_message_fails_when_conversation_belongs_to_another_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let other = fixture
            ._root
            .path()
            .join("other-workspace")
            .to_string_lossy()
            .into_owned();
        let context = ChatComposerContextDto {
            working_directory: other.clone(),
            model_id: "claude-sonnet".to_string(),
            mode_id: "agent".to_string(),
            task_constraint: None,
            attachments: Vec::new(),
        };
        let request = fixture.send_request(&other, &conversation_id, "Hi", context);
        let err = fixture
            .store
            .send_message(&fixture.db, &other, &request)
            .expect_err("cross-workspace send must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
        ));
        Ok(())
    }

    #[test]
    fn send_message_rejects_empty_and_oversized_content() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.default_context(&workspace);

        for content in ["   ", ""] {
            let request =
                fixture.send_request(&workspace, &conversation_id, content, context.clone());
            let err = fixture
                .store
                .send_message(&fixture.db, &workspace, &request)
                .expect_err("empty content must fail");
            assert!(matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == "content"
            ));
        }

        let oversized = "a".repeat(MAX_CHAT_MESSAGE_LENGTH + 1);
        let request = fixture.send_request(&workspace, &conversation_id, &oversized, context);
        let err = fixture
            .store
            .send_message(&fixture.db, &workspace, &request)
            .expect_err("oversized content must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "content"
        ));
        Ok(())
    }

    #[test]
    fn send_message_rejects_unavailable_model_and_mode_and_working_directory() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;

        let bad_model = ChatComposerContextDto {
            working_directory: workspace.clone(),
            model_id: "missing-model".to_string(),
            mode_id: "agent".to_string(),
            task_constraint: None,
            attachments: Vec::new(),
        };
        let err = fixture
            .store
            .send_message(
                &fixture.db,
                &workspace,
                &fixture.send_request(&workspace, &conversation_id, "Hi", bad_model),
            )
            .expect_err("unavailable model must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "modelId"
        ));

        let bad_mode = ChatComposerContextDto {
            working_directory: workspace.clone(),
            model_id: "claude-sonnet".to_string(),
            mode_id: "missing-mode".to_string(),
            task_constraint: None,
            attachments: Vec::new(),
        };
        let err = fixture
            .store
            .send_message(
                &fixture.db,
                &workspace,
                &fixture.send_request(&workspace, &conversation_id, "Hi", bad_mode),
            )
            .expect_err("unavailable mode must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "modeId"
        ));

        let bad_dir = ChatComposerContextDto {
            working_directory: format!("{workspace}/elsewhere"),
            model_id: "claude-sonnet".to_string(),
            mode_id: "agent".to_string(),
            task_constraint: None,
            attachments: Vec::new(),
        };
        let err = fixture
            .store
            .send_message(
                &fixture.db,
                &workspace,
                &fixture.send_request(&workspace, &conversation_id, "Hi", bad_dir),
            )
            .expect_err("unavailable working directory must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "workingDirectory"
        ));
        Ok(())
    }

    #[test]
    fn send_message_accepts_an_auto_work_context_without_a_legacy_mode() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let auto_work = ChatComposerContextDto {
            working_directory: workspace.clone(),
            model_id: "claude-sonnet".to_string(),
            mode_id: String::new(),
            task_constraint: Some(TaskConstraint {
                requested_action: RequestedAction::Plan,
                review_policy: ReviewPolicy::Strict,
            }),
            attachments: Vec::new(),
        };

        let result = fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(&workspace, &conversation_id, "Hi", auto_work),
        )?;

        // The legacy mode stays absent and the constraint is echoed unchanged.
        assert!(result.accepted_context.mode_id.is_empty());
        assert_eq!(
            result.accepted_context.task_constraint,
            Some(TaskConstraint {
                requested_action: RequestedAction::Plan,
                review_policy: ReviewPolicy::Strict,
            })
        );
        Ok(())
    }

    #[test]
    fn send_message_rejects_too_many_or_oversized_attachments() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;

        let too_many = ChatComposerContextDto {
            working_directory: workspace.clone(),
            model_id: "claude-sonnet".to_string(),
            mode_id: "agent".to_string(),
            task_constraint: None,
            attachments: (0..(MAX_COMPOSER_ATTACHMENTS + 1))
                .map(|index| ChatComposerAttachmentDto {
                    id: format!("attachment-{index}"),
                    name: format!("file-{index}"),
                    path: format!("{workspace}/file-{index}"),
                    mime_type: "text/plain".to_string(),
                    size_bytes: 1,
                })
                .collect(),
        };
        let err = fixture
            .store
            .send_message(
                &fixture.db,
                &workspace,
                &fixture.send_request(&workspace, &conversation_id, "Hi", too_many),
            )
            .expect_err("too many attachments must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "attachments"
        ));

        let oversized = ChatComposerContextDto {
            working_directory: workspace.clone(),
            model_id: "claude-sonnet".to_string(),
            mode_id: "agent".to_string(),
            task_constraint: None,
            attachments: vec![ChatComposerAttachmentDto {
                id: "attachment-big".to_string(),
                name: "big".to_string(),
                path: format!("{workspace}/big"),
                mime_type: "application/octet-stream".to_string(),
                size_bytes: (MAX_COMPOSER_ATTACHMENT_BYTES + 1) as i64,
            }],
        };
        let err = fixture
            .store
            .send_message(
                &fixture.db,
                &workspace,
                &fixture.send_request(&workspace, &conversation_id, "Hi", oversized),
            )
            .expect_err("oversized attachment must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "attachments"
        ));
        Ok(())
    }

    #[test]
    fn written_message_is_readable_by_the_transcript_store() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let sent = fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(
                &workspace,
                &conversation_id,
                "round trip",
                fixture.default_context(&workspace),
            ),
        )?;

        let transcript_store = crate::services::transcript::store::ChatTranscriptStore::new(
            fixture.db.chat_history_path(),
        );
        let page = fixture.db.with_chat_history(|conn| {
            transcript_store.list_messages(conn, &workspace, &conversation_id, None, None)
        })?;
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].id, sent.message.id);
        assert_eq!(page.items[0].role, PersistedChatRole::User);
        assert_eq!(page.items[0].content, "round trip");
        assert_eq!(page.items[0].sequence, 1);
        Ok(())
    }

    #[test]
    fn sent_user_messages_are_indexed_for_history_search() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let created = fixture.store.create_and_send_message(
            &fixture.db,
            &workspace,
            &fixture.atomic_request(
                &workspace,
                "Investigate quantum flux capacitor failure",
                fixture.default_context(&workspace),
            ),
        )?;
        let followup = fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(
                &workspace,
                &created.conversation.id,
                "Check quantum telemetry logs next",
                fixture.default_context(&workspace),
            ),
        )?;

        let search_store = crate::services::history_search::store::HistorySearchStore::new(
            fixture.db.chat_history_read_handle(),
        );
        let results = search_store.search(&workspace, "quantum", None, None, Some(10))?;
        assert_eq!(results.total, 2);
        let ids: Vec<&str> = results.items.iter().map(|i| i.message_id.as_str()).collect();
        assert!(ids.contains(&created.send_result.message.id.as_str()));
        assert!(ids.contains(&followup.message.id.as_str()));
        Ok(())
    }

    #[test]
    fn load_configuration_scans_real_workspace_files_and_skips_ignored_directories() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let ws_path = std::path::Path::new(&workspace);
        std::fs::create_dir_all(ws_path.join("src/app"))?;
        std::fs::create_dir_all(ws_path.join("node_modules/pkg"))?;
        std::fs::create_dir_all(ws_path.join("target/debug"))?;
        std::fs::write(ws_path.join("README.md"), "# NonaCode\n")?;
        std::fs::write(ws_path.join("src/app/AppShell.tsx"), "export function AppShell() {}\n")?;
        std::fs::write(ws_path.join("screenshot.png"), [137u8, 80, 78, 71])?;
        std::fs::write(ws_path.join("node_modules/pkg/index.js"), "ignored\n")?;
        std::fs::write(ws_path.join("target/debug/bin"), "ignored\n")?;

        let conversation_id = fixture.create_conversation()?;
        let cfg = fixture.store.load_configuration(
            &fixture.db,
            &workspace,
            &ChatComposerScopeRequest {
                workspace_path: workspace.clone(),
                conversation_id,
            },
        )?;

        let names: Vec<&str> = cfg
            .attachment_candidates
            .iter()
            .map(|c| c.name.as_str())
            .collect();
        assert!(names.contains(&"README.md"));
        assert!(names.contains(&"src/app/AppShell.tsx"));
        assert!(names.contains(&"screenshot.png"));
        assert!(!names.iter().any(|n| n.contains("node_modules")));
        assert!(!names.iter().any(|n| n.contains("target")));
        let png = cfg
            .attachment_candidates
            .iter()
            .find(|c| c.name == "screenshot.png")
            .expect("png candidate");
        assert_eq!(png.mime_type, "image/png");
        Ok(())
    }

    #[test]
    fn stage_clipboard_image_admits_png_and_persists_with_send_message() -> Result<()> {
        use base64::Engine as _;

        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();

        // Build a valid 2x2 PNG in memory.
        let img = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            2,
            2,
            image::Rgba([35, 131, 217, 255]),
        ));
        let mut png_bytes = std::io::Cursor::new(Vec::new());
        img.write_to(&mut png_bytes, image::ImageFormat::Png)?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(png_bytes.into_inner());

        let staged = fixture.store.stage_clipboard_image(
            &fixture.db,
            &workspace,
            &StageClipboardImageRequest {
                workspace_path: workspace.clone(),
                mime_type: "image/png".to_string(),
                data_base64: format!("data:image/png;base64,{encoded}"),
                file_name: Some("ui-bug.png".to_string()),
            },
        )?;
        assert!(staged.id.starts_with("clipboard-"));
        assert!(staged.name.starts_with("ui-bug-") && staged.name.ends_with(".png"));
        assert_eq!(staged.mime_type, "image/png");
        assert!(std::path::Path::new(&staged.path).is_file());

        // Sending a message with the staged clipboard attachment persists the image ref.
        let conversation_id = fixture.create_conversation()?;
        let mut ctx = fixture.default_context(&workspace);
        ctx.attachments = vec![staged];
        let sent = fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(&workspace, &conversation_id, "Check this pasted UI screenshot", ctx),
        )?;
        let persisted_atts = sent.message.attachments.expect("persisted image attachment");
        assert_eq!(persisted_atts.len(), 1);
        assert_eq!(persisted_atts[0].media_type, "image/png");

        // Non-image payload is rejected cleanly.
        let bad = fixture.store.stage_clipboard_image(
            &fixture.db,
            &workspace,
            &StageClipboardImageRequest {
                workspace_path: workspace.clone(),
                mime_type: "image/png".to_string(),
                data_base64: base64::engine::general_purpose::STANDARD.encode(b"not-an-image"),
                file_name: None,
            },
        );
        assert!(bad.is_err());
        Ok(())
    }

