CREATE TABLE IF NOT EXISTS subagentIdentity (
    id TEXT PRIMARY KEY,
    parent_conversation_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subagentIdentity_parent_conversation_id
    ON subagentIdentity(parent_conversation_id);
