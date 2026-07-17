CREATE TABLE IF NOT EXISTS pipeline_ledger_entry (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pipeline_id TEXT NOT NULL,
    stage_id TEXT NOT NULL,
    subagent_run_id TEXT,
    provider_id TEXT,
    model TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    outcome TEXT NOT NULL,
    summary TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (pipeline_id) REFERENCES pipeline_ledger(pipeline_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pipeline_ledger_entry_pipeline_started_at
    ON pipeline_ledger_entry(pipeline_id, started_at);

CREATE INDEX IF NOT EXISTS idx_pipeline_ledger_entry_outcome
    ON pipeline_ledger_entry(outcome);
