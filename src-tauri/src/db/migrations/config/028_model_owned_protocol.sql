-- Migration 028: protocol ownership moves from Provider to Model.
--
-- Final schema:
--   provider_model_provider: no protocol column at all;
--   provider_model_model.protocol: TEXT NOT NULL, CHECK limited to the three
--   stable serialization values.
--
-- Backfill policy (§4.2 of the archived protocol-ownership plan): the old Provider
-- protocol is deliberately NOT consulted — no COALESCE, no bulk copy. Models
-- that already carry an explicit valid protocol are preserved here in SQL.
-- Models whose protocol is NULL are salvaged by the Rust hook attached to
-- this migration, which consults the locked v1 catalog snapshot; anything the
-- catalog cannot resolve is dropped and a dangling default reference is
-- cleared. Providers, base URLs and credentials always survive.

CREATE TABLE provider_model_provider__migration028 AS
    SELECT id, sort_order, kind, display_name, base_url,
           credential_status, credential_source, credential_updated_at
    FROM provider_model_provider;

CREATE TABLE provider_model_model__migration028 AS
    SELECT id, provider_id, sort_order, label, description,
           context_window, max_tokens, enabled, protocol
    FROM provider_model_model;

CREATE TABLE provider_model_settings_state__migration028 AS
    SELECT singleton_id, revision, default_model_id
    FROM provider_model_settings_state;

CREATE TABLE provider_credential__migration028 AS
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
    protocol TEXT NOT NULL CHECK (
        protocol IN ('openai-completions', 'openai-responses', 'anthropic-messages')
    ),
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

-- Providers survive unchanged; the retired protocol column is simply not
-- carried over.
INSERT INTO provider_model_provider (
    id, sort_order, kind, display_name, base_url,
    credential_status, credential_source, credential_updated_at
)
SELECT id, sort_order, kind, display_name, base_url,
       credential_status, credential_source, credential_updated_at
FROM provider_model_provider__migration028;

-- Models with an explicit valid protocol round-trip verbatim. NULL-protocol
-- models wait for the Rust hook's catalog backfill; the shadow table stays
-- alive until the hook has decided their fate.
INSERT INTO provider_model_model (
    id, provider_id, sort_order, label, description,
    context_window, max_tokens, enabled, protocol
)
SELECT id, provider_id, sort_order, label, description,
       context_window, max_tokens, enabled, protocol
FROM provider_model_model__migration028
WHERE protocol IN ('openai-completions', 'openai-responses', 'anthropic-messages');

-- The default is preserved only when its model already carries an explicit
-- protocol; the hook restores defaults whose model is salvaged by the catalog.
INSERT INTO provider_model_settings_state (singleton_id, revision, default_model_id)
SELECT singleton_id, revision,
       CASE
           WHEN default_model_id IN (SELECT id FROM provider_model_model) THEN default_model_id
           ELSE NULL
       END
FROM provider_model_settings_state__migration028;

INSERT INTO provider_credential (provider_id, ciphertext, nonce, updated_at)
SELECT provider_id, ciphertext, nonce, updated_at
FROM provider_credential__migration028;
