CREATE TABLE __nonacode_m014_chatHistoryMessageFts_rows (
    source_rowid INTEGER PRIMARY KEY,
    conversation_id,
    segment_index,
    segment_id,
    message_index,
    message_id,
    role,
    title,
    cwd,
    body,
    created_at,
    updated_at
);

INSERT INTO __nonacode_m014_chatHistoryMessageFts_rows (
    source_rowid,
    conversation_id,
    segment_index,
    segment_id,
    message_index,
    message_id,
    role,
    title,
    cwd,
    body,
    created_at,
    updated_at
)
SELECT
    rowid,
    conversation_id,
    segment_index,
    segment_id,
    message_index,
    message_id,
    role,
    title,
    cwd,
    body,
    created_at,
    updated_at
FROM chatHistoryMessageFts;

DROP TABLE chatHistoryMessageFts;

CREATE VIRTUAL TABLE chatHistoryMessageFts USING fts5(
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

INSERT INTO chatHistoryMessageFts (
    rowid,
    conversation_id,
    segment_index,
    segment_id,
    message_index,
    message_id,
    role,
    title,
    cwd,
    cwd_key,
    body,
    created_at,
    updated_at
)
SELECT
    rows.source_rowid,
    rows.conversation_id,
    rows.segment_index,
    rows.segment_id,
    rows.message_index,
    rows.message_id,
    rows.role,
    rows.title,
    rows.cwd,
    history.cwd_key,
    rows.body,
    rows.created_at,
    rows.updated_at
FROM __nonacode_m014_chatHistoryMessageFts_rows rows
LEFT JOIN chatHistory history ON history.id = rows.conversation_id;

DROP TABLE __nonacode_m014_chatHistoryMessageFts_rows;
