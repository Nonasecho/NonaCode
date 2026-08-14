-- Execution Policy is per-workspace. State is seeded lazily on first access by
-- the store (default fixture preferences), so this migration only declares
-- schema. One preference's multiple paths become multiple rows sharing the
-- stage_id; a stage without an explicit preference keeps no rows and projects
-- to the readonly/none/empty default. Mirrors the 010_stage_workflow.sql
-- per-workspace aggregate shape.

CREATE TABLE IF NOT EXISTS execution_policy_state (
    workspace_path_key TEXT PRIMARY KEY CHECK (length(trim(workspace_path_key)) > 0),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1)
);

CREATE TABLE IF NOT EXISTS execution_policy_preference (
    workspace_path_key TEXT NOT NULL,
    stage_id TEXT NOT NULL CHECK (length(trim(stage_id)) > 0),
    mode TEXT NOT NULL CHECK (mode IN ('readonly', 'worktree')),
    apply_policy TEXT NOT NULL CHECK (apply_policy IN ('none', 'explicit', 'auto')),
    allowed_output_path TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    PRIMARY KEY (workspace_path_key, stage_id, allowed_output_path),
    FOREIGN KEY (workspace_path_key) REFERENCES execution_policy_state(workspace_path_key) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_execution_policy_preference_stage
    ON execution_policy_preference(workspace_path_key, stage_id, sort_order);
