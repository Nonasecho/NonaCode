CREATE TABLE IF NOT EXISTS memory_meta (
    slug TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    scope TEXT NOT NULL,
    description TEXT,
    confidence TEXT NOT NULL,
    body_path TEXT NOT NULL,
    source_quote TEXT,
    reasoning TEXT,
    supersedes TEXT,
    conflicts_with TEXT,
    aliases TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memory_meta_scope_type_updated_at
    ON memory_meta(scope, type, updated_at DESC);
