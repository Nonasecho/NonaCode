-- Migration 018: Pipeline lifecycle state keyed by pipeline (Task 6.4.1).
--
-- The lifecycle table tracks the domain phase machine (idle / executing /
-- reviewing / rejected / retrying / completed / applied) with an optimistic
-- revision per pipeline. Rows are lazily seeded from the ledger for pipelines
-- created before this table landed; the ledger remains the source of truth and
-- this table only adds the phase projection, so no ledger data is rewritten.

CREATE TABLE IF NOT EXISTS pipeline_lifecycle (
    pipeline_id TEXT PRIMARY KEY,
    cwd_key TEXT NOT NULL,
    phase TEXT NOT NULL CHECK (
        phase IN ('idle', 'executing', 'reviewing', 'rejected', 'retrying', 'completed', 'applied')
    ),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    active_stage_id TEXT,
    rejection_reason TEXT,
    applied_at TEXT,
    FOREIGN KEY (pipeline_id) REFERENCES pipeline_ledger(pipeline_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pipeline_lifecycle_cwd_key
    ON pipeline_lifecycle(cwd_key);
