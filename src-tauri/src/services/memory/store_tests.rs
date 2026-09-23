//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use super::*;
    use crate::db::AppDatabase;
    use rusqlite::params;
    use tempfile::TempDir;

    fn setup() -> (MemoryStore, AppDatabase, TempDir) {
        let root = tempfile::tempdir().expect("temp dir");
        let data_dir = root.path().to_path_buf();
        let db = AppDatabase::open_at(data_dir.clone()).expect("open db");
        let store = MemoryStore::new(&data_dir);
        store.initialize(&db).expect("init store");
        (store, db, root)
    }

    fn create_input(slug: &str, scope: &str) -> MemoryCreateInputDto {
        create_input_with_revision(slug, scope, 1)
    }

    fn create_input_with_revision(slug: &str, scope: &str, revision: i64) -> MemoryCreateInputDto {
        MemoryCreateInputDto {
            action: "create".to_string(),
            workspace_path: "/mock/workspace".to_string(),
            expected_catalog_revision: revision,
            draft: MemoryCreateDraftDto {
                slug: slug.to_string(),
                scope: scope.to_string(),
                r#type: "user".to_string(),
                editable: MemoryEditableDraftDto {
                    description: "A test memory.".to_string(),
                    body: "This is the body of the test memory entry.".to_string(),
                    confidence: "medium".to_string(),
                    source_quote: Some("source".to_string()),
                    reasoning: Some("reasoning text".to_string()),
                    aliases: vec!["alias-one".to_string()],
                    relations: vec![],
                },
            },
        }
    }

    fn body_path_for(db: &AppDatabase, memory_id: &str) -> String {
        db.with_memory_index(|conn| {
            conn.query_row(
                "SELECT body_path FROM memory_meta WHERE id = ?1",
                params![memory_id],
                |row| row.get(0),
            )
            .context("read body path")
        })
        .expect("body path")
    }

    fn body_file_names(store: &MemoryStore) -> Vec<String> {
        let mut names = fs::read_dir(&store.bodies_dir)
            .expect("read bodies")
            .map(|entry| {
                entry
                    .expect("body entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect::<Vec<_>>();
        names.sort();
        names
    }

    fn install_catalog_bump_failure(db: &AppDatabase) {
        db.with_memory_index(|conn| {
            conn.execute_batch(
                "CREATE TEMP TRIGGER fail_catalog_bump
                 BEFORE UPDATE OF catalog_revision ON memory_catalog_state
                 WHEN OLD.key = 'singleton'
                 BEGIN
                   SELECT RAISE(ABORT, 'injected catalog bump failure');
                 END;",
            )
            .context("install catalog bump failure")?;
            Ok(())
        })
        .expect("install catalog trigger");
    }

    fn install_trigram_insert_failure(db: &AppDatabase) {
        db.with_memory_index(|conn| {
            conn.execute_batch(
                "ALTER TABLE memory_fts_tri RENAME TO memory_fts_tri_backing;
                 CREATE VIEW memory_fts_tri AS
                   SELECT rowid, slug, text FROM memory_fts_tri_backing;
                 CREATE TRIGGER pass_memory_fts_tri_delete
                 INSTEAD OF DELETE ON memory_fts_tri
                 BEGIN
                   DELETE FROM memory_fts_tri_backing WHERE rowid = OLD.rowid;
                 END;
                 CREATE TRIGGER fail_memory_fts_tri_insert
                 INSTEAD OF INSERT ON memory_fts_tri
                 BEGIN
                   SELECT RAISE(ABORT, 'injected trigram FTS insert failure');
                 END;",
            )
            .context("install trigram FTS insert failure")?;
            Ok(())
        })
        .expect("install trigram FTS trigger");
    }

    #[test]
    fn create_rolls_back_database_and_body_when_catalog_bump_fails() {
        let (store, db, _root) = setup();
        install_catalog_bump_failure(&db);

        let error = store
            .create(&db, &create_input("failed-create", "global"))
            .expect_err("catalog bump must fail");

        assert!(format!("{error:#}").contains("injected catalog bump failure"));
        db.with_memory_index(|conn| {
            let meta: i64 =
                conn.query_row("SELECT COUNT(*) FROM memory_meta", [], |row| row.get(0))?;
            let full: i64 =
                conn.query_row("SELECT COUNT(*) FROM memory_fts", [], |row| row.get(0))?;
            let tri: i64 =
                conn.query_row("SELECT COUNT(*) FROM memory_fts_tri", [], |row| row.get(0))?;
            assert_eq!((meta, full, tri), (0, 0, 0));
            assert_eq!(catalog::read_catalog_revision(conn)?, 1);
            Ok(())
        })
        .expect("verify rollback");
        assert!(body_file_names(&store).is_empty());
    }

    #[test]
    fn update_rolls_back_database_and_staged_body_when_meta_update_fails() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("failed-update", "global"))
            .expect("create");
        let old_body_path = body_path_for(&db, &created.memory.summary.id);
        db.with_memory_index(|conn| {
            conn.execute_batch(
                "CREATE TEMP TRIGGER fail_memory_meta_update
                 BEFORE UPDATE ON memory_meta
                 BEGIN
                   SELECT RAISE(ABORT, 'injected memory_meta update failure');
                 END;",
            )?;
            Ok(())
        })
        .expect("install update trigger");

        let error = store
            .update(
                &db,
                &MemoryUpdateInputDto {
                    action: "update".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                    expected_memory_revision: 1,
                    draft: MemoryEditableDraftDto {
                        description: "new description".to_string(),
                        body: "new body marker".to_string(),
                        confidence: "medium".to_string(),
                        source_quote: Some("source".to_string()),
                        reasoning: None,
                        aliases: vec!["new-alias-marker".to_string()],
                        relations: vec![],
                    },
                },
            )
            .expect_err("meta update must fail");

        assert!(format!("{error:#}").contains("injected memory_meta update failure"));
        assert_eq!(body_file_names(&store), vec![old_body_path.clone()]);
        assert_eq!(
            fs::read_to_string(
                store
                    .resolve_body_path(&old_body_path)
                    .expect("old body path")
            )
            .expect("old body"),
            created.memory.body
        );
        db.with_memory_index(|conn| {
            let (revision, body_path): (i64, String) = conn.query_row(
                "SELECT revision, body_path FROM memory_meta WHERE id = ?1",
                params![created.memory.summary.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            assert_eq!(revision, 1);
            assert_eq!(body_path, old_body_path);
            let new_full: i64 = conn.query_row(
                "SELECT COUNT(*) FROM memory_fts WHERE memory_fts MATCH 'newaliasmarker'",
                [],
                |row| row.get(0),
            )?;
            assert_eq!(new_full, 0);
            Ok(())
        })
        .expect("verify update rollback");
    }

    #[test]
    fn update_rolls_back_metadata_full_fts_and_body_when_trigram_fts_fails() {
        let (store, db, _root) = setup();
        let mut input = create_input("failed-fts-update", "global");
        input.draft.editable.aliases = vec!["old-search-marker".to_string()];
        let created = store.create(&db, &input).expect("create");
        let old_body_path = body_path_for(&db, &created.memory.summary.id);
        install_trigram_insert_failure(&db);

        let error = store
            .update(
                &db,
                &MemoryUpdateInputDto {
                    action: "update".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                    expected_memory_revision: 1,
                    draft: MemoryEditableDraftDto {
                        description: "new search marker".to_string(),
                        body: "new FTS body marker".to_string(),
                        confidence: "medium".to_string(),
                        source_quote: Some("source".to_string()),
                        reasoning: None,
                        aliases: vec!["replacement-search-marker".to_string()],
                        relations: vec![],
                    },
                },
            )
            .expect_err("trigram insert must fail");

        assert!(format!("{error:#}").contains("injected trigram FTS insert failure"));
        assert_eq!(body_file_names(&store), vec![old_body_path.clone()]);
        db.with_memory_index(|conn| {
            let (revision, body_path, aliases): (i64, String, String) = conn.query_row(
                "SELECT revision, body_path, aliases FROM memory_meta WHERE id = ?1",
                params![created.memory.summary.id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )?;
            assert_eq!(revision, 1);
            assert_eq!(body_path, old_body_path);
            assert!(aliases.contains("old-search-marker"));
            let fts_aliases: String = conn.query_row(
                "SELECT aliases FROM memory_fts WHERE slug = 'failed-fts-update'",
                [],
                |row| row.get(0),
            )?;
            assert!(fts_aliases.contains("old-search-marker"));
            assert!(!fts_aliases.contains("replacement-search-marker"));
            Ok(())
        })
        .expect("verify FTS rollback");
    }

    #[test]
    fn delete_rolls_back_database_and_preserves_body_when_catalog_bump_fails() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("failed-delete", "global"))
            .expect("create");
        let body_path = body_path_for(&db, &created.memory.summary.id);
        install_catalog_bump_failure(&db);

        let error = store
            .delete(
                &db,
                &MemoryDeleteInputDto {
                    action: "delete".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                    expected_catalog_revision: 2,
                    expected_memory_revision: 1,
                },
            )
            .expect_err("catalog bump must fail");

        assert!(format!("{error:#}").contains("injected catalog bump failure"));
        assert_eq!(body_file_names(&store), vec![body_path]);
        let read = store
            .read(
                &db,
                &MemoryReadInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id,
                },
            )
            .expect("rolled-back memory remains readable");
        assert_eq!(read.body, created.memory.body);
        db.with_memory_index(|conn| {
            assert_eq!(catalog::read_catalog_revision(conn)?, 2);
            let full: i64 =
                conn.query_row("SELECT COUNT(*) FROM memory_fts", [], |row| row.get(0))?;
            let tri: i64 =
                conn.query_row("SELECT COUNT(*) FROM memory_fts_tri", [], |row| row.get(0))?;
            assert_eq!((full, tri), (1, 1));
            Ok(())
        })
        .expect("verify delete rollback");
    }

    #[test]
    fn legacy_body_path_is_readable_and_migrated_on_update() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("legacy-body", "global"))
            .expect("create");
        let current = body_path_for(&db, &created.memory.summary.id);
        let legacy = format!("{}.md", created.memory.summary.id);
        fs::rename(
            store.resolve_body_path(&current).expect("current body"),
            store.resolve_body_path(&legacy).expect("legacy body"),
        )
        .expect("move to legacy name");
        db.with_memory_index(|conn| {
            conn.execute(
                "UPDATE memory_meta SET body_path = ?1 WHERE id = ?2",
                params![legacy, created.memory.summary.id],
            )?;
            Ok(())
        })
        .expect("point at legacy body");

        assert_eq!(
            store
                .read(
                    &db,
                    &MemoryReadInputDto {
                        workspace_path: "/mock/workspace".to_string(),
                        memory_id: created.memory.summary.id.clone(),
                    },
                )
                .expect("read legacy")
                .body,
            created.memory.body
        );
        store
            .update(
                &db,
                &MemoryUpdateInputDto {
                    action: "update".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                    expected_memory_revision: 1,
                    draft: MemoryEditableDraftDto {
                        description: "updated legacy".to_string(),
                        body: "migrated immutable body".to_string(),
                        confidence: "medium".to_string(),
                        source_quote: Some("source".to_string()),
                        reasoning: None,
                        aliases: vec![],
                        relations: vec![],
                    },
                },
            )
            .expect("migrate legacy body");

        let migrated = body_path_for(&db, &created.memory.summary.id);
        assert!(is_owned_body_name(&migrated));
        assert!(!store.bodies_dir.join(legacy).exists());
    }

    #[test]
    fn invalid_database_body_path_cannot_escape_body_store() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("path-escape", "global"))
            .expect("create");
        let outside = store.root_dir.join("outside.md");
        fs::write(&outside, "must remain").expect("outside fixture");
        db.with_memory_index(|conn| {
            conn.execute(
                "UPDATE memory_meta SET body_path = '../outside.md' WHERE id = ?1",
                params![created.memory.summary.id],
            )?;
            Ok(())
        })
        .expect("inject invalid body path");

        let error = store
            .read(
                &db,
                &MemoryReadInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                },
            )
            .expect_err("escaping path must be rejected");
        assert!(format!("{error:#}").contains("body path"));
        store
            .delete(
                &db,
                &MemoryDeleteInputDto {
                    action: "delete".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id,
                    expected_catalog_revision: 2,
                    expected_memory_revision: 1,
                },
            )
            .expect("delete metadata while refusing escaped cleanup");
        assert_eq!(
            fs::read_to_string(outside).expect("outside survives"),
            "must remain"
        );
    }

    #[test]
    fn initialize_reclaims_only_old_unreferenced_owned_bodies() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("cleanup-reference", "global"))
            .expect("create");
        let referenced = body_path_for(&db, &created.memory.summary.id);
        let orphan = format!(
            "{BODY_FILE_PREFIX}{}{BODY_FILE_SUFFIX}",
            Uuid::new_v4().simple()
        );
        let unknown = "user-note.md";
        fs::write(store.bodies_dir.join(&orphan), "orphan").expect("orphan fixture");
        fs::write(store.bodies_dir.join(unknown), "unknown").expect("unknown fixture");

        store
            .cleanup_orphaned_bodies(&db, Duration::ZERO)
            .expect("cleanup bodies");

        assert!(store.bodies_dir.join(referenced).exists());
        assert!(!store.bodies_dir.join(orphan).exists());
        assert!(store.bodies_dir.join(unknown).exists());
    }

    #[test]
    fn create_and_read_round_trip() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("alpha-memory", "global"))
            .expect("create");
        assert_eq!(created.memory.summary.id, created.memory.summary.id);
        assert_eq!(created.catalog_revision, 2);
        assert_eq!(created.memory.summary.revision, 1);
        assert_eq!(created.memory.summary.slug, "alpha-memory");
        assert_eq!(
            created.memory.body,
            "This is the body of the test memory entry."
        );
        let read = store
            .read(
                &db,
                &MemoryReadInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                },
            )
            .expect("read");
        assert_eq!(read.summary.slug, "alpha-memory");
        assert_eq!(read.body, created.memory.body);
    }

    #[test]
    fn create_rejects_duplicate_slug() {
        let (store, db, _root) = setup();
        store
            .create(&db, &create_input("dup-slug", "global"))
            .expect("first create");
        let err = store
            .create(&db, &create_input("dup-slug", "global"))
            .expect_err("duplicate");
        assert!(err.to_string().contains("slug") || err.to_string().contains("Memory"));
    }

    #[test]
    fn create_rejects_stale_catalog_revision() {
        let (store, db, _root) = setup();
        let mut input = create_input("stale-rev", "global");
        input.expected_catalog_revision = 5;
        let err = store.create(&db, &input).expect_err("stale revision");
        assert!(err.to_string().contains("catalog") || err.to_string().contains("revision"));
    }

    #[test]
    fn browse_isolates_project_scope() {
        let (store, db, _root) = setup();
        let global = create_input_with_revision("global-mem", "global", 2);
        let project = create_input("project-mem", "project");
        let created_project = store.create(&db, &project).expect("create project");
        store.create(&db, &global).expect("create global");
        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/other/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse other");
        // global visible, project not visible in other workspace
        assert!(page
            .items
            .iter()
            .any(|item| item.memory.slug == "global-mem"));
        assert!(!page
            .items
            .iter()
            .any(|item| item.memory.slug == "project-mem"));
        let same_workspace = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse same");
        assert!(same_workspace
            .items
            .iter()
            .any(|item| item.memory.slug == "project-mem"));
        let _ = created_project;
    }

    #[test]
    fn update_bumps_revision_without_catalog_change() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("update-mem", "global"))
            .expect("create");
        let update_input = MemoryUpdateInputDto {
            action: "update".to_string(),
            workspace_path: "/mock/workspace".to_string(),
            memory_id: created.memory.summary.id.clone(),
            expected_memory_revision: 1,
            draft: MemoryEditableDraftDto {
                description: "Updated description.".to_string(),
                body: "Updated body content for the memory entry.".to_string(),
                confidence: "high".to_string(),
                source_quote: Some("quoted source".to_string()),
                reasoning: None,
                aliases: vec![],
                relations: vec![],
            },
        };
        let updated = store.update(&db, &update_input).expect("update");
        assert_eq!(updated.memory.summary.revision, 2);
        assert_eq!(updated.catalog_revision, 2); // unchanged from create's bump
        assert_eq!(
            updated.memory.body,
            "Updated body content for the memory entry."
        );
    }

    #[test]
    fn update_replaces_fts_rows_without_leaving_old_search_terms() {
        let (store, db, _root) = setup();
        let mut input = create_input("fts-update", "global");
        input.draft.editable.aliases = vec!["oldaliasterm".to_string()];
        let created = store.create(&db, &input).expect("create");
        let old_term = "oldaliasterm";
        let before = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: old_term.to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse old term");
        assert_eq!(before.items.len(), 1);

        store
            .update(
                &db,
                &MemoryUpdateInputDto {
                    action: "update".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                    expected_memory_revision: 1,
                    draft: MemoryEditableDraftDto {
                        description: "replacement description".to_string(),
                        body: "replacement body".to_string(),
                        confidence: "medium".to_string(),
                        source_quote: Some("source".to_string()),
                        reasoning: None,
                        aliases: vec!["replacement-alias".to_string()],
                        relations: vec![],
                    },
                },
            )
            .expect("update");

        let old_results = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: old_term.to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse removed term");
        assert!(old_results.items.is_empty());

        db.with_memory_index(|conn| {
            let full_rows: i64 = conn.query_row(
                "SELECT COUNT(*) FROM memory_fts WHERE slug = 'fts-update'",
                [],
                |row| row.get(0),
            )?;
            let tri_rows: i64 = conn.query_row(
                "SELECT COUNT(*) FROM memory_fts_tri WHERE slug = 'fts-update'",
                [],
                |row| row.get(0),
            )?;
            assert_eq!(full_rows, 1);
            assert_eq!(tri_rows, 1);
            Ok(())
        })
        .expect("count FTS rows");
    }

    #[test]
    fn delete_bumps_catalog_revision() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("delete-mem", "global"))
            .expect("create");
        let delete_input = MemoryDeleteInputDto {
            action: "delete".to_string(),
            workspace_path: "/mock/workspace".to_string(),
            memory_id: created.memory.summary.id.clone(),
            expected_catalog_revision: 2,
            expected_memory_revision: 1,
        };
        let deleted = store.delete(&db, &delete_input).expect("delete");
        assert_eq!(deleted.catalog_revision, 3);
        let err = store
            .read(
                &db,
                &MemoryReadInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                },
            )
            .expect_err("deleted memory gone");
        assert!(err.to_string().contains("Memory"));
    }

    #[test]
    fn accept_rejects_daily_and_reviewed() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("accept-mem", "global"))
            .expect("create");
        // Created memories are 'reviewed' by default, so accept should reject.
        let accept_input = MemoryAcceptInputDto {
            action: "accept".to_string(),
            workspace_path: "/mock/workspace".to_string(),
            memory_id: created.memory.summary.id.clone(),
            expected_memory_revision: 1,
        };
        let err = store
            .accept(&db, &accept_input)
            .expect_err("reviewed reject");
        assert!(err.to_string().contains("reviewed") || err.to_string().contains("Memory"));
    }

    #[test]
    fn browse_paginates_via_cursor() {
        let (store, db, _root) = setup();
        for i in 0..5 {
            store
                .create(
                    &db,
                    &create_input_with_revision(&format!("mem-{i}"), "global", 1 + i),
                )
                .expect("create");
        }
        let first = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 2,
                },
            )
            .expect("browse page 1");
        assert_eq!(first.items.len(), 2);
        assert_eq!(first.total, 5);
        assert!(first.next_cursor.is_some());
        let cursor = first.next_cursor.unwrap();
        let second = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: Some(cursor),
                    limit: 2,
                },
            )
            .expect("browse page 2");
        assert_eq!(second.items.len(), 2);
    }

    #[test]
    fn browse_rejects_stale_cursor() {
        let (store, db, _root) = setup();
        store
            .create(&db, &create_input("cursor-mem", "global"))
            .expect("create");
        let err = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: Some("999:0".to_string()),
                    limit: 2,
                },
            )
            .expect_err("stale cursor");
        assert!(err.to_string().contains("cursor") || err.to_string().contains("Memory"));
    }

    #[test]
    fn migration_adds_catalog_columns() {
        let (_store, db, _root) = setup();
        let version: i64 = db
            .with_memory_index(|conn| {
                conn.query_row("PRAGMA user_version", [], |row| row.get(0))
                    .map_err(|e| anyhow::anyhow!(e))
            })
            .expect("read version");
        assert_eq!(version, 4);
        let exists = db
            .with_memory_index(|conn| {
                conn.query_row(
                    "SELECT COUNT(*) FROM pragma_table_info('memory_meta') WHERE name = 'id'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .map_err(|e| anyhow::anyhow!(e))
            })
            .expect("check column");
        assert_eq!(exists, 1);
    }

    fn make_editable(description: &str, body: &str) -> MemoryEditableDraftDto {
        MemoryEditableDraftDto {
            description: description.to_string(),
            body: body.to_string(),
            confidence: "medium".to_string(),
            source_quote: None,
            reasoning: None,
            aliases: Vec::new(),
            relations: Vec::new(),
        }
    }

    fn create_with_editable(
        store: &MemoryStore,
        db: &AppDatabase,
        slug: &str,
        scope: &str,
        workspace_path: &str,
        editable: MemoryEditableDraftDto,
        revision: i64,
    ) -> MemoryCreateResultDto {
        store
            .create(
                db,
                &MemoryCreateInputDto {
                    action: "create".to_string(),
                    workspace_path: workspace_path.to_string(),
                    expected_catalog_revision: revision,
                    draft: MemoryCreateDraftDto {
                        slug: slug.to_string(),
                        scope: scope.to_string(),
                        r#type: "user".to_string(),
                        editable,
                    },
                },
            )
            .expect("create")
    }

    fn assert_validation_field(error: &anyhow::Error, expected_field: &'static str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == expected_field
            ),
            "expected ServiceError::Validation on `{}`; got: {:?}",
            expected_field,
            error
        );
    }

    #[test]
    fn browse_no_query_does_not_read_body() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "alpha",
            "global",
            "/mock/workspace",
            make_editable("alpha memory", "alpha body content"),
            1,
        );
        create_with_editable(
            &store,
            &db,
            "beta",
            "global",
            "/mock/workspace",
            make_editable("beta memory", "beta body content"),
            2,
        );
        create_with_editable(
            &store,
            &db,
            "gamma",
            "global",
            "/mock/workspace",
            make_editable("gamma memory", "gamma body content"),
            3,
        );

        let reads_before = store.body_read_count();
        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");
        let reads_after = store.body_read_count();

        assert_eq!(page.items.len(), 3);
        assert_eq!(
            reads_after - reads_before,
            0,
            "no-query browse must not read body files"
        );
        for item in &page.items {
            assert!(
                item.match_field.is_none(),
                "no-query browse must not produce match fields"
            );
        }
    }

    #[test]
    fn browse_with_query_uses_fts_match() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "alpha",
            "global",
            "/mock/workspace",
            make_editable("alpha description", "kernel scheduler notes"),
            1,
        );
        create_with_editable(
            &store,
            &db,
            "beta",
            "global",
            "/mock/workspace",
            make_editable("beta description", "kernel memory management notes"),
            2,
        );
        create_with_editable(
            &store,
            &db,
            "gamma",
            "global",
            "/mock/workspace",
            make_editable("gamma description", "completely different topic"),
            3,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "kernel".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        assert_eq!(page.items.len(), 2);
        // slugs ("alpha", "beta") and descriptions ("alpha description", ...) do not
        // contain "kernel"; the match must come from the body field.
        assert!(page
            .items
            .iter()
            .all(|item| item.match_field.as_ref().map(|m| m.field.as_str()) == Some("body")));
        assert_eq!(page.total, 2);
    }

    #[test]
    fn browse_field_priority_slug_over_description() {
        let (store, db, _root) = setup();
        let editable = make_editable("priority entry", "unrelated body");
        create_with_editable(
            &store,
            &db,
            "priority-slug",
            "global",
            "/mock/workspace",
            editable,
            1,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "priority".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        assert_eq!(page.items.len(), 1);
        let matched = page.items[0]
            .match_field
            .as_ref()
            .expect("match field present");
        assert_eq!(matched.field, "slug");
    }

    #[test]
    fn browse_field_priority_body_over_alias() {
        let (store, db, _root) = setup();
        let mut editable = make_editable("placeholder description", "priority body content");
        editable.aliases = vec!["priority-alias".to_string()];
        create_with_editable(
            &store,
            &db,
            "neutral-slug",
            "global",
            "/mock/workspace",
            editable,
            1,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "priority".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        assert_eq!(page.items.len(), 1);
        let matched = page.items[0]
            .match_field
            .as_ref()
            .expect("match field present");
        assert_eq!(
            matched.field, "body",
            "body must outrank alias per MEMORY_MATCH_FIELDS"
        );
    }

    #[test]
    fn browse_alias_priority_picks_non_first_alias() {
        // Mock/Rust parity: Rust used to check only aliases.first(), so a
        // memory whose nth-alias (n > 0) matched the query returned no
        // match metadata, while the Mock iterated every alias and produced
        // an alias hit. With the fix, Rust must iterate all aliases.
        let (store, db, _root) = setup();
        let mut editable = make_editable("neutral description", "neutral body content");
        editable.aliases = vec![
            "alpha one".to_string(),
            "beta discoverable".to_string(),
            "gamma three".to_string(),
        ];
        create_with_editable(
            &store,
            &db,
            "neutral-slug",
            "global",
            "/mock/workspace",
            editable,
            1,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "beta discoverable".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        assert_eq!(page.items.len(), 1, "row must surface via FTS on the alias");
        let matched = page.items[0]
            .match_field
            .as_ref()
            .expect("match metadata required for alias hit");
        assert_eq!(
            matched.field, "alias",
            "non-first alias must produce an alias match"
        );
        assert!(
            matched.excerpt.contains("beta discoverable"),
            "excerpt must contain the matching alias; got: {}",
            matched.excerpt
        );
    }

    #[test]
    fn browse_trigram_matches_chinese_substring() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "chinese",
            "global",
            "/mock/workspace",
            make_editable("内存条目", "连接池配置需要仔细调整以避免泄漏"),
            1,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    // trigram tokenizer requires at least 3 codepoints; "连接池"
                    // exercises CJK substring matching while satisfying that floor.
                    query: "连接池".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        assert_eq!(page.items.len(), 1);
        let matched = page.items[0]
            .match_field
            .as_ref()
            .expect("match field present");
        assert_eq!(matched.field, "body");
    }

    #[test]
    fn browse_trigram_matches_substring_inside_word() {
        // trigram tokenizer performs substring matching (unlike unicode61 word-level);
        // a query that is part of a larger token must still match.
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "substring",
            "global",
            "/mock/workspace",
            make_editable("connector design", "the mongodb connection pool is robust"),
            1,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "connect".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        // FTS hit + compute_field_priority_match returns first field hit.
        // description "connector design" matches "connect" first.
        assert_eq!(page.items.len(), 1);
    }

    #[test]
    fn browse_query_too_long_returns_validation_error() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "length-target",
            "global",
            "/mock/workspace",
            make_editable("length description", "length body content"),
            1,
        );
        // validate_browse_input enforces QUERY_MAX_LENGTH and surfaces a
        // validation("query", ...) error before any SQL runs.
        let too_long = "a".repeat(QUERY_MAX_LENGTH + 1);
        let err = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: too_long,
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect_err("over-length query must produce an Err");
        assert_validation_field(&err, "query");
    }

    #[test]
    fn browse_rejects_query_below_min_length() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "cjk-target",
            "global",
            "/mock/workspace",
            make_editable("cjk description", "连接池 is the body content"),
            1,
        );
        // CJK query "连接" is 2 codepoints; the trigram tokenizer would
        // silently return no matches. Surface a typed validation error instead.
        let err = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "连接".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect_err("sub-min-length query must produce an Err");
        assert!(
            matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, detail })
                    if *field == "query"
                        && detail == "Memory query must be at least 3 characters"
            ),
            "expected validation('query', min-length message); got: {:?}",
            err
        );
    }

    #[test]
    fn browse_fts_syntax_error_returns_validation_error() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "syntax-target",
            "global",
            "/mock/workspace",
            make_editable("syntax description", "syntax body content"),
            1,
        );
        // An unterminated FTS5 string literal (`"ab`, 3 codepoints so it
        // passes QUERY_MIN_LENGTH) reaches the trigram MATCH executor and
        // surfaces as a SqliteFailure during row iteration. select_fts_match_slugs
        // folds any FTS-level error into a validation("query", ...) so the IPC
        // layer returns 400, not 500. The message check pins this to the FTS
        // path (vs the min-length validator's "at least 3 characters" message).
        let err = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "\"ab".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect_err("FTS syntax error must produce an Err");
        assert!(
            matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, detail })
                    if *field == "query"
                        && detail == "Memory query was rejected by the search index"
            ),
            "expected FTS-layer validation('query', rejected-by-index); got: {:?}",
            err
        );
    }

    #[test]
    fn browse_stale_fts_row_filtered_by_join() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "real",
            "global",
            "/mock/workspace",
            make_editable("real description", "real body content"),
            1,
        );
        // inject an FTS row with no matching memory_meta slug.
        db.with_memory_index(|conn| {
            conn.execute(
                "INSERT INTO memory_fts_tri (rowid, slug, text) VALUES (NULL, 'ghost-slug', 'ghost marker content')",
                [],
            )
            .map_err(|e| anyhow::anyhow!(e))?;
            Ok::<_, anyhow::Error>(())
        })
        .expect("inject ghost FTS row");

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "ghost".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse must not panic on stale FTS rows");

        assert_eq!(
            page.items.len(),
            0,
            "stale FTS rows must be filtered by the slug IN (...) JOIN"
        );
    }

    #[test]
    fn browse_cursor_pagination_with_query() {
        let (store, db, _root) = setup();
        // 25 memories whose body contains "kernel"; 25 distractors without it.
        for i in 0..50 {
            let is_kernel = i % 2 == 0;
            let body = if is_kernel {
                format!("kernel entry number {i}")
            } else {
                format!("distractor number {i}")
            };
            let slug = if is_kernel {
                format!("kernel-{i:02}")
            } else {
                format!("distractor-{i:02}")
            };
            create_with_editable(
                &store,
                &db,
                &slug,
                "global",
                "/mock/workspace",
                make_editable("description", &body),
                (i as i64) + 1,
            );
        }

        let mut all_slugs: Vec<String> = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = store
                .browse(
                    &db,
                    &MemoryBrowseInputDto {
                        workspace_path: "/mock/workspace".to_string(),
                        query: "kernel".to_string(),
                        scope_filter: "all".to_string(),
                        type_filter: "all".to_string(),
                        cursor: cursor.clone(),
                        limit: 10,
                    },
                )
                .expect("browse page");
            assert_eq!(page.total, 25, "25 kernel memories match the query");
            for item in page.items {
                all_slugs.push(item.memory.slug.clone());
            }
            cursor = page.next_cursor;
            if cursor.is_none() {
                break;
            }
        }
        assert_eq!(all_slugs.len(), 25);
        // all kernels, no distractors
        assert!(all_slugs.iter().all(|slug| slug.starts_with("kernel-")));
        // no duplicates across pages
        let unique: std::collections::BTreeSet<&str> =
            all_slugs.iter().map(String::as_str).collect();
        assert_eq!(unique.len(), 25);
    }

    #[test]
    fn browse_workspace_scope_isolation_with_fts() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "global-kernel",
            "global",
            "/any/workspace",
            make_editable("global description", "kernel global body"),
            1,
        );
        create_with_editable(
            &store,
            &db,
            "workspace-a-kernel",
            "project",
            "/workspace/a",
            make_editable("a description", "kernel workspace a body"),
            2,
        );
        create_with_editable(
            &store,
            &db,
            "workspace-b-kernel",
            "project",
            "/workspace/b",
            make_editable("b description", "kernel workspace b body"),
            3,
        );

        let page_a = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/workspace/a".to_string(),
                    query: "kernel".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse a");
        // global is visible from any workspace; project-a is visible from a; project-b is not.
        assert_eq!(page_a.items.len(), 2);
        let slugs: Vec<&str> = page_a
            .items
            .iter()
            .map(|item| item.memory.slug.as_str())
            .collect();
        assert!(slugs.contains(&"global-kernel"));
        assert!(slugs.contains(&"workspace-a-kernel"));
        assert!(!slugs.contains(&"workspace-b-kernel"));
    }
