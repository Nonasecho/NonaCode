-- Cron run history (Task 7.2.1). Global singleton aggregate in the config
-- database: the contract load() has no workspace parameter, so run history
-- lives in one state row (historyRevision) plus per-run rows. Runs snapshot
-- the task id and task revision at execution time so history stays frozen
-- even after the task is later updated or deleted; there is deliberately no
-- foreign key to cron_task, matching the Mock store where deleting a task
-- keeps its run history.
--
-- Execution is simulated (host/network/model disabled): logs_json, result_json
-- and failure_json carry the code-owned projection produced by the store,
-- mirroring src/domain/cronRun.ts (projectCronRunOutcome). handoff_json is a
-- reserved nullable column for Task 7.2.2 (Cron Chat Handoff) and stays NULL
-- in this task.
--
-- Seed rows mirror src/mocks/fixtures/cronRunFixtures.ts so the Mock and the
-- real history start from the same state.

CREATE TABLE IF NOT EXISTS cron_run_history_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    history_revision INTEGER NOT NULL CHECK (history_revision >= 1)
);

CREATE TABLE IF NOT EXISTS cron_run (
    id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
    task_id TEXT NOT NULL CHECK (length(trim(task_id)) > 0),
    task_revision INTEGER NOT NULL CHECK (task_revision >= 1),
    attempt INTEGER NOT NULL CHECK (attempt >= 1),
    trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'retry')),
    retry_of TEXT CHECK (retry_of IS NULL OR length(trim(retry_of)) > 0),
    status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
    started_at TEXT NOT NULL CHECK (length(trim(started_at)) > 0),
    completed_at TEXT NOT NULL CHECK (length(trim(completed_at)) > 0),
    duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
    logs_json TEXT NOT NULL CHECK (json_valid(logs_json)),
    result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
    failure_json TEXT CHECK (failure_json IS NULL OR json_valid(failure_json)),
    handoff_json TEXT CHECK (handoff_json IS NULL OR json_valid(handoff_json))
);

CREATE INDEX IF NOT EXISTS idx_cron_run_task_completed ON cron_run (task_id, completed_at DESC);
CREATE INDEX IF NOT EXISTS idx_cron_run_status_completed ON cron_run (status, completed_at DESC);

INSERT INTO cron_run_history_state (singleton_id, history_revision) VALUES (1, 1);

INSERT INTO cron_run (
    id, task_id, task_revision, attempt, trigger, retry_of, status,
    started_at, completed_at, duration_ms, logs_json, result_json, failure_json, handoff_json
) VALUES
('cron-run-prompt-1', 'cron-prompt-review', 1, 1, 'manual', NULL, 'succeeded',
 '2026-07-17T16:00:00.000Z', '2026-07-17T16:00:00.000Z', 16,
 '[{"timestamp":"2026-07-17T16:00:00.000Z","level":"info","message":"Mock Prompt action is ready for conversation handoff."}]',
 '{"kind":"prompt","handoffAvailable":true,"summary":"Prompt accepted by the Mock runtime; assistant execution remains disabled."}',
 NULL, NULL),
('cron-run-http-1', 'cron-http-summary', 1, 1, 'manual', NULL, 'failed',
 '2026-07-17T09:15:00.000Z', '2026-07-17T09:15:00.000Z', 24,
 '[{"timestamp":"2026-07-17T09:15:00.000Z","level":"warn","message":"Mock HTTP action failed without network access."}]',
 NULL,
 '{"code":"SIMULATED_HTTP_FAILURE","message":"The Mock HTTP action was rejected without contacting the configured endpoint.","retryable":true}',
 NULL),
('cron-run-bash-1', 'cron-workspace-check', 1, 1, 'manual', NULL, 'succeeded',
 '2026-07-17T08:30:00.000Z', '2026-07-17T08:30:00.000Z', 18,
 '[{"timestamp":"2026-07-17T08:30:00.000Z","level":"info","message":"Mock Bash action completed without host execution."}]',
 '{"kind":"bash","exitCode":0,"summary":"Mock Bash action completed in 18 ms."}',
 NULL, NULL);
