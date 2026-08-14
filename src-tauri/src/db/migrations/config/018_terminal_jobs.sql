-- Terminal And Background Job supervisor state (Task 9.1.1). Per-workspace
-- aggregate in the config database: one row per workspace path key holding
-- independent optimistic-lock revisions for the Terminal and Background Job
-- contracts plus their JSON state blocks. The row shape mirrors the shared
-- Mock aggregate (src/mocks/MockTerminalJobsStore.ts) and the TypeScript
-- domain (src/domain/terminalJobs.ts): sessions and jobs are stored as closed
-- JSON snapshots that round-trip the wire DTOs exactly.
--
-- The store seeds lazily on first access: the '/mock/workspace' path receives
-- the rich fixture mirroring src/mocks/fixtures/terminalJobsFixtures.ts
-- verbatim (like the ClawHub lazy seed in migration 017), and every other
-- workspace starts with empty state (revision 1). The workspace path key is
-- the platform-normalized key from services/workspace/path.rs, so the same
-- absolute workspace shares one row regardless of separator/case spelling.
--
-- This table persists the deterministic simulated supervisor state only; no
-- OS process or PTY is ever spawned (hostExecution stays disabled). Rows are
-- plain data records and reopen deterministically after an app restart.

CREATE TABLE IF NOT EXISTS terminal_jobs_workspace_state (
    workspace_path_key TEXT PRIMARY KEY CHECK (
        workspace_path_key = trim(workspace_path_key)
        AND length(workspace_path_key) BETWEEN 1 AND 4096
    ),
    terminal_revision INTEGER NOT NULL CHECK (terminal_revision >= 1),
    jobs_revision INTEGER NOT NULL CHECK (jobs_revision >= 1),
    terminal_json TEXT NOT NULL CHECK (json_valid(terminal_json)),
    jobs_json TEXT NOT NULL CHECK (json_valid(jobs_json)),
    updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0)
);
