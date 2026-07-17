CREATE TABLE IF NOT EXISTS subagentRunSegment (
    run_id TEXT NOT NULL,
    segment_index INTEGER NOT NULL,
    segment_id TEXT NOT NULL,
    messages_json TEXT NOT NULL,
    message_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (run_id, segment_index)
);

CREATE INDEX IF NOT EXISTS idx_subagentRunSegment_run_id
    ON subagentRunSegment(run_id);
