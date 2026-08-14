-- Stage Workflow is per-workspace. State is seeded lazily on first access by
-- the store (default 4-stage fixture), so this migration only declares schema.
-- Mirrors the 003_agent_settings.sql aggregate shape but keyed on
-- workspace_path_key instead of a global singleton.

CREATE TABLE IF NOT EXISTS stage_workflow_state (
    workspace_path_key TEXT PRIMARY KEY CHECK (length(trim(workspace_path_key)) > 0),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1)
);

CREATE TABLE IF NOT EXISTS stage_workflow_stage (
    id TEXT NOT NULL CHECK (length(trim(id)) > 0),
    workspace_path_key TEXT NOT NULL,
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    required INTEGER NOT NULL CHECK (required IN (0, 1)),
    label TEXT NOT NULL CHECK (length(trim(label)) > 0),
    description TEXT NOT NULL,
    preferred_model_id TEXT NOT NULL CHECK (length(trim(preferred_model_id)) > 0),
    PRIMARY KEY (workspace_path_key, id),
    FOREIGN KEY (workspace_path_key) REFERENCES stage_workflow_state(workspace_path_key) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_stage_workflow_stage_order
    ON stage_workflow_stage(workspace_path_key, sort_order);

CREATE TABLE IF NOT EXISTS stage_workflow_stage_skill (
    stage_id TEXT NOT NULL,
    workspace_path_key TEXT NOT NULL,
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    skill_id TEXT NOT NULL CHECK (length(trim(skill_id)) > 0),
    PRIMARY KEY (stage_id, skill_id),
    FOREIGN KEY (workspace_path_key, stage_id)
        REFERENCES stage_workflow_stage(workspace_path_key, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_stage_workflow_stage_skill_stage
    ON stage_workflow_stage_skill(workspace_path_key, stage_id, sort_order);
