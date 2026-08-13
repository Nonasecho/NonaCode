-- Migration 016: Chat Turn Queue (Task 5.2.1)
-- Persisted, resumable FIFO queue of chat turns per workspace+conversation.
-- State machine: queued -> sending -> (complete = remove | block = blocked).
-- The queue holds at most one `sending` item per (cwd_key, conversation_id)
-- scope; `claim_next` enforces that atomically inside a single transaction.
-- `paused` is a separate scope-level flag consulted by claim_next so that a
-- blocked queue stops dispatching until the caller resumes it.

CREATE TABLE IF NOT EXISTS chat_turn_queue (
    id TEXT PRIMARY KEY,
    cwd_key TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    content TEXT NOT NULL,
    context_json TEXT NOT NULL,
    estimated_tokens INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'queued',
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_turn_queue_scope_status
    ON chat_turn_queue(cwd_key, conversation_id, status);

CREATE TABLE IF NOT EXISTS chat_turn_queue_paused (
    cwd_key TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (cwd_key, conversation_id)
);
