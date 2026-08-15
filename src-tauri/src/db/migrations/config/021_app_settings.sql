-- App settings aggregate (Task 10.1.1). Application-scoped singleton
-- aggregate in the config database: one row (singleton_id = 1) holding two
-- independent optimistic-lock revisions plus two JSON state blocks — one for
-- the persisted AppSettings snapshot (revision + theme/effectiveTheme/
-- language/general/about) and one reserved for the Task 10.2.1 appUpdates
-- slot (revision + AppUpdate snapshot). The row shape mirrors the shared Mock
-- aggregate (src/mocks/MockAppSettingsStore.ts), which owns both the settings
-- and the update snapshot in one store, and the TypeScript domain
-- (src/domain/appSettings.ts).
--
-- The store seeds lazily on first access with the fixture mirroring
-- src/mocks/fixtures/appSettingsFixtures.ts verbatim (revision 1 for both
-- blocks). The contract has no workspace parameter, so the aggregate is a
-- singleton: application scope, no workspace path key.
--
-- The updates block is reserved for Task 10.2.1: no IPC command exposes it in
-- this slice, but the shared store shape guarantees 10.2.1 can add
-- load/check/download commands without a schema change. This table persists
-- configuration records only; it never applies themes, sends desktop
-- notifications, or touches the host updater.

CREATE TABLE IF NOT EXISTS app_settings_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    settings_revision INTEGER NOT NULL CHECK (settings_revision >= 1),
    updates_revision INTEGER NOT NULL CHECK (updates_revision >= 1),
    settings_json TEXT NOT NULL CHECK (json_valid(settings_json)),
    updates_json TEXT NOT NULL CHECK (json_valid(updates_json)),
    updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0)
);
