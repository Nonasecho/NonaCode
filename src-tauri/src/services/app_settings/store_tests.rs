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

fn fixture() -> (TempDir, AppDatabase, AppSettingsStore) {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    let store = AppSettingsStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
    (temp_dir, db, store)
}

fn mutation(action: &str, expected_revision: i64) -> AppSettingsMutationInputDto {
    AppSettingsMutationInputDto {
        action: action.to_owned(),
        expected_revision,
        theme: None,
        language: None,
        enabled: None,
        mode: None,
        url: None,
        password: None,
    }
}

fn theme_mutation(expected_revision: i64, theme: &str) -> AppSettingsMutationInputDto {
    AppSettingsMutationInputDto {
        action: SET_THEME.to_owned(),
        expected_revision,
        theme: Some(theme.to_owned()),
        language: None,
        enabled: None,
        mode: None,
        url: None,
        password: None,
    }
}

fn language_mutation(expected_revision: i64, language: &str) -> AppSettingsMutationInputDto {
    AppSettingsMutationInputDto {
        action: SET_LANGUAGE.to_owned(),
        expected_revision,
        theme: None,
        language: Some(language.to_owned()),
        enabled: None,
        mode: None,
        url: None,
        password: None,
    }
}

fn general_mutation(
    action: &str,
    expected_revision: i64,
    enabled: bool,
) -> AppSettingsMutationInputDto {
    AppSettingsMutationInputDto {
        action: action.to_owned(),
        expected_revision,
        theme: None,
        language: None,
        enabled: Some(enabled),
        mode: None,
        url: None,
        password: None,
    }
}

fn network_mutation(
    expected_revision: i64,
    mode: &str,
    url: Option<&str>,
    password: Option<&str>,
) -> AppSettingsMutationInputDto {
    AppSettingsMutationInputDto {
        action: SET_NETWORK.to_owned(),
        expected_revision,
        theme: None,
        language: None,
        enabled: None,
        mode: Some(mode.to_owned()),
        url: url.map(str::to_owned),
        password: password.map(str::to_owned),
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
    let settings = store.load_settings(&db)?;
    assert_eq!(settings.revision, 1);
    assert_eq!(settings.capabilities.adapter, "tauri");
    assert_eq!(settings.capabilities.persistence, "config");
    assert_eq!(settings.capabilities.theme, "persisted");
    assert_eq!(settings.capabilities.language, "persisted");
    assert_eq!(settings.capabilities.general, "persisted");
    assert_eq!(settings.capabilities.about, "real");
    assert_eq!(settings.theme, "system");
    assert_eq!(settings.effective_theme, "light");
    assert_eq!(settings.language, "system");
    assert!(settings.general.restore_last_session);
    assert!(settings.general.desktop_notifications);
    assert!(!settings.general.confirm_before_quit);
    assert_eq!(settings.about.product_name, "NonaCode");
    assert_eq!(settings.about.version, "0.1.0");
    assert_eq!(settings.about.channel, "stable");
    Ok(())
}

#[test]
fn system_language_is_a_valid_value_and_round_trips() -> Result<()> {
    let (_dir, db, store) = fixture();
    // The seeded default is the system sentinel; switching to a concrete
    // locale and back must both succeed (the frontend resolves 'system').
    assert_eq!(store.load_settings(&db)?.language, "system");
    let snapshot = store.mutate_settings(&db, language_mutation(1, "zh-CN"))?;
    assert_eq!(snapshot.language, "zh-CN");
    let snapshot = store.mutate_settings(&db, language_mutation(2, "system"))?;
    assert_eq!(snapshot.language, "system");
    Ok(())
}

#[test]
fn applies_all_five_mutations_one_revision_at_a_time() -> Result<()> {
    let (_dir, db, store) = fixture();
    let snapshot = store.mutate_settings(&db, theme_mutation(1, "dark"))?;
    assert_eq!(snapshot.revision, 2);
    assert_eq!(snapshot.theme, "dark");
    assert_eq!(snapshot.effective_theme, "dark");

    let snapshot = store.mutate_settings(&db, language_mutation(2, "en-US"))?;
    assert_eq!(snapshot.revision, 3);
    assert_eq!(snapshot.language, "en-US");

    let snapshot =
        store.mutate_settings(&db, general_mutation(SET_RESTORE_LAST_SESSION, 3, false))?;
    assert_eq!(snapshot.revision, 4);
    assert!(!snapshot.general.restore_last_session);

    let snapshot =
        store.mutate_settings(&db, general_mutation(SET_DESKTOP_NOTIFICATIONS, 4, false))?;
    assert_eq!(snapshot.revision, 5);
    assert!(!snapshot.general.desktop_notifications);

    let snapshot =
        store.mutate_settings(&db, general_mutation(SET_CONFIRM_BEFORE_QUIT, 5, true))?;
    assert_eq!(snapshot.revision, 6);
    assert!(snapshot.general.confirm_before_quit);
    Ok(())
}

#[test]
fn system_theme_resolves_to_light_and_same_value_mutations_still_bump() -> Result<()> {
    let (_dir, db, store) = fixture();
    // system -> light (matches resolveAppTheme's default system theme).
    let snapshot = store.mutate_settings(&db, theme_mutation(1, "system"))?;
    assert_eq!(snapshot.revision, 2);
    assert_eq!(snapshot.theme, "system");
    assert_eq!(snapshot.effective_theme, "light");
    // A same-value mutation is applied and still bumps the revision,
    // exactly like the Mock store (no semantic no-op).
    let snapshot = store.mutate_settings(&db, theme_mutation(2, "system"))?;
    assert_eq!(snapshot.revision, 3);
    assert_eq!(snapshot.theme, "system");
    assert_eq!(snapshot.effective_theme, "light");
    Ok(())
}

#[test]
fn set_network_splits_embedded_password_and_persists_sanitized() -> Result<()> {
    let (_dir, db, store) = fixture();
    // The URL carries user:pass@; the persisted URL keeps the username,
    // strips the password, and the secret lands in the keystore table.
    let snapshot = store.mutate_settings(
        &db,
        network_mutation(
            1,
            "custom",
            Some("http://corp-user:hunter2@192.168.3.19:8080"),
            None,
        ),
    )?;
    assert_eq!(snapshot.revision, 2);
    assert_eq!(snapshot.network.proxy_mode, "custom");
    assert_eq!(
        snapshot.network.proxy_url,
        "http://corp-user@192.168.3.19:8080"
    );
    assert_eq!(snapshot.network.proxy_credential.status, "configured");
    assert_eq!(
        snapshot.network.proxy_credential.updated_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );

    // The persisted JSON block must not contain the password.
    let settings_json = db.with_config(|connection| {
        connection
            .query_row(
                "SELECT settings_json FROM app_settings_state WHERE singleton_id = 1",
                [],
                |row| row.get::<_, String>(0),
            )
            .map_err(|e| anyhow::anyhow!("{e}"))
    })?;
    assert!(!settings_json.contains("hunter2"));

    // The keystore row decrypts back to the embedded password.
    let decrypted = db.with_config(|connection| {
        let (ciphertext, nonce): (Vec<u8>, Vec<u8>) = connection
            .query_row(
                "SELECT ciphertext, nonce FROM proxy_credential WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|e| anyhow::anyhow!("{e}"))?;
        crate::services::keystore::Keystore::decrypt(&ciphertext, &nonce)
            .map_err(|e| anyhow::anyhow!("{e}"))
    })?;
    assert_eq!(decrypted, "hunter2");
    Ok(())
}

#[test]
fn set_network_password_is_tri_state() -> Result<()> {
    let (_dir, db, store) = fixture();
    // Explicit set.
    let snapshot = store.mutate_settings(
        &db,
        network_mutation(
            1,
            "custom",
            Some("http://192.168.3.19:8080"),
            Some("first-password"),
        ),
    )?;
    assert_eq!(snapshot.network.proxy_credential.status, "configured");

    // Keep (None): the credential survives a URL-only update.
    let snapshot = store.mutate_settings(
        &db,
        network_mutation(2, "custom", Some("http://192.168.3.19:8081"), None),
    )?;
    assert_eq!(snapshot.network.proxy_url, "http://192.168.3.19:8081");
    assert_eq!(snapshot.network.proxy_credential.status, "configured");

    // An explicit password wins over one embedded in the URL.
    let snapshot = store.mutate_settings(
        &db,
        network_mutation(
            3,
            "custom",
            Some("http://u:embedded@192.168.3.19:8081"),
            Some("explicit"),
        ),
    )?;
    assert_eq!(snapshot.network.proxy_url, "http://u@192.168.3.19:8081");
    let row_present = db.with_config(|connection| {
        connection
            .query_row(
                "SELECT COUNT(*) FROM proxy_credential WHERE singleton_id = 1",
                [],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|e| anyhow::anyhow!("{e}"))
    })?;
    assert_eq!(row_present, 1);

    // Clear (empty string): the row is deleted and the state flags it.
    let snapshot = store.mutate_settings(
        &db,
        network_mutation(4, "custom", Some("http://192.168.3.19:8081"), Some("")),
    )?;
    assert_eq!(snapshot.network.proxy_credential.status, "missing");
    assert_eq!(snapshot.network.proxy_credential.updated_at, None);
    let row_present = db.with_config(|connection| {
        connection
            .query_row(
                "SELECT COUNT(*) FROM proxy_credential WHERE singleton_id = 1",
                [],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|e| anyhow::anyhow!("{e}"))
    })?;
    assert_eq!(row_present, 0);

    // Non-custom modes wipe the URL and keep the credential untouched.
    let snapshot = store.mutate_settings(&db, network_mutation(5, "direct", None, None))?;
    assert_eq!(snapshot.network.proxy_mode, "direct");
    assert_eq!(snapshot.network.proxy_url, "");
    Ok(())
}

#[test]
fn set_network_validates_mode_url_and_password() -> Result<()> {
    let (_dir, db, store) = fixture();
    for (input, field) in [
        (network_mutation(1, "proxy", None, None), "mode"),
        (network_mutation(1, "custom", None, None), "url"),
        (network_mutation(1, "custom", Some("   "), None), "url"),
        (
            network_mutation(1, "custom", Some("ftp://proxy.example.test"), None),
            "url",
        ),
        (network_mutation(1, "custom", Some("http://"), None), "url"),
        (
            network_mutation(1, "system", Some("http://proxy.example.test"), None),
            "url",
        ),
        (
            network_mutation(
                1,
                "custom",
                Some("http://proxy.example.test"),
                Some("x".repeat(257).as_str()),
            ),
            "password",
        ),
    ] {
        let error = store
            .mutate_settings(&db, input)
            .expect_err("invalid network mutation must fail");
        assert!(
            matches!(
                service_error(&error),
                ServiceError::Validation { field: actual, .. } if *actual == field
            ),
            "expected field {field} for {error:?}"
        );
    }
    // Nothing was persisted: the seeded revision is intact.
    assert_eq!(store.load_settings(&db)?.revision, 1);
    Ok(())
}

#[test]
fn old_rows_without_the_network_block_default_to_system() -> Result<()> {
    let (_dir, db, store) = fixture();
    // Simulate a pre-network persisted row: same shape minus `network`.
    store.reset(&db)?;
    db.with_config_mut(|connection| {
        connection
            .execute(
                "INSERT INTO app_settings_state (
                    singleton_id, settings_revision, updates_revision,
                    settings_json, updates_json, updated_at
                 ) VALUES (1, 7, 1, ?1, ?2, ?3)",
                rusqlite::params![
                    r#"{"revision":7,"theme":"dark","effectiveTheme":"dark","language":"zh-CN","general":{"restoreLastSession":true,"desktopNotifications":true,"confirmBeforeQuit":false},"about":{"productName":"NonaCode","version":"0.1.0","channel":"stable","build":"b","license":"l","boundary":"x"}}"#,
                    r#"{"revision":1,"currentVersion":"0.1.0","latestVersion":"0.2.0","status":"available","release":{"version":"0.2.0","name":"n","notes":"o","publishedAt":"2026-07-23T00:00:00.000Z","sizeLabel":"1 MB"},"checkedAt":null,"downloadedAt":null,"progress":0}"#,
                    "2026-08-16T09:30:00.000Z",
                ],
            )
            .map_err(|e| anyhow::anyhow!("{e}"))?;
        Ok(())
    })?;
    let snapshot = store.load_settings(&db)?;
    assert_eq!(snapshot.revision, 7);
    assert_eq!(snapshot.network.proxy_mode, "system");
    assert_eq!(snapshot.network.proxy_url, "");
    assert_eq!(snapshot.network.proxy_credential.status, "missing");
    Ok(())
}

#[test]
fn set_network_then_resolve_provider_proxy_round_trips() -> Result<()> {
    let (_dir, db, store) = fixture();
    use crate::services::provider_http::ProviderProxy;

    // Fresh database: system proxy.
    assert_eq!(ProviderProxy::resolve(&db), ProviderProxy::System);

    // Custom with an inline password: sanitized URL + decrypted password.
    store.mutate_settings(
        &db,
        network_mutation(
            1,
            "custom",
            Some("http://corp-user:hunter2@192.168.3.19:8080"),
            None,
        ),
    )?;
    assert_eq!(
        ProviderProxy::resolve(&db),
        ProviderProxy::Custom {
            url: "http://192.168.3.19:8080".to_owned(),
            username: Some("corp-user".to_owned()),
            password: Some("hunter2".to_owned()),
        }
    );

    // Direct mode bypasses every proxy.
    store.mutate_settings(&db, network_mutation(2, "direct", None, None))?;
    assert_eq!(ProviderProxy::resolve(&db), ProviderProxy::Direct);

    // A corrupt URL degrades to system instead of erroring.
    db.with_config_mut(|connection| {
        connection.execute("UPDATE app_settings_state SET settings_json = ?1", rusqlite::params![r#"{"revision":3,"theme":"dark","effectiveTheme":"dark","language":"zh-CN","general":{"restoreLastSession":true,"desktopNotifications":true,"confirmBeforeQuit":false},"about":{"productName":"NonaCode","version":"0.1.0","channel":"stable","build":"b","license":"l","boundary":"x"},"network":{"proxyMode":"custom","proxyUrl":"not a url","proxyCredential":{"status":"missing","updatedAt":null}}}"#]).map_err(|e| anyhow::anyhow!("{e}"))?;
        Ok(())
    })?;
    assert_eq!(ProviderProxy::resolve(&db), ProviderProxy::System);
    Ok(())
}

#[test]
fn rejects_stale_revision_and_invalid_inputs_atomically() -> Result<()> {
    let (_dir, db, store) = fixture();
    let stale = store
        .mutate_settings(&db, theme_mutation(7, "dark"))
        .expect_err("stale revision must fail");
    assert!(matches!(
        service_error(&stale),
        ServiceError::Validation { field, .. } if *field == "expectedRevision"
    ));

    let bad_action = store
        .mutate_settings(&db, mutation("explode", 1))
        .expect_err("invalid action must fail");
    assert!(matches!(
        service_error(&bad_action),
        ServiceError::Validation { field, .. } if *field == "action"
    ));

    let bad_theme = store
        .mutate_settings(&db, theme_mutation(1, "sepia"))
        .expect_err("invalid theme must fail");
    assert!(matches!(
        service_error(&bad_theme),
        ServiceError::Validation { field, .. } if *field == "theme"
    ));

    let bad_language = store
        .mutate_settings(&db, language_mutation(1, "fr-FR"))
        .expect_err("invalid language must fail");
    assert!(matches!(
        service_error(&bad_language),
        ServiceError::Validation { field, .. } if *field == "language"
    ));

    let missing_enabled = store
        .mutate_settings(&db, mutation(SET_CONFIRM_BEFORE_QUIT, 1))
        .expect_err("missing enabled must fail");
    assert!(matches!(
        service_error(&missing_enabled),
        ServiceError::Validation { field, .. } if *field == "enabled"
    ));

    // Failed validations leave the persisted state untouched.
    let settings = store.load_settings(&db)?;
    assert_eq!(settings.revision, 1);
    assert_eq!(settings.theme, "system");
    Ok(())
}

#[test]
fn unknown_mutation_fields_are_ignored_like_the_domain() -> Result<()> {
    let (_dir, db, store) = fixture();
    // A set-theme mutation carrying a stray language field still succeeds
    // and only changes the theme, mirroring the domain validator which
    // ignores unknown extra fields on a known action.
    let snapshot = store.mutate_settings(
        &db,
        AppSettingsMutationInputDto {
            action: SET_THEME.to_owned(),
            expected_revision: 1,
            theme: Some("dark".to_owned()),
            language: Some("fr-FR".to_owned()),
            enabled: None,
            mode: None,
            url: None,
            password: None,
        },
    )?;
    assert_eq!(snapshot.revision, 2);
    assert_eq!(snapshot.theme, "dark");
    assert_eq!(snapshot.language, "system");
    Ok(())
}

#[test]
fn unknown_persisted_fields_are_ignored_on_load() -> Result<()> {
    let (_dir, db, store) = fixture();
    // Inject a settings block with a future unknown top-level field; the
    // store must ignore it on load (domain validator ignores unknown
    // snapshot fields) instead of failing closed.
    store.reset(&db)?;
    let now = "2026-08-16T09:30:00.000Z";
    let settings_json = r#"{
        "revision": 4,
        "theme": "dark",
        "effectiveTheme": "dark",
        "language": "zh-CN",
        "general": { "restoreLastSession": false, "desktopNotifications": true, "confirmBeforeQuit": true },
        "about": {
            "productName": "NonaCode", "version": "0.1.0", "channel": "stable",
            "build": "mock-desktop-2026.07", "license": "Internal Mock product surface",
            "boundary": "本页面展示应用与版本信息；不连接网络或修改桌面应用。"
        },
        "futureField": { "nested": "kept-for-forward-compat" }
    }"#;
    let updates_json =
        serde_json::to_string(&seed_app_updates_state()).expect("serialize updates seed");
    let _ = db.with_config_mut(|connection| {
        let transaction = connection.transaction().expect("start transaction");
        transaction
            .execute(
                "INSERT INTO app_settings_state (
                    singleton_id, settings_revision, updates_revision,
                    settings_json, updates_json, updated_at
                 ) VALUES (1, 4, 1, ?1, ?2, ?3)",
                params![settings_json, updates_json, now],
            )
            .expect("insert settings state with unknown field");
        transaction.commit().expect("commit");
        Ok(())
    });
    let settings = store.load_settings(&db)?;
    assert_eq!(settings.revision, 4);
    assert_eq!(settings.theme, "dark");
    assert_eq!(settings.effective_theme, "dark");
    assert!(settings.general.confirm_before_quit);
    Ok(())
}

#[test]
fn revisions_reopen_after_store_restart_and_reset_is_idempotent() -> Result<()> {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    let store = AppSettingsStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
    store.mutate_settings(&db, theme_mutation(1, "dark"))?;
    store.mutate_settings(&db, general_mutation(SET_CONFIRM_BEFORE_QUIT, 2, true))?;

    // Reopen: the persisted revision and state restore deterministically.
    let reopened = AppSettingsStore::with_now(|| fixed_now("2026-08-16T10:00:00.000Z"));
    let settings = reopened.load_settings(&db)?;
    assert_eq!(settings.revision, 3);
    assert_eq!(settings.theme, "dark");
    assert!(settings.general.confirm_before_quit);

    // The reserved App Updates block stays at its seed revision.
    let row: (i64, String) = db.with_config(|connection| {
        Ok(connection
            .query_row(
                "SELECT updates_revision, updates_json
                 FROM app_settings_state WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("read reserved updates block"))
    })?;
    assert_eq!(row.0, 1);
    let updates: AppUpdatesState =
        serde_json::from_str(&row.1).expect("parse reserved updates block");
    validate_app_updates_state(&updates).expect("valid reserved updates state");
    assert_eq!(updates.status, "available");
    assert_eq!(updates.progress, 0);

    reopened.reset(&db)?;
    let reset = reopened.load_settings(&db)?;
    assert_eq!(reset.revision, 1);
    assert_eq!(reset.theme, "system");
    assert!(!reset.general.confirm_before_quit);
    Ok(())
}

#[test]
fn serializes_wire_shapes_with_camel_case() -> Result<()> {
    let capabilities = app_settings_capabilities();
    let wire = serde_json::to_value(&capabilities)?;
    assert_eq!(wire["adapter"], "tauri");
    assert_eq!(wire["persistence"], "config");
    assert_eq!(wire["theme"], "persisted");
    assert_eq!(wire["language"], "persisted");
    assert_eq!(wire["general"], "persisted");
    assert_eq!(wire["about"], "real");

    let (_dir, db, store) = fixture();
    let snapshot = store.mutate_settings(&db, theme_mutation(1, "dark"))?;
    let value = serde_json::to_value(&snapshot)?;
    assert_eq!(value["revision"], 2);
    assert_eq!(value["theme"], "dark");
    assert_eq!(value["effectiveTheme"], "dark");
    assert!(!value["general"]["confirmBeforeQuit"].as_bool().unwrap());
    assert_eq!(value["about"]["productName"], "NonaCode");
    assert!(value["capabilities"]["adapter"].is_string());

    // The mutation DTO round-trips the wire shape.
    let input = theme_mutation(2, "light");
    let encoded = serde_json::to_value(&input)?;
    let decoded: AppSettingsMutationInputDto = serde_json::from_value(encoded)?;
    assert_eq!(decoded.action, SET_THEME);
    assert_eq!(decoded.theme.as_deref(), Some("light"));
    assert_eq!(decoded.expected_revision, 2);
    Ok(())
}

#[test]
fn validates_bounds_with_utf16_lengths() {
    let mut about = seed_settings_state().about.clone();
    assert!(validate_app_about(&about).is_ok());
    // 80-char product name passes; 81 fails (UTF-16 code units).
    about.product_name = "界".repeat(80);
    assert!(validate_app_about(&about).is_ok());
    about.product_name = "界".repeat(81);
    assert!(validate_app_about(&about).is_err());
    // Untrimmed text fails.
    about.product_name = " NonaCode ".to_owned();
    assert!(validate_app_about(&about).is_err());
    // boundary bound is 240 UTF-16 code units.
    about.product_name = "NonaCode".to_owned();
    about.boundary = "界".repeat(240);
    assert!(validate_app_about(&about).is_ok());
    about.boundary = "界".repeat(241);
    assert!(validate_app_about(&about).is_err());
    // version bound is 32 UTF-16 code units; invalid channel fails.
    about.boundary = "本页面展示应用与版本信息；不连接网络或修改桌面应用。".to_owned();
    about.version = "v".repeat(32);
    assert!(validate_app_about(&about).is_ok());
    about.version = "v".repeat(33);
    assert!(validate_app_about(&about).is_err());
    about.version = "0.1.0".to_owned();
    about.channel = "nightly".to_owned();
    assert!(validate_app_about(&about).is_err());
}

#[test]
fn rejects_malformed_persisted_blocks_fail_closed() -> Result<()> {
    let (_dir, db, store) = fixture();
    store.reset(&db)?;
    let now = "2026-08-16T09:30:00.000Z";
    let _ = db.with_config_mut(|connection| {
        let transaction = connection.transaction().expect("start transaction");
        transaction
            .execute(
                "INSERT INTO app_settings_state (
                    singleton_id, settings_revision, updates_revision,
                    settings_json, updates_json, updated_at
                 ) VALUES (1, 1, 1, ?1, '{}', ?2)",
                params![
                    r#"{
                        "revision": 1,
                        "theme": "dark",
                        "effectiveTheme": "light",
                        "language": "zh-CN",
                        "general": { "restoreLastSession": true, "desktopNotifications": true, "confirmBeforeQuit": false },
                        "about": {
                            "productName": "NonaCode", "version": "0.1.0", "channel": "stable",
                            "build": "mock-desktop-2026.07", "license": "Internal Mock product surface",
                            "boundary": "本页面展示应用与版本信息；不连接网络或修改桌面应用。"
                        }
                    }"#,
                    now
                ],
            )
            .expect("insert settings state with inconsistent theme resolution");
        transaction.commit().expect("commit");
        Ok(())
    });
    let error = store
        .load_settings(&db)
        .expect_err("inconsistent theme resolution must fail closed");
    assert!(matches!(
        service_error(&error),
        ServiceError::Validation { field, .. } if *field == "snapshot"
    ));
    Ok(())
}

#[test]
fn loads_and_seeds_the_deterministic_update_fixture() -> Result<()> {
    let (_dir, db, store) = fixture();
    let update = store.load_update(&db)?;
    assert_eq!(update.revision, 1);
    assert_eq!(update.current_version, "0.1.0");
    assert_eq!(update.latest_version, "0.2.0");
    assert_eq!(update.status, "available");
    assert_eq!(update.checked_at, None);
    assert_eq!(update.downloaded_at, None);
    assert_eq!(update.progress, 0);
    assert_eq!(update.capabilities.adapter, "tauri");
    assert_eq!(update.capabilities.persistence, "config");
    assert_eq!(update.capabilities.check, "simulated");
    assert_eq!(update.capabilities.download, "simulated");
    let release = update.release.expect("seeded release");
    assert_eq!(release.version, "0.2.0");
    assert_eq!(release.published_at, "2026-07-23T00:00:00.000Z");
    // The settings block is untouched by the update read.
    let settings = store.load_settings(&db)?;
    assert_eq!(settings.revision, 1);
    assert_eq!(settings.theme, "system");
    Ok(())
}

#[test]
fn checks_and_downloads_with_independent_update_revisions() -> Result<()> {
    let (_dir, db, store) = fixture();
    let checked = store.check_for_updates(&db, update_command(1))?;
    assert_eq!(checked.revision, 2);
    assert_eq!(checked.status, "available");
    assert_eq!(
        checked.checked_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );
    assert_eq!(checked.progress, 0);

    let ready = store.download_update(&db, update_command(2))?;
    assert_eq!(ready.revision, 3);
    assert_eq!(ready.status, "ready");
    assert_eq!(ready.progress, 100);
    assert_eq!(
        ready.downloaded_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );

    // The settings revision is a separate optimistic-lock slice.
    let settings = store.load_settings(&db)?;
    assert_eq!(settings.revision, 1);
    Ok(())
}

#[test]
fn check_moves_to_up_to_date_and_keeps_ready_downloads() -> Result<()> {
    let (_dir, db, store) = fixture();

    // An up-to-date state (current version equals the latest) is
    // preserved: check keeps up-to-date with no release and stamps
    // checked_at, mirroring the Mock store's compareAppVersions branch.
    let mut current = seed_app_updates_state();
    current.current_version = "0.2.0".to_owned();
    current.status = "up-to-date".to_owned();
    current.release = None;
    persist_updates_state(&db, &current)?;
    let checked = store.check_for_updates(&db, update_command(1))?;
    assert_eq!(checked.revision, 2);
    assert_eq!(checked.status, "up-to-date");
    assert!(checked.release.is_none());
    assert_eq!(checked.progress, 0);
    assert_eq!(
        checked.checked_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );

    // A ready download keeps progress 100 when checked again.
    store.reset(&db)?;
    let ready = store.download_update(&db, update_command(1))?;
    assert_eq!(ready.status, "ready");
    let rechecked = store.check_for_updates(&db, update_command(2))?;
    assert_eq!(rechecked.revision, 3);
    assert_eq!(rechecked.status, "ready");
    assert_eq!(rechecked.progress, 100);
    Ok(())
}

#[test]
fn rejects_stale_revision_and_unavailable_downloads_atomically() -> Result<()> {
    let (_dir, db, store) = fixture();
    let stale = store
        .check_for_updates(&db, update_command(9))
        .expect_err("stale update revision must fail");
    assert!(matches!(
        service_error(&stale),
        ServiceError::Validation { field, .. } if *field == "expectedRevision"
    ));

    // A non-positive expected revision is invalid.
    let invalid = store
        .download_update(&db, update_command(0))
        .expect_err("non-positive revision must fail");
    assert!(matches!(
        service_error(&invalid),
        ServiceError::Validation { field, .. } if *field == "expectedRevision"
    ));

    // Downloading when already ready (no available release) fails without
    // advancing the persisted state.
    store.download_update(&db, update_command(1))?;
    let unavailable = store
        .download_update(&db, update_command(2))
        .expect_err("download from ready must fail");
    assert!(matches!(
        service_error(&unavailable),
        ServiceError::Validation { field, .. } if *field == "snapshot"
    ));
    let reloaded = store.load_update(&db)?;
    assert_eq!(reloaded.revision, 2);
    assert_eq!(reloaded.status, "ready");
    Ok(())
}

#[test]
fn update_state_recovers_after_store_restart_and_reset() -> Result<()> {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    let store = AppSettingsStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
    store.check_for_updates(&db, update_command(1))?;
    store.download_update(&db, update_command(2))?;

    let reopened = AppSettingsStore::with_now(|| fixed_now("2026-08-16T10:00:00.000Z"));
    let update = reopened.load_update(&db)?;
    assert_eq!(update.revision, 3);
    assert_eq!(update.status, "ready");
    assert_eq!(update.progress, 100);
    assert_eq!(
        update.downloaded_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );

    reopened.reset(&db)?;
    let reset = reopened.load_update(&db)?;
    assert_eq!(reset.revision, 1);
    assert_eq!(reset.status, "available");
    assert_eq!(reset.progress, 0);
    assert_eq!(reset.checked_at, None);
    Ok(())
}

#[test]
fn old_10_1_1_updates_rows_with_capabilities_field_still_load() -> Result<()> {
    let (_dir, db, store) = fixture();
    store.reset(&db)?;
    let updates_json = r#"{
        "revision": 1,
        "capabilities": { "check": "simulated", "download": "simulated" },
        "currentVersion": "0.1.0",
        "latestVersion": "0.2.0",
        "status": "available",
        "release": {
            "version": "0.2.0", "name": "Mock Settings Refresh",
            "notes": "新增设置与确定性更新流程，用于桌面交互验收。",
            "publishedAt": "2026-07-23T00:00:00.000Z", "sizeLabel": "18 MB (Mock)"
        },
        "checkedAt": null,
        "downloadedAt": null,
        "progress": 0
    }"#;
    let settings_json =
        serde_json::to_string(&seed_settings_state()).expect("serialize settings seed");
    let _ = db.with_config_mut(|connection| {
        let transaction = connection.transaction().expect("start transaction");
        transaction
            .execute(
                "INSERT INTO app_settings_state (
                    singleton_id, settings_revision, updates_revision,
                    settings_json, updates_json, updated_at
                 ) VALUES (1, 1, 1, ?1, ?2, ?3)",
                params![settings_json, updates_json, "2026-08-16T09:30:00.000Z"],
            )
            .expect("insert legacy 10.1.1 updates row");
        transaction.commit().expect("commit");
        Ok(())
    });
    // The legacy capabilities field is ignored; the projected snapshot
    // carries the code-owned Tauri capabilities and the state still
    // advances through check/download.
    let update = store.load_update(&db)?;
    assert_eq!(update.capabilities.adapter, "tauri");
    assert_eq!(update.revision, 1);
    let checked = store.check_for_updates(&db, update_command(1))?;
    assert_eq!(checked.revision, 2);
    assert_eq!(checked.status, "available");
    Ok(())
}

#[test]
fn serializes_update_wire_shapes_with_camel_case() -> Result<()> {
    let (_dir, db, store) = fixture();
    let checked = store.check_for_updates(&db, update_command(1))?;
    let value = serde_json::to_value(&checked)?;
    assert_eq!(value["revision"], 2);
    assert_eq!(value["currentVersion"], "0.1.0");
    assert_eq!(value["latestVersion"], "0.2.0");
    assert_eq!(value["checkedAt"], "2026-08-16T09:30:00.000Z");
    assert_eq!(value["progress"], 0);
    assert_eq!(value["capabilities"]["adapter"], "tauri");
    assert_eq!(value["capabilities"]["persistence"], "config");
    assert_eq!(value["capabilities"]["check"], "simulated");
    assert_eq!(value["capabilities"]["download"], "simulated");

    // The command DTO round-trips the camelCase wire shape.
    let input = update_command(3);
    let encoded = serde_json::to_value(&input)?;
    let decoded: AppUpdateCommandInputDto = serde_json::from_value(encoded)?;
    assert_eq!(decoded.expected_revision, 3);
    Ok(())
}

#[test]
fn validates_update_bounds_timestamps_and_correspondence() {
    let mut updates = seed_app_updates_state();
    assert!(validate_app_updates_state(&updates).is_ok());
    // Version bounds are UTF-16 code units.
    updates.current_version = "v".repeat(32);
    assert!(validate_app_updates_state(&updates).is_ok());
    updates.current_version = "v".repeat(33);
    assert!(validate_app_updates_state(&updates).is_err());
    updates.current_version = "0.1.0".to_owned();
    updates.latest_version = " 0.2.0 ".to_owned();
    assert!(validate_app_updates_state(&updates).is_err());
    updates.latest_version = "0.2.0".to_owned();
    // Invalid status, progress, and timestamps fail.
    updates.status = "installing".to_owned();
    assert!(validate_app_updates_state(&updates).is_err());
    updates.status = "available".to_owned();
    updates.progress = -1;
    assert!(validate_app_updates_state(&updates).is_err());
    updates.progress = 0;
    updates.checked_at = Some("2026-07-23".to_owned());
    assert!(validate_app_updates_state(&updates).is_err());
    updates.checked_at = Some("2026-07-23T08:00:00.000+08:00".to_owned());
    assert!(validate_app_updates_state(&updates).is_err());
    updates.checked_at = Some("2026-07-23T00:00:00.000Z".to_owned());
    assert!(validate_app_updates_state(&updates).is_ok());
    // up-to-date must not carry a release and needs current >= latest;
    // ready must be complete.
    updates.current_version = "0.2.0".to_owned();
    updates.status = "up-to-date".to_owned();
    assert!(validate_app_updates_state(&updates).is_err());
    updates.release = None;
    updates.progress = 1;
    assert!(validate_app_updates_state(&updates).is_err());
    updates.progress = 0;
    assert!(validate_app_updates_state(&updates).is_ok());
    updates.current_version = "0.1.0".to_owned();
    updates.release = seed_app_updates_state().release;
    updates.status = "ready".to_owned();
    updates.progress = 50;
    assert!(validate_app_updates_state(&updates).is_err());
    updates.progress = 100;
    assert!(validate_app_updates_state(&updates).is_err());
    updates.downloaded_at = Some("2026-07-23T00:00:00.000Z".to_owned());
    assert!(validate_app_updates_state(&updates).is_ok());
    // Release bounds fail closed.
    let mut release = updates.release.clone().expect("ready release");
    release.name = "n".repeat(121);
    updates.release = Some(release);
    assert!(validate_app_updates_state(&updates).is_err());
}

#[test]
fn mirrors_dotted_version_comparison_parity() {
    assert!(compare_app_versions("0.2.0", "0.1.9") > 0);
    assert_eq!(compare_app_versions("1.0", "1.0.0"), 0);
    assert!(compare_app_versions("1.0.0", "2.0.0") < 0);
    assert!(compare_app_versions("0.9.9", "0.10.0") < 0);
    assert_eq!(compare_app_versions("1.2a.0", "1.2.0"), 0);
    assert_eq!(compare_app_versions("1a", "1b"), 0);
}

fn update_command(expected_revision: i64) -> AppUpdateCommandInputDto {
    AppUpdateCommandInputDto { expected_revision }
}

fn persist_updates_state(db: &AppDatabase, updates: &AppUpdatesState) -> Result<()> {
    let settings_json =
        serde_json::to_string(&seed_settings_state()).expect("serialize settings seed");
    let updates_json = serde_json::to_string(updates).expect("serialize updates state");
    db.with_config_mut(|connection| {
        let transaction = connection.transaction().expect("start transaction");
        transaction
            .execute(
                "INSERT INTO app_settings_state (
                    singleton_id, settings_revision, updates_revision,
                    settings_json, updates_json, updated_at
                 ) VALUES (1, 1, ?1, ?2, ?3, '2026-08-16T09:30:00.000Z')
                 ON CONFLICT(singleton_id) DO UPDATE SET
                    settings_revision = excluded.settings_revision,
                    updates_revision = excluded.updates_revision,
                    settings_json = excluded.settings_json,
                    updates_json = excluded.updates_json,
                    updated_at = excluded.updated_at",
                params![updates.revision, settings_json, updates_json],
            )
            .expect("persist updates state");
        transaction.commit().expect("commit");
        Ok(())
    })
}
