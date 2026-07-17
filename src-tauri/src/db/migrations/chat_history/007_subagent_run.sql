CREATE TABLE IF NOT EXISTS subagentRun (
    id TEXT PRIMARY KEY,
    parent_conversation_id TEXT NOT NULL,
    identity_id TEXT,
    provider_id TEXT,
    model TEXT,
    workdir TEXT,
    worktree_root TEXT,
    branch_name TEXT,
    mode TEXT NOT NULL,
    apply_policy TEXT,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    summary TEXT,
    error TEXT
);

CREATE INDEX IF NOT EXISTS idx_subagentRun_parent_conversation_id
    ON subagentRun(parent_conversation_id);

CREATE INDEX IF NOT EXISTS idx_subagentRun_status_started_at
    ON subagentRun(status, started_at DESC);
