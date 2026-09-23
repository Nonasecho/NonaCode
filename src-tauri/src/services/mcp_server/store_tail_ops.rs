//! Further helpers for `mcp_server`, split out of `store_tail.rs` (#11).
//!
//! Child of `store_tail`; `pub(crate)` keeps the parent glob re-export legal.

use super::*;

pub(crate) fn validate_tool(tool: &McpServerToolDefinitionDto) -> Result<()> {
    if !valid_protocol_id(&tool.id)
        || tool.sort_order < 1
        || tool.name.is_empty()
        || tool.name != tool.name.trim()
        || utf16_len(&tool.name) > MAX_NAME_LENGTH
        || tool.description.is_empty()
        || tool.description != tool.description.trim()
        || utf16_len(&tool.description) > MAX_TOOL_DESCRIPTION_LENGTH
    {
        return validation("snapshot", "MCP Server tool definition is invalid");
    }
    validate_tool_schema(&tool.input_schema)?;
    if let Some(hints) = &tool.hints {
        if hints.read_only && hints.destructive {
            return validation("snapshot", "MCP Server tool hints are inconsistent");
        }
    }
    Ok(())
}

pub(crate) fn validate_tool_schema(schema: &McpServerToolInputSchemaDto) -> Result<()> {
    if schema.schema_type != "object"
        || schema.additional_properties
        || schema.properties.0.len() > MAX_TOOL_PROPERTIES
        || schema.required.len() > MAX_TOOL_PROPERTIES
    {
        return validation("snapshot", "MCP Server tool input schema is invalid");
    }
    let mut property_names = HashSet::new();
    for (name, property) in &schema.properties.0 {
        if !valid_configured_name(name) || !property_names.insert(name.clone()) {
            return validation("snapshot", "MCP Server tool property name is invalid");
        }
        validate_tool_property(property)?;
    }
    let mut required = HashSet::new();
    for name in &schema.required {
        if !property_names.contains(name)
            || !required.insert(name.clone())
            || name.is_empty()
            || utf16_len(name) > MAX_CONFIGURED_NAME_LENGTH
        {
            return validation("snapshot", "MCP Server tool required property is invalid");
        }
    }
    Ok(())
}

pub(crate) fn validate_tool_property(property: &McpServerToolInputPropertyDto) -> Result<()> {
    if !TOOL_PROPERTY_TYPES.contains(&property.property_type.as_str()) {
        return validation("snapshot", "MCP Server tool property type is invalid");
    }
    if let Some(description) = &property.description {
        if description.is_empty()
            || description != description.trim()
            || utf16_len(description) > MAX_TOOL_PROPERTY_DESCRIPTION_LENGTH
        {
            return validation(
                "snapshot",
                "MCP Server tool property description is invalid",
            );
        }
    }
    if let Some(enum_values) = &property.enum_values {
        if property.property_type != "string" || enum_values.len() > MAX_TOOL_ENUM_VALUES {
            return validation("snapshot", "MCP Server tool enum values are invalid");
        }
        let mut seen = HashSet::new();
        for value in enum_values {
            if value.is_empty()
                || utf16_len(value) > MAX_TOOL_ENUM_VALUE_LENGTH
                || !seen.insert(value.clone())
            {
                return validation("snapshot", "MCP Server tool enum value is invalid");
            }
        }
    }
    Ok(())
}

/// Loads the target server and asserts the optimistic server revision, sharing
/// the not-found/stale classification across all Task 8.2.2 operations.
pub(crate) fn require_target(
    connection: &Connection,
    input: &McpServerTargetInputDto,
) -> Result<McpServerDto> {
    let current = load_server(connection, &input.server_id)?
        .ok_or_else(|| ServiceError::not_found("server", "MCP Server was not found"))?;
    if current.revision != input.expected_server_revision {
        return validation("expectedServerRevision", "MCP Server revision is stale");
    }
    Ok(current)
}

pub(crate) fn is_stable_status(status: &str) -> bool {
    matches!(status, "disabled" | "running" | "error")
}

/// Builds the post-lifecycle record (Task 8.2.2): revision + 1, the stable
/// final status, health reset to `untested`, stale test/diagnostic data
/// cleared, and Mock `completeLifecycle` timestamp semantics.
pub(crate) fn lifecycle_record(
    current: &McpServerDto,
    final_status: &str,
    now: &str,
    last_started_at: Option<String>,
    last_restarted_at: Option<String>,
) -> ServerRecord {
    ServerRecord {
        id: current.id.clone(),
        revision: current.revision + 1,
        sort_order: current.sort_order,
        name: current.name.clone(),
        description: current.description.clone(),
        source_entry_id: current.source_entry_id.clone(),
        transport_kind: current.transport.kind().to_owned(),
        command: current.transport.command().map(str::to_owned),
        arguments: current.transport.arguments().to_vec(),
        working_directory: current.transport.working_directory().map(str::to_owned),
        environment: current.transport.environment().to_vec(),
        url: current.transport.url().map(str::to_owned),
        headers: current.transport.headers().to_vec(),
        lifecycle_status: final_status.to_owned(),
        health_status: "untested".to_owned(),
        created_at: current.created_at.clone(),
        updated_at: now.to_owned(),
        last_started_at,
        last_restarted_at,
        last_test: None,
        last_diagnostics: None,
    }
}

pub(crate) fn parse_iso(value: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(value)
        .map(|parsed| parsed.with_timezone(&Utc))
        .unwrap_or_else(|_| DateTime::<Utc>::from_timestamp(0, 0).expect("epoch is valid"))
}

// ===========================================================================
// Persistence helpers
// ===========================================================================

pub(crate) struct ServerRecord {
    pub(crate) id: String,
    pub(crate) revision: i64,
    pub(crate) sort_order: i64,
    pub(crate) name: String,
    pub(crate) description: Option<String>,
    pub(crate) source_entry_id: Option<String>,
    pub(crate) transport_kind: String,
    pub(crate) command: Option<String>,
    pub(crate) arguments: Vec<String>,
    pub(crate) working_directory: Option<String>,
    pub(crate) environment: Vec<McpServerConfiguredValueDto>,
    pub(crate) url: Option<String>,
    pub(crate) headers: Vec<McpServerConfiguredValueDto>,
    pub(crate) lifecycle_status: String,
    pub(crate) health_status: String,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
    pub(crate) last_started_at: Option<String>,
    pub(crate) last_restarted_at: Option<String>,
    pub(crate) last_test: Option<McpServerConnectionTestReceiptDto>,
    pub(crate) last_diagnostics: Option<McpServerDiagnosticReportDto>,
}

impl McpServerTransportDto {
    pub(crate) fn kind(&self) -> &'static str {
        match self {
            Self::Stdio { .. } => "stdio",
            Self::StreamableHttp { .. } => "streamable-http",
            Self::Sse { .. } => "sse",
        }
    }

    pub(crate) fn command(&self) -> Option<&str> {
        match self {
            Self::Stdio { command, .. } => Some(command),
            _ => None,
        }
    }

    pub(crate) fn arguments(&self) -> &[String] {
        match self {
            Self::Stdio { arguments, .. } => arguments,
            _ => &[],
        }
    }

    pub(crate) fn working_directory(&self) -> Option<&str> {
        match self {
            Self::Stdio {
                working_directory, ..
            } => working_directory.as_deref(),
            _ => None,
        }
    }

    pub(crate) fn environment(&self) -> &[McpServerConfiguredValueDto] {
        match self {
            Self::Stdio { environment, .. } => environment,
            _ => &[],
        }
    }

    pub(crate) fn url(&self) -> Option<&str> {
        match self {
            Self::StreamableHttp { url, .. } | Self::Sse { url, .. } => Some(url),
            _ => None,
        }
    }

    pub(crate) fn headers(&self) -> &[McpServerConfiguredValueDto] {
        match self {
            Self::StreamableHttp { headers, .. } | Self::Sse { headers, .. } => headers,
            _ => &[],
        }
    }
}

pub(crate) fn load_snapshot(connection: &Connection) -> Result<CatalogSnapshot> {
    let revision = read_catalog_revision(connection)?;
    let installed_sources = load_installed_sources(connection)?;
    let servers = load_all_servers(connection)?;
    Ok(CatalogSnapshot {
        revision,
        installed_sources,
        servers,
    })
}

pub(crate) fn read_catalog_revision(connection: &Connection) -> Result<i64> {
    Ok(connection
        .query_row(
            "SELECT catalog_revision FROM mcp_server_catalog_state WHERE singleton_id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query MCP Server catalog state")?
        .ok_or_else(|| ServiceError::not_found("catalog", "MCP Server catalog state is missing"))?)
}

pub(crate) fn load_installed_sources(connection: &Connection) -> Result<Vec<McpServerSourceOptionDto>> {
    let mut statement = connection
        .prepare(
            "SELECT id, name, publisher, installed_at
             FROM mcp_hub_entry
             WHERE installation_status = 'installed' AND installed_at IS NOT NULL
             ORDER BY sort_order ASC",
        )
        .context("prepare MCP Hub installed source query")?;
    let sources = statement
        .query_map([], read_source_row)
        .context("query MCP Hub installed sources")?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("collect MCP Hub installed sources")?;
    Ok(sources)
}

pub(crate) fn read_source_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<McpServerSourceOptionDto> {
    Ok(McpServerSourceOptionDto {
        id: row.get(0)?,
        name: row.get(1)?,
        publisher: row.get(2)?,
        installed_at: row.get(3)?,
    })
}

pub(crate) fn load_all_servers(connection: &Connection) -> Result<Vec<McpServerDto>> {
    let mut statement = connection
        .prepare(
            "SELECT id, revision, sort_order, name, description, source_entry_id,
                    transport_kind, command, arguments_json, working_directory,
                    environment_json, url, headers_json, lifecycle_status, health_status,
                    created_at, updated_at, last_started_at, last_restarted_at,
                    last_test_json, last_diagnostics_json
             FROM mcp_server
             ORDER BY sort_order ASC",
        )
        .context("prepare MCP Server query")?;
    let servers = statement
        .query_map([], read_server_row)
        .context("query MCP Servers")?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("collect MCP Servers")?;
    Ok(servers)
}

pub(crate) fn load_server(connection: &Connection, server_id: &str) -> Result<Option<McpServerDto>> {
    let mut statement = connection
        .prepare(
            "SELECT id, revision, sort_order, name, description, source_entry_id,
                    transport_kind, command, arguments_json, working_directory,
                    environment_json, url, headers_json, lifecycle_status, health_status,
                    created_at, updated_at, last_started_at, last_restarted_at,
                    last_test_json, last_diagnostics_json
             FROM mcp_server
             WHERE id = ?1",
        )
        .context("prepare MCP Server query")?;
    let mut rows = statement
        .query_map(params![server_id], read_server_row)
        .context("query MCP Server")?;
    rows.next().transpose().context("read MCP Server")
}

pub(crate) fn read_server_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<McpServerDto> {
    let transport_kind: String = row.get(6)?;
    let command: Option<String> = row.get(7)?;
    let arguments_json: Option<String> = row.get(8)?;
    let working_directory: Option<String> = row.get(9)?;
    let environment_json: Option<String> = row.get(10)?;
    let url: Option<String> = row.get(11)?;
    let headers_json: Option<String> = row.get(12)?;
    let transport = match transport_kind.as_str() {
        "stdio" => McpServerTransportDto::Stdio {
            command: command.unwrap_or_default(),
            arguments: parse_json_array(arguments_json.as_deref()),
            working_directory,
            environment: parse_configured_values(environment_json.as_deref()),
        },
        "streamable-http" => McpServerTransportDto::StreamableHttp {
            url: url.unwrap_or_default(),
            headers: parse_configured_values(headers_json.as_deref()),
        },
        "sse" => McpServerTransportDto::Sse {
            url: url.unwrap_or_default(),
            headers: parse_configured_values(headers_json.as_deref()),
        },
        other => {
            return Err(rusqlite::Error::FromSqlConversionFailure(
                6,
                rusqlite::types::Type::Text,
                format!("unsupported MCP Server transport kind: {other}").into(),
            ));
        }
    };
    Ok(McpServerDto {
        id: row.get(0)?,
        revision: row.get(1)?,
        sort_order: row.get(2)?,
        name: row.get(3)?,
        description: row.get(4)?,
        source_entry_id: row.get(5)?,
        transport,
        lifecycle_status: row.get(13)?,
        health_status: row.get(14)?,
        created_at: row.get(15)?,
        updated_at: row.get(16)?,
        last_started_at: row.get(17)?,
        last_restarted_at: row.get(18)?,
        last_test: parse_json_optional(row.get::<_, Option<String>>(19)?),
        last_diagnostics: parse_json_optional(row.get::<_, Option<String>>(20)?),
    })
}

pub(crate) fn parse_json_array(json: Option<&str>) -> Vec<String> {
    json.and_then(|json| serde_json::from_str(json).ok())
        .unwrap_or_default()
}

pub(crate) fn parse_configured_values(json: Option<&str>) -> Vec<McpServerConfiguredValueDto> {
    json.and_then(|json| serde_json::from_str(json).ok())
        .unwrap_or_default()
}

pub(crate) fn parse_json_optional<T: for<'de> Deserialize<'de>>(json: Option<String>) -> Option<T> {
    json.and_then(|json| serde_json::from_str(&json).ok())
}

pub(crate) fn insert_server(transaction: &Transaction<'_>, record: &ServerRecord) -> Result<()> {
    let arguments_json =
        serde_json::to_string(&record.arguments).context("serialize MCP Server arguments")?;
    let environment_json =
        serde_json::to_string(&record.environment).context("serialize MCP Server environment")?;
    let headers_json =
        serde_json::to_string(&record.headers).context("serialize MCP Server headers")?;
    let last_test_json = record
        .last_test
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .context("serialize MCP Server connection-test receipt")?;
    let last_diagnostics_json = record
        .last_diagnostics
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .context("serialize MCP Server diagnostic report")?;
    let (transport_command, transport_url) = match record.transport_kind.as_str() {
        "stdio" => (record.command.clone(), None),
        _ => (None, record.url.clone()),
    };
    transaction
        .execute(
            "INSERT INTO mcp_server (
                id, revision, sort_order, name, description, source_entry_id,
                transport_kind, command, arguments_json, working_directory,
                environment_json, url, headers_json, lifecycle_status, health_status,
                created_at, updated_at, last_started_at, last_restarted_at,
                last_test_json, last_diagnostics_json, tools_revision, tools_json
             ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6,
                ?7, ?8, ?9, ?10,
                ?11, ?12, ?13, ?14, ?15,
                ?16, ?17, ?18, ?19,
                ?20, ?21, NULL, NULL
             )",
            params![
                record.id,
                record.revision,
                record.sort_order,
                record.name,
                record.description,
                record.source_entry_id,
                record.transport_kind,
                transport_command,
                arguments_json,
                record.working_directory,
                environment_json,
                transport_url,
                headers_json,
                record.lifecycle_status,
                record.health_status,
                record.created_at,
                record.updated_at,
                record.last_started_at,
                record.last_restarted_at,
                last_test_json,
                last_diagnostics_json,
            ],
        )
        .context("insert MCP Server row")?;
    Ok(())
}

pub(crate) fn update_server(transaction: &Transaction<'_>, record: &ServerRecord) -> Result<()> {
    delete_server(transaction, &record.id)?;
    insert_server(transaction, record)
}

pub(crate) fn delete_server(transaction: &Transaction<'_>, server_id: &str) -> Result<()> {
    let changed = transaction
        .execute("DELETE FROM mcp_server WHERE id = ?1", params![server_id])
        .context("delete MCP Server row")?;
    if changed == 0 {
        return validation("serverId", "MCP Server was not found");
    }
    Ok(())
}

pub(crate) fn bump_catalog_revision(transaction: &Transaction<'_>) -> Result<()> {
    transaction
        .execute(
            "UPDATE mcp_server_catalog_state
             SET catalog_revision = catalog_revision + 1
             WHERE singleton_id = 1",
            [],
        )
        .context("bump MCP Server catalog revision")?;
    Ok(())
}

pub(crate) fn assert_catalog_revision(connection: &Connection, expected: i64) -> Result<()> {
    let current = read_catalog_revision(connection)?;
    if current != expected {
        return validation(
            "expectedCatalogRevision",
            "MCP Server catalog revision is stale",
        );
    }
    Ok(())
}

pub(crate) fn next_sort_order(connection: &Connection) -> Result<i64> {
    let maximum: i64 = connection
        .query_row(
            "SELECT COALESCE(MAX(sort_order), 0) FROM mcp_server",
            [],
            |row| row.get(0),
        )
        .context("query MCP Server sort order")?;
    Ok(maximum + 10)
}

pub(crate) fn assert_unique_name(
    connection: &Connection,
    name: &str,
    excluded_server_id: Option<&str>,
) -> Result<()> {
    let normalized = name.to_lowercase();
    let mut statement = connection
        .prepare(
            "SELECT COUNT(*) FROM mcp_server
             WHERE lower(name) = ?1 AND (?2 IS NULL OR id != ?2)",
        )
        .context("prepare MCP Server name query")?;
    let count: i64 = statement
        .query_row(params![normalized, excluded_server_id], |row| row.get(0))
        .context("query MCP Server name uniqueness")?;
    if count > 0 {
        return validation("name", "MCP Server name is already in use");
    }
    Ok(())
}

pub(crate) fn capture_source(
    source_entry_id: Option<&str>,
    sources: &[McpServerSourceOptionDto],
) -> Result<Option<McpServerSourceOptionDto>> {
    let Some(source_entry_id) = source_entry_id else {
        return Ok(None);
    };
    let source = sources.iter().find(|source| source.id == source_entry_id);
    let Some(source) = source else {
        return validation(
            "sourceEntryId",
            "MCP Server source is not currently installed",
        );
    };
    Ok(Some(source.clone()))
}

pub(crate) fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

// ===========================================================================
// Seed fixture (mirrors migration 016 and src/mocks/fixtures/mcpServerFixtures.ts)
// ===========================================================================

pub(crate) fn insert_seed_rows(transaction: &Transaction<'_>) -> Result<()> {
    transaction
        .execute(
            "INSERT INTO mcp_server_catalog_state (singleton_id, catalog_revision) VALUES (1, 1)",
            [],
        )
        .context("seed MCP Server catalog state")?;
    transaction
        .execute(
            "INSERT INTO mcp_server (
                id, revision, sort_order, name, description, source_entry_id,
                transport_kind, command, arguments_json, working_directory,
                environment_json, url, headers_json, lifecycle_status, health_status,
                created_at, updated_at, last_started_at, last_restarted_at,
                last_test_json, last_diagnostics_json, tools_revision, tools_json
             ) VALUES (
                'local-fixture', 1, 10, 'Local Fixture Server',
                'A disabled stdio profile ready for deterministic configuration checks.',
                'schema-lens',
                'stdio', 'nona-mcp-fixture', '[\"serve\",\"--profile\",\"local\"]',
                '/mock/workspace',
                '[{\"name\":\"NONA_PROFILE\",\"status\":\"configured\",\"updatedAt\":\"2026-07-17T23:02:00.000Z\"},
                  {\"name\":\"NONA_CACHE_MODE\",\"status\":\"needs-attention\",\"updatedAt\":\"2026-07-17T23:02:00.000Z\"}]',
                NULL, NULL,
                'disabled', 'untested', '2026-07-17T23:00:00.000Z',
                '2026-07-17T23:30:00.000Z', NULL, NULL, NULL, NULL, NULL, NULL),
                ('knowledge-stream', 3, 20, 'Knowledge Stream Fixture',
                 'A running Streamable HTTP profile with retained health, diagnostics, and multiple discoverable tool definitions.',
                 NULL,
                 'streamable-http', NULL, NULL, NULL, NULL,
                 'https://knowledge-stream.invalid/mcp',
                 '[{\"name\":\"Authorization\",\"status\":\"configured\",\"updatedAt\":\"2026-07-17T23:02:00.000Z\"},
                   {\"name\":\"X-Workspace-Mode\",\"status\":\"configured\",\"updatedAt\":\"2026-07-17T23:02:00.000Z\"}]',
                 'running', 'healthy', '2026-07-17T23:00:00.000Z',
                 '2026-07-17T23:30:00.000Z', '2026-07-17T23:10:00.000Z', NULL,
                 '{\"id\":\"connection-knowledge-1\",\"outcome\":\"healthy\",\"summary\":\"The streamable HTTP fixture reports a healthy simulated handshake.\",\"testedAt\":\"2026-07-17T23:20:00.000Z\"}',
                 '{\"id\":\"diagnostic-knowledge-1\",\"overallSeverity\":\"warning\",\"generatedAt\":\"2026-07-17T23:25:00.000Z\",\"checks\":[{\"id\":\"knowledge-shape\",\"sortOrder\":10,\"severity\":\"pass\",\"summary\":\"The streamable HTTP fixture shape is valid.\",\"detail\":\"The intentionally long copy exercises wrapping inside the Server detail panel while remaining fixture-owned, bounded, repeatable, and free of environment or header values.\"},{\"id\":\"knowledge-review\",\"sortOrder\":20,\"severity\":\"warning\",\"summary\":\"Configured header status should be reviewed periodically.\",\"detail\":\"Only status metadata is retained; the authored header value is never available here.\"}]}',
                 NULL, NULL),
                ('legacy-events', 2, 30, 'Legacy Events Fixture',
                 'A legacy SSE profile in a deterministic error state for recovery and retry coverage.',
                 NULL,
                 'sse', NULL, NULL, NULL, NULL,
                 'https://legacy-events.invalid/events',
                 '[{\"name\":\"Authorization\",\"status\":\"needs-attention\",\"updatedAt\":\"2026-07-17T23:02:00.000Z\"}]',
                 'error', 'unhealthy', '2026-07-17T23:00:00.000Z',
                 '2026-07-17T23:40:00.000Z', NULL, NULL,
                 '{\"id\":\"connection-legacy-1\",\"outcome\":\"unhealthy\",\"summary\":\"The legacy SSE fixture reports a deterministic compatibility warning.\",\"testedAt\":\"2026-07-17T23:40:00.000Z\"}',
                 '{\"id\":\"diagnostic-legacy-1\",\"overallSeverity\":\"fail\",\"generatedAt\":\"2026-07-17T23:40:00.000Z\",\"checks\":[{\"id\":\"legacy-compatibility\",\"sortOrder\":10,\"severity\":\"fail\",\"summary\":\"The legacy fixture requires attention before enablement.\",\"detail\":\"The failure is fixture data and does not represent live network or host telemetry.\"}]}',
                 NULL, NULL)",
            [],
        )
        .context("seed MCP Servers")?;
    Ok(())
}

// ===========================================================================
// Task 8.2.2 fixture templates (mirror src/mocks/fixtures/mcpServerFixtures.ts)
// ===========================================================================
//
// testConnection / diagnose / listTools are deterministic simulated operations
// (capabilities: connectionTest=simulated, diagnostics=fixture,
// toolDiscovery=fixture). Their outcomes come from these code-owned templates
// keyed by the seeded server id; any other server falls back to the default,
// exactly like `MockMcpServerStore.connectionTemplate` /
// `diagnosticTemplate` / `toolCatalog`. The copy is fixture-owned and free of
// environment or header values (secret boundary).

pub(crate) const LONG_DIAGNOSTIC_DETAIL: &str = "This deterministic diagnostic explains how the Mock profile is validated without opening a socket, spawning a process, reading host configuration, or contacting a registry. The intentionally long copy exercises wrapping inside the Server detail panel while remaining fixture-owned, bounded, repeatable, and free of environment or header values.";

pub(crate) const LONG_TOOL_DESCRIPTION: &str = "Inspect a deterministic repository-shaped fixture and return bounded metadata only. The definition is deliberately verbose so the management surface must contain long MCP tool copy, schema property names, and descriptions locally without widening the application root.";

pub(crate) fn connection_outcome(server_id: &str) -> (&'static str, &'static str) {
    match server_id {
        "knowledge-stream" => (
            "healthy",
            "The streamable HTTP fixture reports a healthy simulated handshake.",
        ),
        "legacy-events" => (
            "unhealthy",
            "The legacy SSE fixture reports a deterministic compatibility warning.",
        ),
        _ => (
            "healthy",
            "The local Mock profile accepts its deterministic configuration.",
        ),
    }
}

pub(crate) fn diagnostic_template(server_id: &str) -> (&'static str, Vec<McpServerDiagnosticCheckDto>) {
    match server_id {
        "knowledge-stream" => (
            "warning",
            vec![
                diagnostic_check(
                    "knowledge-shape",
                    10,
                    "pass",
                    "The streamable HTTP fixture shape is valid.",
                    LONG_DIAGNOSTIC_DETAIL,
                ),
                diagnostic_check(
                    "knowledge-review",
                    20,
                    "warning",
                    "Configured header status should be reviewed periodically.",
                    "Only status metadata is retained; the authored header value is never available here.",
                ),
            ],
        ),
        "legacy-events" => (
            "fail",
            vec![diagnostic_check(
                "legacy-compatibility",
                10,
                "fail",
                "The legacy fixture requires attention before enablement.",
                "The failure is fixture data and does not represent live network or host telemetry.",
            )],
        ),
        _ => (
            "pass",
            vec![diagnostic_check(
                "local-shape",
                10,
                "pass",
                "The stdio fixture shape is valid.",
                "Command, arguments, working directory, and configured-value metadata are bounded.",
            )],
        ),
    }
}

pub(crate) fn diagnostic_check(
    id: &str,
    sort_order: i64,
    severity: &str,
    summary: &str,
    detail: &str,
) -> McpServerDiagnosticCheckDto {
    McpServerDiagnosticCheckDto {
        id: id.to_owned(),
        sort_order,
        severity: severity.to_owned(),
        summary: summary.to_owned(),
        detail: detail.to_owned(),
    }
}

pub(crate) fn tool_catalog(server_id: &str) -> (i64, Vec<McpServerToolDefinitionDto>) {
    match server_id {
        "knowledge-stream" => (2, vec![repository_inspect_tool(), schema_compare_tool()]),
        "legacy-events" => (1, vec![legacy_status_tool()]),
        _ => (1, Vec::new()),
    }
}

pub(crate) fn repository_inspect_tool() -> McpServerToolDefinitionDto {
    let properties = McpServerToolProperties(vec![
        (
            "path".to_owned(),
            McpServerToolInputPropertyDto {
                property_type: "string".to_owned(),
                description: Some("A fixture-owned repository-relative path.".to_owned()),
                enum_values: None,
            },
        ),
        (
            "detailLevel".to_owned(),
            McpServerToolInputPropertyDto {
                property_type: "string".to_owned(),
                description: Some("The bounded detail projection to return.".to_owned()),
                enum_values: Some(vec!["summary".to_owned(), "detailed".to_owned()]),
            },
        ),
    ]);
    McpServerToolDefinitionDto {
        id: "repository-inspect".to_owned(),
        sort_order: 10,
        name: "repository.inspect".to_owned(),
        description: LONG_TOOL_DESCRIPTION.to_owned(),
        input_schema: McpServerToolInputSchemaDto {
            schema_type: "object".to_owned(),
            properties,
            required: vec!["path".to_owned()],
            additional_properties: false,
        },
        hints: Some(McpServerToolHintsDto {
            read_only: true,
            destructive: false,
        }),
    }
}

pub(crate) fn schema_compare_tool() -> McpServerToolDefinitionDto {
    let properties = McpServerToolProperties(vec![
        (
            "baseline".to_owned(),
            McpServerToolInputPropertyDto {
                property_type: "string".to_owned(),
                description: Some("Stable baseline fixture identity.".to_owned()),
                enum_values: None,
            },
        ),
        (
            "candidate".to_owned(),
            McpServerToolInputPropertyDto {
                property_type: "string".to_owned(),
                description: Some("Stable candidate fixture identity.".to_owned()),
                enum_values: None,
            },
        ),
        (
            "includeUnchanged".to_owned(),
            McpServerToolInputPropertyDto {
                property_type: "boolean".to_owned(),
                description: Some(
                    "Whether unchanged fixture fields should be included.".to_owned(),
                ),
                enum_values: None,
            },
        ),
    ]);
    McpServerToolDefinitionDto {
        id: "schema-compare".to_owned(),
        sort_order: 20,
        name: "schema.compare".to_owned(),
        description:
            "Compare two deterministic schema fixture revisions without reading a database."
                .to_owned(),
        input_schema: McpServerToolInputSchemaDto {
            schema_type: "object".to_owned(),
            properties,
            required: vec!["baseline".to_owned(), "candidate".to_owned()],
            additional_properties: false,
        },
        hints: Some(McpServerToolHintsDto {
            read_only: true,
            destructive: false,
        }),
    }
}

pub(crate) fn legacy_status_tool() -> McpServerToolDefinitionDto {
    McpServerToolDefinitionDto {
        id: "legacy-status".to_owned(),
        sort_order: 10,
        name: "legacy.status".to_owned(),
        description: "Return the deterministic compatibility status for the legacy fixture."
            .to_owned(),
        input_schema: McpServerToolInputSchemaDto {
            schema_type: "object".to_owned(),
            properties: McpServerToolProperties(Vec::new()),
            required: Vec::new(),
            additional_properties: false,
        },
        hints: Some(McpServerToolHintsDto {
            read_only: true,
            destructive: false,
        }),
    }
}

