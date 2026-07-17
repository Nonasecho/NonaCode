ALTER TABLE chatHistory ADD COLUMN cwd_key TEXT;

CREATE INDEX IF NOT EXISTS idx_chatHistory_cwd_key_updated_at
    ON chatHistory(cwd_key, updated_at DESC);

ALTER TABLE pipeline_ledger ADD COLUMN cwd_key TEXT;

CREATE INDEX IF NOT EXISTS idx_pipeline_ledger_cwd_key_status_created_at
    ON pipeline_ledger(cwd_key, pipeline_status, created_at DESC);
