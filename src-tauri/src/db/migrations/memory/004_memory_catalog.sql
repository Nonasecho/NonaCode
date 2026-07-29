-- Additive columns the Memory domain needs that were absent from the v3 schema.
-- id/revision/workspace_path/review_status/confidence_auto_downgraded are projected
-- alongside the existing slug-keyed metadata; the singleton catalog_revision counter
-- tracks membership-changing mutations.

ALTER TABLE memory_meta ADD COLUMN id TEXT NOT NULL DEFAULT '';
ALTER TABLE memory_meta ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE memory_meta ADD COLUMN workspace_path TEXT;
ALTER TABLE memory_meta ADD COLUMN review_status TEXT NOT NULL DEFAULT 'reviewed';
ALTER TABLE memory_meta ADD COLUMN confidence_auto_downgraded INTEGER NOT NULL DEFAULT 0;

-- Backfill the generated id from the slug for any pre-existing rows so every memory
-- remains addressable through the domain identifier grammar after upgrade.
UPDATE memory_meta SET id = slug WHERE id = '';

CREATE TABLE IF NOT EXISTS memory_catalog_state (
    key TEXT PRIMARY KEY DEFAULT 'singleton',
    catalog_revision INTEGER NOT NULL DEFAULT 1
);

INSERT INTO memory_catalog_state (key, catalog_revision)
    VALUES ('singleton', 1)
    ON CONFLICT(key) DO NOTHING;
