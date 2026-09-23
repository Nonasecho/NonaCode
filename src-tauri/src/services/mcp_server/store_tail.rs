//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(crate)` here exposes these items to the parent
//! (and its test child, which imports some of them by name) without widening the public API.

pub(crate) use super::*;

#[path = "store_tail_ops.rs"]
mod tail_ops;
pub(crate) use self::tail_ops::*;


impl Default for McpServerStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/mcpServer.ts)
// ===========================================================================

pub(crate) fn validate_create_input(input: &McpServerCreateInputDto) -> Result<()> {
    if input.action != "create" {
        return validation("action", "MCP Server create action is invalid");
    }
    if input.expected_catalog_revision < 1 {
        return validation(
            "expectedCatalogRevision",
            "MCP Server expected catalog revision must be positive",
        );
    }
    validate_draft(&input.draft, false).map(|_| ())
}

pub(crate) fn validate_update_input(input: &McpServerUpdateInputDto) -> Result<()> {
    if input.action != "update" {
        return validation("action", "MCP Server update action is invalid");
    }
    if !valid_protocol_id(&input.server_id) {
        return validation("serverId", "MCP Server ID is invalid");
    }
    if input.expected_server_revision < 1 {
        return validation(
            "expectedServerRevision",
            "MCP Server expected revision must be positive",
        );
    }
    validate_draft(&input.draft, true).map(|_| ())
}

pub(crate) fn validate_delete_input(input: &McpServerDeleteInputDto) -> Result<()> {
    if input.action != "delete" {
        return validation("action", "MCP Server delete action is invalid");
    }
    if !valid_protocol_id(&input.server_id) {
        return validation("serverId", "MCP Server ID is invalid");
    }
    if input.expected_catalog_revision < 1 {
        return validation(
            "expectedCatalogRevision",
            "MCP Server expected catalog revision must be positive",
        );
    }
    if input.expected_server_revision < 1 {
        return validation(
            "expectedServerRevision",
            "MCP Server expected revision must be positive",
        );
    }
    Ok(())
}

/// Validates the closed target-operation shape shared by enable / disable /
/// restart / test-connection / run-diagnostics / list-tools (Task 8.2.2),
/// mirroring `targetOperationInputValidationError` in src/domain/mcpServer.ts.
pub(crate) fn validate_target_input(action: &str, input: &McpServerTargetInputDto) -> Result<()> {
    if input.action != action {
        return validation("action", "MCP Server target operation action is invalid");
    }
    if !valid_protocol_id(&input.server_id) {
        return validation("serverId", "MCP Server ID is invalid");
    }
    if input.expected_server_revision < 1 {
        return validation(
            "expectedServerRevision",
            "MCP Server expected revision must be positive",
        );
    }
    Ok(())
}
/// text before validation; the store re-validates trimmed/empty/bounds).
pub(crate) fn validate_draft(draft: &McpServerDraftDto, allow_keep: bool) -> Result<String> {
    let name = draft.name.trim();
    if name.is_empty() || name != draft.name || utf16_len(name) > MAX_NAME_LENGTH {
        return validation("name", "MCP Server name is required, trimmed, and bounded");
    }
    if !nullable_canonical(
        draft.description.as_deref(),
        MAX_DESCRIPTION_LENGTH,
        "MCP Server description",
    )? {
        return validation("description", "MCP Server description is invalid");
    }
    if let Some(source_entry_id) = draft.source_entry_id.as_deref() {
        if !valid_protocol_id(source_entry_id) {
            return validation("sourceEntryId", "MCP Server source entry ID is invalid");
        }
    }
    validate_transport_draft(&draft.transport, allow_keep)?;
    Ok(name.to_owned())
}

pub(crate) fn validate_transport_draft(draft: &McpServerTransportDraftDto, allow_keep: bool) -> Result<()> {
    match draft.kind.as_str() {
        "stdio" => {
            if draft.url.is_some() || draft.headers.is_some() {
                return validation("transport", "MCP Server transport fields cannot coexist");
            }
            let command = draft.command.as_deref().ok_or_else(|| {
                ServiceError::validation("command", "MCP Server command is required")
            })?;
            let command = command.trim();
            if command.is_empty()
                || command != draft.command.as_deref().unwrap_or_default()
                || utf16_len(command) > MAX_COMMAND_LENGTH
            {
                return validation(
                    "command",
                    "MCP Server command is required, trimmed, and bounded",
                );
            }
            let arguments = draft.arguments.as_deref().unwrap_or_default();
            if arguments.len() > MAX_ARGUMENTS {
                return validation("arguments", "MCP Server arguments must be a bounded array");
            }
            for argument in arguments {
                if utf16_len(argument) > MAX_ARGUMENT_LENGTH
                    || argument.contains('\r')
                    || argument.contains('\n')
                {
                    return validation("arguments", "MCP Server argument is invalid");
                }
            }
            if !nullable_canonical(
                draft.working_directory.as_deref(),
                MAX_WORKING_DIRECTORY_LENGTH,
                "MCP Server working directory",
            )? {
                return validation(
                    "workingDirectory",
                    "MCP Server working directory is invalid",
                );
            }
            validate_configured_changes(
                draft.environment.as_deref().unwrap_or_default(),
                "MCP Server environment",
                allow_keep,
                false,
            )?;
            Ok(())
        }
        "streamable-http" | "sse" => {
            if draft.command.is_some()
                || draft.arguments.is_some()
                || draft.working_directory.is_some()
                || draft.environment.is_some()
            {
                return validation("transport", "MCP Server transport fields cannot coexist");
            }
            let url = draft
                .url
                .as_deref()
                .ok_or_else(|| ServiceError::validation("url", "MCP Server URL is required"))?;
            validate_http_url(url)?;
            validate_configured_changes(
                draft.headers.as_deref().unwrap_or_default(),
                "MCP Server header",
                allow_keep,
                true,
            )?;
            Ok(())
        }
        _ => validation("transport", "MCP Server transport kind is invalid"),
    }
}

pub(crate) fn validate_configured_changes(
    changes: &[McpServerConfiguredValueChangeDto],
    label: &'static str,
    allow_keep: bool,
    case_insensitive_names: bool,
) -> Result<()> {
    if changes.len() > MAX_CONFIGURED_VALUES {
        return validation(
            "transport",
            format!("{label} changes must be a bounded array"),
        );
    }
    let mut names = HashSet::new();
    for change in changes {
        if !valid_configured_name(&change.name) {
            return validation("transport", format!("{label} name is invalid"));
        }
        let comparison = if case_insensitive_names {
            change.name.to_lowercase()
        } else {
            change.name.clone()
        };
        if !names.insert(comparison) {
            return validation("transport", format!("Duplicate {label} name"));
        }
        match change.action.as_str() {
            "set" => {
                let value = change.value.as_deref().unwrap_or_default();
                if value.is_empty() || utf16_len(value) > MAX_TRANSIENT_VALUE_LENGTH {
                    return validation("transport", format!("{label} authored value is invalid"));
                }
            }
            "keep" => {
                if !allow_keep {
                    return validation(
                        "transport",
                        format!("{label} keep is unavailable during create"),
                    );
                }
                if change.value.is_some() {
                    return validation(
                        "transport",
                        format!("{label} keep cannot include an authored value"),
                    );
                }
            }
            _ => return validation("transport", format!("{label} change action is invalid")),
        }
    }
    Ok(())
}

pub(crate) fn validate_http_url(value: &str) -> Result<()> {
    if value.is_empty() || utf16_len(value) > MAX_URL_LENGTH || value != value.trim() {
        return validation("url", "MCP Server URL is invalid");
    }
    let parsed = Url::parse(value)
        .map_err(|_| ServiceError::validation("url", "MCP Server URL is invalid"))?;
    let valid_scheme = parsed.scheme() == "http" || parsed.scheme() == "https";
    if !valid_scheme || !parsed.username().is_empty() || parsed.password().is_some() {
        return validation("url", "MCP Server URL is invalid");
    }
    Ok(())
}

pub(crate) fn validate_configured_values(
    values: &[McpServerConfiguredValueDto],
    label: &'static str,
    case_insensitive_names: bool,
) -> Result<()> {
    if values.len() > MAX_CONFIGURED_VALUES {
        return validation(
            "snapshot",
            format!("{label} values must be a bounded array"),
        );
    }
    let mut names = HashSet::new();
    for value in values {
        if !valid_configured_name(&value.name)
            || !CONFIGURED_VALUE_STATUSES.contains(&value.status.as_str())
            || !canonical_iso(&value.updated_at)
        {
            return validation("snapshot", format!("{label} value is invalid"));
        }
        let comparison = if case_insensitive_names {
            value.name.to_lowercase()
        } else {
            value.name.clone()
        };
        if !names.insert(comparison) {
            return validation("snapshot", format!("Duplicate {label} name"));
        }
    }
    Ok(())
}

pub(crate) fn materialize_transport(
    draft: &McpServerTransportDraftDto,
    current: Option<&McpServerTransportDto>,
    now: &str,
    allow_keep: bool,
) -> Result<McpServerTransportDto> {
    match draft.kind.as_str() {
        "stdio" => {
            let current_values: &[McpServerConfiguredValueDto] = match current {
                Some(McpServerTransportDto::Stdio { environment, .. }) => environment,
                _ => &[],
            };
            let environment = materialize_configured_values(
                draft.environment.as_deref().unwrap_or_default(),
                current_values,
                now,
                allow_keep,
            )?;
            Ok(McpServerTransportDto::Stdio {
                command: draft
                    .command
                    .as_deref()
                    .unwrap_or_default()
                    .trim()
                    .to_owned(),
                arguments: draft.arguments.clone().unwrap_or_default(),
                working_directory: normalize_nullable(&draft.working_directory),
                environment,
            })
        }
        "streamable-http" | "sse" => {
            let current_values: &[McpServerConfiguredValueDto] =
                match (current, draft.kind.as_str()) {
                    (
                        Some(McpServerTransportDto::StreamableHttp { headers, .. }),
                        "streamable-http",
                    ) => headers,
                    (Some(McpServerTransportDto::Sse { headers, .. }), "sse") => headers,
                    _ => &[],
                };
            let headers = materialize_configured_values(
                draft.headers.as_deref().unwrap_or_default(),
                current_values,
                now,
                allow_keep,
            )?;
            let url = draft.url.as_deref().unwrap_or_default().trim().to_owned();
            if draft.kind == "streamable-http" {
                Ok(McpServerTransportDto::StreamableHttp { url, headers })
            } else {
                Ok(McpServerTransportDto::Sse { url, headers })
            }
        }
        _ => validation("transport", "MCP Server transport kind is invalid"),
    }
}

pub(crate) fn materialize_configured_values(
    changes: &[McpServerConfiguredValueChangeDto],
    current: &[McpServerConfiguredValueDto],
    now: &str,
    allow_keep: bool,
) -> Result<Vec<McpServerConfiguredValueDto>> {
    let mut materialized = Vec::with_capacity(changes.len());
    for change in changes {
        if change.action == "set" {
            materialized.push(McpServerConfiguredValueDto {
                name: change.name.clone(),
                status: "configured".to_owned(),
                updated_at: now.to_owned(),
            });
            continue;
        }
        if !allow_keep {
            return validation("transport", "MCP Server configured keep is unavailable");
        }
        let existing = current.iter().find(|value| value.name == change.name);
        let Some(existing) = existing else {
            return validation(
                "transport",
                "MCP Server configured keep references an unavailable name",
            );
        };
        if existing.status != "configured" {
            return validation(
                "transport",
                "MCP Server configured keep requires a configured value",
            );
        }
        materialized.push(existing.clone());
    }
    Ok(materialized)
}

/// Matches the domain's MCP Server ID rule: lowercase/digit segments separated
/// by a single `.`, `_`, `:`, or `-`, at most 96 characters.
pub(crate) fn valid_protocol_id(value: &str) -> bool {
    if value.is_empty() || utf16_len(value) > MAX_SERVER_ID_LENGTH || value != value.trim() {
        return false;
    }
    let bytes = value.as_bytes();
    let is_alnum = |byte: u8| byte.is_ascii_lowercase() || byte.is_ascii_digit();
    let is_separator = |byte: u8| matches!(byte, b'.' | b'_' | b':' | b'-');
    if !is_alnum(bytes[0]) {
        return false;
    }
    let mut previous_alnum = true;
    for &byte in &bytes[1..] {
        if is_alnum(byte) {
            previous_alnum = true;
        } else if is_separator(byte) {
            if !previous_alnum {
                return false;
            }
            previous_alnum = false;
        } else {
            return false;
        }
    }
    previous_alnum
}

pub(crate) fn valid_configured_name(value: &str) -> bool {
    if value.is_empty() || utf16_len(value) > MAX_CONFIGURED_NAME_LENGTH || value != value.trim() {
        return false;
    }
    let bytes = value.as_bytes();
    if !bytes[0].is_ascii_alphabetic() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-'))
}

pub(crate) fn nullable_canonical(value: Option<&str>, max: usize, _label: &'static str) -> Result<bool> {
    Ok(value.map_or(true, |text| {
        !text.is_empty() && text == text.trim() && utf16_len(text) <= max
    }))
}

pub(crate) fn normalize_nullable(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

pub(crate) fn canonical_iso(value: &str) -> bool {
    DateTime::parse_from_rfc3339(value)
        .map(|parsed| parsed.to_rfc3339_opts(SecondsFormat::Millis, true) == value)
        .unwrap_or(false)
}

pub(crate) fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

pub(crate) fn iso_millis_z(value: &DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn capabilities() -> McpServerCapabilitiesDto {
    McpServerCapabilitiesDto {
        adapter: "tauri",
        persistence: "config",
        transports: "stdio-streamable-http-sse",
        mutations: "real",
        lifecycle: "simulated",
        connection_test: "simulated",
        diagnostics: "fixture",
        tool_discovery: "fixture",
        tool_execution: "disabled",
        host_execution: "disabled",
        network_access: "disabled",
        scope: "application",
    }
}

// ===========================================================================
// Aggregate invariants (mirroring mcpServerSnapshotValidationError)
// ===========================================================================

pub(crate) struct CatalogSnapshot {
    pub(crate) revision: i64,
    pub(crate) installed_sources: Vec<McpServerSourceOptionDto>,
    pub(crate) servers: Vec<McpServerDto>,
}

pub(crate) fn to_snapshot_dto(snapshot: &CatalogSnapshot) -> McpServerSnapshotDto {
    McpServerSnapshotDto {
        catalog_revision: snapshot.revision,
        capabilities: capabilities(),
        installed_sources: snapshot.installed_sources.clone(),
        servers: snapshot.servers.clone(),
    }
}

pub(crate) fn validate_snapshot(snapshot: &CatalogSnapshot) -> Result<()> {
    if snapshot.revision < 1 {
        return validation("snapshot", "MCP Server catalog state is invalid");
    }
    if snapshot.installed_sources.len() > MAX_INSTALLED_SOURCES {
        return validation(
            "snapshot",
            "MCP Server installed sources must be a bounded array",
        );
    }
    if snapshot.servers.len() > MAX_SERVERS {
        return validation("snapshot", "MCP Servers must be a bounded array");
    }
    let source_ids = snapshot
        .installed_sources
        .iter()
        .map(|source| source.id.clone())
        .collect::<HashSet<_>>();
    if source_ids.len() != snapshot.installed_sources.len() {
        return validation("snapshot", "Duplicate MCP Server source ID");
    }
    let mut server_ids = HashSet::new();
    let mut names = HashSet::new();
    let mut previous_order = 0_i64;
    for server in &snapshot.servers {
        validate_server(server)?;
        if !server_ids.insert(server.id.clone())
            || !names.insert(server.name.to_lowercase())
            || server.sort_order <= previous_order
        {
            return validation("snapshot", "MCP Server order or identity is invalid");
        }
        previous_order = server.sort_order;
        if let Some(source_entry_id) = &server.source_entry_id {
            if !source_ids.contains(source_entry_id) {
                return validation(
                    "snapshot",
                    "MCP Server source reference is not currently installed",
                );
            }
        }
    }
    Ok(())
}

pub(crate) fn validate_server(server: &McpServerDto) -> Result<()> {
    if !valid_protocol_id(&server.id) || server.revision < 1 || server.sort_order < 1 {
        return validation("snapshot", "MCP Server identity is invalid");
    }
    if server.name.is_empty()
        || server.name != server.name.trim()
        || utf16_len(&server.name) > MAX_NAME_LENGTH
    {
        return validation("snapshot", "MCP Server name is invalid");
    }
    if let Some(description) = &server.description {
        if description.is_empty()
            || description != description.trim()
            || utf16_len(description) > MAX_DESCRIPTION_LENGTH
        {
            return validation("snapshot", "MCP Server description is invalid");
        }
    }
    if let Some(source_entry_id) = &server.source_entry_id {
        if !valid_protocol_id(source_entry_id) {
            return validation("snapshot", "MCP Server source reference is invalid");
        }
    }
    if !LIFECYCLE_STATUSES.contains(&server.lifecycle_status.as_str())
        || !HEALTH_STATUSES.contains(&server.health_status.as_str())
    {
        return validation("snapshot", "MCP Server status is invalid");
    }
    validate_transport(&server.transport)?;
    if !canonical_iso(&server.created_at) || !canonical_iso(&server.updated_at) {
        return validation("snapshot", "MCP Server lifetime timestamps are invalid");
    }
    let created = parse_iso(&server.created_at);
    let updated = parse_iso(&server.updated_at);
    if updated < created {
        return validation("snapshot", "MCP Server updatedAt cannot precede createdAt");
    }
    for (label, timestamp) in [
        ("lastStartedAt", server.last_started_at.as_deref()),
        ("lastRestartedAt", server.last_restarted_at.as_deref()),
    ] {
        if let Some(timestamp) = timestamp {
            if !canonical_iso(timestamp) {
                return validation("snapshot", format!("MCP Server {label} is invalid"));
            }
            let parsed = parse_iso(timestamp);
            if parsed < created || parsed > updated {
                return validation(
                    "snapshot",
                    format!("MCP Server {label} is outside the Server lifetime"),
                );
            }
        }
    }
    if server.last_restarted_at.is_some() && server.last_started_at.is_none() {
        return validation(
            "snapshot",
            "MCP Server lastRestartedAt requires lastStartedAt",
        );
    }
    if matches!(server.lifecycle_status.as_str(), "running" | "restarting")
        && server.last_started_at.is_none()
    {
        return validation("snapshot", "Active MCP Server state requires lastStartedAt");
    }
    match (&server.last_test, server.health_status.as_str()) {
        (None, "untested") => {}
        (Some(receipt), outcome) => {
            if receipt.outcome != outcome {
                return validation("snapshot", "MCP Server health status is inconsistent");
            }
            if !valid_protocol_id(&receipt.id)
                || !matches!(receipt.outcome.as_str(), "healthy" | "unhealthy")
                || receipt.summary.is_empty()
                || utf16_len(&receipt.summary) > MAX_SUMMARY_LENGTH
                || !canonical_iso(&receipt.tested_at)
            {
                return validation("snapshot", "MCP Server connection-test receipt is invalid");
            }
            let tested = parse_iso(&receipt.tested_at);
            if tested < created || tested > updated {
                return validation(
                    "snapshot",
                    "MCP Server testedAt is outside the Server lifetime",
                );
            }
        }
        (None, _) => {
            return validation(
                "snapshot",
                "Untested MCP Server cannot have a health result",
            );
        }
    }
    if let Some(report) = &server.last_diagnostics {
        validate_diagnostic_report(report, created, updated)?;
    }
    Ok(())
}

pub(crate) fn validate_transport(transport: &McpServerTransportDto) -> Result<()> {
    match transport {
        McpServerTransportDto::Stdio {
            command,
            arguments,
            working_directory,
            environment,
        } => {
            if command.is_empty()
                || command != command.trim()
                || utf16_len(command) > MAX_COMMAND_LENGTH
            {
                return validation("snapshot", "MCP Server command is invalid");
            }
            if arguments.len() > MAX_ARGUMENTS
                || arguments.iter().any(|argument| {
                    utf16_len(argument) > MAX_ARGUMENT_LENGTH
                        || argument.contains('\r')
                        || argument.contains('\n')
                })
            {
                return validation("snapshot", "MCP Server arguments are invalid");
            }
            if let Some(directory) = working_directory {
                if directory.is_empty()
                    || directory != directory.trim()
                    || utf16_len(directory) > MAX_WORKING_DIRECTORY_LENGTH
                {
                    return validation("snapshot", "MCP Server working directory is invalid");
                }
            }
            validate_configured_values(environment, "MCP Server environment", false)
        }
        McpServerTransportDto::StreamableHttp { url, headers } => {
            validate_http_url(url)?;
            validate_configured_values(headers, "MCP Server header", true)
        }
        McpServerTransportDto::Sse { url, headers } => {
            validate_http_url(url)?;
            validate_configured_values(headers, "MCP Server header", true)
        }
    }
}

pub(crate) fn validate_diagnostic_report(
    report: &McpServerDiagnosticReportDto,
    created: DateTime<Utc>,
    updated: DateTime<Utc>,
) -> Result<()> {
    if !valid_protocol_id(&report.id)
        || !DIAGNOSTIC_SEVERITIES.contains(&report.overall_severity.as_str())
        || !canonical_iso(&report.generated_at)
    {
        return validation("snapshot", "MCP Server diagnostic report is invalid");
    }
    let generated = parse_iso(&report.generated_at);
    if generated < created || generated > updated {
        return validation(
            "snapshot",
            "MCP Server diagnostics timestamp is outside the Server lifetime",
        );
    }
    if report.checks.is_empty() || report.checks.len() > MAX_DIAGNOSTIC_CHECKS {
        return validation(
            "snapshot",
            "MCP Server diagnostic checks must be a bounded array",
        );
    }
    let mut ids = HashSet::new();
    let mut orders = HashSet::new();
    let mut previous_order = 0_i64;
    let mut derived = "pass";
    for check in &report.checks {
        if !valid_protocol_id(&check.id)
            || check.sort_order < 1
            || !DIAGNOSTIC_SEVERITIES.contains(&check.severity.as_str())
            || check.summary.is_empty()
            || utf16_len(&check.summary) > MAX_SUMMARY_LENGTH
            || check.detail.is_empty()
            || utf16_len(&check.detail) > MAX_DIAGNOSTIC_DETAIL_LENGTH
        {
            return validation("snapshot", "MCP Server diagnostic check is invalid");
        }
        if !ids.insert(check.id.clone())
            || !orders.insert(check.sort_order)
            || check.sort_order <= previous_order
        {
            return validation("snapshot", "MCP Server diagnostic check order is invalid");
        }
        previous_order = check.sort_order;
        if check.severity == "fail" {
            derived = "fail";
        } else if derived != "fail" && check.severity == "warning" {
            derived = "warning";
        }
    }
    if report.overall_severity != derived {
        return validation("snapshot", "MCP Server diagnostic severity is inconsistent");
    }
    Ok(())
}

pub(crate) fn validate_create_result(result: &McpServerCreateResultDto) -> Result<()> {
    if result.action != "create" || result.catalog_revision < 1 {
        return validation("snapshot", "MCP Server create result is invalid");
    }
    validate_server(&result.server)
}

pub(crate) fn validate_update_result(result: &McpServerUpdateResultDto) -> Result<()> {
    if result.action != "update" || result.server.lifecycle_status != "disabled" {
        return validation("snapshot", "MCP Server update result is invalid");
    }
    validate_server(&result.server)
}

pub(crate) fn validate_delete_result(result: &McpServerDeleteResultDto) -> Result<()> {
    if result.action != "delete"
        || result.catalog_revision < 1
        || result.server_revision < 1
        || !valid_protocol_id(&result.server_id)
    {
        return validation("snapshot", "MCP Server delete result is invalid");
    }
    Ok(())
}

/// Mirrors `serverResultValidationError`: the server itself must be valid and
/// its final lifecycle status must be the expected stable status (transient
/// statuses are never observable in results).
pub(crate) fn validate_server_status_result(server: &McpServerDto, expected_status: &str) -> Result<()> {
    validate_server(server)?;
    if server.lifecycle_status != expected_status || !is_stable_status(&server.lifecycle_status) {
        return validation("snapshot", "MCP Server operation final status is invalid");
    }
    Ok(())
}

pub(crate) fn validate_server_result(server: &McpServerDto) -> Result<()> {
    validate_server(server)?;
    if !is_stable_status(&server.lifecycle_status) {
        return validation(
            "snapshot",
            "MCP Server operation result cannot retain a transient status",
        );
    }
    Ok(())
}

/// Mirrors `mcpServerToolsResultValidationError`: bounded, unique, ordered tool
/// definitions; unique tool names; consistent total and bounded-result metadata.
pub(crate) fn validate_tools_result(result: &McpServerToolsResultDto) -> Result<()> {
    if result.action != "list-tools"
        || !valid_protocol_id(&result.server_id)
        || result.server_revision < 1
        || result.tools_revision < 1
        || result.tools.len() > MAX_TOOLS
        || result.has_more
        || result.next_cursor.is_some()
        || result.total != result.tools.len() as i64
    {
        return validation("snapshot", "MCP Server tools result is invalid");
    }
    let mut names = HashSet::new();
    let mut previous_order = 0_i64;
    for tool in &result.tools {
        validate_tool(tool)?;
        if !names.insert(tool.name.to_lowercase()) || tool.sort_order <= previous_order {
            return validation("snapshot", "MCP Server tool catalog is invalid");
        }
        previous_order = tool.sort_order;
    }
    Ok(())
}

