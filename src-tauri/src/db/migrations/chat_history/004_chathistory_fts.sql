CREATE VIRTUAL TABLE IF NOT EXISTS chatHistoryMessageFts USING fts5(
    conversation_id UNINDEXED,
    segment_index UNINDEXED,
    segment_id UNINDEXED,
    message_index UNINDEXED,
    message_id UNINDEXED,
    role UNINDEXED,
    title,
    cwd,
    cwd_key UNINDEXED,
    body,
    created_at UNINDEXED,
    updated_at UNINDEXED,
    tokenize='trigram'
);

CREATE TABLE IF NOT EXISTS chatHistoryFtsSegmentIndex (
    conversation_id TEXT NOT NULL,
    segment_index INTEGER NOT NULL,
    segment_updated_at TEXT NOT NULL,
    conversation_updated_at TEXT NOT NULL,
    indexed_at TEXT NOT NULL,
    PRIMARY KEY (conversation_id, segment_index)
);
