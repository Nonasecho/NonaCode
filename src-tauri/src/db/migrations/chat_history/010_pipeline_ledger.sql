CREATE TABLE IF NOT EXISTS pipeline_ledger (
    pipeline_id TEXT PRIMARY KEY,
    cwd TEXT NOT NULL,
    task_summary TEXT NOT NULL,
    pipeline_status TEXT NOT NULL,
    stages_snapshot_json TEXT,
    created_at TEXT NOT NULL,
    finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_pipeline_ledger_cwd_status_created_at
    ON pipeline_ledger(cwd, pipeline_status, created_at DESC);
