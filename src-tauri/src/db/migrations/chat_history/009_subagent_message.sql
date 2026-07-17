CREATE TABLE IF NOT EXISTS subagentMessage (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    parent_conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    body TEXT NOT NULL,
    tool_name TEXT,
    metadata_json TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subagentMessage_parent_conversation_id
    ON subagentMessage(parent_conversation_id);

CREATE INDEX IF NOT EXISTS idx_subagentMessage_run_created_at
    ON subagentMessage(run_id, created_at);
