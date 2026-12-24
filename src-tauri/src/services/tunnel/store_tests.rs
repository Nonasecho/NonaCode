//! Unit tests for the store in this directory, split out of `store.rs` (#11).
//!
//! Declared from `store.rs` via `#[path]`, so `super` is still the store module and the
//! `use super::*` in here resolves exactly as it did inline.

use chrono::NaiveDateTime;
use tempfile::TempDir;

use super::*;
use crate::db::AppDatabase;

fn fixture_workspace() -> &'static str {
    FIXTURE_WORKSPACE_PATH
}

fn fixed_now(iso: &str) -> DateTime<Utc> {
    NaiveDateTime::parse_from_str(iso, "%Y-%m-%dT%H:%M:%S%.fZ")
        .expect("valid fixed now")
        .and_utc()
}

fn fixture() -> (TempDir, AppDatabase, TunnelStore) {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    let store = TunnelStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
    (temp_dir, db, store)
}

fn load_input(workspace_path: &str) -> TunnelLoadInputDto {
    TunnelLoadInputDto {
        workspace_path: workspace_path.to_owned(),
    }
}

fn mutation(
    action: &str,
    workspace_path: &str,
    expected_revision: i64,
) -> TunnelMutationInputDto {
    TunnelMutationInputDto {
        action: action.to_owned(),
        workspace_path: workspace_path.to_owned(),
        expected_revision,
        local_port: None,
        tunnel_id: None,
    }
}

fn create_input(
    workspace_path: &str,
    expected_revision: i64,
    local_port: i64,
) -> TunnelMutationInputDto {
    TunnelMutationInputDto {
        action: "create-tunnel".to_owned(),
        workspace_path: workspace_path.to_owned(),
        expected_revision,
        local_port: Some(local_port),
        tunnel_id: None,
    }
}

fn stop_input(
    workspace_path: &str,
    expected_revision: i64,
    tunnel_id: &str,
) -> TunnelMutationInputDto {
    TunnelMutationInputDto {
        action: "stop-tunnel".to_owned(),
        workspace_path: workspace_path.to_owned(),
        expected_revision,
        local_port: None,
        tunnel_id: Some(tunnel_id.to_owned()),
    }
}

fn service_error(error: &anyhow::Error) -> &ServiceError {
    error
        .downcast_ref::<ServiceError>()
        .expect("typed service error")
}

#[test]
fn loads_the_seeded_fixture_with_persisted_capabilities() -> Result<()> {
    let (_dir, db, store) = fixture();
    let snapshot = store.load(&db, load_input(fixture_workspace()))?;
    assert_eq!(snapshot.workspace_path, fixture_workspace());
    assert_eq!(snapshot.revision, 1);
    assert_eq!(snapshot.capabilities.adapter, "tauri");
    assert_eq!(snapshot.capabilities.exposure, "simulated");
    assert_eq!(snapshot.capabilities.persistence, "config");
    assert_eq!(snapshot.capabilities.host_execution, "disabled");
    assert_eq!(snapshot.capabilities.network_exposure, "disabled");
    assert_eq!(snapshot.capabilities.scope, "workspace");
    let tunnel = snapshot.tunnel.expect("fixture tunnel exists");
    assert_eq!(tunnel.id, "tunnel-fixture-active");
    assert_eq!(tunnel.local_port, 4_173);
    assert_eq!(
        tunnel.public_url.as_deref(),
        Some("https://local-tunnel.preview.invalid/tunnel-fixture-active")
    );
    assert_eq!(tunnel.status, "active");
    assert_eq!(tunnel.created_at, "2026-07-17T23:52:00.000Z");
    assert_eq!(tunnel.updated_at, "2026-07-17T23:52:00.000Z");
    assert_eq!(tunnel.stopped_at, None);
    assert_eq!(tunnel.failure_message, None);
    Ok(())
}

#[test]
fn fresh_workspace_starts_empty_and_is_isolated() -> Result<()> {
    let (_dir, db, store) = fixture();
    let other_workspace = if cfg!(windows) {
        "E:/other-workspace"
    } else {
        "/other-workspace"
    };
    let snapshot = store.load(&db, load_input(other_workspace))?;
    assert_eq!(snapshot.revision, 1);
    assert_eq!(snapshot.tunnel, None);
    // The fixture workspace is untouched.
    let fixture_snapshot = store.load(&db, load_input(fixture_workspace()))?;
    assert_eq!(
        fixture_snapshot.tunnel.as_ref().map(|t| t.id.as_str()),
        Some("tunnel-fixture-active")
    );
    Ok(())
}

#[test]
fn create_advances_revision_with_generated_id_and_public_url() -> Result<()> {
    let (_dir, db, store) = fixture();
    let workspace = if cfg!(windows) {
        "E:/tunnel-workspace"
    } else {
        "/tunnel-workspace"
    };
    let snapshot = store.create(&db, create_input(workspace, 1, 8_080))?;
    assert_eq!(snapshot.revision, 2);
    let tunnel = snapshot.tunnel.expect("created tunnel exists");
    assert!(tunnel.id.starts_with("local-tunnel-"));
    assert_eq!(tunnel.local_port, 8_080);
    assert_eq!(
        tunnel.public_url.as_deref(),
        Some(format!("https://local-tunnel.preview.invalid/{}", tunnel.id).as_str())
    );
    assert_eq!(tunnel.status, "active");
    assert_eq!(tunnel.created_at, "2026-08-16T09:30:00.000Z");
    assert_eq!(tunnel.updated_at, "2026-08-16T09:30:00.000Z");
    assert_eq!(tunnel.stopped_at, None);
    assert_eq!(tunnel.failure_message, None);

    // A second create after a stop is a replacement (new id, revision 3).
    let stopped = store.stop(&db, stop_input(workspace, 2, &tunnel.id))?;
    assert_eq!(stopped.revision, 3);
    let replacement = store.create(&db, create_input(workspace, 3, 9_000))?;
    assert_eq!(replacement.revision, 4);
    let replacement_tunnel = replacement.tunnel.expect("replacement tunnel exists");
    assert_ne!(replacement_tunnel.id, tunnel.id);
    assert_eq!(replacement_tunnel.local_port, 9_000);
    assert_eq!(replacement_tunnel.status, "active");
    Ok(())
}

#[test]
fn create_rejects_an_existing_active_tunnel_without_bumping_revision() -> Result<()> {
    let (_dir, db, store) = fixture();
    let error = store
        .create(&db, create_input(fixture_workspace(), 1, 8_080))
        .expect_err("active fixture tunnel must block create");
    assert!(matches!(
        service_error(&error),
        ServiceError::Validation { field, .. } if *field == "workspacePath"
    ));
    assert!(error
        .to_string()
        .contains("An active Tunnel already exists"));
    // The fixture state is untouched.
    let snapshot = store.load(&db, load_input(fixture_workspace()))?;
    assert_eq!(snapshot.revision, 1);
    assert_eq!(
        snapshot.tunnel.as_ref().map(|t| t.id.as_str()),
        Some("tunnel-fixture-active")
    );
    Ok(())
}

#[test]
fn stop_marks_only_the_matching_active_tunnel_stopped() -> Result<()> {
    let (_dir, db, store) = fixture();
    let snapshot = store.stop(
        &db,
        stop_input(fixture_workspace(), 1, "tunnel-fixture-active"),
    )?;
    assert_eq!(snapshot.revision, 2);
    let tunnel = snapshot.tunnel.expect("stopped tunnel exists");
    assert_eq!(tunnel.status, "stopped");
    assert_eq!(tunnel.updated_at, "2026-08-16T09:30:00.000Z");
    assert_eq!(
        tunnel.stopped_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );
    assert_eq!(
        tunnel.public_url.as_deref(),
        Some("https://local-tunnel.preview.invalid/tunnel-fixture-active")
    );
    assert_eq!(tunnel.failure_message, None);
    Ok(())
}

#[test]
fn stop_rejects_missing_and_not_active_tunnels() -> Result<()> {
    let (_dir, db, store) = fixture();
    let missing = store
        .stop(&db, stop_input(fixture_workspace(), 1, "missing-tunnel"))
        .expect_err("missing tunnel must fail");
    assert!(matches!(
        service_error(&missing),
        ServiceError::NotFound { resource, .. } if *resource == "tunnel"
    ));

    // Stop the active tunnel first, then stopping again is not active.
    store.stop(
        &db,
        stop_input(fixture_workspace(), 1, "tunnel-fixture-active"),
    )?;
    let not_active = store
        .stop(
            &db,
            stop_input(fixture_workspace(), 2, "tunnel-fixture-active"),
        )
        .expect_err("stopped tunnel must reject a second stop");
    assert!(matches!(
        service_error(&not_active),
        ServiceError::Validation { field, .. } if *field == "tunnelId"
    ));
    assert!(not_active.to_string().contains("Tunnel is not active"));
    Ok(())
}

#[test]
fn mutations_reject_stale_revision_and_invalid_inputs() -> Result<()> {
    let (_dir, db, store) = fixture();
    let stale = store
        .create(&db, create_input(fixture_workspace(), 7, 8_080))
        .expect_err("stale revision must fail");
    assert!(matches!(
        service_error(&stale),
        ServiceError::Validation { field, .. } if *field == "expectedRevision"
    ));

    let bad_action = store
        .create(&db, mutation("explode", fixture_workspace(), 1))
        .expect_err("invalid action must fail");
    assert!(matches!(
        service_error(&bad_action),
        ServiceError::Validation { field, .. } if *field == "action"
    ));

    let bad_port = store
        .create(&db, create_input(fixture_workspace(), 1, 0))
        .expect_err("out-of-bounds port must fail");
    assert!(matches!(
        service_error(&bad_port),
        ServiceError::Validation { field, .. } if *field == "localPort"
    ));

    let bad_id = store
        .stop(&db, stop_input(fixture_workspace(), 1, "bad id"))
        .expect_err("invalid tunnel id must fail");
    assert!(matches!(
        service_error(&bad_id),
        ServiceError::Validation { field, .. } if *field == "tunnelId"
    ));

    // Failed validations leave the persisted state untouched.
    let snapshot = store.load(&db, load_input(fixture_workspace()))?;
    assert_eq!(snapshot.revision, 1);
    Ok(())
}

#[test]
fn workspace_path_policy_rejects_relative_paths() -> Result<()> {
    let (_dir, db, store) = fixture();
    let error = store
        .load(&db, load_input("relative/workspace"))
        .expect_err("relative workspace path must fail");
    assert!(matches!(
        service_error(&error),
        ServiceError::Validation { field, .. } if *field == "path"
    ));
    Ok(())
}

#[test]
fn revisions_reopen_after_store_restart_and_reset_is_idempotent() -> Result<()> {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    let store = TunnelStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
    store.stop(
        &db,
        stop_input(fixture_workspace(), 1, "tunnel-fixture-active"),
    )?;
    let created = store.create(&db, create_input(fixture_workspace(), 2, 9_000))?;
    assert_eq!(created.revision, 3);

    // Reopen: persisted revision and state restore deterministically and
    // remain usable (no lifecycle replay, no listener to clean up).
    let reopened = TunnelStore::with_now(|| fixed_now("2026-08-16T10:00:00.000Z"));
    let snapshot = reopened.load(&db, load_input(fixture_workspace()))?;
    assert_eq!(snapshot.revision, 3);
    let tunnel = snapshot.tunnel.expect("tunnel restored");
    assert_eq!(
        tunnel.id,
        created.tunnel.as_ref().expect("created tunnel").id
    );
    assert_eq!(tunnel.status, "active");
    reopened.stop(&db, stop_input(fixture_workspace(), 3, &tunnel.id))?;

    reopened.reset(&db)?;
    let reset = reopened.load(&db, load_input(fixture_workspace()))?;
    assert_eq!(reset.revision, 1);
    assert_eq!(
        reset.tunnel.as_ref().map(|t| t.id.as_str()),
        Some("tunnel-fixture-active")
    );
    Ok(())
}

#[test]
fn serializes_wire_shapes_with_camel_case() -> Result<()> {
    let capabilities = tunnel_capabilities();
    let wire = serde_json::to_value(&capabilities)?;
    assert_eq!(wire["adapter"], "tauri");
    assert_eq!(wire["exposure"], "simulated");
    assert_eq!(wire["persistence"], "config");
    assert_eq!(wire["hostExecution"], "disabled");
    assert_eq!(wire["networkExposure"], "disabled");
    assert_eq!(wire["scope"], "workspace");

    let (_dir, db, store) = fixture();
    let workspace = if cfg!(windows) {
        "E:/serialize-workspace"
    } else {
        "/serialize-workspace"
    };
    let snapshot = store.create(&db, create_input(workspace, 1, 8_080))?;
    let value = serde_json::to_value(&snapshot)?;
    assert_eq!(value["workspacePath"], workspace);
    assert_eq!(value["revision"], 2);
    assert!(value["tunnel"]["localPort"].is_number());
    assert!(value["tunnel"]["publicUrl"].is_string());
    assert!(value["tunnel"]["stoppedAt"].is_null());
    assert!(value["tunnel"]["failureMessage"].is_null());
    // The tunnel JSON round-trips the persisted shape.
    let input = TunnelMutationInputDto {
        action: "create-tunnel".to_owned(),
        workspace_path: "E:/round-trip".to_owned(),
        expected_revision: 1,
        local_port: Some(8_081),
        tunnel_id: None,
    };
    let encoded = serde_json::to_value(&input)?;
    let decoded: TunnelMutationInputDto = serde_json::from_value(encoded)?;
    assert_eq!(decoded.workspace_path, "E:/round-trip");
    assert_eq!(decoded.local_port, Some(8_081));
    Ok(())
}

#[test]
fn validates_the_generated_public_url_shape() {
    assert!(valid_public_url(
        "https://local-tunnel.preview.invalid/local-tunnel-1"
    ));
    assert!(valid_public_url(
        "https://local-tunnel.preview.invalid/tunnel-fixture-active"
    ));
    assert!(!valid_public_url(
        "http://local-tunnel.preview.invalid/local-tunnel-1"
    ));
    assert!(!valid_public_url(
        "https://local-tunnel.preview.invalid/tunnel#hash"
    ));
    assert!(!valid_public_url(
        "https://user:pass@local-tunnel.preview.invalid/tunnel"
    ));
    assert!(!valid_public_url(
        "https://LOCAL-TUNNEL.preview.invalid/tunnel"
    ));
}
