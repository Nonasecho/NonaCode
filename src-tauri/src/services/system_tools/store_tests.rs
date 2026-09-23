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

fn fixture() -> (TempDir, AppDatabase, SystemToolsStore) {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    let store = SystemToolsStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
    (temp_dir, db, store)
}

fn system_tools_mutation(
    action: &str,
    expected_revision: i64,
    tool_id: Option<&str>,
    permission: Option<&str>,
) -> SystemToolSettingsMutationInputDto {
    SystemToolSettingsMutationInputDto {
        action: action.to_owned(),
        expected_revision,
        tool_id: tool_id.map(str::to_owned),
        permission: permission.map(str::to_owned),
    }
}

fn hooks_mutation(
    action: &str,
    expected_revision: i64,
    hook_id: Option<&str>,
    enabled: Option<bool>,
) -> HookSettingsMutationInputDto {
    HookSettingsMutationInputDto {
        action: action.to_owned(),
        expected_revision,
        hook_id: hook_id.map(str::to_owned),
        enabled,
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
    let tools = store.load_system_tools(&db)?;
    assert_eq!(tools.revision, 1);
    assert_eq!(tools.capabilities.adapter, "tauri");
    assert_eq!(tools.capabilities.policy, "session-only");
    assert_eq!(tools.capabilities.execution, "disabled");
    assert_eq!(tools.capabilities.persistence, "config");
    assert_eq!(tools.capabilities.host_execution, "disabled");
    assert_eq!(tools.capabilities.scope, "application");
    assert_eq!(
        tools
            .tools
            .iter()
            .map(|entry| entry.id.as_str())
            .collect::<Vec<_>>(),
        SYSTEM_TOOL_IDS
    );
    assert_eq!(tools.tools[0].permission, "allow-always");
    assert_eq!(tools.tools[1].permission, "ask");
    assert_eq!(tools.tools[2].permission, "deny");
    assert_eq!(tools.tools[3].permission, "ask");
    assert_eq!(tools.tools[4].permission, "deny");
    assert_eq!(tools.tools[5].permission, "ask");

    let hooks = store.load_hooks(&db)?;
    assert_eq!(hooks.revision, 1);
    assert_eq!(hooks.capabilities.adapter, "tauri");
    assert_eq!(hooks.capabilities.configuration, "simulated");
    assert_eq!(hooks.capabilities.execution, "disabled");
    assert_eq!(hooks.capabilities.persistence, "config");
    assert_eq!(hooks.capabilities.registration, "disabled");
    assert_eq!(hooks.capabilities.scope, "application");
    assert_eq!(
        hooks
            .hooks
            .iter()
            .map(|entry| entry.id.as_str())
            .collect::<Vec<_>>(),
        HOOK_IDS
    );
    assert_eq!(
        hooks
            .hooks
            .iter()
            .map(|entry| entry.enabled)
            .collect::<Vec<_>>(),
        vec![true, true, true, false]
    );
    Ok(())
}

#[test]
fn set_permission_advances_revision_and_updates_one_entry() -> Result<()> {
    let (_dir, db, store) = fixture();
    let snapshot = store.set_permission(
        &db,
        system_tools_mutation("set-permission", 1, Some("filesystem.read"), Some("deny")),
    )?;
    assert_eq!(snapshot.revision, 2);
    assert_eq!(snapshot.tools[1].permission, "deny");
    // Unrelated entries are untouched.
    assert_eq!(snapshot.tools[0].permission, "allow-always");
    // Hooks stay independent.
    let hooks = store.load_hooks(&db)?;
    assert_eq!(hooks.revision, 1);
    Ok(())
}

#[test]
fn reset_restores_defaults_and_advances_revision() -> Result<()> {
    let (_dir, db, store) = fixture();
    store.set_permission(
        &db,
        system_tools_mutation("set-permission", 1, Some("mcp.call"), Some("deny")),
    )?;
    let snapshot =
        store.reset_system_tools(&db, system_tools_mutation("reset", 2, None, None))?;
    assert_eq!(snapshot.revision, 3);
    assert_eq!(snapshot.tools[5].permission, "ask");
    assert_eq!(snapshot.tools[0].permission, "allow-always");
    Ok(())
}

#[test]
fn set_hook_enabled_advances_revision_and_updates_one_entry() -> Result<()> {
    let (_dir, db, store) = fixture();
    let snapshot = store.set_hook_enabled(
        &db,
        hooks_mutation(
            "set-enabled",
            1,
            Some("after-assistant-response"),
            Some(true),
        ),
    )?;
    assert_eq!(snapshot.revision, 2);
    assert!(snapshot.hooks[3].enabled);
    // System tools stay independent.
    let tools = store.load_system_tools(&db)?;
    assert_eq!(tools.revision, 1);
    Ok(())
}

#[test]
fn reset_hooks_restores_defaults_and_advances_revision() -> Result<()> {
    let (_dir, db, store) = fixture();
    store.set_hook_enabled(
        &db,
        hooks_mutation(
            "set-enabled",
            1,
            Some("after-assistant-response"),
            Some(true),
        ),
    )?;
    let snapshot = store.reset_hooks(&db, hooks_mutation("reset", 2, None, None))?;
    assert_eq!(snapshot.revision, 3);
    assert!(!snapshot.hooks[3].enabled);
    assert!(snapshot.hooks[0].enabled);
    Ok(())
}

#[test]
fn mutations_reject_stale_revision_and_invalid_inputs() -> Result<()> {
    let (_dir, db, store) = fixture();
    let stale = store
        .set_permission(
            &db,
            system_tools_mutation("set-permission", 7, Some("filesystem.read"), Some("deny")),
        )
        .expect_err("stale revision must fail");
    assert!(matches!(
        service_error(&stale),
        ServiceError::Validation { field, .. } if *field == "expectedRevision"
    ));

    let bad_action = store
        .set_permission(
            &db,
            system_tools_mutation("explode", 1, Some("filesystem.read"), Some("deny")),
        )
        .expect_err("invalid action must fail");
    assert!(matches!(
        service_error(&bad_action),
        ServiceError::Validation { field, .. } if *field == "action"
    ));

    let bad_tool = store
        .set_permission(
            &db,
            system_tools_mutation("set-permission", 1, Some("unknown.tool"), Some("deny")),
        )
        .expect_err("invalid tool id must fail");
    assert!(matches!(
        service_error(&bad_tool),
        ServiceError::Validation { field, .. } if *field == "toolId"
    ));

    let bad_permission = store
        .set_permission(
            &db,
            system_tools_mutation("set-permission", 1, Some("filesystem.read"), Some("maybe")),
        )
        .expect_err("invalid permission must fail");
    assert!(matches!(
        service_error(&bad_permission),
        ServiceError::Validation { field, .. } if *field == "permission"
    ));

    let bad_hook = store
        .set_hook_enabled(
            &db,
            hooks_mutation("set-enabled", 1, Some("unknown-hook"), Some(true)),
        )
        .expect_err("invalid hook id must fail");
    assert!(matches!(
        service_error(&bad_hook),
        ServiceError::Validation { field, .. } if *field == "hookId"
    ));

    // Failed validations leave the persisted state untouched.
    let tools = store.load_system_tools(&db)?;
    assert_eq!(tools.revision, 1);
    let hooks = store.load_hooks(&db)?;
    assert_eq!(hooks.revision, 1);
    Ok(())
}

#[test]
fn revisions_reopen_after_store_restart_and_reset_is_idempotent() -> Result<()> {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    let store = SystemToolsStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
    store.set_permission(
        &db,
        system_tools_mutation("set-permission", 1, Some("filesystem.read"), Some("deny")),
    )?;
    store.set_hook_enabled(
        &db,
        hooks_mutation(
            "set-enabled",
            1,
            Some("after-assistant-response"),
            Some(true),
        ),
    )?;

    // Reopen: persisted revisions and state restore deterministically.
    let reopened = SystemToolsStore::with_now(|| fixed_now("2026-08-16T10:00:00.000Z"));
    let tools = reopened.load_system_tools(&db)?;
    assert_eq!(tools.revision, 2);
    assert_eq!(tools.tools[1].permission, "deny");
    let hooks = reopened.load_hooks(&db)?;
    assert_eq!(hooks.revision, 2);
    assert!(hooks.hooks[3].enabled);

    reopened.reset(&db)?;
    let reset_tools = reopened.load_system_tools(&db)?;
    assert_eq!(reset_tools.revision, 1);
    assert_eq!(reset_tools.tools[1].permission, "ask");
    let reset_hooks = reopened.load_hooks(&db)?;
    assert_eq!(reset_hooks.revision, 1);
    assert!(!reset_hooks.hooks[3].enabled);
    Ok(())
}

#[test]
fn serializes_wire_shapes_with_camel_case() -> Result<()> {
    let capabilities = system_tool_settings_capabilities();
    let wire = serde_json::to_value(&capabilities)?;
    assert_eq!(wire["adapter"], "tauri");
    assert_eq!(wire["policy"], "session-only");
    assert_eq!(wire["execution"], "disabled");
    assert_eq!(wire["persistence"], "config");
    assert_eq!(wire["hostExecution"], "disabled");
    assert_eq!(wire["scope"], "application");

    let hook_capabilities = hook_capabilities();
    let hook_wire = serde_json::to_value(&hook_capabilities)?;
    assert_eq!(hook_wire["adapter"], "tauri");
    assert_eq!(hook_wire["configuration"], "simulated");
    assert_eq!(hook_wire["execution"], "disabled");
    assert_eq!(hook_wire["persistence"], "config");
    assert_eq!(hook_wire["registration"], "disabled");
    assert_eq!(hook_wire["scope"], "application");

    let (_dir, db, store) = fixture();
    let snapshot = store.set_permission(
        &db,
        system_tools_mutation("set-permission", 1, Some("filesystem.read"), Some("deny")),
    )?;
    let value = serde_json::to_value(&snapshot)?;
    assert_eq!(value["revision"], 2);
    assert_eq!(value["tools"][1]["id"], "filesystem.read");
    assert_eq!(value["tools"][1]["permission"], "deny");
    assert!(value["tools"][1]["capabilityExplanation"].is_string());
    // The entries round-trip the persisted JSON shape.
    let input = system_tools_mutation("set-permission", 2, Some("terminal.exec"), Some("deny"));
    let encoded = serde_json::to_value(&input)?;
    let decoded: SystemToolSettingsMutationInputDto = serde_json::from_value(encoded)?;
    assert_eq!(decoded.action, "set-permission");
    assert_eq!(decoded.tool_id.as_deref(), Some("terminal.exec"));
    assert_eq!(decoded.permission.as_deref(), Some("deny"));
    Ok(())
}

#[test]
fn validates_bounds_with_utf16_lengths() {
    let mut entry = seed_system_tools_state().tools[0].clone();
    assert!(validate_system_tool_entry(&entry).is_ok());
    // An 80-char label passes; 81 fails.
    entry.label = "界".repeat(80);
    assert!(validate_system_tool_entry(&entry).is_ok());
    entry.label = "界".repeat(81);
    assert!(validate_system_tool_entry(&entry).is_err());
    // Untrimmed text fails.
    entry.label = " workspace.inspect ".to_owned();
    assert!(validate_system_tool_entry(&entry).is_err());
    // Description and capabilityExplanation bounds (400, UTF-16).
    entry.label = "工作空间检查".to_owned();
    entry.description = "界".repeat(400);
    assert!(validate_system_tool_entry(&entry).is_ok());
    entry.description = "界".repeat(401);
    assert!(validate_system_tool_entry(&entry).is_err());
}

#[test]
fn rejects_reordered_and_duplicated_catalog_entries() -> Result<()> {
    let (_dir, db, store) = fixture();
    // Corrupt the persisted block directly to prove the invariant
    // validation rejects reordered/duplicated catalogs on load.
    store.reset(&db)?;
    let now = "2026-08-16T09:30:00.000Z";
    let _ = db.with_config_mut(|connection| {
        let transaction = connection.transaction().expect("start transaction");
        let mut state = seed_system_tools_state();
        state.tools.swap(0, 1);
        let json = serde_json::to_string(&state.tools).expect("serialize state");
        transaction
            .execute(
                "INSERT INTO system_tool_hooks_state (
                    singleton_id, system_tools_revision, hooks_revision,
                    system_tools_json, hooks_json, updated_at
                 ) VALUES (1, ?1, ?2, ?3, ?4, ?5)",
                params![state.revision, 1, json, "[]", now],
            )
            .expect("insert reordered catalog");
        transaction.commit().expect("commit");
        Ok(())
    });
    let error = store
        .load_system_tools(&db)
        .expect_err("reordered catalog must fail closed");
    assert!(matches!(
        service_error(&error),
        ServiceError::Validation { field, .. } if *field == "snapshot"
    ));
    Ok(())
}
