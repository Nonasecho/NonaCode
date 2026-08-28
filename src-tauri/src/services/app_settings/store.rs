//! App settings + app updates store (Tasks 10.1.1, 10.2.1).
//!
//! Application-scoped singleton aggregate in the config database (migration
//! 021) with two independent optimistic-lock revisions, mirroring the shared
//! Mock store (src/mocks/MockAppSettingsStore.ts) and the TypeScript domain
//! (src/domain/appSettings.ts): a persisted settings snapshot (revision +
//! theme/effectiveTheme/language/general/about) and an App Updates snapshot
//! (revision + deterministic update state). Each block has its own revision;
//! the contract has no workspace parameter, so the aggregate is a singleton
//! (application scope).
//!
//! The settings contract methods are `loadSettings`/`mutateSettings` (commands
//! `app_settings_load`/`mutate_settings`). The update contract methods are
//! `loadUpdate`/`checkForUpdates`/`downloadUpdate` (commands
//! `app_update_load`/`check_for_updates`/`download_update`). The five mutation
//! actions mirror the domain exactly — `set-theme`/`set-language`/
//! `set-restore-last-session`/`set-desktop-notifications`/
//! `set-confirm-before-quit` — and every valid mutation bumps the settings
//! revision by exactly one (the controller asserts `expectedRevision + 1`), so
//! a same-value mutation is applied and still advances the revision, exactly
//! like the Mock store. Mutations validate `expectedRevision` against the
//! current revision (optimistic lock; a stale revision is Validation) and
//! validate the full resulting state against the domain invariants (theme and
//! language enums, effectiveTheme resolution with a default `light` system
//! theme, general booleans, about channel enum, trimmed UTF-16 bounded text
//! 80/32/80/80/240, positive revision) before committing in one transaction.
//!
//! The update state machine (Task 10.2.1) mirrors the Mock store verbatim:
//! `check` bumps the update revision by one and stamps `checked_at` (keeping a
//! `ready` download at progress 100, moving to `up-to-date` when the current
//! version is not lower than the latest, otherwise staying `available`);
//! `download` requires `available` with a release and transitions to `ready`
//! (progress 100 + `downloaded_at`). Stale revisions are Validation. There is
//! deliberately no install contract: `ready` means the deterministic package
//! record is prepared; the app never installs or restarts itself.
//!
//! Unknown/new fields follow the domain validator semantics (R3): unknown
//! top-level fields in the persisted JSON blocks are ignored on read (serde
//! default), matching `appSettingsSnapshotValidationError`/`
//! appUpdateSnapshotValidationError`, which only check the known keys;
//! capabilities are code-owned constants projected at read, so no unknown
//! capability key can enter a snapshot (fail-closed, matching the domain's
//! exact-key rule). Mutation DTOs likewise ignore unknown extra fields while
//! rejecting unknown actions. The persisted App Updates block does not carry a
//! capabilities field: like the settings block, capabilities are projected
//! from code and never persisted (old 10.1.1 rows with a capabilities field
//! keep parsing because serde ignores unknown fields).
//!
//! The store persists configuration records only: it never applies themes,
//! sends desktop notifications, connects to a network updater, downloads a
//! real package, verifies a package signature, or installs anything. The
//! check/download operations are a deterministic simulation persisted in the
//! config DB (same boundary as the Task 9.1.1 terminal/tunnel simulations).

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};

use crate::{db::AppDatabase, services::error::ServiceError};

// Bounds mirroring src/domain/appSettings.ts. JS string bounds are UTF-16
// code-unit counts, so Rust parity uses encode_utf16().count().
const MAX_PRODUCT_NAME_LENGTH: usize = 80;
const MAX_VERSION_LENGTH: usize = 32;
const MAX_BUILD_LENGTH: usize = 80;
const MAX_LICENSE_LENGTH: usize = 80;
const MAX_BOUNDARY_LENGTH: usize = 240;
const MAX_RELEASE_NAME_LENGTH: usize = 120;
const MAX_RELEASE_NOTES_LENGTH: usize = 1000;
const MAX_RELEASE_SIZE_LABEL_LENGTH: usize = 32;

/// Theme enum (mirrors `AppTheme` in src/domain/appSettings.ts).
const THEMES: [&str; 3] = ["system", "light", "dark"];

/// Effective theme enum (mirrors `AppEffectiveTheme`).
const EFFECTIVE_THEMES: [&str; 2] = ["light", "dark"];

/// Language enum (mirrors `AppLanguage`).
const LANGUAGES: [&str; 2] = ["zh-CN", "en-US"];

/// Release channel enum (mirrors `AppReleaseChannel`).
const RELEASE_CHANNELS: [&str; 3] = ["stable", "beta", "dev"];

/// Proxy credential status enum (subset of the provider credential states:
/// there is no `needs-attention` because the proxy has no health probe).
const PROXY_CREDENTIAL_STATUSES: [&str; 2] = ["missing", "configured"];

/// Update status enum (mirrors `AppUpdateStatus`).
const UPDATE_STATUSES: [&str; 3] = ["available", "up-to-date", "ready"];

/// The six domain mutation actions (mirrors `AppSettingsMutationInput`).
const SET_THEME: &str = "set-theme";
const SET_LANGUAGE: &str = "set-language";
const SET_RESTORE_LAST_SESSION: &str = "set-restore-last-session";
const SET_DESKTOP_NOTIFICATIONS: &str = "set-desktop-notifications";
const SET_CONFIRM_BEFORE_QUIT: &str = "set-confirm-before-quit";
const SET_NETWORK: &str = "set-network";

// ===========================================================================
// Wire DTOs (camelCase). Output DTOs Serialize; entry DTOs also Deserialize
// because the settings/updates JSON blocks round-trip the wire entry shape
// through the persistence columns.
// ===========================================================================

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettingsCapabilitiesDto {
    pub adapter: &'static str,
    pub persistence: &'static str,
    pub theme: &'static str,
    pub language: &'static str,
    pub general: &'static str,
    pub about: &'static str,
    pub network: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppGeneralSettingsDto {
    pub restore_last_session: bool,
    pub desktop_notifications: bool,
    pub confirm_before_quit: bool,
}

/// Proxy credential state (mirrors `AppProxyCredentialState`). Only status
/// metadata crosses the wire; the password itself lives exclusively in the
/// keystore-encrypted `proxy_credential` table and is never echoed back.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppProxyCredentialStateDto {
    pub status: String,
    pub updated_at: Option<String>,
}

impl Default for AppProxyCredentialStateDto {
    fn default() -> Self {
        Self {
            status: "missing".to_owned(),
            updated_at: None,
        }
    }
}

/// Network proxy settings (mirrors `AppNetworkSettings` in
/// src/domain/appSettings.ts). `proxy_url` is the sanitized form: userinfo
/// passwords are stripped before persistence; a username may be kept.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppNetworkSettingsDto {
    pub proxy_mode: String,
    pub proxy_url: String,
    #[serde(default)]
    pub proxy_credential: AppProxyCredentialStateDto,
}

impl Default for AppNetworkSettingsDto {
    fn default() -> Self {
        Self {
            proxy_mode: "system".to_owned(),
            proxy_url: String::new(),
            proxy_credential: AppProxyCredentialStateDto::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppAboutInfoDto {
    pub product_name: String,
    pub version: String,
    pub channel: String,
    pub build: String,
    pub license: String,
    pub boundary: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettingsSnapshotDto {
    pub revision: i64,
    pub capabilities: AppSettingsCapabilitiesDto,
    pub theme: String,
    pub effective_theme: String,
    pub language: String,
    pub general: AppGeneralSettingsDto,
    pub about: AppAboutInfoDto,
    pub network: AppNetworkSettingsDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettingsMutationInputDto {
    pub action: String,
    pub expected_revision: i64,
    pub theme: Option<String>,
    pub language: Option<String>,
    pub enabled: Option<bool>,
    /// `set-network` fields: proxy mode, sanitized-or-raw proxy URL (the
    /// input may embed `user:pass@`; the password is split off before
    /// persistence), and the tri-state password (None = keep, Some("") =
    /// clear, Some(non-empty) = set — an explicit password wins over one
    /// embedded in `url`).
    pub mode: Option<String>,
    pub url: Option<String>,
    pub password: Option<String>,
}

/// App Updates capabilities (mirrors `APP_UPDATE_CAPABILITIES`/`
/// appUpdateTauriCapabilities` in src/domain/appSettings.ts). Projected from
/// code on the wire; never persisted.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateCapabilitiesDto {
    pub adapter: String,
    pub persistence: String,
    pub check: String,
    pub download: String,
}

/// App Update release (mirrors `AppUpdateRelease`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateReleaseDto {
    pub version: String,
    pub name: String,
    pub notes: String,
    pub published_at: String,
    pub size_label: String,
}

/// App Update command input (mirrors `AppUpdateCommandInput`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateCommandInputDto {
    pub expected_revision: i64,
}

/// App Update snapshot wire DTO (mirrors `AppUpdateSnapshot`).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateSnapshotDto {
    pub revision: i64,
    pub capabilities: AppUpdateCapabilitiesDto,
    pub current_version: String,
    pub latest_version: String,
    pub status: String,
    pub release: Option<AppUpdateReleaseDto>,
    pub checked_at: Option<String>,
    pub downloaded_at: Option<String>,
    pub progress: i64,
}

// ===========================================================================
// Store
// ===========================================================================

#[derive(Debug)]
pub struct AppSettingsStore {
    now: fn() -> DateTime<Utc>,
}

/// Internal settings aggregate: one optimistic-lock revision plus the
/// persisted theme/language/general/about state. Capabilities are projected
/// from code and never persisted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppSettingsState {
    revision: i64,
    theme: String,
    effective_theme: String,
    language: String,
    general: AppGeneralSettingsDto,
    about: AppAboutInfoDto,
    /// Network proxy block. `#[serde(default)]` keeps pre-026 rows (persisted
    /// before the network section existed) parsing as the system-proxy
    /// default.
    #[serde(default)]
    network: AppNetworkSettingsDto,
}

/// App Updates aggregate (Task 10.2.1): one optimistic-lock revision plus the
/// deterministic update state. Capabilities are code-owned constants projected
/// at read and never persisted (same design as the settings block; an old
/// 10.1.1 row that persisted a capabilities field keeps parsing because serde
/// ignores unknown fields).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppUpdatesState {
    revision: i64,
    current_version: String,
    latest_version: String,
    status: String,
    release: Option<AppUpdateReleaseDto>,
    checked_at: Option<String>,
    downloaded_at: Option<String>,
    progress: i64,
}

impl AppSettingsStore {
    pub fn new() -> Self {
        Self { now: Utc::now }
    }

    #[cfg(test)]
    pub(crate) fn with_now(now: fn() -> DateTime<Utc>) -> Self {
        Self { now }
    }

    pub fn load_settings(&self, db: &AppDatabase) -> Result<AppSettingsSnapshotDto> {
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start app settings load transaction")?;
            let state = ensure_settings_state(&transaction, &now)?;
            let snapshot = project_settings_snapshot(&state)?;
            transaction
                .commit()
                .context("commit app settings load transaction")?;
            Ok(snapshot)
        })
    }

    pub fn mutate_settings(
        &self,
        db: &AppDatabase,
        input: AppSettingsMutationInputDto,
    ) -> Result<AppSettingsSnapshotDto> {
        validate_app_settings_mutation(&input)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start app settings mutation transaction")?;
            let state = ensure_settings_state(&transaction, &now)?;
            let updates = load_or_seed_updates_state(&transaction)?;
            assert_revision(&state.revision, input.expected_revision)?;
            let mut next = state.clone();
            apply_app_settings_action(&transaction, &mut next, &input, &now)?;
            next.revision += 1;
            validate_app_settings_state(&next)?;
            persist_state(&transaction, &next, &updates, &now)?;
            let snapshot = project_settings_snapshot(&next)?;
            transaction
                .commit()
                .context("commit app settings mutation transaction")?;
            Ok(snapshot)
        })
    }

    /// Loads the App Updates snapshot (Task 10.2.1). Reads the reserved
    /// updates block; on a fresh database the deterministic seed is persisted
    /// in the same transaction (mirroring `load_settings`).
    pub fn load_update(&self, db: &AppDatabase) -> Result<AppUpdateSnapshotDto> {
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start app update load transaction")?;
            let updates = ensure_updates_state(&transaction, &now)?;
            let snapshot = project_updates_snapshot(&updates)?;
            transaction
                .commit()
                .context("commit app update load transaction")?;
            Ok(snapshot)
        })
    }

    /// Runs the deterministic update check (Task 10.2.1), mirroring the Mock
    /// store's `checkForUpdates` exactly: bump the update revision by one,
    /// stamp `checked_at`, and transition the status (`ready` stays ready at
    /// progress 100; current >= latest moves to `up-to-date` with no release;
    /// otherwise `available`). Stale revisions fail atomically.
    pub fn check_for_updates(
        &self,
        db: &AppDatabase,
        input: AppUpdateCommandInputDto,
    ) -> Result<AppUpdateSnapshotDto> {
        validate_app_update_command(&input)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start app update check transaction")?;
            let updates = ensure_updates_state(&transaction, &now)?;
            let settings = load_settings_state(&transaction)
                .context("app settings state missing after app update seed")?
                .unwrap_or_else(seed_settings_state);
            assert_update_revision(&updates.revision, input.expected_revision)?;
            let mut next = updates.clone();
            next.revision += 1;
            apply_update_check(&mut next, &now)?;
            validate_app_updates_state(&next)?;
            persist_state(&transaction, &settings, &next, &now)?;
            let snapshot = project_updates_snapshot(&next)?;
            transaction
                .commit()
                .context("commit app update check transaction")?;
            Ok(snapshot)
        })
    }

    /// Downloads the deterministic update (Task 10.2.1), mirroring the Mock
    /// store's `downloadUpdate` exactly: requires `available` with a release,
    /// then transitions to `ready` (progress 100 + `downloaded_at`). Stale
    /// revisions and unavailable downloads fail atomically.
    pub fn download_update(
        &self,
        db: &AppDatabase,
        input: AppUpdateCommandInputDto,
    ) -> Result<AppUpdateSnapshotDto> {
        validate_app_update_command(&input)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start app update download transaction")?;
            let updates = ensure_updates_state(&transaction, &now)?;
            let settings = load_settings_state(&transaction)
                .context("app settings state missing after app update seed")?
                .unwrap_or_else(seed_settings_state);
            assert_update_revision(&updates.revision, input.expected_revision)?;
            let mut next = updates.clone();
            next.revision += 1;
            apply_update_download(&mut next, &now)?;
            validate_app_updates_state(&next)?;
            persist_state(&transaction, &settings, &next, &now)?;
            let snapshot = project_updates_snapshot(&next)?;
            transaction
                .commit()
                .context("commit app update download transaction")?;
            Ok(snapshot)
        })
    }

    /// Restores the deterministic seed state. Idempotent: clearing and
    /// re-seeding produces the same state on every call, mirroring the Mock
    /// store's `reset()` (src/mocks/MockAppSettingsStore.ts). Test/fixture
    /// boundary, not an IPC command.
    pub fn reset(&self, db: &AppDatabase) -> Result<()> {
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start app settings reset transaction")?;
            transaction
                .execute("DELETE FROM app_settings_state", [])
                .context("clear app settings state for reset")?;
            transaction
                .execute("DELETE FROM proxy_credential", [])
                .context("clear proxy credential for reset")?;
            transaction
                .commit()
                .context("commit app settings reset transaction")?;
            Ok(())
        })
    }
}

impl Default for AppSettingsStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/appSettings.ts)
// ===========================================================================

fn validate_app_settings_mutation(input: &AppSettingsMutationInputDto) -> Result<()> {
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
fn validate_network_mutation(input: &AppSettingsMutationInputDto) -> Result<()> {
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
fn apply_app_settings_action(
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
fn apply_network_action(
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
fn resolve_effective_theme(theme: &str) -> String {
    if theme == "system" {
        "light".to_owned()
    } else {
        theme.to_owned()
    }
}

fn assert_revision(current: &i64, expected: i64) -> Result<()> {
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
fn validate_app_update_command(input: &AppUpdateCommandInputDto) -> Result<()> {
    if input.expected_revision < 1 {
        return validation("expectedRevision", "Expected revision must be positive");
    }
    Ok(())
}

/// Mirrors the Mock store's stale-revision check: `expectedRevision` must
/// equal the current update revision.
fn assert_update_revision(current: &i64, expected: i64) -> Result<()> {
    if *current != expected {
        return validation("expectedRevision", "App update revision is stale");
    }
    Ok(())
}

/// Mirrors `MockAppSettingsStore.checkForUpdates` exactly (the revision bump
/// happens in the store method): stamp `checked_at`; a `ready` download keeps
/// progress 100; a current version not lower than the latest moves to
/// `up-to-date` with no release; otherwise stay `available` at progress 0.
fn apply_update_check(next: &mut AppUpdatesState, now: &str) -> Result<()> {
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
fn apply_update_download(next: &mut AppUpdatesState, now: &str) -> Result<()> {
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
fn compare_app_versions(left: &str, right: &str) -> i64 {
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

fn version_parts(version: &str) -> Vec<i64> {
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
fn is_canonical_iso_timestamp(value: &str) -> bool {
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
fn app_update_capabilities() -> AppUpdateCapabilitiesDto {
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
fn ensure_settings_state(connection: &Transaction<'_>, now: &str) -> Result<AppSettingsState> {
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
fn load_settings_state(connection: &Connection) -> Result<Option<AppSettingsState>> {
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
fn ensure_updates_state(connection: &Transaction<'_>, now: &str) -> Result<AppUpdatesState> {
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
fn load_or_seed_updates_state(connection: &Transaction<'_>) -> Result<AppUpdatesState> {
    if let Some(updates) = load_updates_state(connection)? {
        return Ok(updates);
    }
    let updates = seed_app_updates_state();
    validate_app_updates_state(&updates)?;
    Ok(updates)
}

/// Reads the reserved App Updates block; returns None when the singleton row
/// is absent (lazy seed path).
fn load_updates_state(connection: &Connection) -> Result<Option<AppUpdatesState>> {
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
fn persist_state(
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
fn upsert_proxy_credential(transaction: &Transaction<'_>, password: &str, now: &str) -> Result<()> {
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
fn delete_proxy_credential(transaction: &Transaction<'_>) -> Result<()> {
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

fn seed_settings_state() -> AppSettingsState {
    AppSettingsState {
        revision: 1,
        theme: "system".to_owned(),
        effective_theme: resolve_effective_theme("system"),
        language: "zh-CN".to_owned(),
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
fn seed_app_updates_state() -> AppUpdatesState {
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

fn validate_app_settings_state(state: &AppSettingsState) -> Result<()> {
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
fn validate_app_network(network: &AppNetworkSettingsDto) -> Result<()> {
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

fn validate_app_about(about: &AppAboutInfoDto) -> Result<()> {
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
fn validate_app_updates_state(state: &AppUpdatesState) -> Result<()> {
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
fn validate_app_update_release(release: &AppUpdateReleaseDto) -> Result<()> {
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

fn validate_app_settings_snapshot(snapshot: &AppSettingsSnapshotDto) -> Result<()> {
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

fn project_settings_snapshot(state: &AppSettingsState) -> Result<AppSettingsSnapshotDto> {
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
fn validate_app_update_snapshot(snapshot: &AppUpdateSnapshotDto) -> Result<()> {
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
fn project_updates_snapshot(state: &AppUpdatesState) -> Result<AppUpdateSnapshotDto> {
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
fn app_settings_capabilities() -> AppSettingsCapabilitiesDto {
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

fn bounded_text(value: &str, maximum_length: usize) -> bool {
    !value.is_empty() && value == value.trim() && utf16_len(value) <= maximum_length
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn iso_millis_z(value: &DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

#[cfg(test)]
mod tests {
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
        assert_eq!(settings.language, "zh-CN");
        assert!(settings.general.restore_last_session);
        assert!(settings.general.desktop_notifications);
        assert!(!settings.general.confirm_before_quit);
        assert_eq!(settings.about.product_name, "NonaCode");
        assert_eq!(settings.about.version, "0.1.0");
        assert_eq!(settings.about.channel, "stable");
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
        assert_eq!(snapshot.language, "zh-CN");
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
}
