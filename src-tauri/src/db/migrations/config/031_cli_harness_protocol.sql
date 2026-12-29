-- Migration 031: widen model-owned protocol allow-list to support external
-- local coding CLI harnesses (`claude-code-cli`, `codex-cli`).
--
-- Dependent tables (`provider_model_settings_state` and `provider_model_role`)
-- hold foreign keys to `provider_model_model(id)`, so they are snapshotted and
-- restored in the same transaction to keep foreign_keys=ON satisfied without
-- losing default or role bindings.

CREATE TABLE provider_model_model__migration031 AS
    SELECT id, provider_id, sort_order, label, description,
           context_window, max_tokens, enabled, protocol, temperature, top_p
    FROM provider_model_model;

CREATE TABLE provider_model_settings_state__migration031 AS
    SELECT singleton_id, revision, default_model_id
    FROM provider_model_settings_state;

CREATE TABLE provider_model_role__migration031 AS
    SELECT role, model_id
    FROM provider_model_role;

DROP TABLE provider_model_role;
DROP TABLE provider_model_settings_state;
DROP TABLE provider_model_model;

CREATE TABLE provider_model_model (
    id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
    provider_id TEXT NOT NULL,
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    label TEXT NOT NULL CHECK (length(trim(label)) > 0),
    description TEXT NOT NULL,
    context_window INTEGER,
    max_tokens INTEGER,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    protocol TEXT NOT NULL CHECK (
        protocol IN (
            'openai-completions',
            'openai-responses',
            'anthropic-messages',
            'claude-code-cli',
            'codex-cli'
        )
    ),
    temperature REAL,
    top_p REAL,
    FOREIGN KEY (provider_id) REFERENCES provider_model_provider(id) ON DELETE CASCADE,
    UNIQUE (provider_id, sort_order)
);

CREATE INDEX idx_provider_model_model_provider_order
    ON provider_model_model(provider_id, sort_order);

CREATE TABLE provider_model_settings_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    default_model_id TEXT,
    FOREIGN KEY (default_model_id) REFERENCES provider_model_model(id) ON DELETE RESTRICT
);

CREATE TABLE provider_model_role (
    role TEXT PRIMARY KEY CHECK (
        role IN ('judge', 'direct', 'plan', 'execute', 'review', 'search')
    ),
    model_id TEXT NOT NULL,
    FOREIGN KEY (model_id) REFERENCES provider_model_model(id) ON DELETE CASCADE
);

INSERT INTO provider_model_model (
    id, provider_id, sort_order, label, description,
    context_window, max_tokens, enabled, protocol, temperature, top_p
)
SELECT id, provider_id, sort_order, label, description,
       context_window, max_tokens, enabled, protocol, temperature, top_p
FROM provider_model_model__migration031;

INSERT INTO provider_model_settings_state (singleton_id, revision, default_model_id)
SELECT singleton_id, revision, default_model_id
FROM provider_model_settings_state__migration031;

INSERT INTO provider_model_role (role, model_id)
SELECT role, model_id
FROM provider_model_role__migration031;

DROP TABLE provider_model_role__migration031;
DROP TABLE provider_model_settings_state__migration031;
DROP TABLE provider_model_model__migration031;
