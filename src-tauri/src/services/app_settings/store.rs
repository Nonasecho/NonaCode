//! App settings store (Task 10.1.1).
//!
//! Application-scoped singleton aggregate in the config database (migration
//! 021) with two independent optimistic-lock revisions, mirroring the shared
//! Mock store (src/mocks/MockAppSettingsStore.ts) and the TypeScript domain
//! (src/domain/appSettings.ts): a persisted settings snapshot (revision +
//! theme/effectiveTheme/language/general/about) and a reserved App Updates
//! snapshot for Task 10.2.1. Each block has its own revision; the contract has
//! no workspace parameter, so the aggregate is a singleton (application
//! scope).
//!
//! The contract methods are `loadSettings`/`mutateSettings` (commands
//! `app_settings_load`/`mutate_settings`). The five mutation actions mirror the
//! domain exactly — `set-theme`/`set-language`/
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
//! Unknown/new fields follow the domain validator semantics (R3): unknown
//! top-level fields in the persisted JSON blocks are ignored on read (serde
//! default), matching `appSettingsSnapshotValidationError`, which only checks
//! the known keys; capabilities are code-owned constants projected at read, so
//! no unknown capability key can enter the snapshot (fail-closed, matching the
//! domain's exact-key `sameCapabilities` rule). Mutation DTOs likewise ignore
//! unknown extra fields while rejecting unknown actions.
//!
//! The store persists configuration records only: it never applies themes,
//! sends desktop notifications, or touches the host updater. The App Updates
//! block is reserved (dormant) for Task 10.2.1 — no IPC command exposes it in
//! this slice, matching the shared Mock store shape where one store owns both
//! snapshots.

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

/// Theme enum (mirrors `AppTheme` in src/domain/appSettings.ts).
const THEMES: [&str; 3] = ["system", "light", "dark"];

/// Effective theme enum (mirrors `AppEffectiveTheme`).
const EFFECTIVE_THEMES: [&str; 2] = ["light", "dark"];

/// Language enum (mirrors `AppLanguage`).
const LANGUAGES: [&str; 2] = ["zh-CN", "en-US"];

/// Release channel enum (mirrors `AppReleaseChannel`).
const RELEASE_CHANNELS: [&str; 3] = ["stable", "beta", "dev"];

/// The five domain mutation actions (mirrors `AppSettingsMutationInput`).
const SET_THEME: &str = "set-theme";
const SET_LANGUAGE: &str = "set-language";
const SET_RESTORE_LAST_SESSION: &str = "set-restore-last-session";
const SET_DESKTOP_NOTIFICATIONS: &str = "set-desktop-notifications";
const SET_CONFIRM_BEFORE_QUIT: &str = "set-confirm-before-quit";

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
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppGeneralSettingsDto {
    pub restore_last_session: bool,
    pub desktop_notifications: bool,
    pub confirm_before_quit: bool,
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettingsMutationInputDto {
    pub action: String,
    pub expected_revision: i64,
    pub theme: Option<String>,
    pub language: Option<String>,
    pub enabled: Option<bool>,
}

/// Reserved App Updates capabilities (mirrors `APP_UPDATE_CAPABILITIES`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateCapabilitiesDto {
    pub check: String,
    pub download: String,
}

/// Reserved App Update release (mirrors `AppUpdateRelease`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateReleaseDto {
    pub version: String,
    pub name: String,
    pub notes: String,
    pub published_at: String,
    pub size_label: String,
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
}

/// Reserved App Updates aggregate for Task 10.2.1: one optimistic-lock
/// revision plus the deterministic update snapshot. Dormant in this slice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppUpdatesState {
    revision: i64,
    capabilities: AppUpdateCapabilitiesDto,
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
            apply_app_settings_action(&mut next, &input)?;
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
        _ => validation("action", "App settings mutation action is invalid"),
    }
}

/// Applies the action to a clone of the current state without bumping the
/// revision (mirrors the Mock store's switch on `input.action`). Unknown extra
/// fields on a known action are ignored, exactly like the domain validator.
fn apply_app_settings_action(
    next: &mut AppSettingsState,
    input: &AppSettingsMutationInputDto,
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
        _ => return validation("action", "App settings mutation action is invalid"),
    }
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

/// Loads the reserved App Updates block, or seeds it when the singleton row
/// does not exist yet. Mirrors the Mock store, which constructs both snapshots
/// in its constructor.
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
    }
}

/// Reserved App Updates seed for Task 10.2.1, mirroring
/// `createAppUpdateFixture` verbatim. Dormant: no command reads it back in
/// this slice, but the shared row shape reserves the slot.
fn seed_app_updates_state() -> AppUpdatesState {
    AppUpdatesState {
        revision: 1,
        capabilities: AppUpdateCapabilitiesDto {
            check: "simulated".to_owned(),
            download: "simulated".to_owned(),
        },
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

fn validate_app_updates_state(state: &AppUpdatesState) -> Result<()> {
    if state.revision < 1 {
        return validation("snapshot", "App updates revision must be positive");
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
    };
    validate_app_settings_snapshot(&snapshot)?;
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
        }
    }

    fn theme_mutation(expected_revision: i64, theme: &str) -> AppSettingsMutationInputDto {
        AppSettingsMutationInputDto {
            action: SET_THEME.to_owned(),
            expected_revision,
            theme: Some(theme.to_owned()),
            language: None,
            enabled: None,
        }
    }

    fn language_mutation(expected_revision: i64, language: &str) -> AppSettingsMutationInputDto {
        AppSettingsMutationInputDto {
            action: SET_LANGUAGE.to_owned(),
            expected_revision,
            theme: None,
            language: Some(language.to_owned()),
            enabled: None,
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
}
