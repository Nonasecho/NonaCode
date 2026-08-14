-- Message Bus and Todo share one per-workspace execution coordination
-- aggregate. State is seeded lazily on first access by the store (the fixture
-- messages and Todo items), so this migration only declares schema. Mirrors
-- the 010_stage_workflow.sql / 011_execution_policy.sql per-workspace shape.
--
-- Message rows embed the frozen source/target identity snapshots captured at
-- send time (agent id/kind/display name/role), matching the Mock store where a
-- later Agent catalog rename or disable never rewrites history.

CREATE TABLE IF NOT EXISTS execution_coordination_message_state (
    workspace_path_key TEXT PRIMARY KEY CHECK (length(trim(workspace_path_key)) > 0),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1)
);

CREATE TABLE IF NOT EXISTS execution_coordination_message (
    workspace_path_key TEXT NOT NULL,
    id TEXT NOT NULL CHECK (length(trim(id)) > 0),
    sent_at TEXT NOT NULL CHECK (length(trim(sent_at)) > 0),
    source_agent_id TEXT NOT NULL CHECK (length(trim(source_agent_id)) > 0),
    source_kind TEXT NOT NULL CHECK (source_kind IN ('orchestrator', 'subagent')),
    source_display_name TEXT NOT NULL CHECK (length(trim(source_display_name)) > 0),
    source_role TEXT NOT NULL CHECK (length(trim(source_role)) > 0),
    target_agent_id TEXT NOT NULL CHECK (length(trim(target_agent_id)) > 0),
    target_kind TEXT NOT NULL CHECK (target_kind IN ('orchestrator', 'subagent')),
    target_display_name TEXT NOT NULL CHECK (length(trim(target_display_name)) > 0),
    target_role TEXT NOT NULL CHECK (length(trim(target_role)) > 0),
    body TEXT NOT NULL CHECK (length(trim(body)) > 0),
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    PRIMARY KEY (workspace_path_key, id),
    FOREIGN KEY (workspace_path_key)
        REFERENCES execution_coordination_message_state(workspace_path_key) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_execution_coordination_message_order
    ON execution_coordination_message(workspace_path_key, sort_order);

CREATE TABLE IF NOT EXISTS execution_coordination_todo_state (
    workspace_path_key TEXT PRIMARY KEY CHECK (length(trim(workspace_path_key)) > 0),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1)
);

CREATE TABLE IF NOT EXISTS execution_coordination_todo_item (
    workspace_path_key TEXT NOT NULL,
    id TEXT NOT NULL CHECK (length(trim(id)) > 0),
    title TEXT NOT NULL CHECK (length(trim(title)) > 0),
    description TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'in-progress', 'completed', 'cancelled')),
    created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
    updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    PRIMARY KEY (workspace_path_key, id),
    FOREIGN KEY (workspace_path_key)
        REFERENCES execution_coordination_todo_state(workspace_path_key) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_execution_coordination_todo_order
    ON execution_coordination_todo_item(workspace_path_key, sort_order);
