CREATE TABLE IF NOT EXISTS chatHistorySegment (
    conversation_id TEXT NOT NULL,
    segment_index INTEGER NOT NULL,
    segment_id TEXT NOT NULL,
    summary_json TEXT,
    messages_json TEXT NOT NULL,
    message_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (conversation_id, segment_index),
    UNIQUE (conversation_id, segment_id),
    FOREIGN KEY (conversation_id) REFERENCES chatHistory(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_chatHistorySegment_conversation_updated_at
    ON chatHistorySegment(conversation_id, updated_at DESC);
