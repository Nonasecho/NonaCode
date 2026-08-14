-- Cron task catalog (Task 7.1.1). Global singleton aggregate in the config
-- database: the contract load() has no workspace parameter, so the catalog
-- lives in one state row plus per-task rows. The catalog revision locks
-- membership mutations (create/delete); each task's revision locks target
-- mutations (update/enable/disable), matching the Mock store's double
-- optimistic lock and the TypeScript domain (src/domain/cronTask.ts).
--
-- Seed rows mirror src/mocks/fixtures/cronTaskFixtures.ts so the Mock and the
-- real catalog start from the same state. next_run_at values are the exact
-- croner projections from the fixture reference date (UTC, no DST), asserted
-- by the store tests.

CREATE TABLE IF NOT EXISTS cron_task_catalog_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    catalog_revision INTEGER NOT NULL CHECK (catalog_revision >= 1)
);

CREATE TABLE IF NOT EXISTS cron_task (
    id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    description TEXT CHECK (description IS NULL OR length(trim(description)) > 0),
    cron_expression TEXT NOT NULL CHECK (length(trim(cron_expression)) > 0),
    remaining_runs INTEGER CHECK (remaining_runs IS NULL OR remaining_runs >= 0),
    next_run_at TEXT CHECK (next_run_at IS NULL OR length(trim(next_run_at)) > 0),
    created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
    updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
    kind TEXT NOT NULL CHECK (kind IN ('bash', 'http', 'prompt')),
    script TEXT CHECK (script IS NULL OR length(trim(script)) > 0),
    working_directory TEXT
        CHECK (working_directory IS NULL OR length(trim(working_directory)) > 0),
    method TEXT CHECK (method IS NULL OR method IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')),
    url TEXT CHECK (url IS NULL OR length(trim(url)) > 0),
    headers_json TEXT CHECK (headers_json IS NULL OR json_valid(headers_json)),
    body TEXT,
    prompt TEXT CHECK (prompt IS NULL OR length(trim(prompt)) > 0)
);

INSERT INTO cron_task_catalog_state (singleton_id, catalog_revision) VALUES (1, 1);

INSERT INTO cron_task (
    id, revision, enabled, name, description, cron_expression, remaining_runs,
    next_run_at, created_at, updated_at, kind, script, working_directory,
    method, url, headers_json, body, prompt
) VALUES
('cron-workspace-check', 1, 1, 'Workspace health check',
 'A finite Bash configuration for deterministic workspace checks.',
 '*/30 * * * *', 6, '2026-07-18T00:30:00.000Z',
 '2026-07-17T08:00:00.000Z', '2026-07-17T08:00:00.000Z',
 'bash',
 'pnpm check:hardcoding
pnpm exec tsc --noEmit --pretty false',
 '/workspace/nona', NULL, NULL, NULL, NULL, NULL),
('cron-http-summary', 1, 0, 'Fixture summary request',
 'An unlimited HTTP configuration kept disabled by default.',
 '15 9 * * MON-FRI', NULL, NULL,
 '2026-07-17T09:00:00.000Z', '2026-07-17T09:00:00.000Z',
 'http', NULL, NULL, 'POST', 'https://fixtures.invalid/api/summary',
 '[{"name":"Content-Type","value":"application/json"},{"name":"X-Fixture-Token","value":"fixture-private-value"}]',
 '{"scope":"workspace"}', NULL),
('cron-prompt-review', 1, 0, 'Review prompt handoff',
 'An exhausted Prompt configuration retained for inspection.',
 '0 16 * * FRI', 0, NULL,
 '2026-07-17T10:00:00.000Z', '2026-07-17T10:00:00.000Z',
 'prompt', NULL, '/workspace/nona', NULL, NULL, NULL, NULL,
 'Review the current workspace changes and summarize unresolved risks.');
