ALTER TABLE chatHistory ADD COLUMN preview TEXT NOT NULL DEFAULT '';

ALTER TABLE chatHistory ADD COLUMN unread_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS chatHistoryActiveConversation (
    cwd_key TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES chatHistory(id) ON DELETE CASCADE
);
