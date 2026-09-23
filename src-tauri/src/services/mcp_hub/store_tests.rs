//! Unit tests for the store in this directory, split out of `store.rs` (#11).
//!
//! Declared from `store.rs` via `#[path]`, so `super` is still the store module and the
//! `use super::*` in here resolves exactly as it did inline.

use chrono::NaiveDateTime;
use tempfile::TempDir;

use super::*;
use crate::db::AppDatabase;

fn fixed_now(iso: &str) -> DateTime<Utc> {
    NaiveDateTime::parse_from_str(iso, "%Y-%m-%dT%H:%M:%S%.fZ")
        .expect("valid fixed now")
        .and_utc()
}

fn fixture() -> (TempDir, AppDatabase, McpHubStore) {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    let store = McpHubStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
    (temp_dir, db, store)
}

fn browse_input(query: &str, category_id: Option<&str>) -> McpHubBrowseInputDto {
    McpHubBrowseInputDto {
        query: query.to_owned(),
        category_id: category_id.map(str::to_owned),
    }
}

fn install_input(entry_id: &str, expected_revision: i64) -> McpHubInstallInputDto {
    McpHubInstallInputDto {
        action: "install".to_owned(),
        entry_id: entry_id.to_owned(),
        expected_revision,
    }
}

fn entry<'a>(result: &'a McpHubBrowseResultDto, id: &str) -> &'a McpHubCatalogEntryDto {
    result
        .entries
        .iter()
        .find(|entry| entry.id == id)
        .expect("entry exists in browse result")
}

#[test]
fn loads_the_seeded_catalog_with_persisted_capabilities() -> Result<()> {
    let (_dir, db, store) = fixture();
    let result = store.browse(&db, browse_input("", None))?;
    assert_eq!(result.revision, 1);
    assert_eq!(result.capabilities.adapter, "tauri");
    assert_eq!(result.capabilities.catalog, "config");
    assert_eq!(result.capabilities.persistence, "config");
    assert_eq!(result.capabilities.installation, "simulated");
    assert_eq!(result.capabilities.network_access, "disabled");
    assert_eq!(result.capabilities.server_management, "unavailable");
    assert_eq!(result.capabilities.tool_discovery, "unavailable");
    assert_eq!(result.capabilities.pagination, "bounded-complete");
    assert_eq!(result.capabilities.scope, "application");
    assert_eq!(result.categories.len(), 4);
    assert_eq!(result.entries.len(), 6);
    assert_eq!(result.total, 6);
    assert!(!result.has_more);
    assert!(result.next_cursor.is_none());
    let schema = entry(&result, "schema-lens");
    assert_eq!(schema.installation_status, "installed");
    assert_eq!(
        schema.installed_at.as_deref(),
        Some("2026-07-18T00:00:00.000Z")
    );
    assert_eq!(schema.tags, ["schema", "data", "inspection"]);
    assert_eq!(schema.category_ids, ["knowledge-search", "data-automation"]);
    let navigator = entry(&result, "repo-navigator");
    assert_eq!(navigator.installation_status, "available");
    assert!(navigator.installed_at.is_none());
    Ok(())
}

#[test]
fn browse_filters_by_query_and_category_with_bounded_metadata() -> Result<()> {
    let (_dir, db, store) = fixture();

    let all = store.browse(&db, browse_input("  ", None))?;
    assert_eq!(all.normalized_query, "");
    assert_eq!(all.total, 6);

    let repo = store.browse(&db, browse_input("  RePo ", None))?;
    assert_eq!(repo.normalized_query, "repo");
    assert_eq!(repo.total, 1);
    assert_eq!(repo.entries[0].id, "repo-navigator");

    let tools = store.browse(&db, browse_input("", Some("developer-tools")))?;
    assert_eq!(tools.total, 2);
    assert_eq!(tools.entries[0].id, "repo-navigator");
    assert_eq!(tools.entries[1].id, "release-observer");

    let both = store.browse(&db, browse_input("observer", Some("developer-tools")))?;
    assert_eq!(both.total, 1);
    assert_eq!(both.entries[0].id, "release-observer");

    let tags = store.browse(&db, browse_input("long-content", None))?;
    assert_eq!(tags.total, 1);
    assert_eq!(tags.entries[0].id, "context-vault");

    let unavailable = store
        .browse(&db, browse_input("", Some("missing-category")))
        .expect_err("unavailable category must fail");
    assert!(matches!(
        unavailable.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "categoryId"
    ));
    Ok(())
}

#[test]
fn installs_through_the_state_machine_and_bumps_revision() -> Result<()> {
    let (dir, db, store) = fixture();
    let result = store.install(&db, install_input("repo-navigator", 1))?;
    assert_eq!(result.revision, 2);
    assert_eq!(result.entry.id, "repo-navigator");
    assert_eq!(result.entry.installation_status, "installed");
    assert_eq!(
        result.entry.installed_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );

    let browse = store.browse(&db, browse_input("", None))?;
    assert_eq!(browse.revision, 2);
    assert_eq!(browse.entries[0].installation_status, "installed");

    // The staging boundary is recorded as a path under the app data dir.
    let staging: Option<String> = db.with_config(|connection| {
        connection
            .query_row(
                "SELECT staging_path FROM mcp_hub_entry WHERE id = 'repo-navigator'",
                [],
                |row| row.get(0),
            )
            .map_err(anyhow::Error::from)
    })?;
    let expected = dir
        .path()
        .join("staging")
        .join("mcp-hub")
        .join("repo-navigator")
        .to_string_lossy()
        .to_string();
    assert_eq!(staging.as_deref(), Some(expected.as_str()));

    // Duplicate install and stale revision are rejected with typed errors.
    let duplicate = store
        .install(&db, install_input("repo-navigator", 2))
        .expect_err("already-installed entry must fail");
    assert!(matches!(
        duplicate.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "entryId"
    ));

    let stale = store
        .install(&db, install_input("task-weaver", 1))
        .expect_err("stale revision must fail");
    assert!(matches!(
        stale.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedRevision"
    ));

    let missing = store
        .install(&db, install_input("missing-entry", 2))
        .expect_err("missing entry must be classified");
    assert!(matches!(
        missing.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "entry"
    ));
    Ok(())
}

#[test]
fn install_state_survives_reopen_without_re_execution() -> Result<()> {
    let (dir, db, store) = fixture();
    store.install(&db, install_input("repo-navigator", 1))?;

    let reopened = AppDatabase::open_at(dir.path().to_path_buf()).expect("reopen database");
    let result = store.browse(&reopened, browse_input("", None))?;
    assert_eq!(result.revision, 2);
    assert_eq!(result.entries[0].installation_status, "installed");
    assert_eq!(
        result.entries[0].installed_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );
    Ok(())
}

#[test]
fn rejects_package_traversal_and_unsafe_staging_paths() -> Result<()> {
    let (_dir, db, store) = fixture();

    // The install input validation rejects traversal-shaped entry ids
    // before any staging path is computed.
    for hostile in [
        "../escape",
        "a/../b",
        "..\\escape",
        ".",
        "..",
        "a\\b",
        "a/b",
    ] {
        let error = store
            .install(&db, install_input(hostile, 1))
            .expect_err("traversal entry id must fail");
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == "entryId"
            ),
            "hostile id {hostile} must be rejected"
        );
    }

    // The staging helper itself is a defensive boundary.
    for hostile in [
        "",
        "../escape",
        "..\\escape",
        "a/b",
        "a\\b",
        ".",
        "..",
        "C:temp",
    ] {
        let error = staging_path_for(Path::new("C:/data"), hostile)
            .expect_err("unsafe staging path must fail");
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { .. })
            ),
            "hostile path {hostile} must be rejected"
        );
    }

    // A valid id still resolves inside the staging root.
    let resolved = staging_path_for(Path::new("C:/data"), "repo-navigator")?;
    assert_eq!(
        resolved,
        Path::new("C:/data")
            .join("staging")
            .join("mcp-hub")
            .join("repo-navigator")
    );
    Ok(())
}

#[test]
fn rejects_invalid_inputs_and_invalid_ids() -> Result<()> {
    let (_dir, db, store) = fixture();

    let long_query = store
        .browse(&db, browse_input(&"x".repeat(201), None))
        .expect_err("over-long query must fail");
    assert!(matches!(
        long_query.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "query"
    ));

    let bad_category = store
        .browse(&db, browse_input("", Some("Bad Category")))
        .expect_err("invalid category id must fail");
    assert!(matches!(
        bad_category.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "categoryId"
    ));

    let bad_action = store
        .install(
            &db,
            McpHubInstallInputDto {
                action: "uninstall".to_owned(),
                entry_id: "repo-navigator".to_owned(),
                expected_revision: 1,
            },
        )
        .expect_err("invalid action must fail");
    assert!(matches!(
        bad_action.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "action"
    ));

    let zero_revision = store
        .install(&db, install_input("repo-navigator", 0))
        .expect_err("non-positive revision must fail");
    assert!(matches!(
        zero_revision.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedRevision"
    ));
    Ok(())
}

#[test]
fn reset_restores_the_seeded_fixture() -> Result<()> {
    let (_dir, db, store) = fixture();
    store.install(&db, install_input("repo-navigator", 1))?;
    assert_eq!(store.browse(&db, browse_input("", None))?.revision, 2);

    store.reset(&db)?;
    let result = store.browse(&db, browse_input("", None))?;
    assert_eq!(result.revision, 1);
    assert_eq!(result.entries.len(), 6);
    assert_eq!(result.entries[0].installation_status, "available");
    Ok(())
}

#[test]
fn get_capabilities_reports_the_real_route() {
    let store = McpHubStore::new();
    let capabilities = store.get_capabilities();
    assert_eq!(capabilities.adapter, "tauri");
    assert_eq!(capabilities.persistence, "config");
    assert_eq!(capabilities.network_access, "disabled");
    assert_eq!(capabilities.installation, "simulated");
}
