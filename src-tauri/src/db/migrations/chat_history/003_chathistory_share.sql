CREATE TABLE IF NOT EXISTS chatHistoryShare (
    conversation_id TEXT PRIMARY KEY,
    share_token TEXT NOT NULL UNIQUE,
    shared_at TEXT NOT NULL,
    expires_at TEXT,
    FOREIGN KEY (conversation_id) REFERENCES chatHistory(id) ON DELETE CASCADE
);
