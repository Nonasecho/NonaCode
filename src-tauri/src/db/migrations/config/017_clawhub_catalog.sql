-- ClawHub catalog cache (Task 8.3.1). Global singleton aggregate in the config
-- database: one state row (catalog revision) plus one row per catalog entry and
-- one detail-content row per entry. The catalog revision locks detail reads and
-- mutations, matching the Mock store (src/mocks/MockClawHubStore.ts).
--
-- The migration only creates the schema; the store lazily seeds the fixture
-- rows (idempotent, mirroring src/mocks/fixtures/clawHubFixtures.ts exactly) on
-- first access, so the Mock and the real catalog start from the same state and
-- there is no runtime network pull. The CHECK constraints are a schema-level
-- backstop (SQLite length() counts characters); the store enforces the same
-- invariants with typed errors using UTF-16 code-unit bounds like the domain.

CREATE TABLE IF NOT EXISTS clawhub_catalog_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    catalog_revision INTEGER NOT NULL CHECK (catalog_revision >= 1)
);

CREATE TABLE IF NOT EXISTS clawhub_catalog_entry (
    id TEXT PRIMARY KEY CHECK (
        id = trim(id)
        AND length(id) BETWEEN 1 AND 96
        AND id GLOB '[a-z0-9._:-]*'
    ),
    sort_order INTEGER NOT NULL CHECK (sort_order >= 1),
    slug TEXT NOT NULL CHECK (
        slug = trim(slug) AND length(slug) BETWEEN 1 AND 96
    ),
    name TEXT NOT NULL CHECK (
        name = trim(name) AND length(name) BETWEEN 1 AND 120
    ),
    publisher TEXT NOT NULL CHECK (
        publisher = trim(publisher) AND length(publisher) BETWEEN 1 AND 120
    ),
    summary TEXT NOT NULL CHECK (
        summary = trim(summary) AND length(summary) BETWEEN 1 AND 500
    ),
    tags_json TEXT NOT NULL CHECK (json_valid(tags_json)),
    versions_json TEXT NOT NULL CHECK (json_valid(versions_json)),
    latest_version TEXT NOT NULL CHECK (
        latest_version = trim(latest_version)
        AND length(latest_version) BETWEEN 1 AND 48
    ),
    updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
    downloads INTEGER NOT NULL CHECK (downloads >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_clawhub_entry_slug ON clawhub_catalog_entry(slug);
CREATE UNIQUE INDEX IF NOT EXISTS idx_clawhub_entry_name ON clawhub_catalog_entry(name COLLATE NOCASE);
CREATE UNIQUE INDEX IF NOT EXISTS idx_clawhub_entry_order ON clawhub_catalog_entry(sort_order);

CREATE TABLE IF NOT EXISTS clawhub_detail_content (
    entry_id TEXT PRIMARY KEY REFERENCES clawhub_catalog_entry(id) ON DELETE CASCADE,
    description TEXT NOT NULL CHECK (
        description = trim(description) AND length(description) BETWEEN 1 AND 4000
    ),
    markdown TEXT NOT NULL CHECK (
        markdown = trim(markdown) AND length(markdown) BETWEEN 1 AND 24000
    )
);
