//! Persisted MCP Server catalog (Task 8.2.1).
//!
//! Global singleton aggregate in the config database (migration 016). The
//! catalog revision locks membership mutations (create/delete) and the server
//! revision locks target mutations (update/delete), matching the dual
//! optimistic-lock model of the Mock store
//! (src/mocks/MockMcpServerStore.ts) and the TypeScript domain in
//! `src/domain/mcpServer.ts`.
//!
//! This task covers the configuration surface only: `load` / `create` /
//! `update` / `delete` plus the static capabilities projection. Process
//! lifecycle, connection tests, diagnostics, and tool discovery are Task
//! 8.2.2; their columns (`last_test_json`, `last_diagnostics_json`,
//! `tools_revision`, `tools_json`) are reserved and seeded so `load()`
//! round-trips the Mock fixture.
//!
//! Installed hub sources are projected live from `mcp_hub_entry` (Task 8.1.1):
//! create/update may reference an installed entry by id (R4) and any
//! unknown/uninstalled reference is a typed validation error. Validation
//! replicates the domain bounds and ID rule (UTF-16 code-unit lengths,
//! lowercase/digit dotted-segment IDs, canonical trimmed text, bounded
//! collections, http(s) URLs without credentials).

use std::collections::HashSet;

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use url::Url;
use uuid::Uuid;

use crate::{db::AppDatabase, services::error::ServiceError};

// Bounds mirroring src/domain/mcpServer.ts. JS string bounds are UTF-16
// code-unit counts, so Rust parity uses encode_utf16().count().
const MAX_SERVER_ID_LENGTH: usize = 96;
const MAX_NAME_LENGTH: usize = 120;
const MAX_DESCRIPTION_LENGTH: usize = 1_000;
const MAX_COMMAND_LENGTH: usize = 500;
const MAX_ARGUMENT_LENGTH: usize = 1_000;
const MAX_WORKING_DIRECTORY_LENGTH: usize = 4_096;
const MAX_URL_LENGTH: usize = 2_048;
const MAX_CONFIGURED_NAME_LENGTH: usize = 120;
const MAX_TRANSIENT_VALUE_LENGTH: usize = 8_192;
const MAX_SUMMARY_LENGTH: usize = 500;
const MAX_DIAGNOSTIC_DETAIL_LENGTH: usize = 2_000;
const MAX_SERVERS: usize = 100;
const MAX_INSTALLED_SOURCES: usize = 100;
const MAX_ARGUMENTS: usize = 64;
const MAX_CONFIGURED_VALUES: usize = 64;
const MAX_DIAGNOSTIC_CHECKS: usize = 32;

const LIFECYCLE_STATUSES: [&str; 6] = [
    "disabled",
    "enabling",
    "running",
    "disabling",
    "restarting",
    "error",
];
const HEALTH_STATUSES: [&str; 3] = ["untested", "healthy", "unhealthy"];
const CONFIGURED_VALUE_STATUSES: [&str; 2] = ["configured", "needs-attention"];
const DIAGNOSTIC_SEVERITIES: [&str; 3] = ["pass", "warning", "fail"];

// ===========================================================================
// Wire DTOs (camelCase). Output DTOs Serialize; input DTOs Deserialize.
// ===========================================================================

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerCapabilitiesDto {
    pub adapter: &'static str,
    pub persistence: &'static str,
    pub transports: &'static str,
    pub mutations: &'static str,
    pub lifecycle: &'static str,
    pub connection_test: &'static str,
    pub diagnostics: &'static str,
    pub tool_discovery: &'static str,
    pub tool_execution: &'static str,
    pub host_execution: &'static str,
    pub network_access: &'static str,
    pub scope: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerSourceOptionDto {
    pub id: String,
    pub name: String,
    pub publisher: String,
    pub installed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfiguredValueDto {
    pub name: String,
    pub status: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfiguredValueChangeDto {
    pub name: String,
    pub action: String,
    pub value: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum McpServerTransportDto {
    Stdio {
        command: String,
        arguments: Vec<String>,
        working_directory: Option<String>,
        environment: Vec<McpServerConfiguredValueDto>,
    },
    #[serde(rename = "streamable-http")]
    StreamableHttp {
        url: String,
        headers: Vec<McpServerConfiguredValueDto>,
    },
    #[serde(rename = "sse")]
    Sse {
        url: String,
        headers: Vec<McpServerConfiguredValueDto>,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerTransportDraftDto {
    pub kind: String,
    pub command: Option<String>,
    pub arguments: Option<Vec<String>>,
    pub working_directory: Option<String>,
    pub environment: Option<Vec<McpServerConfiguredValueChangeDto>>,
    pub url: Option<String>,
    pub headers: Option<Vec<McpServerConfiguredValueChangeDto>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerDraftDto {
    pub name: String,
    pub description: Option<String>,
    pub source_entry_id: Option<String>,
    pub transport: McpServerTransportDraftDto,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerCreateInputDto {
    pub action: String,
    pub expected_catalog_revision: i64,
    pub draft: McpServerDraftDto,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerUpdateInputDto {
    pub action: String,
    pub server_id: String,
    pub expected_server_revision: i64,
    pub draft: McpServerDraftDto,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerDeleteInputDto {
    pub action: String,
    pub server_id: String,
    pub expected_catalog_revision: i64,
    pub expected_server_revision: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConnectionTestReceiptDto {
    pub id: String,
    pub outcome: String,
    pub summary: String,
    pub tested_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerDiagnosticCheckDto {
    pub id: String,
    pub sort_order: i64,
    pub severity: String,
    pub summary: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerDiagnosticReportDto {
    pub id: String,
    pub overall_severity: String,
    pub generated_at: String,
    pub checks: Vec<McpServerDiagnosticCheckDto>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerDto {
    pub id: String,
    pub revision: i64,
    pub sort_order: i64,
    pub name: String,
    pub description: Option<String>,
    pub source_entry_id: Option<String>,
    pub transport: McpServerTransportDto,
    pub lifecycle_status: String,
    pub health_status: String,
    pub created_at: String,
    pub updated_at: String,
    pub last_started_at: Option<String>,
    pub last_restarted_at: Option<String>,
    pub last_test: Option<McpServerConnectionTestReceiptDto>,
    pub last_diagnostics: Option<McpServerDiagnosticReportDto>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerSnapshotDto {
    pub catalog_revision: i64,
    pub capabilities: McpServerCapabilitiesDto,
    pub installed_sources: Vec<McpServerSourceOptionDto>,
    pub servers: Vec<McpServerDto>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerCreateResultDto {
    pub action: &'static str,
    pub catalog_revision: i64,
    pub server: McpServerDto,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerUpdateResultDto {
    pub action: &'static str,
    pub server: McpServerDto,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerDeleteResultDto {
    pub action: &'static str,
    pub catalog_revision: i64,
    pub server_id: String,
    pub server_revision: i64,
}

// ===========================================================================
// Store
// ===========================================================================

#[derive(Debug)]
pub struct McpServerStore {
    now: fn() -> DateTime<Utc>,
}

impl McpServerStore {
    pub fn new() -> Self {
        Self { now: Utc::now }
    }

    #[cfg(test)]
    pub(crate) fn with_now(now: fn() -> DateTime<Utc>) -> Self {
        Self { now }
    }

    pub fn get_capabilities(&self) -> McpServerCapabilitiesDto {
        capabilities()
    }

    pub fn load(&self, db: &AppDatabase) -> Result<McpServerSnapshotDto> {
        db.with_config(|connection| {
            let snapshot = load_snapshot(connection)?;
            validate_snapshot(&snapshot)?;
            Ok(to_snapshot_dto(&snapshot))
        })
    }

    pub fn create(
        &self,
        db: &AppDatabase,
        input: McpServerCreateInputDto,
    ) -> Result<McpServerCreateResultDto> {
        validate_create_input(&input)?;
        let now = iso_millis_z(&(self.now)());
        let server_id = format!("mcp-server-{}", Uuid::new_v4());
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start MCP Server create transaction")?;
            assert_catalog_revision(&transaction, input.expected_catalog_revision)?;
            let sources = load_installed_sources(&transaction)?;
            capture_source(input.draft.source_entry_id.as_deref(), &sources)?;
            let name = validate_draft(&input.draft, false)?;
            assert_unique_name(&transaction, &name, None)?;
            let sort_order = next_sort_order(&transaction)?;
            let transport = materialize_transport(&input.draft.transport, None, &now, false)?;
            let record = ServerRecord {
                id: server_id,
                revision: 1,
                sort_order,
                name,
                description: normalize_nullable(&input.draft.description),
                source_entry_id: normalize_nullable(&input.draft.source_entry_id),
                transport_kind: transport.kind().to_owned(),
                command: transport.command().map(str::to_owned),
                arguments: transport.arguments().to_vec(),
                working_directory: transport.working_directory().map(str::to_owned),
                environment: transport.environment().to_vec(),
                url: transport.url().map(str::to_owned),
                headers: transport.headers().to_vec(),
                lifecycle_status: "disabled".to_owned(),
                health_status: "untested".to_owned(),
                created_at: now.clone(),
                updated_at: now.clone(),
                last_started_at: None,
                last_restarted_at: None,
                last_test: None,
                last_diagnostics: None,
            };
            insert_server(&transaction, &record)?;
            bump_catalog_revision(&transaction)?;
            let revision = read_catalog_revision(&transaction)?;
            let created = load_server(&transaction, &record.id)?
                .ok_or_else(|| ServiceError::not_found("server", "MCP Server was not found"))?;
            transaction
                .commit()
                .context("commit MCP Server create transaction")?;
            validate_server(&created)?;
            Ok(McpServerCreateResultDto {
                action: "create",
                catalog_revision: revision,
                server: created,
            })
        })?;
        validate_create_result(&result)?;
        Ok(result)
    }

    pub fn update(
        &self,
        db: &AppDatabase,
        input: McpServerUpdateInputDto,
    ) -> Result<McpServerUpdateResultDto> {
        validate_update_input(&input)?;
        let now = iso_millis_z(&(self.now)());
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start MCP Server update transaction")?;
            let sources = load_installed_sources(&transaction)?;
            capture_source(input.draft.source_entry_id.as_deref(), &sources)?;
            let name = validate_draft(&input.draft, true)?;
            let current = load_server(&transaction, &input.server_id)?
                .ok_or_else(|| ServiceError::not_found("server", "MCP Server was not found"))?;
            if current.revision != input.expected_server_revision {
                return validation("expectedServerRevision", "MCP Server revision is stale");
            }
            if current.lifecycle_status != "disabled" {
                return validation(
                    "serverId",
                    "MCP Server configuration can only change while disabled",
                );
            }
            assert_unique_name(&transaction, &name, Some(&input.server_id))?;
            let transport = materialize_transport(
                &input.draft.transport,
                Some(&current.transport),
                &now,
                true,
            )?;
            let updated = ServerRecord {
                id: current.id.clone(),
                revision: current.revision + 1,
                sort_order: current.sort_order,
                name,
                description: normalize_nullable(&input.draft.description),
                source_entry_id: normalize_nullable(&input.draft.source_entry_id),
                transport_kind: transport.kind().to_owned(),
                command: transport.command().map(str::to_owned),
                arguments: transport.arguments().to_vec(),
                working_directory: transport.working_directory().map(str::to_owned),
                environment: transport.environment().to_vec(),
                url: transport.url().map(str::to_owned),
                headers: transport.headers().to_vec(),
                lifecycle_status: "disabled".to_owned(),
                health_status: "untested".to_owned(),
                created_at: current.created_at.clone(),
                updated_at: now,
                last_started_at: None,
                last_restarted_at: None,
                last_test: None,
                last_diagnostics: None,
            };
            update_server(&transaction, &updated)?;
            let updated_dto = load_server(&transaction, &updated.id)?
                .ok_or_else(|| ServiceError::not_found("server", "MCP Server was not found"))?;
            transaction
                .commit()
                .context("commit MCP Server update transaction")?;
            validate_server(&updated_dto)?;
            Ok(McpServerUpdateResultDto {
                action: "update",
                server: updated_dto,
            })
        })?;
        validate_update_result(&result)?;
        Ok(result)
    }

    pub fn delete(
        &self,
        db: &AppDatabase,
        input: McpServerDeleteInputDto,
    ) -> Result<McpServerDeleteResultDto> {
        validate_delete_input(&input)?;
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start MCP Server delete transaction")?;
            assert_catalog_revision(&transaction, input.expected_catalog_revision)?;
            let current = load_server(&transaction, &input.server_id)?
                .ok_or_else(|| ServiceError::not_found("server", "MCP Server was not found"))?;
            if current.revision != input.expected_server_revision {
                return validation("expectedServerRevision", "MCP Server revision is stale");
            }
            if current.lifecycle_status != "disabled" {
                return validation("serverId", "MCP Server can only be deleted while disabled");
            }
            delete_server(&transaction, &input.server_id)?;
            bump_catalog_revision(&transaction)?;
            let revision = read_catalog_revision(&transaction)?;
            transaction
                .commit()
                .context("commit MCP Server delete transaction")?;
            Ok(McpServerDeleteResultDto {
                action: "delete",
                catalog_revision: revision,
                server_id: current.id,
                server_revision: current.revision,
            })
        })?;
        validate_delete_result(&result)?;
        Ok(result)
    }

    /// Restores the seeded fixture catalog. Idempotent: clearing and re-seeding
    /// produces the same state on every call, mirroring the Mock store's
    /// `reset()` (src/mocks/MockMcpServerStore.ts). Test/fixture boundary,
    /// not an IPC command.
    pub fn reset(&self, db: &AppDatabase) -> Result<()> {
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start MCP Server reset transaction")?;
            transaction
                .execute("DELETE FROM mcp_server", [])
                .context("clear MCP Servers for reset")?;
            transaction
                .execute("DELETE FROM mcp_server_catalog_state", [])
                .context("clear MCP Server catalog state for reset")?;
            insert_seed_rows(&transaction)?;
            transaction
                .commit()
                .context("commit MCP Server reset transaction")?;
            Ok(())
        })
    }
}

impl Default for McpServerStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/mcpServer.ts)
// ===========================================================================

fn validate_create_input(input: &McpServerCreateInputDto) -> Result<()> {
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

fn validate_update_input(input: &McpServerUpdateInputDto) -> Result<()> {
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

fn validate_delete_input(input: &McpServerDeleteInputDto) -> Result<()> {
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

/// Validates the draft and returns the normalized name (the domain normalizes
/// text before validation; the store re-validates trimmed/empty/bounds).
fn validate_draft(draft: &McpServerDraftDto, allow_keep: bool) -> Result<String> {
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

fn validate_transport_draft(draft: &McpServerTransportDraftDto, allow_keep: bool) -> Result<()> {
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

fn validate_configured_changes(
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

fn validate_http_url(value: &str) -> Result<()> {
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

fn validate_configured_values(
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

fn materialize_transport(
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

fn materialize_configured_values(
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
fn valid_protocol_id(value: &str) -> bool {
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

fn valid_configured_name(value: &str) -> bool {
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

fn nullable_canonical(value: Option<&str>, max: usize, _label: &'static str) -> Result<bool> {
    Ok(value.map_or(true, |text| {
        !text.is_empty() && text == text.trim() && utf16_len(text) <= max
    }))
}

fn normalize_nullable(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

fn canonical_iso(value: &str) -> bool {
    DateTime::parse_from_rfc3339(value)
        .map(|parsed| parsed.to_rfc3339_opts(SecondsFormat::Millis, true) == value)
        .unwrap_or(false)
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn iso_millis_z(value: &DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn capabilities() -> McpServerCapabilitiesDto {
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

struct CatalogSnapshot {
    revision: i64,
    installed_sources: Vec<McpServerSourceOptionDto>,
    servers: Vec<McpServerDto>,
}

fn to_snapshot_dto(snapshot: &CatalogSnapshot) -> McpServerSnapshotDto {
    McpServerSnapshotDto {
        catalog_revision: snapshot.revision,
        capabilities: capabilities(),
        installed_sources: snapshot.installed_sources.clone(),
        servers: snapshot.servers.clone(),
    }
}

fn validate_snapshot(snapshot: &CatalogSnapshot) -> Result<()> {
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

fn validate_server(server: &McpServerDto) -> Result<()> {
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

fn validate_transport(transport: &McpServerTransportDto) -> Result<()> {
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

fn validate_diagnostic_report(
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

fn validate_create_result(result: &McpServerCreateResultDto) -> Result<()> {
    if result.action != "create" || result.catalog_revision < 1 {
        return validation("snapshot", "MCP Server create result is invalid");
    }
    validate_server(&result.server)
}

fn validate_update_result(result: &McpServerUpdateResultDto) -> Result<()> {
    if result.action != "update" || result.server.lifecycle_status != "disabled" {
        return validation("snapshot", "MCP Server update result is invalid");
    }
    validate_server(&result.server)
}

fn validate_delete_result(result: &McpServerDeleteResultDto) -> Result<()> {
    if result.action != "delete"
        || result.catalog_revision < 1
        || result.server_revision < 1
        || !valid_protocol_id(&result.server_id)
    {
        return validation("snapshot", "MCP Server delete result is invalid");
    }
    Ok(())
}

fn parse_iso(value: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(value)
        .map(|parsed| parsed.with_timezone(&Utc))
        .unwrap_or_else(|_| DateTime::<Utc>::from_timestamp(0, 0).expect("epoch is valid"))
}

// ===========================================================================
// Persistence helpers
// ===========================================================================

struct ServerRecord {
    id: String,
    revision: i64,
    sort_order: i64,
    name: String,
    description: Option<String>,
    source_entry_id: Option<String>,
    transport_kind: String,
    command: Option<String>,
    arguments: Vec<String>,
    working_directory: Option<String>,
    environment: Vec<McpServerConfiguredValueDto>,
    url: Option<String>,
    headers: Vec<McpServerConfiguredValueDto>,
    lifecycle_status: String,
    health_status: String,
    created_at: String,
    updated_at: String,
    last_started_at: Option<String>,
    last_restarted_at: Option<String>,
    last_test: Option<McpServerConnectionTestReceiptDto>,
    last_diagnostics: Option<McpServerDiagnosticReportDto>,
}

impl McpServerTransportDto {
    fn kind(&self) -> &'static str {
        match self {
            Self::Stdio { .. } => "stdio",
            Self::StreamableHttp { .. } => "streamable-http",
            Self::Sse { .. } => "sse",
        }
    }

    fn command(&self) -> Option<&str> {
        match self {
            Self::Stdio { command, .. } => Some(command),
            _ => None,
        }
    }

    fn arguments(&self) -> &[String] {
        match self {
            Self::Stdio { arguments, .. } => arguments,
            _ => &[],
        }
    }

    fn working_directory(&self) -> Option<&str> {
        match self {
            Self::Stdio {
                working_directory, ..
            } => working_directory.as_deref(),
            _ => None,
        }
    }

    fn environment(&self) -> &[McpServerConfiguredValueDto] {
        match self {
            Self::Stdio { environment, .. } => environment,
            _ => &[],
        }
    }

    fn url(&self) -> Option<&str> {
        match self {
            Self::StreamableHttp { url, .. } | Self::Sse { url, .. } => Some(url),
            _ => None,
        }
    }

    fn headers(&self) -> &[McpServerConfiguredValueDto] {
        match self {
            Self::StreamableHttp { headers, .. } | Self::Sse { headers, .. } => headers,
            _ => &[],
        }
    }
}

fn load_snapshot(connection: &Connection) -> Result<CatalogSnapshot> {
    let revision = read_catalog_revision(connection)?;
    let installed_sources = load_installed_sources(connection)?;
    let servers = load_all_servers(connection)?;
    Ok(CatalogSnapshot {
        revision,
        installed_sources,
        servers,
    })
}

fn read_catalog_revision(connection: &Connection) -> Result<i64> {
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

fn load_installed_sources(connection: &Connection) -> Result<Vec<McpServerSourceOptionDto>> {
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

fn read_source_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<McpServerSourceOptionDto> {
    Ok(McpServerSourceOptionDto {
        id: row.get(0)?,
        name: row.get(1)?,
        publisher: row.get(2)?,
        installed_at: row.get(3)?,
    })
}

fn load_all_servers(connection: &Connection) -> Result<Vec<McpServerDto>> {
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

fn load_server(connection: &Connection, server_id: &str) -> Result<Option<McpServerDto>> {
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

fn read_server_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<McpServerDto> {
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

fn parse_json_array(json: Option<&str>) -> Vec<String> {
    json.and_then(|json| serde_json::from_str(json).ok())
        .unwrap_or_default()
}

fn parse_configured_values(json: Option<&str>) -> Vec<McpServerConfiguredValueDto> {
    json.and_then(|json| serde_json::from_str(json).ok())
        .unwrap_or_default()
}

fn parse_json_optional<T: for<'de> Deserialize<'de>>(json: Option<String>) -> Option<T> {
    json.and_then(|json| serde_json::from_str(&json).ok())
}

fn insert_server(transaction: &Transaction<'_>, record: &ServerRecord) -> Result<()> {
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

fn update_server(transaction: &Transaction<'_>, record: &ServerRecord) -> Result<()> {
    delete_server(transaction, &record.id)?;
    insert_server(transaction, record)
}

fn delete_server(transaction: &Transaction<'_>, server_id: &str) -> Result<()> {
    let changed = transaction
        .execute("DELETE FROM mcp_server WHERE id = ?1", params![server_id])
        .context("delete MCP Server row")?;
    if changed == 0 {
        return validation("serverId", "MCP Server was not found");
    }
    Ok(())
}

fn bump_catalog_revision(transaction: &Transaction<'_>) -> Result<()> {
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

fn assert_catalog_revision(connection: &Connection, expected: i64) -> Result<()> {
    let current = read_catalog_revision(connection)?;
    if current != expected {
        return validation(
            "expectedCatalogRevision",
            "MCP Server catalog revision is stale",
        );
    }
    Ok(())
}

fn next_sort_order(connection: &Connection) -> Result<i64> {
    let maximum: i64 = connection
        .query_row(
            "SELECT COALESCE(MAX(sort_order), 0) FROM mcp_server",
            [],
            |row| row.get(0),
        )
        .context("query MCP Server sort order")?;
    Ok(maximum + 10)
}

fn assert_unique_name(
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

fn capture_source(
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

fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

// ===========================================================================
// Seed fixture (mirrors migration 016 and src/mocks/fixtures/mcpServerFixtures.ts)
// ===========================================================================

fn insert_seed_rows(transaction: &Transaction<'_>) -> Result<()> {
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

#[cfg(test)]
mod tests {
    use chrono::NaiveDateTime;
    use tempfile::TempDir;

    use super::*;
    use crate::db::AppDatabase;

    fn fixed_now(iso: &str) -> DateTime<Utc> {
        NaiveDateTime::parse_from_str(iso, "%Y-%m-%dT%H:%M:%S%.fZ")
            .expect("valid fixed now")
            .and_utc()
    }

    fn fixture() -> (TempDir, AppDatabase, McpServerStore) {
        let temp_dir = TempDir::new().expect("create temp dir");
        let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
        let store = McpServerStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
        (temp_dir, db, store)
    }

    fn stdio_draft() -> McpServerDraftDto {
        McpServerDraftDto {
            name: "Nona Fixture Profile".to_owned(),
            description: Some("A deterministic stdio profile.".to_owned()),
            source_entry_id: Some("schema-lens".to_owned()),
            transport: McpServerTransportDraftDto {
                kind: "stdio".to_owned(),
                command: Some("nona-mcp".to_owned()),
                arguments: Some(vec!["serve".to_owned(), "--fixture".to_owned()]),
                working_directory: Some("/workspace/demo".to_owned()),
                environment: Some(vec![McpServerConfiguredValueChangeDto {
                    name: "NONA_MODE".to_owned(),
                    action: "set".to_owned(),
                    value: Some("x".repeat(16)),
                }]),
                url: None,
                headers: None,
            },
        }
    }

    fn http_draft(kind: &str) -> McpServerDraftDto {
        McpServerDraftDto {
            name: "Knowledge Stream Profile".to_owned(),
            description: None,
            source_entry_id: None,
            transport: McpServerTransportDraftDto {
                kind: kind.to_owned(),
                command: None,
                arguments: None,
                working_directory: None,
                environment: None,
                url: Some("https://knowledge-stream.invalid/mcp".to_owned()),
                headers: Some(vec![McpServerConfiguredValueChangeDto {
                    name: "Authorization".to_owned(),
                    action: "set".to_owned(),
                    value: Some("secret-token".to_owned()),
                }]),
            },
        }
    }

    fn create_input(
        draft: McpServerDraftDto,
        expected_catalog_revision: i64,
    ) -> McpServerCreateInputDto {
        McpServerCreateInputDto {
            action: "create".to_owned(),
            expected_catalog_revision,
            draft,
        }
    }

    fn update_input(
        server_id: &str,
        expected_server_revision: i64,
        draft: McpServerDraftDto,
    ) -> McpServerUpdateInputDto {
        McpServerUpdateInputDto {
            action: "update".to_owned(),
            server_id: server_id.to_owned(),
            expected_server_revision,
            draft,
        }
    }

    fn delete_input(
        server_id: &str,
        expected_catalog_revision: i64,
        expected_server_revision: i64,
    ) -> McpServerDeleteInputDto {
        McpServerDeleteInputDto {
            action: "delete".to_owned(),
            server_id: server_id.to_owned(),
            expected_catalog_revision,
            expected_server_revision,
        }
    }

    fn server<'a>(snapshot: &'a McpServerSnapshotDto, id: &str) -> &'a McpServerDto {
        snapshot
            .servers
            .iter()
            .find(|server| server.id == id)
            .expect("server exists in snapshot")
    }

    #[test]
    fn loads_the_seeded_catalog_with_persisted_capabilities() -> Result<()> {
        let (_dir, db, store) = fixture();
        let snapshot = store.load(&db)?;
        assert_eq!(snapshot.catalog_revision, 1);
        assert_eq!(snapshot.capabilities.adapter, "tauri");
        assert_eq!(snapshot.capabilities.persistence, "config");
        assert_eq!(
            snapshot.capabilities.transports,
            "stdio-streamable-http-sse"
        );
        assert_eq!(snapshot.capabilities.mutations, "real");
        assert_eq!(snapshot.capabilities.lifecycle, "simulated");
        assert_eq!(snapshot.capabilities.connection_test, "simulated");
        assert_eq!(snapshot.capabilities.diagnostics, "fixture");
        assert_eq!(snapshot.capabilities.tool_discovery, "fixture");
        assert_eq!(snapshot.capabilities.tool_execution, "disabled");
        assert_eq!(snapshot.capabilities.host_execution, "disabled");
        assert_eq!(snapshot.capabilities.network_access, "disabled");
        assert_eq!(snapshot.capabilities.scope, "application");
        assert_eq!(snapshot.installed_sources.len(), 1);
        assert_eq!(snapshot.installed_sources[0].id, "schema-lens");
        assert_eq!(snapshot.servers.len(), 3);

        let local = server(&snapshot, "local-fixture");
        assert_eq!(local.revision, 1);
        assert_eq!(local.lifecycle_status, "disabled");
        assert_eq!(local.health_status, "untested");
        assert_eq!(local.source_entry_id.as_deref(), Some("schema-lens"));
        let McpServerTransportDto::Stdio {
            command,
            arguments,
            working_directory,
            environment,
        } = &local.transport
        else {
            panic!("local fixture must be stdio");
        };
        assert_eq!(command, "nona-mcp-fixture");
        assert_eq!(arguments, &["serve", "--profile", "local"]);
        assert_eq!(working_directory.as_deref(), Some("/mock/workspace"));
        assert_eq!(environment.len(), 2);
        assert_eq!(environment[0].name, "NONA_PROFILE");
        assert_eq!(environment[0].status, "configured");
        assert_eq!(environment[1].status, "needs-attention");

        let knowledge = server(&snapshot, "knowledge-stream");
        assert_eq!(knowledge.revision, 3);
        assert_eq!(knowledge.lifecycle_status, "running");
        assert_eq!(knowledge.health_status, "healthy");
        assert_eq!(
            knowledge.last_started_at.as_deref(),
            Some("2026-07-17T23:10:00.000Z")
        );
        assert_eq!(knowledge.last_test.as_ref().unwrap().outcome, "healthy");
        assert_eq!(
            knowledge
                .last_diagnostics
                .as_ref()
                .unwrap()
                .overall_severity,
            "warning"
        );
        let McpServerTransportDto::StreamableHttp { url, headers } = &knowledge.transport else {
            panic!("knowledge fixture must be streamable-http");
        };
        assert_eq!(url, "https://knowledge-stream.invalid/mcp");
        assert_eq!(headers.len(), 2);

        let legacy = server(&snapshot, "legacy-events");
        assert_eq!(legacy.lifecycle_status, "error");
        assert_eq!(legacy.health_status, "unhealthy");
        assert_eq!(legacy.last_test.as_ref().unwrap().outcome, "unhealthy");
        Ok(())
    }

    #[test]
    fn creates_a_stdio_server_with_source_projection_and_revision_bump() -> Result<()> {
        let (_dir, db, store) = fixture();
        let result = store.create(&db, create_input(stdio_draft(), 1))?;
        assert_eq!(result.action, "create");
        assert_eq!(result.catalog_revision, 2);
        assert_eq!(result.server.revision, 1);
        assert_eq!(result.server.lifecycle_status, "disabled");
        assert_eq!(result.server.health_status, "untested");
        assert_eq!(
            result.server.source_entry_id.as_deref(),
            Some("schema-lens")
        );
        assert_eq!(result.server.sort_order, 40);
        assert_eq!(result.server.created_at, "2026-08-16T09:30:00.000Z");
        assert_eq!(result.server.updated_at, "2026-08-16T09:30:00.000Z");
        let McpServerTransportDto::Stdio { environment, .. } = &result.server.transport else {
            panic!("created transport must be stdio");
        };
        assert_eq!(environment[0].status, "configured");
        assert_eq!(environment[0].updated_at, "2026-08-16T09:30:00.000Z");

        let snapshot = store.load(&db)?;
        assert_eq!(snapshot.catalog_revision, 2);
        assert_eq!(snapshot.servers.len(), 4);
        assert_eq!(snapshot.servers[3].id, result.server.id);
        Ok(())
    }

    #[test]
    fn creates_http_and_sse_servers_with_case_insensitive_header_uniqueness() -> Result<()> {
        let (_dir, db, store) = fixture();

        let http = store.create(&db, create_input(http_draft("streamable-http"), 1))?;
        assert_eq!(http.catalog_revision, 2);
        let McpServerTransportDto::StreamableHttp { url, headers } = &http.server.transport else {
            panic!("created transport must be streamable-http");
        };
        assert_eq!(url, "https://knowledge-stream.invalid/mcp");
        assert_eq!(headers[0].name, "Authorization");
        assert_eq!(headers[0].status, "configured");

        let mut sse_draft = http_draft("sse");
        sse_draft.name = "Legacy Events Profile".to_owned();
        let sse = store.create(&db, create_input(sse_draft, 2))?;
        assert_eq!(sse.catalog_revision, 3);
        assert!(matches!(
            sse.server.transport,
            McpServerTransportDto::Sse { .. }
        ));

        // A duplicate header differing only in case must be rejected.
        let mut draft = http_draft("streamable-http");
        draft.name = "Case Duplicate".to_owned();
        if let Some(headers) = draft.transport.headers.as_mut() {
            headers.push(McpServerConfiguredValueChangeDto {
                name: "authorization".to_owned(),
                action: "set".to_owned(),
                value: Some("token".to_owned()),
            });
        }
        let error = store
            .create(&db, create_input(draft, 3))
            .expect_err("case-insensitive duplicate header must fail");
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "transport"
        ));
        Ok(())
    }

    #[test]
    fn create_rejects_stale_revision_unknown_source_and_duplicate_name() -> Result<()> {
        let (_dir, db, store) = fixture();

        let stale = store
            .create(&db, create_input(stdio_draft(), 2))
            .expect_err("stale catalog revision must fail");
        assert!(matches!(
            stale.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedCatalogRevision"
        ));

        let mut unknown_source = stdio_draft();
        unknown_source.source_entry_id = Some("missing-entry".to_owned());
        let unknown = store
            .create(&db, create_input(unknown_source, 1))
            .expect_err("unknown source must fail");
        assert!(matches!(
            unknown.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "sourceEntryId"
        ));

        let mut uninstalled = stdio_draft();
        uninstalled.source_entry_id = Some("repo-navigator".to_owned());
        let uninstalled = store
            .create(&db, create_input(uninstalled, 1))
            .expect_err("uninstalled source must fail");
        assert!(matches!(
            uninstalled.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "sourceEntryId"
        ));

        let mut duplicate = stdio_draft();
        duplicate.name = "Local Fixture Server".to_owned();
        let duplicate = store
            .create(&db, create_input(duplicate, 1))
            .expect_err("duplicate name must fail");
        assert!(matches!(
            duplicate.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "name"
        ));
        Ok(())
    }

    #[test]
    fn create_rejects_keep_and_invalid_transport_values() -> Result<()> {
        let (_dir, db, store) = fixture();

        let mut keep = stdio_draft();
        if let Some(environment) = keep.transport.environment.as_mut() {
            environment.push(McpServerConfiguredValueChangeDto {
                name: "KEEP_ME".to_owned(),
                action: "keep".to_owned(),
                value: None,
            });
        }
        let keep_error = store
            .create(&db, create_input(keep, 1))
            .expect_err("keep during create must fail");
        assert!(matches!(
            keep_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "transport"
        ));

        let mut coexist = stdio_draft();
        coexist.transport.url = Some("https://coexist.invalid/mcp".to_owned());
        let coexist_error = store
            .create(&db, create_input(coexist, 1))
            .expect_err("coexisting transport fields must fail");
        assert!(matches!(
            coexist_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "transport"
        ));

        let mut bad_url = http_draft("streamable-http");
        bad_url.transport.url = Some("ftp://knowledge-stream.invalid/mcp".to_owned());
        let url_error = store
            .create(&db, create_input(bad_url, 1))
            .expect_err("non-http url must fail");
        assert!(matches!(
            url_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "url"
        ));

        let mut credentials = http_draft("sse");
        credentials.transport.url =
            Some("https://user:pass@knowledge-stream.invalid/events".to_owned());
        let credential_error = store
            .create(&db, create_input(credentials, 1))
            .expect_err("url credentials must fail");
        assert!(matches!(
            credential_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "url"
        ));

        let mut newline_argument = stdio_draft();
        newline_argument.transport.arguments = Some(vec!["serve\ninjected".to_owned()]);
        let argument_error = store
            .create(&db, create_input(newline_argument, 1))
            .expect_err("newline argument must fail");
        assert!(matches!(
            argument_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "arguments"
        ));

        let mut empty_set = stdio_draft();
        if let Some(environment) = empty_set.transport.environment.as_mut() {
            environment[0].value = Some(String::new());
        }
        let empty_error = store
            .create(&db, create_input(empty_set, 1))
            .expect_err("empty authored value must fail");
        assert!(matches!(
            empty_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "transport"
        ));
        Ok(())
    }

    #[test]
    fn updates_a_disabled_server_with_keep_semantics() -> Result<()> {
        let (_dir, db, store) = fixture();

        let mut draft = stdio_draft();
        draft.name = "Renamed Fixture".to_owned();
        draft.transport.command = Some("nona-mcp-v2".to_owned());
        draft.transport.environment = Some(vec![McpServerConfiguredValueChangeDto {
            name: "NONA_PROFILE".to_owned(),
            action: "keep".to_owned(),
            value: None,
        }]);
        let result = store.update(&db, update_input("local-fixture", 1, draft))?;
        assert_eq!(result.action, "update");
        assert_eq!(result.server.id, "local-fixture");
        assert_eq!(result.server.revision, 2);
        assert_eq!(result.server.name, "Renamed Fixture");
        assert_eq!(result.server.lifecycle_status, "disabled");
        let McpServerTransportDto::Stdio {
            command,
            environment,
            ..
        } = &result.server.transport
        else {
            panic!("updated transport must be stdio");
        };
        assert_eq!(command, "nona-mcp-v2");
        assert_eq!(environment.len(), 1);
        assert_eq!(environment[0].name, "NONA_PROFILE");
        assert_eq!(environment[0].status, "configured");
        assert_eq!(environment[0].updated_at, "2026-07-17T23:02:00.000Z");

        let reloaded = store.load(&db)?;
        let updated = server(&reloaded, "local-fixture");
        assert_eq!(updated.revision, 2);
        assert_eq!(updated.name, "Renamed Fixture");
        Ok(())
    }

    #[test]
    fn update_rejects_stale_revision_running_server_and_unavailable_keep() -> Result<()> {
        let (_dir, db, store) = fixture();

        let stale = store
            .update(&db, update_input("local-fixture", 5, stdio_draft()))
            .expect_err("stale server revision must fail");
        assert!(matches!(
            stale.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedServerRevision"
        ));

        let running = store
            .update(&db, update_input("knowledge-stream", 3, stdio_draft()))
            .expect_err("updating a running server must fail");
        assert!(matches!(
            running.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "serverId"
        ));

        let mut draft = stdio_draft();
        draft.name = "Keep Unavailable".to_owned();
        if let Some(environment) = draft.transport.environment.as_mut() {
            environment[0] = McpServerConfiguredValueChangeDto {
                name: "MISSING_VAR".to_owned(),
                action: "keep".to_owned(),
                value: None,
            };
        }
        let missing_keep = store
            .update(&db, update_input("local-fixture", 1, draft))
            .expect_err("keep of an unavailable name must fail");
        assert!(matches!(
            missing_keep.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "transport"
        ));

        let mut draft = stdio_draft();
        draft.name = "Needs Attention Keep".to_owned();
        if let Some(environment) = draft.transport.environment.as_mut() {
            environment[0] = McpServerConfiguredValueChangeDto {
                name: "NONA_CACHE_MODE".to_owned(),
                action: "keep".to_owned(),
                value: None,
            };
        }
        let needs_attention = store
            .update(&db, update_input("local-fixture", 1, draft))
            .expect_err("keep of a needs-attention value must fail");
        assert!(matches!(
            needs_attention.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "transport"
        ));
        Ok(())
    }

    #[test]
    fn deletes_a_disabled_server_and_protects_active_servers() -> Result<()> {
        let (_dir, db, store) = fixture();

        // Running and error servers are protected (Mock canDelete semantics).
        let running = store
            .delete(&db, delete_input("knowledge-stream", 1, 3))
            .expect_err("deleting a running server must fail");
        assert!(matches!(
            running.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "serverId"
        ));
        let error_server = store
            .delete(&db, delete_input("legacy-events", 1, 2))
            .expect_err("deleting an error server must fail");
        assert!(matches!(
            error_server.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "serverId"
        ));

        // Stale catalog and server revisions are typed conflicts.
        let stale_catalog = store
            .delete(&db, delete_input("local-fixture", 2, 1))
            .expect_err("stale catalog revision must fail");
        assert!(matches!(
            stale_catalog.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedCatalogRevision"
        ));

        let created = store.create(&db, create_input(stdio_draft(), 1))?;
        let server_id = created.server.id.clone();
        let result = store.delete(&db, delete_input(&server_id, 2, 1))?;
        assert_eq!(result.action, "delete");
        assert_eq!(result.catalog_revision, 3);
        assert_eq!(result.server_id, server_id);
        assert_eq!(result.server_revision, 1);

        let snapshot = store.load(&db)?;
        assert_eq!(snapshot.catalog_revision, 3);
        assert_eq!(snapshot.servers.len(), 3);
        assert!(snapshot.servers.iter().all(|server| server.id != server_id));

        let stale_server = store
            .delete(&db, delete_input("local-fixture", 3, 3))
            .expect_err("stale server revision must fail");
        assert!(matches!(
            stale_server.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedServerRevision"
        ));
        Ok(())
    }

    #[test]
    fn mutations_survive_reopen_without_re_execution() -> Result<()> {
        let (dir, db, store) = fixture();
        store.create(&db, create_input(stdio_draft(), 1))?;

        let reopened = AppDatabase::open_at(dir.path().to_path_buf()).expect("reopen database");
        let snapshot = store.load(&reopened)?;
        assert_eq!(snapshot.catalog_revision, 2);
        assert_eq!(snapshot.servers.len(), 4);
        assert_eq!(snapshot.servers[3].name, "Nona Fixture Profile");
        assert_eq!(
            snapshot.servers[3].source_entry_id.as_deref(),
            Some("schema-lens")
        );
        Ok(())
    }

    #[test]
    fn reset_restores_the_seeded_fixture() -> Result<()> {
        let (_dir, db, store) = fixture();
        store.create(&db, create_input(stdio_draft(), 1))?;
        assert_eq!(store.load(&db)?.catalog_revision, 2);

        store.reset(&db)?;
        let snapshot = store.load(&db)?;
        assert_eq!(snapshot.catalog_revision, 1);
        assert_eq!(snapshot.servers.len(), 3);
        assert_eq!(snapshot.servers[0].id, "local-fixture");
        Ok(())
    }

    #[test]
    fn rejects_invalid_inputs_and_ids() -> Result<()> {
        let (_dir, db, store) = fixture();

        let bad_action = store
            .create(
                &db,
                McpServerCreateInputDto {
                    action: "upsert".to_owned(),
                    expected_catalog_revision: 1,
                    draft: stdio_draft(),
                },
            )
            .expect_err("invalid action must fail");
        assert!(matches!(
            bad_action.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "action"
        ));

        let zero_revision = store
            .create(&db, create_input(stdio_draft(), 0))
            .expect_err("non-positive revision must fail");
        assert!(matches!(
            zero_revision.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedCatalogRevision"
        ));

        let mut untrimmed = stdio_draft();
        untrimmed.name = "  Untrimmed Name  ".to_owned();
        let untrimmed_error = store
            .create(&db, create_input(untrimmed, 1))
            .expect_err("untrimmed name must fail");
        assert!(matches!(
            untrimmed_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "name"
        ));

        let mut bad_kind = stdio_draft();
        bad_kind.transport.kind = "spawn".to_owned();
        let kind_error = store
            .create(&db, create_input(bad_kind, 1))
            .expect_err("invalid transport kind must fail");
        assert!(matches!(
            kind_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "transport"
        ));

        let mut long_command = stdio_draft();
        long_command.transport.command = Some("x".repeat(501));
        let command_error = store
            .create(&db, create_input(long_command, 1))
            .expect_err("over-long command must fail");
        assert!(matches!(
            command_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "command"
        ));

        let mut many_arguments = stdio_draft();
        many_arguments.transport.arguments =
            Some((0..65).map(|index| format!("arg{index}")).collect());
        let arguments_error = store
            .create(&db, create_input(many_arguments, 1))
            .expect_err("over-bounded arguments must fail");
        assert!(matches!(
            arguments_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "arguments"
        ));

        let missing = store
            .update(&db, update_input("missing-server", 1, stdio_draft()))
            .expect_err("missing server must be classified");
        assert!(matches!(
            missing.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "server"
        ));
        Ok(())
    }

    #[test]
    fn get_capabilities_reports_the_real_route() {
        let store = McpServerStore::new();
        let capabilities = store.get_capabilities();
        assert_eq!(capabilities.adapter, "tauri");
        assert_eq!(capabilities.persistence, "config");
        assert_eq!(capabilities.mutations, "real");
        assert_eq!(capabilities.lifecycle, "simulated");
        assert_eq!(capabilities.network_access, "disabled");
    }
}
