-- Tunnel state (Task 9.2.1). Per-workspace aggregate in the config database:
-- one row per workspace path key holding the optimistic-lock revision plus the
-- JSON state block. The row shape mirrors the shared Mock aggregate
-- (src/mocks/MockTunnelStore.ts) and the TypeScript domain
-- (src/domain/tunnel.ts): at most one tunnel per workspace
-- (active/stopped/failed) is stored as a closed JSON snapshot that
-- round-trips the wire DTO exactly.
--
-- The store seeds lazily on first access: the '/mock/workspace' path receives
-- the rich fixture mirroring src/mocks/fixtures/tunnelFixtures.ts verbatim
-- (like the Terminal/Jobs lazy seed in migration 018), and every other
-- workspace starts with empty state (revision 1). The workspace path key is
-- the platform-normalized key from services/workspace/path.rs, so the same
-- absolute workspace shares one row regardless of separator/case spelling.
--
-- This table persists the deterministic simulated tunnel state only; no host
-- process or network socket is ever opened (hostExecution and networkExposure
-- stay disabled). Rows are plain data records and reopen deterministically
-- after an app restart.

CREATE TABLE IF NOT EXISTS tunnel_workspace_state (
    workspace_path_key TEXT PRIMARY KEY CHECK (
        workspace_path_key = trim(workspace_path_key)
        AND length(workspace_path_key) BETWEEN 1 AND 4096
    ),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    tunnel_json TEXT NOT NULL CHECK (json_valid(tunnel_json)),
    updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0)
);
