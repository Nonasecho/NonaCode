CREATE VIRTUAL TABLE IF NOT EXISTS chatHistorySegmentFts USING fts5(
    conversation_id UNINDEXED,
    segment_index UNINDEXED,
    segment_id UNINDEXED,
    title,
    cwd,
    body,
    created_at UNINDEXED,
    updated_at UNINDEXED,
    tokenize='trigram'
);
