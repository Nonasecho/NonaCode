-- Memory Organizer settings singleton + run history (Task 3.2.1).
-- Settings mirror the agent_settings_state singleton shape. Run history stores
-- each run as a document_json blob (the full MemoryOrganizerRunDetail) plus the
-- only columns listHistory needs to filter/sort without parsing JSON (status,
-- started_at). Task 3.2.2 (runNow/apply) writes runs into this table without a
-- further migration; readRun deserializes document_json.

CREATE TABLE IF NOT EXISTS memory_organizer_settings (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    model_id TEXT,
    model_provider_id TEXT,
    model_label TEXT,
    frequency TEXT NOT NULL CHECK (frequency IN ('none', 'daily', 'weekly')),
    local_time TEXT NOT NULL CHECK (length(trim(local_time)) > 0),
    weekday INTEGER,
    target_scope TEXT NOT NULL CHECK (target_scope IN ('all', 'global', 'projects', 'current-project')),
    mode TEXT NOT NULL CHECK (mode IN ('conservative', 'standard', 'aggressive')),
    next_run_at TEXT,
    CHECK (
        (frequency = 'weekly' AND weekday IS NOT NULL AND weekday BETWEEN 0 AND 6)
        OR (frequency <> 'weekly' AND weekday IS NULL)
    ),
    CHECK (
        -- A null model is allowed regardless of enabled (the model-required gate
        -- belongs to runNow in Task 3.2.2); model columns are all-or-nothing.
        (model_id IS NULL AND model_provider_id IS NULL AND model_label IS NULL)
        OR (model_id IS NOT NULL AND model_provider_id IS NOT NULL AND model_label IS NOT NULL)
    )
);

INSERT INTO memory_organizer_settings (
    singleton_id, revision, enabled,
    model_id, model_provider_id, model_label,
    frequency, local_time, weekday, target_scope, mode, next_run_at
) VALUES (1, 1, 0, NULL, NULL, NULL, 'none', '09:30', NULL, 'all', 'standard', NULL)
ON CONFLICT(singleton_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS memory_organizer_run (
    id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
    status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
    started_at TEXT NOT NULL CHECK (length(trim(started_at)) > 0),
    document_json TEXT NOT NULL CHECK (length(trim(document_json)) > 0)
);

CREATE INDEX IF NOT EXISTS idx_memory_organizer_run_status_started
    ON memory_organizer_run (status, started_at DESC);

CREATE TABLE IF NOT EXISTS memory_organizer_history_state (
    key TEXT PRIMARY KEY DEFAULT 'singleton',
    history_revision INTEGER NOT NULL CHECK (history_revision >= 1)
);

INSERT INTO memory_organizer_history_state (key, history_revision)
VALUES ('singleton', 1)
ON CONFLICT(key) DO NOTHING;
