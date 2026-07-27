CREATE TABLE IF NOT EXISTS provider_model_provider (
    id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
    sort_order INTEGER NOT NULL UNIQUE CHECK (sort_order >= 0),
    kind TEXT NOT NULL CHECK (kind IN ('built-in', 'custom')),
    display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
    base_url TEXT NOT NULL CHECK (length(trim(base_url)) > 0),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    credential_status TEXT NOT NULL CHECK (
        credential_status IN ('missing', 'configured', 'needs-attention')
    ),
    credential_source TEXT CHECK (
        credential_source IS NULL
        OR credential_source IN ('fixture', 'mock-entry', 'mock-import')
    ),
    credential_updated_at TEXT,
    CHECK (
        (credential_status = 'missing' AND credential_source IS NULL AND credential_updated_at IS NULL)
        OR (credential_status <> 'missing' AND credential_source IS NOT NULL AND credential_updated_at IS NOT NULL)
    )
);

CREATE TABLE IF NOT EXISTS provider_model_model (
    id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
    provider_id TEXT NOT NULL,
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    label TEXT NOT NULL CHECK (length(trim(label)) > 0),
    description TEXT NOT NULL,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    FOREIGN KEY (provider_id) REFERENCES provider_model_provider(id) ON DELETE CASCADE,
    UNIQUE (provider_id, sort_order)
);

CREATE INDEX IF NOT EXISTS idx_provider_model_model_provider_order
    ON provider_model_model(provider_id, sort_order);

CREATE TABLE IF NOT EXISTS provider_model_settings_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    default_model_id TEXT NOT NULL,
    FOREIGN KEY (default_model_id) REFERENCES provider_model_model(id) ON DELETE RESTRICT
);

INSERT INTO provider_model_provider (
    id, sort_order, kind, display_name, base_url, enabled,
    credential_status, credential_source, credential_updated_at
) VALUES
    ('anthropic', 0, 'built-in', 'Anthropic', 'https://api.anthropic.com', 1,
     'configured', 'fixture', '2026-07-18T08:00:00.000Z'),
    ('openai', 1, 'built-in', 'OpenAI', 'https://api.openai.com/v1', 1,
     'needs-attention', 'fixture', '2026-07-18T08:05:00.000Z'),
    ('google', 2, 'built-in', 'Google', 'https://generativelanguage.googleapis.com', 1,
     'missing', NULL, NULL),
    ('local-gateway', 3, 'custom', 'Local Gateway', 'http://127.0.0.1:11434/v1', 0,
     'missing', NULL, NULL);

INSERT INTO provider_model_model (
    id, provider_id, sort_order, label, description, enabled
) VALUES
    ('claude-sonnet', 'anthropic', 0, 'Claude Sonnet',
     'Balanced reasoning and implementation', 1),
    ('claude-opus', 'anthropic', 1, 'Claude Opus',
     'Deep analysis for complex changes', 0),
    ('gpt-5-codex', 'openai', 0, 'GPT-5 Codex',
     'Code-focused agent work', 1),
    ('gemini-pro', 'google', 0, 'Gemini Pro',
     'Long-context analysis', 1),
    ('local-code', 'local-gateway', 0, 'Local Code',
     'Offline-compatible coding fixture', 1);

INSERT INTO provider_model_settings_state (singleton_id, revision, default_model_id)
VALUES (1, 1, 'claude-sonnet');
