CREATE TABLE IF NOT EXISTS agent_settings_template (
    id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
    sort_order INTEGER NOT NULL UNIQUE CHECK (sort_order >= 0),
    kind TEXT NOT NULL CHECK (kind IN ('orchestrator', 'subagent')),
    origin TEXT NOT NULL CHECK (origin IN ('built-in', 'custom')),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
    role TEXT NOT NULL CHECK (length(trim(role)) > 0),
    description TEXT NOT NULL,
    instructions TEXT NOT NULL CHECK (length(trim(instructions)) > 0),
    preferred_model_id TEXT NOT NULL CHECK (length(trim(preferred_model_id)) > 0)
);

CREATE TABLE IF NOT EXISTS agent_settings_route (
    id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
    sort_order INTEGER NOT NULL UNIQUE CHECK (sort_order >= 0),
    label TEXT NOT NULL CHECK (length(trim(label)) > 0),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    source_agent_id TEXT NOT NULL,
    target_agent_id TEXT NOT NULL,
    trigger_policy TEXT NOT NULL CHECK (trigger_policy IN ('explicit', 'confirm')),
    CHECK (source_agent_id <> target_agent_id),
    FOREIGN KEY (source_agent_id) REFERENCES agent_settings_template(id) ON DELETE RESTRICT,
    FOREIGN KEY (target_agent_id) REFERENCES agent_settings_template(id) ON DELETE RESTRICT,
    UNIQUE (source_agent_id, target_agent_id)
);

CREATE INDEX IF NOT EXISTS idx_agent_settings_route_order
    ON agent_settings_route(sort_order);

CREATE TABLE IF NOT EXISTS agent_settings_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    default_orchestrator_id TEXT NOT NULL,
    FOREIGN KEY (default_orchestrator_id) REFERENCES agent_settings_template(id) ON DELETE RESTRICT
);

INSERT INTO agent_settings_template (
    id, sort_order, kind, origin, enabled, display_name, role,
    description, instructions, preferred_model_id
) VALUES
    ('orchestrator-main', 0, 'orchestrator', 'built-in', 1,
     'Nona Orchestrator', 'Coordinates work and delegates focused tasks',
     'The primary identity for planning handoffs.',
     'Clarify the objective, keep the main conversation responsive, and delegate only explicit work.',
     'claude-sonnet'),
    ('research-specialist', 1, 'subagent', 'built-in', 1,
     'Research Specialist', 'Collects source-backed technical evidence',
     'A read-only specialist for focused investigation.',
     'Return concise findings with precise source locations and separate facts from inferences.',
     'gemini-pro'),
    ('implementation-specialist', 2, 'subagent', 'built-in', 1,
     'Implementation Specialist', 'Turns an approved design into scoped code changes',
     'A coding identity for scoped implementation; delegation simulation never executes it.',
     'Follow the active task boundary, preserve unrelated work, and return verifiable changes.',
     'gpt-5-codex'),
    ('review-specialist', 3, 'subagent', 'built-in', 0,
     'Review Specialist', 'Audits behavior, regressions, and missing evidence',
     'A disabled fixture that demonstrates unavailable delegation routes.',
     'Lead with reproducible findings and verify every claim against the current diff.',
     'claude-sonnet'),
    ('release-notes-specialist', 4, 'subagent', 'custom', 1,
     'Release Notes Specialist', 'Summarizes user-visible changes for a release',
     'An editable and removable custom identity fixture.',
     'Describe only verified changes and keep internal implementation details concise.',
     'gpt-5-codex');

INSERT INTO agent_settings_state (singleton_id, revision, default_orchestrator_id)
VALUES (1, 1, 'orchestrator-main');

INSERT INTO agent_settings_route (
    id, sort_order, label, enabled, source_agent_id, target_agent_id, trigger_policy
) VALUES
    ('route-research', 0, 'Research handoff', 1,
     'orchestrator-main', 'research-specialist', 'confirm'),
    ('route-implementation', 1, 'Implementation handoff', 1,
     'orchestrator-main', 'implementation-specialist', 'explicit'),
    ('route-review', 2, 'Review handoff', 0,
     'orchestrator-main', 'review-specialist', 'confirm');
