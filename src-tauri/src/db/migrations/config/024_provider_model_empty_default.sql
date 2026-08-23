-- "No Provider configured" becomes a legal state.
--
-- (a) provider_model_settings_state.default_model_id becomes nullable so a
--     database with zero Models can still hold the singleton state row.
--     SQLite cannot ALTER a column's NOT NULL constraint, so the table is
--     backed up, dropped, recreated, and restored. Only this table is
--     rebuilt: it is the end of the FK chain (it references
--     provider_model_model, nothing references it).
-- (b) The Provider/Model fixtures seeded by migration 002 are removed so a
--     fresh install starts empty. The delete is conservative: a seed Provider
--     is kept when the user has stored a credential for it in
--     provider_credential, because that is the only durable signal that the
--     Provider was actually configured.

CREATE TABLE provider_model_settings_state__migration024 AS
    SELECT singleton_id, revision, default_model_id
    FROM provider_model_settings_state;

DROP TABLE provider_model_settings_state;

CREATE TABLE provider_model_settings_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    default_model_id TEXT,
    FOREIGN KEY (default_model_id) REFERENCES provider_model_model(id) ON DELETE RESTRICT
);

INSERT INTO provider_model_settings_state (singleton_id, revision, default_model_id)
SELECT singleton_id, revision, default_model_id
FROM provider_model_settings_state__migration024;

DROP TABLE provider_model_settings_state__migration024;

-- The seed Providers that were never given a credential.
CREATE TEMP TABLE provider_model_seed__migration024 AS
    SELECT id FROM provider_model_provider
    WHERE id IN ('anthropic', 'openai', 'google', 'local-gateway')
      AND id NOT IN (SELECT provider_id FROM provider_credential);

-- Release the RESTRICT foreign key before the referenced Models disappear.
UPDATE provider_model_settings_state
SET default_model_id = NULL
WHERE default_model_id IN (
    SELECT id FROM provider_model_model
    WHERE provider_id IN (SELECT id FROM provider_model_seed__migration024)
);

DELETE FROM provider_model_model
WHERE provider_id IN (SELECT id FROM provider_model_seed__migration024);

DELETE FROM provider_model_provider
WHERE id IN (SELECT id FROM provider_model_seed__migration024);

DROP TABLE provider_model_seed__migration024;

-- Belt and braces: never leave a default pointing at a missing Model.
UPDATE provider_model_settings_state
SET default_model_id = NULL
WHERE default_model_id IS NOT NULL
  AND default_model_id NOT IN (SELECT id FROM provider_model_model);
