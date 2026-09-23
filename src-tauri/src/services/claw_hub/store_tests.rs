//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use std::collections::HashSet;

    use tempfile::TempDir;

    use super::*;
    use crate::{
        db::AppDatabase,
        services::skill_library::store::{SkillLibraryCreateInput, SkillLibraryStore},
    };

    fn fixture() -> (TempDir, AppDatabase, ClawHubStore, SkillLibraryStore) {
        let temp_dir = TempDir::new().expect("create temp dir");
        let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
        let skill_library = SkillLibraryStore::new(db.data_dir());
        skill_library
            .initialize()
            .expect("initialize Skill catalog");
        (temp_dir, db, ClawHubStore::new(), skill_library)
    }

    fn browse_input(query: &str, sort: &str) -> ClawHubBrowseInputDto {
        ClawHubBrowseInputDto {
            query: query.to_owned(),
            sort: sort.to_owned(),
        }
    }

    fn detail_input(entry_id: &str, revision: i64) -> ClawHubDetailInputDto {
        ClawHubDetailInputDto {
            entry_id: entry_id.to_owned(),
            expected_catalog_revision: revision,
        }
    }

    fn mutate_input(
        action: &str,
        entry_id: &str,
        target_version: &str,
        conflict_policy: &str,
        catalog_revision: i64,
        library_catalog_revision: i64,
        installed: Option<(&str, i64)>,
    ) -> ClawHubMutationInputDto {
        ClawHubMutationInputDto {
            action: action.to_owned(),
            entry_id: entry_id.to_owned(),
            target_version: target_version.to_owned(),
            conflict_policy: conflict_policy.to_owned(),
            expected_catalog_revision: catalog_revision,
            expected_library_catalog_revision: library_catalog_revision,
            expected_installed_skill_id: installed.map(|(id, _)| id.to_owned()),
            expected_installed_skill_revision: installed.map(|(_, revision)| revision),
        }
    }

    fn create_local_skill(
        skill_library: &SkillLibraryStore,
        db: &AppDatabase,
        catalog_revision: i64,
        id: &str,
        name: &str,
    ) -> Result<SkillLibraryItem> {
        let created = skill_library.create_skill(
            db,
            SkillLibraryCreateInput {
                action: "create".to_owned(),
                expected_catalog_revision: catalog_revision,
                id: id.to_owned(),
                name: name.to_owned(),
                description: "A local Skill that collides with a ClawHub entry name.".to_owned(),
                version: "0.9.2".to_owned(),
                tags: vec!["local".to_owned()],
                markdown: "# Local Collision\n\nDeterministic local instructions that stay local."
                    .to_owned(),
            },
        )?;
        Ok(created.skill)
    }

    #[test]
    fn browse_seeds_the_fixture_and_projects_not_installed() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        let result = store.browse(&db, &skill_library, browse_input("", "relevance"))?;
        assert_eq!(result.catalog_revision, 1);
        assert_eq!(result.library_catalog_revision, 1);
        assert_eq!(result.capabilities.adapter, "tauri");
        assert_eq!(result.capabilities.catalog, "config");
        assert_eq!(result.capabilities.persistence, "config");
        assert_eq!(result.capabilities.library_sync, "canonical-skill-library");
        assert_eq!(result.capabilities.network_access, "disabled");
        assert_eq!(result.capabilities.filesystem_access, "disabled");
        assert_eq!(result.capabilities.package_execution, "disabled");
        assert_eq!(result.total, 6);
        assert!(!result.has_more);
        assert!(result.next_cursor.is_none());
        let ids = result
            .entries
            .iter()
            .map(|entry| entry.id.as_str())
            .collect::<Vec<_>>();
        assert_eq!(
            ids,
            [
                "clawhub.change-review",
                "clawhub.dependency-ledger",
                "clawhub.planning-compass",
                "clawhub.release-notes",
                "clawhub.context-lens",
                "clawhub.long-context-atlas",
            ]
        );
        for entry in &result.entries {
            assert_eq!(entry.install_status, "not-installed");
            assert!(entry.installed_skill_id.is_none());
            assert!(entry.conflict_reason.is_none());
        }
        let change_review = &result.entries[0];
        assert_eq!(change_review.latest_version, "2.3.0");
        assert_eq!(change_review.versions, ["2.3.0", "2.1.0", "1.9.0"]);
        assert_eq!(change_review.tags, ["review", "contracts", "evidence"]);
        Ok(())
    }

    #[test]
    fn browse_filters_by_query_and_sorts_per_domain_semantics() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();

        let filtered = store.browse(&db, &skill_library, browse_input("review", "relevance"))?;
        let names = filtered
            .entries
            .iter()
            .map(|entry| entry.name.as_str())
            .collect::<Vec<_>>();
        assert!(names.contains(&"Change Review"));
        assert!(!names.contains(&"Context Lens"));
        assert_eq!(filtered.normalized_query, "review");

        let downloads = store.browse(&db, &skill_library, browse_input("", "downloads"))?;
        assert_eq!(downloads.entries[0].name, "Planning Compass");
        assert_eq!(downloads.entries[0].downloads, 25_100);

        let recent = store.browse(&db, &skill_library, browse_input("", "recent"))?;
        assert_eq!(recent.entries[0].name, "Change Review");

        let name_sorted = store.browse(&db, &skill_library, browse_input("", "name"))?;
        assert_eq!(name_sorted.entries[0].name, "Change Review");
        assert_eq!(name_sorted.entries[1].name, "Context Lens");
        assert_eq!(name_sorted.entries[5].name, "Release Notes");
        Ok(())
    }

    #[test]
    fn browse_bounds_the_catalog_page_and_reports_more_entries() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        // Six fixture entries plus 104 seeded entries = 110, i.e. more than one page.
        seed_bulk_entries(&db, 104)?;
        let result = store.browse(&db, &skill_library, browse_input("", "relevance"))?;
        assert_eq!(result.capabilities.pagination, "bounded-truncated");
        assert_eq!(result.entries.len(), MAX_BROWSE_ENTRIES);
        assert_eq!(result.total, MAX_BROWSE_ENTRIES as i64);
        assert!(result.has_more);
        assert!(result.next_cursor.is_none());
        // The page keeps the deterministic `ORDER BY sort_order` prefix: the six
        // fixture entries (10..60) then bulk-0..bulk-93, so bulk-94 is the first
        // row the bound drops.
        assert_eq!(result.entries[5].id, "clawhub.long-context-atlas");
        assert_eq!(result.entries[99].id, "clawhub.bulk-93");
        assert!(!result
            .entries
            .iter()
            .any(|entry| entry.id == "clawhub.bulk-94"));
        // Detail reads keep using the unbounded `read_catalog` rather than the page
        // read, but that path still enforces `MAX_ENTRIES`. Because the browse bound
        // equals `MAX_ENTRIES`, an entry outside the page is also out of detail's
        // reach, so browse is the only path that degrades gracefully here.
        assert!(store
            .load_detail(&db, &skill_library, detail_input("clawhub.bulk-103", 1))
            .is_err());
        Ok(())
    }

    #[test]
    fn browse_reports_a_complete_page_at_the_entry_bound() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        // Exactly the page bound: six fixture entries plus 94 seeded entries = 100.
        seed_bulk_entries(&db, 94)?;
        let result = store.browse(&db, &skill_library, browse_input("", "relevance"))?;
        assert_eq!(result.entries.len(), MAX_BROWSE_ENTRIES);
        assert_eq!(result.total, MAX_BROWSE_ENTRIES as i64);
        assert!(!result.has_more);
        assert!(result.next_cursor.is_none());
        assert_eq!(result.entries[99].id, "clawhub.bulk-93");
        // A catalog at the bound is still wholly reachable, so the whole catalog is
        // searched and sorted - and detail reads resolve entries anywhere in it.
        let detail = store.load_detail(&db, &skill_library, detail_input("clawhub.bulk-93", 1))?;
        assert_eq!(detail.entry.name, "Bulk Entry 93");
        Ok(())
    }

    /// Seeds `count` extra catalog entries plus their detail rows after the
    /// fixture seed, so the browse bound can be exercised past its limit.
    fn seed_bulk_entries(db: &AppDatabase, count: usize) -> Result<()> {
        db.with_config_mut(|connection| {
            ensure_seeded(connection)?;
            let transaction = connection
                .transaction()
                .context("start bulk ClawHub seed")?;
            for index in 0..count {
                let id = format!("clawhub.bulk-{index}");
                let slug = format!("bulk-{index}");
                let name = format!("Bulk Entry {index}");
                transaction
                    .execute(
                        "INSERT OR IGNORE INTO clawhub_catalog_entry (
                            id, sort_order, slug, name, publisher, summary, tags_json,
                            versions_json, latest_version, updated_at, downloads
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                        params![
                            id,
                            1_000 + index as i64,
                            slug,
                            name,
                            "Bulk Publisher",
                            "Seeded bulk entry that proves the bounded browse page.",
                            "[\"bulk\"]",
                            "[\"1.0.0\"]",
                            "1.0.0",
                            "2026-01-01T00:00:00.000Z",
                            0_i64,
                        ],
                    )
                    .context("seed bulk ClawHub entry")?;
                transaction
                    .execute(
                        "INSERT OR IGNORE INTO clawhub_detail_content (entry_id, description, markdown)
                         VALUES (?1, ?2, ?3)",
                        params![id, "Seeded bulk detail.", "# Bulk\n\nSeeded bulk detail."],
                    )
                    .context("seed bulk ClawHub detail")?;
            }
            transaction.commit().context("commit bulk ClawHub seed")?;
            Ok(())
        })
    }

    #[test]
    fn browse_rejects_invalid_inputs() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        assert!(store
            .browse(
                &db,
                &skill_library,
                browse_input(&"q".repeat(201), "relevance")
            )
            .is_err());
        assert!(store
            .browse(&db, &skill_library, browse_input("  padded  ", "relevance"))
            .is_err());
        assert!(store
            .browse(&db, &skill_library, browse_input("review", "unknown-sort"))
            .is_err());
        Ok(())
    }

    #[test]
    fn load_detail_returns_fixture_content_and_rejects_stale_or_unknown_targets() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        let detail =
            store.load_detail(&db, &skill_library, detail_input("clawhub.context-lens", 1))?;
        assert_eq!(detail.catalog_revision, 1);
        assert_eq!(detail.entry.name, "Context Lens");
        assert!(detail.description.starts_with("Context Lens demonstrates"));
        assert!(detail.markdown.starts_with("# Context Lens"));
        assert_eq!(detail.entry.install_status, "not-installed");

        assert!(store
            .load_detail(&db, &skill_library, detail_input("clawhub.context-lens", 2))
            .is_err());
        assert!(store
            .load_detail(&db, &skill_library, detail_input("clawhub.unknown", 1))
            .is_err());
        assert!(store
            .load_detail(&db, &skill_library, detail_input("Broken ID", 1))
            .is_err());
        Ok(())
    }

    #[test]
    fn mutate_installs_a_skill_into_the_canonical_library() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        let result = store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "install",
                "clawhub.context-lens",
                "1.4.0",
                "backup",
                1,
                1,
                None,
            ),
        )?;
        assert_eq!(result.action, "install");
        assert_eq!(result.outcome, "installed");
        assert_eq!(result.conflict_resolution, "none");
        assert_eq!(result.catalog_revision, 1);
        assert_eq!(result.library_catalog_revision, 2);
        assert_eq!(result.entry.install_status, "installed");
        let skill = result.skill.expect("installed mutation carries a Skill");
        assert_eq!(skill.source, "clawhub");
        assert_eq!(skill.enablement_policy, "user-controlled");
        assert!(!skill.enabled);
        assert_eq!(skill.version, "1.4.0");
        assert_eq!(skill.name, "Context Lens");
        let preview = result
            .preview
            .expect("installed mutation carries a preview");
        assert_eq!(preview.skill_id, skill.id);
        assert!(preview.markdown.is_some());

        let snapshot = skill_library.load(&db)?;
        assert_eq!(snapshot.catalog_revision, 2);
        assert!(snapshot
            .skills
            .iter()
            .any(|item| item.name == "Context Lens"));

        let browse = store.browse(
            &db,
            &skill_library,
            browse_input("context lens", "relevance"),
        )?;
        assert_eq!(browse.library_catalog_revision, 2);
        let entry = browse
            .entries
            .iter()
            .find(|entry| entry.id == "clawhub.context-lens")
            .expect("context lens remains in the catalog");
        assert_eq!(entry.install_status, "installed");
        assert_eq!(entry.installed_skill_id.as_deref(), Some(skill.id.as_str()));
        assert_eq!(entry.installed_version.as_deref(), Some("1.4.0"));
        Ok(())
    }

    #[test]
    fn mutate_updates_an_installed_clawhub_skill_and_projects_update_available() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        let installed = store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "install",
                "clawhub.context-lens",
                "1.2.0",
                "backup",
                1,
                1,
                None,
            ),
        )?;
        let skill_id = installed
            .skill
            .as_ref()
            .expect("installed Skill")
            .id
            .clone();

        let browse = store.browse(&db, &skill_library, browse_input("", "relevance"))?;
        let entry = browse
            .entries
            .iter()
            .find(|entry| entry.id == "clawhub.context-lens")
            .expect("context lens entry");
        assert_eq!(entry.install_status, "update-available");

        let updated = store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "update",
                "clawhub.context-lens",
                "1.4.0",
                "backup",
                1,
                browse.library_catalog_revision,
                Some((&skill_id, 1)),
            ),
        )?;
        assert_eq!(updated.outcome, "updated");
        assert_eq!(
            updated.library_catalog_revision, 2,
            "update must not bump the Skill catalog revision"
        );
        let skill = updated.skill.as_ref().expect("updated Skill");
        assert_eq!(skill.version, "1.4.0");
        assert_eq!(skill.revision, 2);
        assert_eq!(updated.entry.install_status, "installed");
        assert_eq!(updated.entry.installed_version.as_deref(), Some("1.4.0"));
        Ok(())
    }

    #[test]
    fn mutate_blocks_or_replaces_a_same_named_conflict_per_policy() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        create_local_skill(
            &skill_library,
            &db,
            1,
            "release-notes-local",
            "Release Notes",
        )?;

        let browse = store.browse(&db, &skill_library, browse_input("", "relevance"))?;
        let entry = browse
            .entries
            .iter()
            .find(|entry| entry.id == "clawhub.release-notes")
            .expect("release notes entry");
        assert_eq!(entry.install_status, "conflict");
        assert_eq!(
            entry.conflict_reason.as_deref(),
            Some("已存在同名的非 ClawHub Skill。")
        );
        let conflict_skill_id = entry.installed_skill_id.clone().expect("conflict Skill id");

        // fail policy blocks without touching the library.
        let blocked = store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "install",
                "clawhub.release-notes",
                "1.2.0",
                "fail",
                1,
                browse.library_catalog_revision,
                Some((&conflict_skill_id, 1)),
            ),
        )?;
        assert_eq!(blocked.outcome, "blocked");
        assert_eq!(blocked.conflict_resolution, "conflict-blocked");
        assert!(blocked.skill.is_none());
        assert!(blocked.preview.is_none());
        let snapshot = skill_library.load(&db)?;
        assert_eq!(
            snapshot
                .skills
                .iter()
                .find(|item| item.id == "release-notes-local")
                .map(|item| item.source),
            Some("local"),
            "blocked mutation must not change the library"
        );

        // backup policy replaces the local Skill with the ClawHub copy.
        let replaced = store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "install",
                "clawhub.release-notes",
                "1.2.0",
                "backup",
                1,
                snapshot.catalog_revision,
                Some((&conflict_skill_id, 1)),
            ),
        )?;
        assert_eq!(replaced.outcome, "replaced");
        assert_eq!(replaced.conflict_resolution, "backup-recorded");
        let skill = replaced.skill.as_ref().expect("replaced Skill");
        assert_eq!(skill.source, "clawhub");
        assert!(!skill.enabled);
        assert_eq!(skill.version, "1.2.0");
        assert_eq!(replaced.entry.install_status, "installed");
        Ok(())
    }

    #[test]
    fn mutate_rejects_stale_revisions_invalid_targets_and_unknown_entries() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();

        // Stale ClawHub catalog revision.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "install",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    2,
                    1,
                    None
                ),
            )
            .is_err());

        // Stale Skill library catalog revision.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "install",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    1,
                    2,
                    None
                ),
            )
            .is_err());

        // Unknown entry.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input("install", "clawhub.unknown", "1.0.0", "backup", 1, 1, None),
            )
            .is_err());

        // Unavailable version.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "install",
                    "clawhub.context-lens",
                    "9.9.9",
                    "backup",
                    1,
                    1,
                    None
                ),
            )
            .is_err());

        // Update without an installed target.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "update",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    1,
                    1,
                    None
                ),
            )
            .is_err());

        // Installed identity mismatch.
        let installed = store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "install",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    1,
                    1,
                    None,
                ),
            )
            .expect("install succeeds");
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "update",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    1,
                    installed.library_catalog_revision,
                    Some(("wrong-skill-id", 1)),
                ),
            )
            .is_err());

        // Update target not newer than installed.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "update",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    1,
                    installed.library_catalog_revision,
                    installed.skill.as_ref().map(|skill| (skill.id.as_str(), 1)),
                ),
            )
            .is_err());
        Ok(())
    }

    #[test]
    fn reset_restores_the_fixture_idempotently() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "install",
                "clawhub.context-lens",
                "1.4.0",
                "backup",
                1,
                1,
                None,
            ),
        )?;
        assert_eq!(skill_library.load(&db)?.catalog_revision, 2);

        store.reset(&db)?;
        let browse = store.browse(&db, &skill_library, browse_input("", "relevance"))?;
        assert_eq!(browse.catalog_revision, 1);
        assert_eq!(browse.total, 6);
        // Reset only restores the ClawHub catalog; the canonical Skill library
        // still owns the installed Skill, so projections keep reflecting it
        // (matching the Mock store's reset() boundary).
        let entry = browse
            .entries
            .iter()
            .find(|entry| entry.id == "clawhub.context-lens")
            .expect("context lens entry");
        assert_eq!(entry.install_status, "installed");
        store.reset(&db)?;
        assert_eq!(
            store
                .browse(&db, &skill_library, browse_input("", "relevance"))?
                .total,
            6
        );
        Ok(())
    }

    #[test]
    fn fixture_catalog_is_deterministic_and_unique() -> Result<()> {
        let entries = fixture_entries();
        assert_eq!(entries.len(), 6);
        let mut ids = HashSet::new();
        let mut orders = HashSet::new();
        let mut names = HashSet::new();
        for entry in &entries {
            validate_catalog_entry(&to_entry_dto(entry))?;
            assert!(ids.insert(entry.id), "duplicate fixture id {}", entry.id);
            assert!(orders.insert(entry.sort_order), "duplicate fixture order");
            assert!(
                names.insert(normalize_query(entry.name)),
                "duplicate fixture name {}",
                entry.name
            );
        }
        Ok(())
    }

    fn to_entry_dto(entry: &FixtureEntry) -> ClawHubCatalogEntryDto {
        ClawHubCatalogEntryDto {
            id: entry.id.to_owned(),
            sort_order: entry.sort_order,
            slug: entry.slug.to_owned(),
            name: entry.name.to_owned(),
            publisher: entry.publisher.to_owned(),
            summary: entry.summary.to_owned(),
            tags: entry.tags.iter().map(|tag| (*tag).to_owned()).collect(),
            versions: entry
                .versions
                .iter()
                .map(|version| (*version).to_owned())
                .collect(),
            latest_version: entry.latest_version.to_owned(),
            updated_at: entry.updated_at.to_owned(),
            downloads: entry.downloads,
        }
    }
