-- Migration 017: Chat Context Checkpoint (Task 5.4.1)
-- Persisted compaction checkpoints per workspace+conversation scope. Each row
-- records one compaction flight: the generation it advanced to, the message
-- boundary it compacted through, the before/after token counts, the LLM
-- summary (or fallback template), and the 6-source snapshot captured at
-- compaction time. The `status` column drives the state machine
-- (compacting -> completed | failed); `generation` is monotonic per scope and
-- must equal (completed_count + 1) for the latest checkpoint.

CREATE TABLE IF NOT EXISTS chat_context_checkpoint (
    id TEXT PRIMARY KEY,
    cwd_key TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    generation INTEGER NOT NULL,
    trigger TEXT NOT NULL,
    status TEXT NOT NULL,
    compacted_through_sequence INTEGER NOT NULL,
    before_tokens INTEGER NOT NULL,
    after_tokens INTEGER,
    summary TEXT,
    retained_facts_json TEXT,
    sources_json TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    error TEXT
);

CREATE INDEX IF NOT EXISTS idx_chat_context_checkpoint_scope
    ON chat_context_checkpoint(cwd_key, conversation_id, generation);
