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

/// Language enum (mirrors `AppLanguage`; `system` resolves to a concrete locale
/// in the frontend presentation layer).
const LANGUAGES: [&str; 3] = ["system", "zh-CN", "en-US"];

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
pub(crate) struct AppSettingsState {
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
pub(crate) struct AppUpdatesState {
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

#[path = "store_tail.rs"]
mod tail;
pub(crate) use self::tail::*;

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;



