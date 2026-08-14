-- MCP Server catalog (Task 8.2.1). Global singleton aggregate in the config
-- database: one state row (catalog revision) plus one row per server. The
-- catalog revision locks membership mutations (create/delete) and the server
-- revision locks target mutations (update/delete), matching the dual
-- optimistic-lock model of the Mock store (src/mocks/MockMcpServerStore.ts)
-- and the TypeScript domain (src/domain/mcpServer.ts).
--
-- Seed rows mirror src/mocks/fixtures/mcpServerFixtures.ts exactly so the
-- Mock and the real catalog start from the same state. transport_kind selects
-- the row shape: stdio rows carry command/arguments/working_directory/
-- environment_json while streamable-http/sse rows carry url/headers_json; the
-- CHECK constraints are a schema-level backstop and the store enforces the
-- same invariants with typed errors.
--
-- lifecycle_status/health_status persist the domain statuses even though
-- process lifecycle is Task 8.2.2; last_test_json / last_diagnostics_json /
-- tools_revision / tools_json are reserved columns that 8.2.2 fills. 8.2.1
-- seeds the diagnostic/test metadata so load() round-trips the Mock fixture.

CREATE TABLE IF NOT EXISTS mcp_server_catalog_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    catalog_revision INTEGER NOT NULL CHECK (catalog_revision >= 1)
);

CREATE TABLE IF NOT EXISTS mcp_server (
    id TEXT PRIMARY KEY CHECK (
        id = trim(id)
        AND length(id) BETWEEN 1 AND 96
        AND id GLOB '[a-z0-9._:-]*'
    ),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    sort_order INTEGER NOT NULL CHECK (sort_order >= 1),
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    description TEXT CHECK (
        description IS NULL OR (length(trim(description)) BETWEEN 1 AND 1000)
    ),
    source_entry_id TEXT CHECK (
        source_entry_id IS NULL
        OR (length(trim(source_entry_id)) BETWEEN 1 AND 96)
    ),
    transport_kind TEXT NOT NULL CHECK (
        transport_kind IN ('stdio', 'streamable-http', 'sse')
    ),
    command TEXT CHECK (
        command IS NULL OR (length(trim(command)) BETWEEN 1 AND 500)
    ),
    arguments_json TEXT CHECK (arguments_json IS NULL OR json_valid(arguments_json)),
    working_directory TEXT CHECK (
        working_directory IS NULL
        OR (length(trim(working_directory)) BETWEEN 1 AND 4096)
    ),
    environment_json TEXT CHECK (environment_json IS NULL OR json_valid(environment_json)),
    url TEXT CHECK (
        url IS NULL OR (length(trim(url)) BETWEEN 1 AND 2048)
    ),
    headers_json TEXT CHECK (headers_json IS NULL OR json_valid(headers_json)),
    lifecycle_status TEXT NOT NULL CHECK (
        lifecycle_status IN (
            'disabled', 'enabling', 'running', 'disabling', 'restarting', 'error'
        )
    ),
    health_status TEXT NOT NULL CHECK (
        health_status IN ('untested', 'healthy', 'unhealthy')
    ),
    created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
    updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
    last_started_at TEXT CHECK (last_started_at IS NULL OR length(trim(last_started_at)) > 0),
    last_restarted_at TEXT CHECK (
        last_restarted_at IS NULL OR length(trim(last_restarted_at)) > 0
    ),
    last_test_json TEXT CHECK (last_test_json IS NULL OR json_valid(last_test_json)),
    last_diagnostics_json TEXT CHECK (
        last_diagnostics_json IS NULL OR json_valid(last_diagnostics_json)
    ),
    tools_revision INTEGER CHECK (tools_revision IS NULL OR tools_revision >= 1),
    tools_json TEXT CHECK (tools_json IS NULL OR json_valid(tools_json)),
    CHECK (
        (transport_kind = 'stdio' AND command IS NOT NULL AND url IS NULL)
        OR (transport_kind IN ('streamable-http', 'sse') AND url IS NOT NULL AND command IS NULL)
    )
);

INSERT INTO mcp_server_catalog_state (singleton_id, catalog_revision) VALUES (1, 1);

INSERT INTO mcp_server (
    id, revision, sort_order, name, description, source_entry_id,
    transport_kind, command, arguments_json, working_directory, environment_json,
    url, headers_json, lifecycle_status, health_status, created_at, updated_at,
    last_started_at, last_restarted_at, last_test_json, last_diagnostics_json,
    tools_revision, tools_json
) VALUES
('local-fixture', 1, 10, 'Local Fixture Server',
 'A disabled stdio profile ready for deterministic configuration checks.',
 'schema-lens',
 'stdio', 'nona-mcp-fixture', '["serve","--profile","local"]', '/mock/workspace',
 '[{"name":"NONA_PROFILE","status":"configured","updatedAt":"2026-07-17T23:02:00.000Z"},
   {"name":"NONA_CACHE_MODE","status":"needs-attention","updatedAt":"2026-07-17T23:02:00.000Z"}]',
 NULL, NULL, 'disabled', 'untested', '2026-07-17T23:00:00.000Z',
 '2026-07-17T23:30:00.000Z', NULL, NULL, NULL, NULL, NULL, NULL),
('knowledge-stream', 3, 20, 'Knowledge Stream Fixture',
 'A running Streamable HTTP profile with retained health, diagnostics, and multiple discoverable tool definitions.',
 NULL,
 'streamable-http', NULL, NULL, NULL, NULL,
 'https://knowledge-stream.invalid/mcp',
 '[{"name":"Authorization","status":"configured","updatedAt":"2026-07-17T23:02:00.000Z"},
   {"name":"X-Workspace-Mode","status":"configured","updatedAt":"2026-07-17T23:02:00.000Z"}]',
 'running', 'healthy', '2026-07-17T23:00:00.000Z', '2026-07-17T23:30:00.000Z',
 '2026-07-17T23:10:00.000Z', NULL,
 '{"id":"connection-knowledge-1","outcome":"healthy",
   "summary":"The streamable HTTP fixture reports a healthy simulated handshake.",
   "testedAt":"2026-07-17T23:20:00.000Z"}',
 '{"id":"diagnostic-knowledge-1","overallSeverity":"warning",
   "generatedAt":"2026-07-17T23:25:00.000Z","checks":[
     {"id":"knowledge-shape","sortOrder":10,"severity":"pass",
      "summary":"The streamable HTTP fixture shape is valid.",
      "detail":"The intentionally long copy exercises wrapping inside the Server detail panel while remaining fixture-owned, bounded, repeatable, and free of environment or header values."},
     {"id":"knowledge-review","sortOrder":20,"severity":"warning",
      "summary":"Configured header status should be reviewed periodically.",
      "detail":"Only status metadata is retained; the authored header value is never available here."}
   ]}',
 NULL, NULL),
('legacy-events', 2, 30, 'Legacy Events Fixture',
 'A legacy SSE profile in a deterministic error state for recovery and retry coverage.',
 NULL,
 'sse', NULL, NULL, NULL, NULL,
 'https://legacy-events.invalid/events',
 '[{"name":"Authorization","status":"needs-attention","updatedAt":"2026-07-17T23:02:00.000Z"}]',
 'error', 'unhealthy', '2026-07-17T23:00:00.000Z', '2026-07-17T23:40:00.000Z',
 NULL, NULL,
 '{"id":"connection-legacy-1","outcome":"unhealthy",
   "summary":"The legacy SSE fixture reports a deterministic compatibility warning.",
   "testedAt":"2026-07-17T23:40:00.000Z"}',
 '{"id":"diagnostic-legacy-1","overallSeverity":"fail",
   "generatedAt":"2026-07-17T23:40:00.000Z","checks":[
     {"id":"legacy-compatibility","sortOrder":10,"severity":"fail",
      "summary":"The legacy fixture requires attention before enablement.",
      "detail":"The failure is fixture data and does not represent live network or host telemetry."}
   ]}',
 NULL, NULL);
