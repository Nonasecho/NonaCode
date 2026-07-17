CREATE TABLE IF NOT EXISTS workspace_project (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    path TEXT NOT NULL CHECK (length(trim(path)) > 0),
    path_key TEXT NOT NULL UNIQUE CHECK (length(trim(path_key)) > 0),
    kind TEXT NOT NULL CHECK (kind IN ('default', 'managed', 'history')),
    hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
    missing INTEGER NOT NULL DEFAULT 0 CHECK (missing IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_opened_at TEXT,
    history_updated_at TEXT,
    CHECK (kind <> 'default' OR hidden = 0)
);

CREATE INDEX IF NOT EXISTS idx_workspace_project_visible_recent
    ON workspace_project(hidden, last_opened_at DESC, history_updated_at DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS workspace_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    active_workspace_id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (active_workspace_id) REFERENCES workspace_project(id) ON DELETE RESTRICT
);
