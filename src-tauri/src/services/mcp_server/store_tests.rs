//! Unit tests for the store in this directory, split out of `store.rs` (#11).
//!
//! Declared from `store.rs` via `#[path]`, so `super` is still the store module and the
//! `use super::*` in here resolves exactly as it did inline.

use chrono::NaiveDateTime;
use serde_json::json;
use tempfile::TempDir;

use super::*;
use crate::db::AppDatabase;

fn fixed_now(iso: &str) -> DateTime<Utc> {
    NaiveDateTime::parse_from_str(iso, "%Y-%m-%dT%H:%M:%S%.fZ")
        .expect("valid fixed now")
        .and_utc()
}

fn fixture() -> (TempDir, AppDatabase, McpServerStore) {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    let store = McpServerStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
    (temp_dir, db, store)
}

fn stdio_draft() -> McpServerDraftDto {
    McpServerDraftDto {
        name: "Nona Fixture Profile".to_owned(),
        description: Some("A deterministic stdio profile.".to_owned()),
        source_entry_id: Some("schema-lens".to_owned()),
        transport: McpServerTransportDraftDto {
            kind: "stdio".to_owned(),
            command: Some("nona-mcp".to_owned()),
            arguments: Some(vec!["serve".to_owned(), "--fixture".to_owned()]),
            working_directory: Some("/workspace/demo".to_owned()),
            environment: Some(vec![McpServerConfiguredValueChangeDto {
                name: "NONA_MODE".to_owned(),
                action: "set".to_owned(),
                value: Some("x".repeat(16)),
            }]),
            url: None,
            headers: None,
        },
    }
}

fn http_draft(kind: &str) -> McpServerDraftDto {
    McpServerDraftDto {
        name: "Knowledge Stream Profile".to_owned(),
        description: None,
        source_entry_id: None,
        transport: McpServerTransportDraftDto {
            kind: kind.to_owned(),
            command: None,
            arguments: None,
            working_directory: None,
            environment: None,
            url: Some("https://knowledge-stream.invalid/mcp".to_owned()),
            headers: Some(vec![McpServerConfiguredValueChangeDto {
                name: "Authorization".to_owned(),
                action: "set".to_owned(),
                value: Some("secret-token".to_owned()),
            }]),
        },
    }
}

fn create_input(
    draft: McpServerDraftDto,
    expected_catalog_revision: i64,
) -> McpServerCreateInputDto {
    McpServerCreateInputDto {
        action: "create".to_owned(),
        expected_catalog_revision,
        draft,
    }
}

fn update_input(
    server_id: &str,
    expected_server_revision: i64,
    draft: McpServerDraftDto,
) -> McpServerUpdateInputDto {
    McpServerUpdateInputDto {
        action: "update".to_owned(),
        server_id: server_id.to_owned(),
        expected_server_revision,
        draft,
    }
}

fn delete_input(
    server_id: &str,
    expected_catalog_revision: i64,
    expected_server_revision: i64,
) -> McpServerDeleteInputDto {
    McpServerDeleteInputDto {
        action: "delete".to_owned(),
        server_id: server_id.to_owned(),
        expected_catalog_revision,
        expected_server_revision,
    }
}

fn server<'a>(snapshot: &'a McpServerSnapshotDto, id: &str) -> &'a McpServerDto {
    snapshot
        .servers
        .iter()
        .find(|server| server.id == id)
        .expect("server exists in snapshot")
}

#[test]
fn loads_the_seeded_catalog_with_persisted_capabilities() -> Result<()> {
    let (_dir, db, store) = fixture();
    let snapshot = store.load(&db)?;
    assert_eq!(snapshot.catalog_revision, 1);
    assert_eq!(snapshot.capabilities.adapter, "tauri");
    assert_eq!(snapshot.capabilities.persistence, "config");
    assert_eq!(
        snapshot.capabilities.transports,
        "stdio-streamable-http-sse"
    );
    assert_eq!(snapshot.capabilities.mutations, "real");
    assert_eq!(snapshot.capabilities.lifecycle, "simulated");
    assert_eq!(snapshot.capabilities.connection_test, "simulated");
    assert_eq!(snapshot.capabilities.diagnostics, "fixture");
    assert_eq!(snapshot.capabilities.tool_discovery, "fixture");
    assert_eq!(snapshot.capabilities.tool_execution, "disabled");
    assert_eq!(snapshot.capabilities.host_execution, "disabled");
    assert_eq!(snapshot.capabilities.network_access, "disabled");
    assert_eq!(snapshot.capabilities.scope, "application");
    assert_eq!(snapshot.installed_sources.len(), 1);
    assert_eq!(snapshot.installed_sources[0].id, "schema-lens");
    assert_eq!(snapshot.servers.len(), 3);

    let local = server(&snapshot, "local-fixture");
    assert_eq!(local.revision, 1);
    assert_eq!(local.lifecycle_status, "disabled");
    assert_eq!(local.health_status, "untested");
    assert_eq!(local.source_entry_id.as_deref(), Some("schema-lens"));
    let McpServerTransportDto::Stdio {
        command,
        arguments,
        working_directory,
        environment,
    } = &local.transport
    else {
        panic!("local fixture must be stdio");
    };
    assert_eq!(command, "nona-mcp-fixture");
    assert_eq!(arguments, &["serve", "--profile", "local"]);
    assert_eq!(working_directory.as_deref(), Some("/mock/workspace"));
    assert_eq!(environment.len(), 2);
    assert_eq!(environment[0].name, "NONA_PROFILE");
    assert_eq!(environment[0].status, "configured");
    assert_eq!(environment[1].status, "needs-attention");

    let knowledge = server(&snapshot, "knowledge-stream");
    assert_eq!(knowledge.revision, 3);
    assert_eq!(knowledge.lifecycle_status, "running");
    assert_eq!(knowledge.health_status, "healthy");
    assert_eq!(
        knowledge.last_started_at.as_deref(),
        Some("2026-07-17T23:10:00.000Z")
    );
    assert_eq!(knowledge.last_test.as_ref().unwrap().outcome, "healthy");
    assert_eq!(
        knowledge
            .last_diagnostics
            .as_ref()
            .unwrap()
            .overall_severity,
        "warning"
    );
    let McpServerTransportDto::StreamableHttp { url, headers } = &knowledge.transport else {
        panic!("knowledge fixture must be streamable-http");
    };
    assert_eq!(url, "https://knowledge-stream.invalid/mcp");
    assert_eq!(headers.len(), 2);

    let legacy = server(&snapshot, "legacy-events");
    assert_eq!(legacy.lifecycle_status, "error");
    assert_eq!(legacy.health_status, "unhealthy");
    assert_eq!(legacy.last_test.as_ref().unwrap().outcome, "unhealthy");
    Ok(())
}

#[test]
fn creates_a_stdio_server_with_source_projection_and_revision_bump() -> Result<()> {
    let (_dir, db, store) = fixture();
    let result = store.create(&db, create_input(stdio_draft(), 1))?;
    assert_eq!(result.action, "create");
    assert_eq!(result.catalog_revision, 2);
    assert_eq!(result.server.revision, 1);
    assert_eq!(result.server.lifecycle_status, "disabled");
    assert_eq!(result.server.health_status, "untested");
    assert_eq!(
        result.server.source_entry_id.as_deref(),
        Some("schema-lens")
    );
    assert_eq!(result.server.sort_order, 40);
    assert_eq!(result.server.created_at, "2026-08-16T09:30:00.000Z");
    assert_eq!(result.server.updated_at, "2026-08-16T09:30:00.000Z");
    let McpServerTransportDto::Stdio { environment, .. } = &result.server.transport else {
        panic!("created transport must be stdio");
    };
    assert_eq!(environment[0].status, "configured");
    assert_eq!(environment[0].updated_at, "2026-08-16T09:30:00.000Z");

    let snapshot = store.load(&db)?;
    assert_eq!(snapshot.catalog_revision, 2);
    assert_eq!(snapshot.servers.len(), 4);
    assert_eq!(snapshot.servers[3].id, result.server.id);
    Ok(())
}

#[test]
fn creates_http_and_sse_servers_with_case_insensitive_header_uniqueness() -> Result<()> {
    let (_dir, db, store) = fixture();

    let http = store.create(&db, create_input(http_draft("streamable-http"), 1))?;
    assert_eq!(http.catalog_revision, 2);
    let McpServerTransportDto::StreamableHttp { url, headers } = &http.server.transport else {
        panic!("created transport must be streamable-http");
    };
    assert_eq!(url, "https://knowledge-stream.invalid/mcp");
    assert_eq!(headers[0].name, "Authorization");
    assert_eq!(headers[0].status, "configured");

    let mut sse_draft = http_draft("sse");
    sse_draft.name = "Legacy Events Profile".to_owned();
    let sse = store.create(&db, create_input(sse_draft, 2))?;
    assert_eq!(sse.catalog_revision, 3);
    assert!(matches!(
        sse.server.transport,
        McpServerTransportDto::Sse { .. }
    ));

    // A duplicate header differing only in case must be rejected.
    let mut draft = http_draft("streamable-http");
    draft.name = "Case Duplicate".to_owned();
    if let Some(headers) = draft.transport.headers.as_mut() {
        headers.push(McpServerConfiguredValueChangeDto {
            name: "authorization".to_owned(),
            action: "set".to_owned(),
            value: Some("token".to_owned()),
        });
    }
    let error = store
        .create(&db, create_input(draft, 3))
        .expect_err("case-insensitive duplicate header must fail");
    assert!(matches!(
        error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "transport"
    ));
    Ok(())
}

#[test]
fn create_rejects_stale_revision_unknown_source_and_duplicate_name() -> Result<()> {
    let (_dir, db, store) = fixture();

    let stale = store
        .create(&db, create_input(stdio_draft(), 2))
        .expect_err("stale catalog revision must fail");
    assert!(matches!(
        stale.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedCatalogRevision"
    ));

    let mut unknown_source = stdio_draft();
    unknown_source.source_entry_id = Some("missing-entry".to_owned());
    let unknown = store
        .create(&db, create_input(unknown_source, 1))
        .expect_err("unknown source must fail");
    assert!(matches!(
        unknown.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "sourceEntryId"
    ));

    let mut uninstalled = stdio_draft();
    uninstalled.source_entry_id = Some("repo-navigator".to_owned());
    let uninstalled = store
        .create(&db, create_input(uninstalled, 1))
        .expect_err("uninstalled source must fail");
    assert!(matches!(
        uninstalled.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "sourceEntryId"
    ));

    let mut duplicate = stdio_draft();
    duplicate.name = "Local Fixture Server".to_owned();
    let duplicate = store
        .create(&db, create_input(duplicate, 1))
        .expect_err("duplicate name must fail");
    assert!(matches!(
        duplicate.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "name"
    ));
    Ok(())
}

#[test]
fn create_rejects_keep_and_invalid_transport_values() -> Result<()> {
    let (_dir, db, store) = fixture();

    let mut keep = stdio_draft();
    if let Some(environment) = keep.transport.environment.as_mut() {
        environment.push(McpServerConfiguredValueChangeDto {
            name: "KEEP_ME".to_owned(),
            action: "keep".to_owned(),
            value: None,
        });
    }
    let keep_error = store
        .create(&db, create_input(keep, 1))
        .expect_err("keep during create must fail");
    assert!(matches!(
        keep_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "transport"
    ));

    let mut coexist = stdio_draft();
    coexist.transport.url = Some("https://coexist.invalid/mcp".to_owned());
    let coexist_error = store
        .create(&db, create_input(coexist, 1))
        .expect_err("coexisting transport fields must fail");
    assert!(matches!(
        coexist_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "transport"
    ));

    let mut bad_url = http_draft("streamable-http");
    bad_url.transport.url = Some("ftp://knowledge-stream.invalid/mcp".to_owned());
    let url_error = store
        .create(&db, create_input(bad_url, 1))
        .expect_err("non-http url must fail");
    assert!(matches!(
        url_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "url"
    ));

    let mut credentials = http_draft("sse");
    credentials.transport.url =
        Some("https://user:pass@knowledge-stream.invalid/events".to_owned());
    let credential_error = store
        .create(&db, create_input(credentials, 1))
        .expect_err("url credentials must fail");
    assert!(matches!(
        credential_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "url"
    ));

    let mut newline_argument = stdio_draft();
    newline_argument.transport.arguments = Some(vec!["serve\ninjected".to_owned()]);
    let argument_error = store
        .create(&db, create_input(newline_argument, 1))
        .expect_err("newline argument must fail");
    assert!(matches!(
        argument_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "arguments"
    ));

    let mut empty_set = stdio_draft();
    if let Some(environment) = empty_set.transport.environment.as_mut() {
        environment[0].value = Some(String::new());
    }
    let empty_error = store
        .create(&db, create_input(empty_set, 1))
        .expect_err("empty authored value must fail");
    assert!(matches!(
        empty_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "transport"
    ));
    Ok(())
}

#[test]
fn updates_a_disabled_server_with_keep_semantics() -> Result<()> {
    let (_dir, db, store) = fixture();

    let mut draft = stdio_draft();
    draft.name = "Renamed Fixture".to_owned();
    draft.transport.command = Some("nona-mcp-v2".to_owned());
    draft.transport.environment = Some(vec![McpServerConfiguredValueChangeDto {
        name: "NONA_PROFILE".to_owned(),
        action: "keep".to_owned(),
        value: None,
    }]);
    let result = store.update(&db, update_input("local-fixture", 1, draft))?;
    assert_eq!(result.action, "update");
    assert_eq!(result.server.id, "local-fixture");
    assert_eq!(result.server.revision, 2);
    assert_eq!(result.server.name, "Renamed Fixture");
    assert_eq!(result.server.lifecycle_status, "disabled");
    let McpServerTransportDto::Stdio {
        command,
        environment,
        ..
    } = &result.server.transport
    else {
        panic!("updated transport must be stdio");
    };
    assert_eq!(command, "nona-mcp-v2");
    assert_eq!(environment.len(), 1);
    assert_eq!(environment[0].name, "NONA_PROFILE");
    assert_eq!(environment[0].status, "configured");
    assert_eq!(environment[0].updated_at, "2026-07-17T23:02:00.000Z");

    let reloaded = store.load(&db)?;
    let updated = server(&reloaded, "local-fixture");
    assert_eq!(updated.revision, 2);
    assert_eq!(updated.name, "Renamed Fixture");
    Ok(())
}

#[test]
fn update_rejects_stale_revision_running_server_and_unavailable_keep() -> Result<()> {
    let (_dir, db, store) = fixture();

    let stale = store
        .update(&db, update_input("local-fixture", 5, stdio_draft()))
        .expect_err("stale server revision must fail");
    assert!(matches!(
        stale.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedServerRevision"
    ));

    let running = store
        .update(&db, update_input("knowledge-stream", 3, stdio_draft()))
        .expect_err("updating a running server must fail");
    assert!(matches!(
        running.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "serverId"
    ));

    let mut draft = stdio_draft();
    draft.name = "Keep Unavailable".to_owned();
    if let Some(environment) = draft.transport.environment.as_mut() {
        environment[0] = McpServerConfiguredValueChangeDto {
            name: "MISSING_VAR".to_owned(),
            action: "keep".to_owned(),
            value: None,
        };
    }
    let missing_keep = store
        .update(&db, update_input("local-fixture", 1, draft))
        .expect_err("keep of an unavailable name must fail");
    assert!(matches!(
        missing_keep.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "transport"
    ));

    let mut draft = stdio_draft();
    draft.name = "Needs Attention Keep".to_owned();
    if let Some(environment) = draft.transport.environment.as_mut() {
        environment[0] = McpServerConfiguredValueChangeDto {
            name: "NONA_CACHE_MODE".to_owned(),
            action: "keep".to_owned(),
            value: None,
        };
    }
    let needs_attention = store
        .update(&db, update_input("local-fixture", 1, draft))
        .expect_err("keep of a needs-attention value must fail");
    assert!(matches!(
        needs_attention.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "transport"
    ));
    Ok(())
}

#[test]
fn deletes_a_disabled_server_and_protects_active_servers() -> Result<()> {
    let (_dir, db, store) = fixture();

    // Running and error servers are protected (Mock canDelete semantics).
    let running = store
        .delete(&db, delete_input("knowledge-stream", 1, 3))
        .expect_err("deleting a running server must fail");
    assert!(matches!(
        running.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "serverId"
    ));
    let error_server = store
        .delete(&db, delete_input("legacy-events", 1, 2))
        .expect_err("deleting an error server must fail");
    assert!(matches!(
        error_server.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "serverId"
    ));

    // Stale catalog and server revisions are typed conflicts.
    let stale_catalog = store
        .delete(&db, delete_input("local-fixture", 2, 1))
        .expect_err("stale catalog revision must fail");
    assert!(matches!(
        stale_catalog.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedCatalogRevision"
    ));

    let created = store.create(&db, create_input(stdio_draft(), 1))?;
    let server_id = created.server.id.clone();
    let result = store.delete(&db, delete_input(&server_id, 2, 1))?;
    assert_eq!(result.action, "delete");
    assert_eq!(result.catalog_revision, 3);
    assert_eq!(result.server_id, server_id);
    assert_eq!(result.server_revision, 1);

    let snapshot = store.load(&db)?;
    assert_eq!(snapshot.catalog_revision, 3);
    assert_eq!(snapshot.servers.len(), 3);
    assert!(snapshot.servers.iter().all(|server| server.id != server_id));

    let stale_server = store
        .delete(&db, delete_input("local-fixture", 3, 3))
        .expect_err("stale server revision must fail");
    assert!(matches!(
        stale_server.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedServerRevision"
    ));
    Ok(())
}

#[test]
fn mutations_survive_reopen_without_re_execution() -> Result<()> {
    let (dir, db, store) = fixture();
    store.create(&db, create_input(stdio_draft(), 1))?;

    let reopened = AppDatabase::open_at(dir.path().to_path_buf()).expect("reopen database");
    let snapshot = store.load(&reopened)?;
    assert_eq!(snapshot.catalog_revision, 2);
    assert_eq!(snapshot.servers.len(), 4);
    assert_eq!(snapshot.servers[3].name, "Nona Fixture Profile");
    assert_eq!(
        snapshot.servers[3].source_entry_id.as_deref(),
        Some("schema-lens")
    );
    Ok(())
}

#[test]
fn reset_restores_the_seeded_fixture() -> Result<()> {
    let (_dir, db, store) = fixture();
    store.create(&db, create_input(stdio_draft(), 1))?;
    assert_eq!(store.load(&db)?.catalog_revision, 2);

    store.reset(&db)?;
    let snapshot = store.load(&db)?;
    assert_eq!(snapshot.catalog_revision, 1);
    assert_eq!(snapshot.servers.len(), 3);
    assert_eq!(snapshot.servers[0].id, "local-fixture");
    Ok(())
}

#[test]
fn rejects_invalid_inputs_and_ids() -> Result<()> {
    let (_dir, db, store) = fixture();

    let bad_action = store
        .create(
            &db,
            McpServerCreateInputDto {
                action: "upsert".to_owned(),
                expected_catalog_revision: 1,
                draft: stdio_draft(),
            },
        )
        .expect_err("invalid action must fail");
    assert!(matches!(
        bad_action.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "action"
    ));

    let zero_revision = store
        .create(&db, create_input(stdio_draft(), 0))
        .expect_err("non-positive revision must fail");
    assert!(matches!(
        zero_revision.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedCatalogRevision"
    ));

    let mut untrimmed = stdio_draft();
    untrimmed.name = "  Untrimmed Name  ".to_owned();
    let untrimmed_error = store
        .create(&db, create_input(untrimmed, 1))
        .expect_err("untrimmed name must fail");
    assert!(matches!(
        untrimmed_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "name"
    ));

    let mut bad_kind = stdio_draft();
    bad_kind.transport.kind = "spawn".to_owned();
    let kind_error = store
        .create(&db, create_input(bad_kind, 1))
        .expect_err("invalid transport kind must fail");
    assert!(matches!(
        kind_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "transport"
    ));

    let mut long_command = stdio_draft();
    long_command.transport.command = Some("x".repeat(501));
    let command_error = store
        .create(&db, create_input(long_command, 1))
        .expect_err("over-long command must fail");
    assert!(matches!(
        command_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "command"
    ));

    let mut many_arguments = stdio_draft();
    many_arguments.transport.arguments =
        Some((0..65).map(|index| format!("arg{index}")).collect());
    let arguments_error = store
        .create(&db, create_input(many_arguments, 1))
        .expect_err("over-bounded arguments must fail");
    assert!(matches!(
        arguments_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "arguments"
    ));

    let missing = store
        .update(&db, update_input("missing-server", 1, stdio_draft()))
        .expect_err("missing server must be classified");
    assert!(matches!(
        missing.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "server"
    ));
    Ok(())
}

#[test]
fn get_capabilities_reports_the_real_route() {
    let store = McpServerStore::new();
    let capabilities = store.get_capabilities();
    assert_eq!(capabilities.adapter, "tauri");
    assert_eq!(capabilities.persistence, "config");
    assert_eq!(capabilities.mutations, "real");
    assert_eq!(capabilities.lifecycle, "simulated");
    assert_eq!(capabilities.network_access, "disabled");
}

fn target_input(
    action: &str,
    server_id: &str,
    expected_server_revision: i64,
) -> McpServerTargetInputDto {
    McpServerTargetInputDto {
        action: action.to_owned(),
        server_id: server_id.to_owned(),
        expected_server_revision,
    }
}

#[test]
fn enable_transitions_disabled_to_running_with_health_reset() -> Result<()> {
    let (_dir, db, store) = fixture();
    let result = store.enable(&db, target_input("enable", "local-fixture", 1))?;
    assert_eq!(result.action, "enable");
    assert_eq!(result.server.revision, 2);
    assert_eq!(result.server.lifecycle_status, "running");
    assert_eq!(result.server.health_status, "untested");
    assert_eq!(
        result.server.last_started_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );
    assert_eq!(result.server.last_restarted_at, None);
    assert_eq!(result.server.last_test, None);
    assert_eq!(result.server.last_diagnostics, None);
    assert_eq!(result.server.updated_at, "2026-08-16T09:30:00.000Z");

    let reloaded = store.load(&db)?;
    let enabled = server(&reloaded, "local-fixture");
    assert_eq!(enabled.revision, 2);
    assert_eq!(enabled.lifecycle_status, "running");
    Ok(())
}

#[test]
fn enable_recovers_from_error_state() -> Result<()> {
    let (_dir, db, store) = fixture();
    let result = store.enable(&db, target_input("enable", "legacy-events", 2))?;
    assert_eq!(result.server.revision, 3);
    assert_eq!(result.server.lifecycle_status, "running");
    assert_eq!(result.server.health_status, "untested");
    assert_eq!(result.server.last_test, None);
    assert_eq!(
        result.server.last_started_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );
    Ok(())
}

#[test]
fn disable_preserves_started_at_and_resets_health() -> Result<()> {
    let (_dir, db, store) = fixture();
    let result = store.disable(&db, target_input("disable", "knowledge-stream", 3))?;
    assert_eq!(result.action, "disable");
    assert_eq!(result.server.revision, 4);
    assert_eq!(result.server.lifecycle_status, "disabled");
    assert_eq!(result.server.health_status, "untested");
    assert_eq!(
        result.server.last_started_at.as_deref(),
        Some("2026-07-17T23:10:00.000Z")
    );
    assert_eq!(result.server.last_test, None);
    assert_eq!(result.server.last_diagnostics, None);
    Ok(())
}

#[test]
fn disable_from_error_state_does_not_require_a_prior_start() -> Result<()> {
    let (_dir, db, store) = fixture();
    let result = store.disable(&db, target_input("disable", "legacy-events", 2))?;
    assert_eq!(result.server.revision, 3);
    assert_eq!(result.server.lifecycle_status, "disabled");
    assert_eq!(result.server.last_started_at, None);
    Ok(())
}

#[test]
fn restart_requires_running_and_advances_both_timestamps() -> Result<()> {
    let (_dir, db, store) = fixture();
    let result = store.restart(&db, target_input("restart", "knowledge-stream", 3))?;
    assert_eq!(result.action, "restart");
    assert_eq!(result.server.revision, 4);
    assert_eq!(result.server.lifecycle_status, "running");
    assert_eq!(result.server.health_status, "untested");
    assert_eq!(
        result.server.last_started_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );
    assert_eq!(
        result.server.last_restarted_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );
    assert_eq!(result.server.last_test, None);
    assert_eq!(result.server.last_diagnostics, None);
    Ok(())
}

#[test]
fn lifecycle_rejects_stale_revision_and_illegal_transitions() -> Result<()> {
    let (_dir, db, store) = fixture();

    let stale = store
        .enable(&db, target_input("enable", "local-fixture", 9))
        .expect_err("stale server revision must fail");
    assert!(matches!(
        stale.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedServerRevision"
    ));

    let already_running = store
        .enable(&db, target_input("enable", "knowledge-stream", 3))
        .expect_err("enabling a running server must fail");
    assert!(matches!(
        already_running.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "serverId"
    ));

    let restart_disabled = store
        .restart(&db, target_input("restart", "local-fixture", 1))
        .expect_err("restarting a disabled server must fail");
    assert!(matches!(
        restart_disabled.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "serverId"
    ));

    let disable_disabled = store
        .disable(&db, target_input("disable", "local-fixture", 1))
        .expect_err("disabling a disabled server must fail");
    assert!(matches!(
        disable_disabled.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "serverId"
    ));

    let missing = store
        .disable(&db, target_input("disable", "missing-server", 1))
        .expect_err("missing server must be classified");
    assert!(matches!(
        missing.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "server"
    ));

    let bad_action = store
        .enable(&db, target_input("upsert", "local-fixture", 1))
        .expect_err("invalid action must fail");
    assert!(matches!(
        bad_action.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "action"
    ));

    let bad_id = store
        .restart(&db, target_input("restart", "bad id", 1))
        .expect_err("invalid server id must fail");
    assert!(matches!(
        bad_id.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "serverId"
    ));

    let zero_revision = store
        .test_connection(&db, target_input("test-connection", "local-fixture", 0))
        .expect_err("non-positive revision must fail");
    assert!(matches!(
        zero_revision.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedServerRevision"
    ));
    Ok(())
}

#[test]
fn test_connection_uses_the_per_server_fixture_template() -> Result<()> {
    let (_dir, db, store) = fixture();

    let local =
        store.test_connection(&db, target_input("test-connection", "local-fixture", 1))?;
    assert_eq!(local.action, "test-connection");
    assert_eq!(local.server.revision, 2);
    assert_eq!(local.server.health_status, "healthy");
    let local_receipt = local.server.last_test.as_ref().expect("receipt");
    assert_eq!(local_receipt.outcome, "healthy");
    assert_eq!(
        local_receipt.summary,
        "The local Mock profile accepts its deterministic configuration."
    );
    assert_eq!(local_receipt.tested_at, "2026-08-16T09:30:00.000Z");
    assert!(local_receipt.id.starts_with("connection-"));

    let legacy =
        store.test_connection(&db, target_input("test-connection", "legacy-events", 2))?;
    assert_eq!(legacy.server.health_status, "unhealthy");
    assert_eq!(
        legacy.server.last_test.as_ref().expect("receipt").summary,
        "The legacy SSE fixture reports a deterministic compatibility warning."
    );

    let knowledge =
        store.test_connection(&db, target_input("test-connection", "knowledge-stream", 3))?;
    assert_eq!(knowledge.server.revision, 4);
    assert_eq!(knowledge.server.health_status, "healthy");
    assert_eq!(
        knowledge
            .server
            .last_test
            .as_ref()
            .expect("receipt")
            .summary,
        "The streamable HTTP fixture reports a healthy simulated handshake."
    );
    Ok(())
}

#[test]
fn run_diagnostics_uses_the_per_server_fixture_template_and_preserves_health() -> Result<()> {
    let (_dir, db, store) = fixture();

    let local =
        store.run_diagnostics(&db, target_input("run-diagnostics", "local-fixture", 1))?;
    assert_eq!(local.action, "run-diagnostics");
    assert_eq!(local.server.revision, 2);
    assert_eq!(local.server.health_status, "untested");
    let local_report = local.server.last_diagnostics.as_ref().expect("report");
    assert_eq!(local_report.overall_severity, "pass");
    assert_eq!(local_report.checks.len(), 1);
    assert_eq!(local_report.checks[0].id, "local-shape");
    assert_eq!(local_report.generated_at, "2026-08-16T09:30:00.000Z");
    assert!(local_report.id.starts_with("diagnostic-"));

    let knowledge =
        store.run_diagnostics(&db, target_input("run-diagnostics", "knowledge-stream", 3))?;
    assert_eq!(knowledge.server.revision, 4);
    let knowledge_report = knowledge.server.last_diagnostics.as_ref().expect("report");
    assert_eq!(knowledge_report.overall_severity, "warning");
    assert_eq!(knowledge_report.checks.len(), 2);
    assert_eq!(knowledge_report.checks[1].id, "knowledge-review");
    // Diagnostics preserves the retained health receipt.
    assert_eq!(knowledge.server.health_status, "healthy");
    assert!(knowledge.server.last_test.is_some());

    let legacy =
        store.run_diagnostics(&db, target_input("run-diagnostics", "legacy-events", 2))?;
    assert_eq!(
        legacy
            .server
            .last_diagnostics
            .as_ref()
            .expect("report")
            .overall_severity,
        "fail"
    );
    Ok(())
}

#[test]
fn test_and_diagnose_reject_persisted_transient_status() -> Result<()> {
    // A transient lifecycle status is never produced by this store (every
    // operation commits a stable status atomically), but a corrupted row
    // must be rejected rather than tested/diagnosed (crash-cleanup guard).
    let (_dir, db, store) = fixture();
    db.with_config_mut(|connection| {
        connection
            .execute(
                "UPDATE mcp_server SET lifecycle_status = 'enabling' WHERE id = 'local-fixture'",
                [],
            )
            .context("corrupt lifecycle status")?;
        Ok(())
    })?;

    let test_error = store
        .test_connection(&db, target_input("test-connection", "local-fixture", 1))
        .expect_err("transient status must fail the connection test");
    assert!(matches!(
        test_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "serverId"
    ));

    let diagnose_error = store
        .run_diagnostics(&db, target_input("run-diagnostics", "local-fixture", 1))
        .expect_err("transient status must fail diagnostics");
    assert!(matches!(
        diagnose_error.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "serverId"
    ));
    Ok(())
}

#[test]
fn list_tools_returns_the_fixture_catalog_without_mutating_state() -> Result<()> {
    let (_dir, db, store) = fixture();
    let before = store.load(&db)?;

    let result = store.list_tools(&db, target_input("list-tools", "knowledge-stream", 3))?;
    assert_eq!(result.action, "list-tools");
    assert_eq!(result.server_id, "knowledge-stream");
    assert_eq!(result.server_revision, 3);
    assert_eq!(result.tools_revision, 2);
    assert_eq!(result.total, 2);
    assert!(!result.has_more);
    assert_eq!(result.next_cursor, None);
    assert_eq!(result.tools[0].name, "repository.inspect");
    assert_eq!(result.tools[1].name, "schema.compare");
    let inspect_schema = &result.tools[0].input_schema;
    assert_eq!(
        inspect_schema
            .properties
            .get("detailLevel")
            .expect("property")
            .enum_values,
        Some(vec!["summary".to_owned(), "detailed".to_owned()])
    );

    let after = store.load(&db)?;
    assert_eq!(after, before, "list-tools must not mutate canonical state");
    Ok(())
}

#[test]
fn list_tools_requires_running_and_validates_inputs() -> Result<()> {
    let (_dir, db, store) = fixture();

    let disabled = store
        .list_tools(&db, target_input("list-tools", "local-fixture", 1))
        .expect_err("tools of a disabled server must fail");
    assert!(matches!(
        disabled.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "serverId"
    ));

    let error_state = store
        .list_tools(&db, target_input("list-tools", "legacy-events", 2))
        .expect_err("tools of an error server must fail");
    assert!(matches!(
        error_state.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "serverId"
    ));

    let stale = store
        .list_tools(&db, target_input("list-tools", "knowledge-stream", 99))
        .expect_err("stale server revision must fail");
    assert!(matches!(
        stale.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedServerRevision"
    ));

    let missing = store
        .list_tools(&db, target_input("list-tools", "missing-server", 1))
        .expect_err("missing server must be classified");
    assert!(matches!(
        missing.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "server"
    ));
    Ok(())
}

#[test]
fn created_servers_default_to_empty_tool_catalog_after_enable() -> Result<()> {
    let (_dir, db, store) = fixture();
    let created = store.create(&db, create_input(stdio_draft(), 1))?;
    let enabled = store.enable(
        &db,
        target_input("enable", &created.server.id, created.server.revision),
    )?;
    let result = store.list_tools(
        &db,
        target_input("list-tools", &enabled.server.id, enabled.server.revision),
    )?;
    assert_eq!(result.tools_revision, 1);
    assert_eq!(result.tools, Vec::<McpServerToolDefinitionDto>::new());
    assert_eq!(result.total, 0);
    assert_eq!(result.server_revision, enabled.server.revision);
    Ok(())
}

#[test]
fn lifecycle_test_diagnose_and_tools_chain_with_exact_revision_advancement() -> Result<()> {
    let (_dir, db, store) = fixture();

    let tested =
        store.test_connection(&db, target_input("test-connection", "local-fixture", 1))?;
    assert_eq!(tested.server.revision, 2);

    let diagnosed = store.run_diagnostics(
        &db,
        target_input("run-diagnostics", "local-fixture", tested.server.revision),
    )?;
    assert_eq!(diagnosed.server.revision, 3);
    assert_eq!(diagnosed.server.last_test, tested.server.last_test);

    let enabled = store.enable(
        &db,
        target_input("enable", "local-fixture", diagnosed.server.revision),
    )?;
    assert_eq!(enabled.server.revision, 4);
    assert_eq!(enabled.server.lifecycle_status, "running");
    assert_eq!(enabled.server.last_test, None);
    assert_eq!(enabled.server.last_diagnostics, None);

    let restarted = store.restart(
        &db,
        target_input("restart", "local-fixture", enabled.server.revision),
    )?;
    assert_eq!(restarted.server.revision, 5);

    let tools = store.list_tools(
        &db,
        target_input("list-tools", "local-fixture", restarted.server.revision),
    )?;
    assert_eq!(
        tools.server_revision, 5,
        "tools does not advance the revision"
    );

    let disabled = store.disable(
        &db,
        target_input("disable", "local-fixture", restarted.server.revision),
    )?;
    assert_eq!(disabled.server.revision, 6);
    assert_eq!(disabled.server.lifecycle_status, "disabled");
    Ok(())
}

#[test]
fn fixtures_round_trip_on_the_wire_in_camel_case() -> Result<()> {
    let tool = repository_inspect_tool();
    let wire = serde_json::to_value(&tool).expect("serialize tool");
    assert_eq!(wire["id"], "repository-inspect");
    assert_eq!(wire["sortOrder"], 10);
    assert_eq!(wire["inputSchema"]["type"], "object");
    assert_eq!(wire["inputSchema"]["additionalProperties"], false);
    assert_eq!(wire["inputSchema"]["required"], json!(["path"]));
    assert_eq!(wire["inputSchema"]["properties"]["path"]["type"], "string");
    assert_eq!(
        wire["inputSchema"]["properties"]["detailLevel"]["enumValues"],
        json!(["summary", "detailed"])
    );
    assert_eq!(wire["hints"]["readOnly"], true);

    let legacy = legacy_status_tool();
    let legacy_wire = serde_json::to_value(&legacy).expect("serialize legacy tool");
    assert_eq!(legacy_wire["inputSchema"]["properties"], json!({}));
    assert_eq!(legacy_wire["inputSchema"]["required"], json!([]));
    Ok(())
}
