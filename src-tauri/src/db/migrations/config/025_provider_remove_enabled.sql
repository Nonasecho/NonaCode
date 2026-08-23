-- Provider availability is determined by configuration and enabled Models;
-- Provider-level enabled state is no longer persisted.

CREATE TABLE provider_model_provider__migration025 AS
    SELECT id, sort_order, kind, display_name, base_url, protocol,
           credential_status, credential_source, credential_updated_at
    FROM provider_model_provider;

CREATE TABLE provider_model_model__migration025 AS
    SELECT id, provider_id, sort_order, label, description,
           context_window, max_tokens, enabled
    FROM provider_model_model;

CREATE TABLE provider_model_settings_state__migration025 AS
    SELECT singleton_id, revision, default_model_id
    FROM provider_model_settings_state;

CREATE TABLE provider_credential__migration025 AS
    SELECT provider_id, ciphertext, nonce, updated_at
    FROM provider_credential;

DROP TABLE provider_credential;
DROP TABLE provider_model_settings_state;
DROP TABLE provider_model_model;
DROP TABLE provider_model_provider;

CREATE TABLE provider_model_provider (
    id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
    sort_order INTEGER NOT NULL UNIQUE CHECK (sort_order >= 0),
    kind TEXT NOT NULL CHECK (kind IN ('built-in', 'custom')),
    display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
    base_url TEXT NOT NULL CHECK (length(trim(base_url)) > 0),
    protocol TEXT NOT NULL DEFAULT 'openai-completions'
        CHECK (protocol IN ('openai-completions', 'openai-responses', 'anthropic-messages')),
    credential_status TEXT NOT NULL CHECK (
        credential_status IN ('missing', 'configured', 'needs-attention')
    ),
    credential_source TEXT CHECK (
        credential_source IS NULL
        OR credential_source IN ('fixture', 'mock-entry', 'mock-import', 'keystore')
    ),
    credential_updated_at TEXT,
    CHECK (
        (credential_status = 'missing' AND credential_source IS NULL AND credential_updated_at IS NULL)
        OR (credential_status <> 'missing' AND credential_source IS NOT NULL AND credential_updated_at IS NOT NULL)
    )
);

CREATE TABLE provider_model_model (
    id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
    provider_id TEXT NOT NULL,
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    label TEXT NOT NULL CHECK (length(trim(label)) > 0),
    description TEXT NOT NULL,
    context_window INTEGER,
    max_tokens INTEGER,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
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

CREATE TABLE provider_credential (
    provider_id TEXT PRIMARY KEY REFERENCES provider_model_provider(id) ON DELETE CASCADE,
    ciphertext BLOB NOT NULL,
    nonce BLOB NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT INTO provider_model_provider (
    id, sort_order, kind, display_name, base_url, protocol,
    credential_status, credential_source, credential_updated_at
)
SELECT id, sort_order, kind, display_name, base_url, protocol,
       credential_status, credential_source, credential_updated_at
FROM provider_model_provider__migration025;

INSERT INTO provider_model_model (
    id, provider_id, sort_order, label, description, context_window, max_tokens, enabled
)
SELECT id, provider_id, sort_order, label, description, context_window, max_tokens, enabled
FROM provider_model_model__migration025;

INSERT INTO provider_model_settings_state (singleton_id, revision, default_model_id)
SELECT singleton_id, revision, default_model_id
FROM provider_model_settings_state__migration025;

INSERT INTO provider_credential (provider_id, ciphertext, nonce, updated_at)
SELECT provider_id, ciphertext, nonce, updated_at
FROM provider_credential__migration025;

DROP TABLE provider_model_provider__migration025;
DROP TABLE provider_model_model__migration025;
DROP TABLE provider_model_settings_state__migration025;
DROP TABLE provider_credential__migration025;
