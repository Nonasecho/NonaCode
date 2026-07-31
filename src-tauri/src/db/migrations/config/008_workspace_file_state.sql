-- Per-workspace file tree revision counter (Task 4.1.1).
-- The file tree and workspace documents live on the real filesystem; only the
-- optimistic-concurrency revision is persisted here. One row per workspace,
-- keyed by the platform-normalized workspace path key used by
-- workspace_project.path_key. A workspace without a row is revision 1: the row
-- is written by the first mutation, so reading a tree never writes.

CREATE TABLE IF NOT EXISTS workspace_file_state (
    workspace_path_key TEXT PRIMARY KEY CHECK (length(trim(workspace_path_key)) > 0),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1)
);
