CREATE TABLE IF NOT EXISTS chatHistory (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    model TEXT NOT NULL,
    session_id TEXT,
    cwd TEXT,
    context_meta_json TEXT,
    active_segment_index INTEGER NOT NULL DEFAULT 0,
    total_segment_count INTEGER NOT NULL DEFAULT 0,
    total_message_count INTEGER NOT NULL DEFAULT 0,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    pinned_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chatHistory_cwd_updated_at
    ON chatHistory(cwd, updated_at DESC);
