//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use std::fs;

    use tempfile::TempDir;

    use super::WorkspaceStore;
    use crate::{
        db::AppDatabase,
        services::{
            error::ServiceError, history_search::store::HistorySearchStore,
            workspace::path::validate_selected_directory,
        },
    };

    #[test]
    fn default_workspace_is_created_and_selected() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let catalog = fixture.store.list_projects(&fixture.db, true)?;
        assert_eq!(catalog.projects.len(), 1);
        assert_eq!(catalog.projects[0].id, "default-project");
        assert_eq!(catalog.active_path, catalog.projects[0].path);
        Ok(())
    }

    #[test]
    fn add_deduplicates_and_persists_selection() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("Project");
        fs::create_dir_all(&project)?;

        let first = fixture
            .store
            .add_project(&fixture.db, project.to_string_lossy().as_ref())?;
        let second = fixture
            .store
            .add_project(&fixture.db, project.to_string_lossy().as_ref())?;
        assert_eq!(first.projects.len(), 2);
        assert_eq!(second.projects.len(), 2);
        let expected_path = validate_selected_directory(project.to_string_lossy().as_ref())?.path;
        assert_eq!(second.active_path, expected_path);

        let reopened = WorkspaceStore::new(fixture.db.data_dir());
        let catalog = reopened.list_projects(&fixture.db, false)?;
        assert_eq!(catalog.active_path, second.active_path);
        Ok(())
    }

    #[test]
    fn history_workspace_can_be_hidden_and_restored() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("HistoryProject");
        fs::create_dir_all(&project)?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "INSERT INTO chatHistory (
                    id, title, provider_id, model, cwd, cwd_key, created_at, updated_at
                 ) VALUES ('history-1', 'Task', 'local', 'model', ?1, ?2, ?3, ?3)",
                rusqlite::params![
                    project.to_string_lossy().as_ref(),
                    crate::services::workspace::path::workspace_path_key(
                        project.to_string_lossy().as_ref()
                    )?,
                    "2026-07-17T00:00:00Z"
                ],
            )?;
            Ok(())
        })?;

        let catalog = fixture.store.list_projects(&fixture.db, true)?;
        assert_eq!(catalog.projects.len(), 2);
        let history_path = catalog
            .projects
            .iter()
            .find(|item| item.kind == "history")
            .expect("history workspace")
            .path
            .clone();

        let removed = fixture.store.remove_project(&fixture.db, &history_path)?;
        assert_eq!(removed.projects.len(), 1);
        let still_hidden = fixture.store.list_projects(&fixture.db, true)?;
        assert_eq!(still_hidden.projects.len(), 1);

        let restored = fixture.store.add_project(&fixture.db, &history_path)?;
        assert_eq!(restored.projects.len(), 2);
        assert!(restored.projects.iter().any(|item| item.kind == "managed"));
        Ok(())
    }

    #[test]
    fn missing_active_workspace_falls_back_to_default() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("Disposable");
        fs::create_dir_all(&project)?;
        let catalog = fixture
            .store
            .add_project(&fixture.db, project.to_string_lossy().as_ref())?;
        let expected_path = validate_selected_directory(project.to_string_lossy().as_ref())?.path;
        assert_eq!(catalog.active_path, expected_path);
        fs::remove_dir_all(&project)?;

        let refreshed = fixture.store.list_projects(&fixture.db, true)?;
        assert_ne!(refreshed.active_path, catalog.active_path);
        let missing = refreshed
            .projects
            .iter()
            .find(|item| item.name == "Disposable")
            .expect("missing workspace retained");
        assert_eq!(missing.status, "missing");
        Ok(())
    }

    #[test]
    fn default_workspace_is_recreated_after_runtime_deletion() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let default_path = fixture.db.data_dir().join("default-project");
        fs::remove_dir_all(&default_path)?;

        let catalog = fixture.store.list_projects(&fixture.db, true)?;
        assert!(default_path.is_dir());
        assert_eq!(catalog.active_path, catalog.projects[0].path);
        assert_eq!(catalog.projects[0].status, "available");
        Ok(())
    }

    #[test]
    fn default_workspace_cannot_be_removed() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let catalog = fixture.store.list_projects(&fixture.db, false)?;
        let err = fixture
            .store
            .remove_project(&fixture.db, &catalog.active_path)
            .expect_err("default workspace removal must fail");
        assert!(err.to_string().contains("cannot be removed"));
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Conflict { resource, .. }) if *resource == "workspace_project"
        ));
        Ok(())
    }

    #[test]
    fn missing_workspace_cannot_be_selected() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("MissingSelection");
        fs::create_dir_all(&project)?;
        let added = fixture
            .store
            .add_project(&fixture.db, project.to_string_lossy().as_ref())?;
        let selected_path = added.active_path;
        fs::remove_dir_all(&project)?;
        let refreshed = fixture.store.list_projects(&fixture.db, true)?;
        assert_ne!(refreshed.active_path, selected_path);

        let err = fixture
            .store
            .set_active_project(&fixture.db, &selected_path)
            .expect_err("missing workspace selection must fail");
        assert!(err
            .to_string()
            .contains("workspace directory is not accessible"));
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "workspace_directory"
        ));
        Ok(())
    }

    #[test]
    fn unknown_and_hidden_workspaces_return_typed_errors() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        fixture.store.list_projects(&fixture.db, false)?;

        let unknown_path = fixture.root.path().join("NeverAdded");
        let unknown = fixture
            .store
            .set_active_project(&fixture.db, unknown_path.to_string_lossy().as_ref())
            .expect_err("unknown workspace should fail");
        assert!(matches!(
            unknown.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "workspace_project"
        ));

        let hidden_path = fixture.root.path().join("HiddenProject");
        fs::create_dir_all(&hidden_path)?;
        let added = fixture
            .store
            .add_project(&fixture.db, hidden_path.to_string_lossy().as_ref())?;
        fixture
            .store
            .remove_project(&fixture.db, &added.active_path)?;
        let hidden = fixture
            .store
            .set_active_project(&fixture.db, &added.active_path)
            .expect_err("hidden workspace should fail");
        assert!(matches!(
            hidden.downcast_ref::<ServiceError>(),
            Some(ServiceError::Conflict { resource, .. }) if *resource == "workspace_project"
        ));

        Ok(())
    }

    #[test]
    fn remove_preserves_directory_and_history() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("PreservedProject");
        fs::create_dir_all(&project)?;
        let added = fixture
            .store
            .add_project(&fixture.db, project.to_string_lossy().as_ref())?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "INSERT INTO chatHistory (
                    id, title, provider_id, model, cwd, cwd_key, created_at, updated_at
                 ) VALUES ('preserved-history', 'Task', 'local', 'model', ?1, NULL, ?2, ?2)",
                rusqlite::params![project.to_string_lossy().as_ref(), "2026-07-17T00:00:00Z"],
            )?;
            Ok(())
        })?;

        let removed = fixture
            .store
            .remove_project(&fixture.db, &added.active_path)?;
        assert!(project.is_dir());
        assert!(!removed
            .projects
            .iter()
            .any(|item| item.path == added.active_path));
        let history_count = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM chatHistory WHERE id = 'preserved-history'",
                [],
                |row| row.get::<_, i64>(0),
            )?)
        })?;
        assert_eq!(history_count, 1);
        Ok(())
    }

    #[test]
    fn late_history_rows_are_reconciled_without_restart() -> anyhow::Result<()> {
        let fixture = Fixture::new()?;
        let project = fixture.root.path().join("LateHistory");
        fs::create_dir_all(&project)?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "INSERT INTO chatHistory (
                    id, title, provider_id, model, cwd, cwd_key, created_at, updated_at
                 ) VALUES ('late-history', 'Task', 'local', 'model', ?1, NULL, ?2, ?2)",
                rusqlite::params![project.to_string_lossy().as_ref(), "2026-07-17T01:00:00Z"],
            )?;
            conn.execute(
                "INSERT INTO chatHistoryMessageFts (
                    conversation_id, segment_index, segment_id, message_index, message_id,
                    role, title, cwd, cwd_key, body, created_at, updated_at
                 ) VALUES (
                    'late-history', 0, 'late-segment', 0, 'late-message',
                    'user', 'Task', ?1, NULL, 'late searchable message', ?2, ?2
                 )",
                rusqlite::params![project.to_string_lossy().as_ref(), "2026-07-17T01:00:00Z"],
            )?;
            Ok(())
        })?;

        let catalog = fixture.store.list_projects(&fixture.db, true)?;
        let expected = validate_selected_directory(project.to_string_lossy().as_ref())?;
        assert!(catalog
            .projects
            .iter()
            .any(|item| item.path == expected.path));
        let stored_keys = fixture.db.with_chat_history(|conn| {
            Ok((
                conn.query_row(
                    "SELECT cwd_key FROM chatHistory WHERE id = 'late-history'",
                    [],
                    |row| row.get::<_, String>(0),
                )?,
                conn.query_row(
                    "SELECT cwd_key FROM chatHistoryMessageFts WHERE message_id = 'late-message'",
                    [],
                    |row| row.get::<_, String>(0),
                )?,
            ))
        })?;
        assert_eq!(stored_keys.0, expected.path_key);
        assert_eq!(stored_keys.1, expected.path_key);
        let search = HistorySearchStore::new(fixture.db.chat_history_conn()).search(
            &expected.path,
            "searchable",
            None,
            None,
            None,
        )?;
        assert_eq!(search.total, 1);
        assert_eq!(search.items[0].message_id, "late-message");
        Ok(())
    }

    #[test]
    fn v11_and_v12_history_fts_is_migrated_repaired_and_searchable() -> anyhow::Result<()> {
        for version in [11, 12] {
            let root = tempfile::tempdir()?;
            let data_dir = root.path().join("data");
            fs::create_dir_all(&data_dir)?;
            let project = root.path().join(format!("MigratedHistoryV{version}"));
            fs::create_dir_all(&project)?;
            let conversation_id = format!("v{version}-history");
            let message_id = format!("v{version}-message");
            let chat_history_path = data_dir.join("chat-history.sqlite3");
            {
                let mut conn = rusqlite::Connection::open(&chat_history_path)?;
                crate::db::migrations::chat_history_migrations().to_version(&mut conn, version)?;
                conn.execute(
                    "INSERT INTO chatHistory (
                        id, title, provider_id, model, cwd, created_at, updated_at
                     ) VALUES (?1, 'Task', 'local', 'model', ?2, ?3, ?3)",
                    rusqlite::params![
                        conversation_id,
                        project.to_string_lossy().as_ref(),
                        "2026-07-17T02:00:00Z"
                    ],
                )?;
                conn.execute(
                    "INSERT INTO chatHistoryMessageFts (
                        conversation_id, segment_index, segment_id, message_index, message_id,
                        role, title, cwd, body, created_at, updated_at
                     ) VALUES (?1, 0, 'migrated-segment', 0, ?2, 'user', 'Task', ?3,
                               'upgradedsearch message', ?4, ?4)",
                    rusqlite::params![
                        conversation_id,
                        message_id,
                        project.to_string_lossy().as_ref(),
                        "2026-07-17T02:00:00Z"
                    ],
                )?;
            }

            let db = AppDatabase::open_at(data_dir)?;
            let store = WorkspaceStore::new(db.data_dir());
            store.initialize(&db)?;
            let catalog = store.list_projects(&db, true)?;
            let expected = validate_selected_directory(project.to_string_lossy().as_ref())?;
            assert!(catalog
                .projects
                .iter()
                .any(|item| item.path == expected.path));
            db.with_chat_history(|conn| {
                let conversation_key = conn.query_row(
                    "SELECT cwd_key FROM chatHistory WHERE id = ?1",
                    rusqlite::params![conversation_id],
                    |row| row.get::<_, String>(0),
                )?;
                let message_key = conn.query_row(
                    "SELECT cwd_key FROM chatHistoryMessageFts WHERE message_id = ?1",
                    rusqlite::params![message_id],
                    |row| row.get::<_, String>(0),
                )?;
                assert_eq!(conversation_key, expected.path_key);
                assert_eq!(message_key, expected.path_key);
                for index in [
                    "idx_chatHistory_cwd_key_updated_at",
                    "idx_pipeline_ledger_cwd_key_status_created_at",
                ] {
                    let exists = conn.query_row(
                        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1)",
                        rusqlite::params![index],
                        |row| row.get::<_, i64>(0),
                    )?;
                    assert_eq!(exists, 1, "missing migrated index {index}");
                }
                Ok(())
            })?;
            let search = HistorySearchStore::new(db.chat_history_conn()).search(
                &expected.path,
                "upgradedsearch",
                None,
                None,
                None,
            )?;
            assert_eq!(search.total, 1, "version {version} FTS row was hidden");
            assert_eq!(search.items[0].message_id, message_id);
        }
        Ok(())
    }

    #[test]
    fn legacy_v13_history_fts_is_migrated_repaired_and_searchable() -> anyhow::Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        fs::create_dir_all(&data_dir)?;
        let project = root.path().join("LegacyV13History");
        fs::create_dir_all(&project)?;
        let chat_history_path = data_dir.join("chat-history.sqlite3");
        {
            let mut conn = rusqlite::Connection::open(&chat_history_path)?;
            crate::db::migrations::chat_history_migrations().to_version(&mut conn, 13)?;
            conn.execute(
                "INSERT INTO chatHistory (
                    id, title, provider_id, model, cwd, created_at, updated_at
                 ) VALUES ('legacy-v13-history', 'Task', 'local', 'model', ?1, ?2, ?2)",
                rusqlite::params![project.to_string_lossy().as_ref(), "2026-07-27T02:00:00Z"],
            )?;
            crate::db::migrations::replace_message_fts_with_legacy_v13_shape(&conn)?;
            conn.execute(
                "INSERT INTO chatHistoryMessageFts (
                    rowid, conversation_id, segment_index, segment_id, message_index, message_id,
                    role, title, cwd, body, created_at, updated_at
                 ) VALUES (73, 'legacy-v13-history', 0, 'legacy-segment', 0,
                           'legacy-v13-message', 'user', 'Task', ?1,
                           'legacysearch message', ?2, ?2)",
                rusqlite::params![project.to_string_lossy().as_ref(), "2026-07-27T02:00:00Z"],
            )?;
        }

        let db = AppDatabase::open_at(data_dir)?;
        let store = WorkspaceStore::new(db.data_dir());
        store.initialize(&db)?;
        let expected = validate_selected_directory(project.to_string_lossy().as_ref())?;
        db.with_chat_history(|conn| {
            let (version, rowid, message_key): (i64, i64, String) = conn.query_row(
                "SELECT (SELECT user_version FROM pragma_user_version), rowid, cwd_key
                 FROM chatHistoryMessageFts
                 WHERE message_id = 'legacy-v13-message'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )?;
            assert_eq!(version, 19);
            assert_eq!(rowid, 73);
            assert_eq!(message_key, expected.path_key);
            Ok(())
        })?;
        let search = HistorySearchStore::new(db.chat_history_conn()).search(
            &expected.path,
            "legacysearch",
            None,
            None,
            None,
        )?;
        assert_eq!(search.total, 1);
        assert_eq!(search.items[0].message_id, "legacy-v13-message");
        Ok(())
    }

    #[test]
    fn catalog_selection_persists_after_database_reopen() -> anyhow::Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        let project = root.path().join("ReopenedProject");
        fs::create_dir_all(&project)?;
        let expected_path = {
            let db = AppDatabase::open_at(data_dir.clone())?;
            let store = WorkspaceStore::new(db.data_dir());
            store.initialize(&db)?;
            store
                .add_project(&db, project.to_string_lossy().as_ref())?
                .active_path
        };

        let reopened_db = AppDatabase::open_at(data_dir)?;
        let reopened_store = WorkspaceStore::new(reopened_db.data_dir());
        reopened_store.initialize(&reopened_db)?;
        let catalog = reopened_store.list_projects(&reopened_db, false)?;
        assert_eq!(catalog.active_path, expected_path);
        Ok(())
    }

    struct Fixture {
        root: TempDir,
        db: AppDatabase,
        store: WorkspaceStore,
    }

    impl Fixture {
        fn new() -> anyhow::Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            let store = WorkspaceStore::new(db.data_dir());
            store.initialize(&db)?;
            Ok(Self { root, db, store })
        }
    }
