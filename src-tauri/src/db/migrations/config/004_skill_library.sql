CREATE TABLE IF NOT EXISTS skill_library_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    catalog_revision INTEGER NOT NULL CHECK (catalog_revision >= 1),
    updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0)
);

CREATE TABLE IF NOT EXISTS skill_library_entry_state (
    skill_id TEXT PRIMARY KEY CHECK (
        length(trim(skill_id)) > 0 AND length(skill_id) <= 96
    ),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    content_fingerprint TEXT NOT NULL CHECK (
        length(content_fingerprint) = 16
    ),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    installed_at TEXT NOT NULL CHECK (length(trim(installed_at)) > 0),
    updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0)
);

INSERT INTO skill_library_state (singleton_id, catalog_revision, updated_at)
VALUES (1, 1, '1970-01-01T00:00:00.000Z');

