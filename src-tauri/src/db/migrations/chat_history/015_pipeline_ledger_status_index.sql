-- Migration 015: Add single-column index on pipeline_ledger.pipeline_status
-- Accelerates skill-library binding lookups that filter active pipelines with
-- `WHERE pipeline_status IN (?, ?, ?)` and previously did a full table scan
-- because the existing composite indexes lead with cwd / cwd_key.

CREATE INDEX IF NOT EXISTS idx_pipeline_ledger_pipeline_status
    ON pipeline_ledger(pipeline_status);
