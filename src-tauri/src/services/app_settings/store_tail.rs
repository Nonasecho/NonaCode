//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(crate)` here exposes these items to the parent
//! (and its test child, which imports some of them by name) without widening the public API.

use super::*;

impl Default for AppSettingsStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/appSettings.ts)
// ===========================================================================

pub(crate) fn validate_app_settings_mutation(input: &AppSettingsMutationInputDto) -> Result<()> {
    if input.expected_revision < 1 {
        return validation("expectedRevision", "Expected revision must be positive");
    }
    match input.action.as_str() {
        SET_THEME => {
            let theme = input
                .theme
                .as_deref()
                .ok_or_else(|| ServiceError::validation("theme", "App theme is invalid"))?;
            if !THEMES.contains(&theme) {
                return validation("theme", "App theme is invalid");
            }
            Ok(())
        }
        SET_LANGUAGE => {
            let language = input
                .language
                .as_deref()
                .ok_or_else(|| ServiceError::validation("language", "App language is invalid"))?;
            if !LANGUAGES.contains(&language) {
                return validation("language", "App language is invalid");
            }
            Ok(())
        }
        SET_RESTORE_LAST_SESSION | SET_DESKTOP_NOTIFICATIONS | SET_CONFIRM_BEFORE_QUIT => {
            if input.enabled.is_none() {
                return validation("enabled", "App general setting value is invalid");
            }
            Ok(())
        }
        SET_NETWORK => validate_network_mutation(input),
        _ => validation("action", "App settings mutation action is invalid"),
    }
}

/// Validates a `set-network` mutation (mirrors the TS domain validator):
/// mode enum; custom mode requires a well-formed proxy URL (scheme
/// http/https/socks5, non-empty host, UTF-16 ≤ 512); non-custom modes
/// require an empty URL; the password is tri-state with a UTF-16 bound.
pub(crate) fn validate_network_mutation(input: &AppSettingsMutationInputDto) -> Result<()> {
    use crate::services::provider_http::{
        parse_proxy_url, MAX_PROXY_PASSWORD_UTF16, MAX_PROXY_URL_UTF16, PROXY_MODES,
    };

    let mode = input
        .mode
        .as_deref()
        .ok_or_else(|| ServiceError::validation("mode", "App network proxy mode is invalid"))?;
    if !PROXY_MODES.contains(&mode) {
        return validation("mode", "App network proxy mode is invalid");
    }
    let url = input.url.as_deref().map(str::trim).unwrap_or_default();
    if mode == "custom" {
        if url.is_empty() {
            return validation("url", "App network proxy url is required");
        }
        if utf16_len(url) > MAX_PROXY_URL_UTF16 || parse_proxy_url(url).is_none() {
            return validation("url", "App network proxy url is invalid");
        }
    } else if !url.is_empty() {
        return validation("url", "App network proxy url must be empty for this mode");
    }
    if let Some(password) = input.password.as_deref() {
        if utf16_len(password.trim()) > MAX_PROXY_PASSWORD_UTF16 {
            return validation("password", "App network proxy password is invalid");
        }
    }
    Ok(())
}

/// Applies the action to a clone of the current state without bumping the
/// revision (mirrors the Mock store's switch on `input.action`). Unknown extra
/// fields on a known action are ignored, exactly like the domain validator.
/// The transaction is only needed by `set-network`, which rewrites the
/// keystore-encrypted `proxy_credential` row in the same transaction as the
/// settings block so the JSON status and the ciphertext can never diverge.
pub(crate) fn apply_app_settings_action(
    transaction: &Transaction<'_>,
    next: &mut AppSettingsState,
    input: &AppSettingsMutationInputDto,
    now: &str,
) -> Result<()> {
    match input.action.as_str() {
        SET_THEME => {
            let theme = input.theme.as_deref().expect("validated theme");
            next.theme = theme.to_owned();
            next.effective_theme = resolve_effective_theme(theme);
        }
        SET_LANGUAGE => {
            let language = input.language.as_deref().expect("validated language");
            next.language = language.to_owned();
        }
        SET_RESTORE_LAST_SESSION => {
            let enabled = input.enabled.expect("validated enabled");
            next.general.restore_last_session = enabled;
        }
        SET_DESKTOP_NOTIFICATIONS => {
            let enabled = input.enabled.expect("validated enabled");
            next.general.desktop_notifications = enabled;
        }
        SET_CONFIRM_BEFORE_QUIT => {
            let enabled = input.enabled.expect("validated enabled");
            next.general.confirm_before_quit = enabled;
        }
        SET_NETWORK => apply_network_action(transaction, next, input, now)?,
        _ => return validation("action", "App settings mutation action is invalid"),
    }
    Ok(())
}

/// Applies `set-network`. Splits a password embedded in the URL, persists the
/// sanitized URL (username kept, password stripped), and rewrites the
/// keystore credential per the tri-state password field: an explicit
/// `password` wins over a URL-embedded one, `Some(trimmed-empty)` clears,
/// `None` keeps the stored credential.
pub(crate) fn apply_network_action(
    transaction: &Transaction<'_>,
    next: &mut AppSettingsState,
    input: &AppSettingsMutationInputDto,
    now: &str,
) -> Result<()> {
    let mode = input.mode.as_deref().expect("validated mode").to_owned();
    let raw_url = input.url.as_deref().map(str::trim).unwrap_or_default();
    let (sanitized_url, embedded_password) = if mode == "custom" {
        let parsed =
            crate::services::provider_http::parse_proxy_url(raw_url).expect("validated proxy url");
        (parsed.sanitized, parsed.password)
    } else {
        (String::new(), None)
    };

    match input.password.as_deref().map(str::trim) {
        Some(password) if password.is_empty() => {
            delete_proxy_credential(transaction)?;
            next.network.proxy_credential = AppProxyCredentialStateDto::default();
        }
        Some(password) => {
            upsert_proxy_credential(transaction, password, now)?;
            next.network.proxy_credential = AppProxyCredentialStateDto {
                status: "configured".to_owned(),
                updated_at: Some(now.to_owned()),
            };
        }
        None => {
            if let Some(password) = embedded_password {
                upsert_proxy_credential(transaction, &password, now)?;
                next.network.proxy_credential = AppProxyCredentialStateDto {
                    status: "configured".to_owned(),
                    updated_at: Some(now.to_owned()),
                };
            }
        }
    }
    next.network.proxy_mode = mode;
    next.network.proxy_url = sanitized_url;
    Ok(())
}

/// Mirrors `resolveAppTheme(theme, 'light')` in src/domain/appSettings.ts: the
/// default system theme is `light`, so `system` resolves to `light`.
pub(crate) fn resolve_effective_theme(theme: &str) -> String {
    if theme == "system" {
        "light".to_owned()
    } else {
        theme.to_owned()
    }
}

pub(crate) fn assert_revision(current: &i64, expected: i64) -> Result<()> {
    if *current != expected {
        return validation("expectedRevision", "App settings revision is stale");
    }
    Ok(())
}

// ===========================================================================
// App Updates validation and state machine (mirroring src/domain/appSettings.ts
// and src/mocks/MockAppSettingsStore.ts)
// ===========================================================================

/// Mirrors `appUpdateCommandInputValidationError`: a positive revision is the
/// only field.
pub(crate) fn validate_app_update_command(input: &AppUpdateCommandInputDto) -> Result<()> {
    if input.expected_revision < 1 {
        return validation("expectedRevision", "Expected revision must be positive");
    }
    Ok(())
}

/// Mirrors the Mock store's stale-revision check: `expectedRevision` must
/// equal the current update revision.
pub(crate) fn assert_update_revision(current: &i64, expected: i64) -> Result<()> {
    if *current != expected {
        return validation("expectedRevision", "App update revision is stale");
    }
    Ok(())
}

/// Mirrors `MockAppSettingsStore.checkForUpdates` exactly (the revision bump
/// happens in the store method): stamp `checked_at`; a `ready` download keeps
/// progress 100; a current version not lower than the latest moves to
/// `up-to-date` with no release; otherwise stay `available` at progress 0.
pub(crate) fn apply_update_check(next: &mut AppUpdatesState, now: &str) -> Result<()> {
    next.checked_at = Some(now.to_owned());
    if next.status == "ready" {
        next.progress = 100;
    } else if compare_app_versions(&next.current_version, &next.latest_version) >= 0 {
        next.status = "up-to-date".to_owned();
        next.release = None;
        next.progress = 0;
    } else {
        next.status = "available".to_owned();
        if next.release.is_none() {
            return validation("snapshot", "App update release is missing");
        }
        next.progress = 0;
    }
    Ok(())
}

/// Mirrors `MockAppSettingsStore.downloadUpdate` exactly (the revision bump
/// happens in the store method): requires `available` with a release, then
/// transitions to `ready` (progress 100 + `downloaded_at`).
pub(crate) fn apply_update_download(next: &mut AppUpdatesState, now: &str) -> Result<()> {
    if next.status != "available" || next.release.is_none() {
        return validation("snapshot", "App update is not downloadable");
    }
    next.status = "ready".to_owned();
    next.progress = 100;
    next.downloaded_at = Some(now.to_owned());
    Ok(())
}

/// Mirrors `compareAppVersions` in src/domain/appSettings.ts: split on '.',
/// parse each segment's leading digits (missing/non-numeric -> 0), and compare
/// position by position with absent segments treated as 0.
pub(crate) fn compare_app_versions(left: &str, right: &str) -> i64 {
    let left_parts = version_parts(left);
    let right_parts = version_parts(right);
    let length = left_parts.len().max(right_parts.len());
    for index in 0..length {
        let difference = left_parts.get(index).copied().unwrap_or(0)
            - right_parts.get(index).copied().unwrap_or(0);
        if difference != 0 {
            return difference;
        }
    }
    0
}

pub(crate) fn version_parts(version: &str) -> Vec<i64> {
    version
        .split('.')
        .map(|part| {
            let digits: String = part.chars().take_while(|c| c.is_ascii_digit()).collect();
            digits.parse::<i64>().unwrap_or(0)
        })
        .collect()
}

/// Mirrors `isCanonicalIsoTimestamp`: the value must round-trip through
/// RFC 3339 with millisecond precision and a Z designator, exactly like the
/// `toISOString()` comparison in the domain validator.
pub(crate) fn is_canonical_iso_timestamp(value: &str) -> bool {
    if !value.ends_with('Z') {
        return false;
    }
    match DateTime::parse_from_rfc3339(value) {
        Ok(parsed) => parsed.to_rfc3339_opts(SecondsFormat::Millis, true) == value,
        Err(_) => false,
    }
}

/// Honest capability projection for the Tauri App Updates route (Task
/// 10.2.1): the update state is persisted in the config DB (adapter=tauri,
/// persistence=config), while check/download remain a deterministic
/// simulation with no network, signature validation, or install (check/
/// download=simulated). Mirrors `appUpdateTauriCapabilities` in
/// src/domain/appSettings.ts.
pub(crate) fn app_update_capabilities() -> AppUpdateCapabilitiesDto {
    AppUpdateCapabilitiesDto {
        adapter: "tauri".to_owned(),
        persistence: "config".to_owned(),
        check: "simulated".to_owned(),
        download: "simulated".to_owned(),
    }
}

// ===========================================================================
// Persistence (config DB, migration 021)
// ===========================================================================

/// Lazily seeds and reads both aggregates, or reads the persisted row.
pub(crate) fn ensure_settings_state(connection: &Transaction<'_>, now: &str) -> Result<AppSettingsState> {
    if let Some(state) = load_settings_state(connection)? {
        return Ok(state);
    }
    let state = seed_settings_state();
    let updates = seed_app_updates_state();
    validate_app_settings_state(&state)?;
    validate_app_updates_state(&updates)?;
    persist_state(connection, &state, &updates, now)?;
    Ok(state)
}

/// Reads the settings block; returns None when the singleton row is absent
/// (lazy seed path).
pub(crate) fn load_settings_state(connection: &Connection) -> Result<Option<AppSettingsState>> {
    let row = connection
        .query_row(
            "SELECT settings_revision, settings_json
             FROM app_settings_state WHERE singleton_id = 1",
            [],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;
    let Some((revision, json)) = row else {
        return Ok(None);
    };
    let mut state: AppSettingsState =
        serde_json::from_str(&json).context("parse app settings state")?;
    state.revision = revision;
    validate_app_settings_state(&state)?;
    Ok(Some(state))
}

/// Ensures the App Updates block exists: reads the persisted row, or seeds
/// both blocks (settings + updates) and persists them in one transaction on a
/// fresh database, mirroring `ensure_settings_state`.
pub(crate) fn ensure_updates_state(connection: &Transaction<'_>, now: &str) -> Result<AppUpdatesState> {
    if let Some(updates) = load_updates_state(connection)? {
        return Ok(updates);
    }
    let settings = seed_settings_state();
    let updates = seed_app_updates_state();
    validate_app_settings_state(&settings)?;
    validate_app_updates_state(&updates)?;
    persist_state(connection, &settings, &updates, now)?;
    Ok(updates)
}

/// Loads the App Updates block, or seeds it when the singleton row does not
/// exist yet (settings mutations preserve the block). Mirrors the Mock store,
/// which constructs both snapshots in its constructor.
pub(crate) fn load_or_seed_updates_state(connection: &Transaction<'_>) -> Result<AppUpdatesState> {
    if let Some(updates) = load_updates_state(connection)? {
        return Ok(updates);
    }
    let updates = seed_app_updates_state();
    validate_app_updates_state(&updates)?;
    Ok(updates)
}

/// Reads the reserved App Updates block; returns None when the singleton row
/// is absent (lazy seed path).
pub(crate) fn load_updates_state(connection: &Connection) -> Result<Option<AppUpdatesState>> {
    let row = connection
        .query_row(
            "SELECT updates_revision, updates_json
             FROM app_settings_state WHERE singleton_id = 1",
            [],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;
    let Some((revision, json)) = row else {
        return Ok(None);
    };
    let mut updates: AppUpdatesState =
        serde_json::from_str(&json).context("parse app updates state")?;
    updates.revision = revision;
    validate_app_updates_state(&updates)?;
    Ok(Some(updates))
}

/// Writes both aggregates into the singleton row. On the lazy-seed path the
/// untouched App Updates aggregate keeps its seed fixture; on later mutations
/// the currently persisted updates block is preserved for Task 10.2.1.
pub(crate) fn persist_state(
    connection: &Transaction<'_>,
    settings: &AppSettingsState,
    updates: &AppUpdatesState,
    now: &str,
) -> Result<()> {
    let settings_json = serde_json::to_string(settings).context("serialize app settings state")?;
    let updates_json = serde_json::to_string(updates).context("serialize app updates state")?;
    connection
        .execute(
            "INSERT INTO app_settings_state (
                singleton_id, settings_revision, updates_revision,
                settings_json, updates_json, updated_at
             ) VALUES (1, ?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(singleton_id) DO UPDATE SET
                settings_revision = excluded.settings_revision,
                updates_revision = excluded.updates_revision,
                settings_json = excluded.settings_json,
                updates_json = excluded.updates_json,
                updated_at = excluded.updated_at",
            params![
                settings.revision,
                updates.revision,
                settings_json,
                updates_json,
                now
            ],
        )
        .context("persist app settings state")?;
    Ok(())
}

// ===========================================================================
// Proxy credential (keystore-encrypted, migration 026)
// ===========================================================================

/// Encrypts and upserts the proxy password into `proxy_credential`. Runs on
/// the caller's transaction so the credential row and the settings JSON
/// block commit atomically (the shared `Keystore` helpers open their own
/// connection and cannot be nested here).
pub(crate) fn upsert_proxy_credential(transaction: &Transaction<'_>, password: &str, now: &str) -> Result<()> {
    let (ciphertext, nonce) = crate::services::keystore::Keystore::encrypt(password)?;
    transaction
        .execute(
            "INSERT INTO proxy_credential (singleton_id, ciphertext, nonce, updated_at)
             VALUES (1, ?1, ?2, ?3)
             ON CONFLICT(singleton_id) DO UPDATE SET
                ciphertext = excluded.ciphertext,
                nonce = excluded.nonce,
                updated_at = excluded.updated_at",
            params![ciphertext, nonce, now],
        )
        .context("persist proxy credential")?;
    Ok(())
}

/// Deletes the proxy credential row (idempotent).
pub(crate) fn delete_proxy_credential(transaction: &Transaction<'_>) -> Result<()> {
    transaction
        .execute("DELETE FROM proxy_credential WHERE singleton_id = 1", [])
        .context("clear proxy credential")?;
    Ok(())
}

/// Lenient read of the persisted `network` block for the provider HTTP layer
/// (`ProviderProxy::resolve`). Reads the raw settings JSON so a missing or
/// partially-formed block degrades to defaults instead of erroring — proxy
/// resolution must never break provider requests. Callers that need strict
/// semantics use `load_settings` (which validates the full state).
pub(crate) fn read_network_settings(connection: &Connection) -> AppNetworkSettingsDto {
    let Ok(json) = connection.query_row(
        "SELECT settings_json FROM app_settings_state WHERE singleton_id = 1",
        [],
        |row| row.get::<_, String>(0),
    ) else {
        return AppNetworkSettingsDto::default();
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&json) else {
        return AppNetworkSettingsDto::default();
    };
    serde_json::from_value(
        value
            .get("network")
            .cloned()
            .unwrap_or(serde_json::Value::Null),
    )
    .unwrap_or_default()
}

// ===========================================================================
// Seed fixture (mirrors src/mocks/fixtures/appSettingsFixtures.ts verbatim)
// ===========================================================================

pub(crate) fn seed_settings_state() -> AppSettingsState {
    AppSettingsState {
        revision: 1,
        theme: "system".to_owned(),
        effective_theme: resolve_effective_theme("system"),
        language: "system".to_owned(),
        general: AppGeneralSettingsDto {
            restore_last_session: true,
            desktop_notifications: true,
            confirm_before_quit: false,
        },
        about: AppAboutInfoDto {
            product_name: "NonaCode".to_owned(),
            version: "0.1.0".to_owned(),
            channel: "stable".to_owned(),
            build: "mock-desktop-2026.07".to_owned(),
            license: "Internal Mock product surface".to_owned(),
            boundary: "本页面展示应用与版本信息；不连接网络或修改桌面应用。".to_owned(),
        },
        network: AppNetworkSettingsDto::default(),
    }
}

/// App Updates seed, mirroring `createAppUpdateFixture` in
/// src/mocks/fixtures/appSettingsFixtures.ts (deterministic state fields; the
/// snapshot's capabilities are projected from code and never persisted).
pub(crate) fn seed_app_updates_state() -> AppUpdatesState {
    AppUpdatesState {
        revision: 1,
        current_version: "0.1.0".to_owned(),
        latest_version: "0.2.0".to_owned(),
        status: "available".to_owned(),
        release: Some(AppUpdateReleaseDto {
            version: "0.2.0".to_owned(),
            name: "Mock Settings Refresh".to_owned(),
            notes: "新增设置与确定性更新流程，用于桌面交互验收。".to_owned(),
            published_at: "2026-07-23T00:00:00.000Z".to_owned(),
            size_label: "18 MB (Mock)".to_owned(),
        }),
        checked_at: None,
        downloaded_at: None,
        progress: 0,
    }
}

// ===========================================================================
// Aggregate invariants (mirroring the domain snapshot validator)
// ===========================================================================

pub(crate) fn validate_app_settings_state(state: &AppSettingsState) -> Result<()> {
    if state.revision < 1 {
        return validation("snapshot", "App settings revision must be positive");
    }
    if !THEMES.contains(&state.theme.as_str()) {
        return validation("snapshot", "App theme is invalid");
    }
    if !EFFECTIVE_THEMES.contains(&state.effective_theme.as_str()) {
        return validation("snapshot", "App effective theme is invalid");
    }
    if state.effective_theme != resolve_effective_theme(&state.theme) {
        return validation("snapshot", "App theme resolution is invalid");
    }
    if !LANGUAGES.contains(&state.language.as_str()) {
        return validation("snapshot", "App language is invalid");
    }
    validate_app_about(&state.about)?;
    validate_app_network(&state.network)?;
    Ok(())
}

/// Network-block invariants for the persisted state (mirrors the TS snapshot
/// validator): mode enum; custom mode requires a valid sanitized URL (no
/// password userinfo); other modes require an empty URL; credential status
/// enum with `updatedAt` exactly when configured.
pub(crate) fn validate_app_network(network: &AppNetworkSettingsDto) -> Result<()> {
    use crate::services::provider_http::{parse_proxy_url, MAX_PROXY_URL_UTF16, PROXY_MODES};

    if !PROXY_MODES.contains(&network.proxy_mode.as_str()) {
        return validation("snapshot", "App network proxy mode is invalid");
    }
    if network.proxy_mode == "custom" {
        let url = network.proxy_url.trim();
        if url.is_empty()
            || url != network.proxy_url
            || utf16_len(url) > MAX_PROXY_URL_UTF16
            || parse_proxy_url(url).is_none()
            || parse_proxy_url(url).map(|parsed| parsed.password.is_some()) != Some(false)
        {
            return validation("snapshot", "App network proxy url is invalid");
        }
    } else if !network.proxy_url.is_empty() {
        return validation(
            "snapshot",
            "App network proxy url must be empty for this mode",
        );
    }
    let credential = &network.proxy_credential;
    if !PROXY_CREDENTIAL_STATUSES.contains(&credential.status.as_str()) {
        return validation("snapshot", "App network proxy credential status is invalid");
    }
    let configured = credential.status == "configured";
    if configured != credential.updated_at.is_some() {
        return validation(
            "snapshot",
            "App network proxy credential state is inconsistent",
        );
    }
    if let Some(updated_at) = &credential.updated_at {
        if !is_canonical_iso_timestamp(updated_at) {
            return validation("snapshot", "App network proxy credential time is invalid");
        }
    }
    Ok(())
}

pub(crate) fn validate_app_about(about: &AppAboutInfoDto) -> Result<()> {
    if !bounded_text(&about.product_name, MAX_PRODUCT_NAME_LENGTH)
        || !bounded_text(&about.version, MAX_VERSION_LENGTH)
        || !bounded_text(&about.build, MAX_BUILD_LENGTH)
        || !bounded_text(&about.license, MAX_LICENSE_LENGTH)
        || !bounded_text(&about.boundary, MAX_BOUNDARY_LENGTH)
    {
        return validation("snapshot", "App about info is invalid");
    }
    if !RELEASE_CHANNELS.contains(&about.channel.as_str()) {
        return validation("snapshot", "App release channel is invalid");
    }
    Ok(())
}

/// Mirrors `appUpdateSnapshotValidationError` for the persisted updates
/// block: positive revision, bounded trimmed current/latest versions (UTF-16),
/// status enum, canonical ISO timestamps, integer progress 0..100, status/
/// release correspondence, and version ordering.
pub(crate) fn validate_app_updates_state(state: &AppUpdatesState) -> Result<()> {
    if state.revision < 1 {
        return validation("snapshot", "App updates revision must be positive");
    }
    if !bounded_text(&state.current_version, MAX_VERSION_LENGTH)
        || !bounded_text(&state.latest_version, MAX_VERSION_LENGTH)
    {
        return validation("snapshot", "App version info is invalid");
    }
    if !UPDATE_STATUSES.contains(&state.status.as_str()) {
        return validation("snapshot", "App update status is invalid");
    }
    if let Some(checked_at) = &state.checked_at {
        if !is_canonical_iso_timestamp(checked_at) {
            return validation("snapshot", "App update checked time is invalid");
        }
    }
    if let Some(downloaded_at) = &state.downloaded_at {
        if !is_canonical_iso_timestamp(downloaded_at) {
            return validation("snapshot", "App update downloaded time is invalid");
        }
    }
    if state.progress < 0 || state.progress > 100 {
        return validation("snapshot", "App update progress is invalid");
    }
    match state.status.as_str() {
        "up-to-date" => {
            if state.release.is_some() {
                return validation("snapshot", "Up-to-date update must not carry a release");
            }
        }
        "available" | "ready" => {
            let release = state.release.as_ref().ok_or_else(|| {
                ServiceError::validation("snapshot", "App update release is missing")
            })?;
            validate_app_update_release(release)?;
            if release.version != state.latest_version {
                return validation("snapshot", "App update release version mismatch");
            }
        }
        _ => return validation("snapshot", "App update status is invalid"),
    }
    if state.status == "available"
        && compare_app_versions(&state.current_version, &state.latest_version) >= 0
    {
        return validation("snapshot", "Available update version must be newer");
    }
    if state.status == "up-to-date"
        && compare_app_versions(&state.current_version, &state.latest_version) < 0
    {
        return validation("snapshot", "Up-to-date update version mismatch");
    }
    if state.status == "ready" {
        if state.progress != 100 {
            return validation("snapshot", "Ready update progress is invalid");
        }
        if state.downloaded_at.is_none() {
            return validation("snapshot", "Ready update missing download time");
        }
        if compare_app_versions(&state.current_version, &state.latest_version) >= 0 {
            return validation("snapshot", "Ready update version must be newer");
        }
    } else {
        if state.progress != 0 {
            return validation("snapshot", "Update progress must be zero when not ready");
        }
        if state.downloaded_at.is_some() {
            return validation(
                "snapshot",
                "Update must not carry a download time when not ready",
            );
        }
    }
    Ok(())
}

/// Mirrors `isRelease` in src/domain/appSettings.ts: bounded trimmed text
/// (version 1-32, name 1-120, notes 1-1000, sizeLabel 1-32, UTF-16) plus a
/// canonical ISO `published_at`.
pub(crate) fn validate_app_update_release(release: &AppUpdateReleaseDto) -> Result<()> {
    if !bounded_text(&release.version, MAX_VERSION_LENGTH)
        || !bounded_text(&release.name, MAX_RELEASE_NAME_LENGTH)
        || !bounded_text(&release.notes, MAX_RELEASE_NOTES_LENGTH)
        || !bounded_text(&release.size_label, MAX_RELEASE_SIZE_LABEL_LENGTH)
    {
        return validation("snapshot", "App update release is invalid");
    }
    if !is_canonical_iso_timestamp(&release.published_at) {
        return validation("snapshot", "App update release time is invalid");
    }
    Ok(())
}

pub(crate) fn validate_app_settings_snapshot(snapshot: &AppSettingsSnapshotDto) -> Result<()> {
    if snapshot.revision < 1 {
        return validation("snapshot", "App settings revision is invalid");
    }
    let expected = app_settings_capabilities();
    if snapshot.capabilities.adapter != expected.adapter
        || snapshot.capabilities.persistence != expected.persistence
        || snapshot.capabilities.theme != expected.theme
        || snapshot.capabilities.language != expected.language
        || snapshot.capabilities.general != expected.general
        || snapshot.capabilities.about != expected.about
        || snapshot.capabilities.network != expected.network
    {
        return validation("snapshot", "App settings capabilities are invalid");
    }
    validate_app_settings_state(&AppSettingsState {
        revision: snapshot.revision,
        theme: snapshot.theme.clone(),
        effective_theme: snapshot.effective_theme.clone(),
        language: snapshot.language.clone(),
        general: snapshot.general.clone(),
        about: snapshot.about.clone(),
        network: snapshot.network.clone(),
    })
}

pub(crate) fn project_settings_snapshot(state: &AppSettingsState) -> Result<AppSettingsSnapshotDto> {
    let snapshot = AppSettingsSnapshotDto {
        revision: state.revision,
        capabilities: app_settings_capabilities(),
        theme: state.theme.clone(),
        effective_theme: state.effective_theme.clone(),
        language: state.language.clone(),
        general: state.general.clone(),
        about: state.about.clone(),
        network: state.network.clone(),
    };
    validate_app_settings_snapshot(&snapshot)?;
    Ok(snapshot)
}

/// Validates the projected App Updates wire snapshot: exact Tauri capability
/// projection plus the full state invariants.
pub(crate) fn validate_app_update_snapshot(snapshot: &AppUpdateSnapshotDto) -> Result<()> {
    let expected = app_update_capabilities();
    if snapshot.capabilities.adapter != expected.adapter
        || snapshot.capabilities.persistence != expected.persistence
        || snapshot.capabilities.check != expected.check
        || snapshot.capabilities.download != expected.download
    {
        return validation("snapshot", "App update capabilities are invalid");
    }
    validate_app_updates_state(&AppUpdatesState {
        revision: snapshot.revision,
        current_version: snapshot.current_version.clone(),
        latest_version: snapshot.latest_version.clone(),
        status: snapshot.status.clone(),
        release: snapshot.release.clone(),
        checked_at: snapshot.checked_at.clone(),
        downloaded_at: snapshot.downloaded_at.clone(),
        progress: snapshot.progress,
    })
}

/// Projects the persisted updates block onto the wire snapshot, injecting the
/// code-owned Tauri capabilities.
pub(crate) fn project_updates_snapshot(state: &AppUpdatesState) -> Result<AppUpdateSnapshotDto> {
    let snapshot = AppUpdateSnapshotDto {
        revision: state.revision,
        capabilities: app_update_capabilities(),
        current_version: state.current_version.clone(),
        latest_version: state.latest_version.clone(),
        status: state.status.clone(),
        release: state.release.clone(),
        checked_at: state.checked_at.clone(),
        downloaded_at: state.downloaded_at.clone(),
        progress: state.progress,
    };
    validate_app_update_snapshot(&snapshot)?;
    Ok(snapshot)
}

/// Honest capability projection for the Tauri route (Task 10.1.1): the
/// settings aggregate is persisted in the config DB (adapter=tauri,
/// persistence=config) and the theme/language/general preferences and the
/// about info are real backend data (`persisted`/`real`), while no host
/// platform behavior is triggered. Mirrors `appSettingsTauriCapabilities` in
/// src/domain/appSettings.ts.
pub(crate) fn app_settings_capabilities() -> AppSettingsCapabilitiesDto {
    AppSettingsCapabilitiesDto {
        adapter: "tauri",
        persistence: "config",
        theme: "persisted",
        language: "persisted",
        general: "persisted",
        about: "real",
        network: "persisted",
    }
}

pub(crate) fn bounded_text(value: &str, maximum_length: usize) -> bool {
    !value.is_empty() && value == value.trim() && utf16_len(value) <= maximum_length
}

pub(crate) fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

pub(crate) fn iso_millis_z(value: &DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

