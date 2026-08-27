-- App-level network proxy credential (application settings, network block).
--
-- proxy_credential holds the AES-256-GCM ciphertext + nonce for the custom
-- proxy password, mirroring provider_credential. It is a standalone singleton
-- (no FK to app_settings_state): the settings row is lazily seeded, so a hard
-- FK would force insert ordering for no integrity gain. The credential state
-- (status/updatedAt) lives in the settings_json network block, exactly like
-- provider credential columns mirror provider_credential rows.
CREATE TABLE IF NOT EXISTS proxy_credential (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    ciphertext BLOB NOT NULL,
    nonce BLOB NOT NULL,
    updated_at TEXT NOT NULL
);
