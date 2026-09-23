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
const MAX_TOOL_DESCRIPTION_LENGTH: usize = 1_000;
const MAX_TOOL_PROPERTY_DESCRIPTION_LENGTH: usize = 500;
const MAX_TOOL_ENUM_VALUE_LENGTH: usize = 240;
const MAX_TOOLS: usize = 100;
const MAX_TOOL_PROPERTIES: usize = 64;
const MAX_TOOL_ENUM_VALUES: usize = 32;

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
const TOOL_PROPERTY_TYPES: [&str; 4] = ["string", "number", "integer", "boolean"];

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

/// Shared target-operation input (Task 8.2.2): enable / disable / restart /
/// test-connection / run-diagnostics / list-tools all carry the same closed
/// shape (`action`, `serverId`, `expectedServerRevision`).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerTargetInputDto {
    pub action: String,
    pub server_id: String,
    pub expected_server_revision: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerEnableResultDto {
    pub action: &'static str,
    pub server: McpServerDto,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerDisableResultDto {
    pub action: &'static str,
    pub server: McpServerDto,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerRestartResultDto {
    pub action: &'static str,
    pub server: McpServerDto,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerTestResultDto {
    pub action: &'static str,
    pub server: McpServerDto,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerDiagnoseResultDto {
    pub action: &'static str,
    pub server: McpServerDto,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerToolInputPropertyDto {
    #[serde(rename = "type")]
    pub property_type: String,
    pub description: Option<String>,
    pub enum_values: Option<Vec<String>>,
}

/// Ordered tool input-property map. serde_json's `Map` only serializes
/// `Value` payloads, so this wrapper keeps fixture order and type safety while
/// emitting a JSON object on the wire.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpServerToolProperties(pub Vec<(String, McpServerToolInputPropertyDto)>);

impl McpServerToolProperties {
    #[cfg(test)]
    fn get(&self, name: &str) -> Option<&McpServerToolInputPropertyDto> {
        self.0
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value)
    }
}

impl Serialize for McpServerToolProperties {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut map = serializer.serialize_map(Some(self.0.len()))?;
        for (name, property) in &self.0 {
            map.serialize_entry(name, property)?;
        }
        map.end()
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerToolInputSchemaDto {
    #[serde(rename = "type")]
    pub schema_type: String,
    pub properties: McpServerToolProperties,
    pub required: Vec<String>,
    pub additional_properties: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerToolHintsDto {
    pub read_only: bool,
    pub destructive: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerToolDefinitionDto {
    pub id: String,
    pub sort_order: i64,
    pub name: String,
    pub description: String,
    pub input_schema: McpServerToolInputSchemaDto,
    pub hints: Option<McpServerToolHintsDto>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerToolsResultDto {
    pub action: &'static str,
    pub server_id: String,
    pub server_revision: i64,
    pub tools_revision: i64,
    pub tools: Vec<McpServerToolDefinitionDto>,
    pub total: i64,
    pub has_more: bool,
    pub next_cursor: Option<String>,
}

// ===========================================================================
// Store
// ===========================================================================

#[derive(Debug, Clone)]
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

    /// Simulated lifecycle start (Task 8.2.2). No OS process is spawned: the
    /// capability gate keeps `hostExecution` disabled and the execution policy
    /// process evaluator is always-deny, so the transition is a deterministic
    /// state change mirroring `MockMcpServerStore.completeLifecycle` exactly.
    /// Only `disabled` and `error` servers may be enabled; the result is
    /// `running` with health reset to `untested` and stale test/diagnostic
    /// data cleared.
    pub fn enable(
        &self,
        db: &AppDatabase,
        input: McpServerTargetInputDto,
    ) -> Result<McpServerEnableResultDto> {
        validate_target_input("enable", &input)?;
        let now = iso_millis_z(&(self.now)());
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start MCP Server enable transaction")?;
            let current = require_target(&transaction, &input)?;
            if !matches!(current.lifecycle_status.as_str(), "disabled" | "error") {
                return validation(
                    "serverId",
                    "MCP Server cannot be enabled from its current state",
                );
            }
            let updated = lifecycle_record(
                &current,
                "running",
                &now,
                Some(now.clone()),
                current.last_restarted_at.clone(),
            );
            update_server(&transaction, &updated)?;
            let updated_dto = load_server(&transaction, &updated.id)?
                .ok_or_else(|| ServiceError::not_found("server", "MCP Server was not found"))?;
            transaction
                .commit()
                .context("commit MCP Server enable transaction")?;
            validate_server(&updated_dto)?;
            Ok(McpServerEnableResultDto {
                action: "enable",
                server: updated_dto,
            })
        })?;
        validate_server_status_result(&result.server, "running")?;
        Ok(result)
    }

    /// Simulated lifecycle stop. `running` and `error` servers may be disabled;
    /// the result is `disabled` with `lastStartedAt` preserved and health reset
    /// to `untested`. Mirrors `MockMcpServerStore.completeLifecycle` disable.
    pub fn disable(
        &self,
        db: &AppDatabase,
        input: McpServerTargetInputDto,
    ) -> Result<McpServerDisableResultDto> {
        validate_target_input("disable", &input)?;
        let now = iso_millis_z(&(self.now)());
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start MCP Server disable transaction")?;
            let current = require_target(&transaction, &input)?;
            if !matches!(current.lifecycle_status.as_str(), "running" | "error") {
                return validation(
                    "serverId",
                    "MCP Server cannot be disabled from its current state",
                );
            }
            let updated = lifecycle_record(
                &current,
                "disabled",
                &now,
                current.last_started_at.clone(),
                current.last_restarted_at.clone(),
            );
            update_server(&transaction, &updated)?;
            let updated_dto = load_server(&transaction, &updated.id)?
                .ok_or_else(|| ServiceError::not_found("server", "MCP Server was not found"))?;
            transaction
                .commit()
                .context("commit MCP Server disable transaction")?;
            validate_server(&updated_dto)?;
            Ok(McpServerDisableResultDto {
                action: "disable",
                server: updated_dto,
            })
        })?;
        validate_server_status_result(&result.server, "disabled")?;
        Ok(result)
    }

    /// Simulated lifecycle restart. Only `running` servers may restart; the
    /// result stays `running` with both `lastStartedAt` and `lastRestartedAt`
    /// advanced and health reset to `untested`.
    pub fn restart(
        &self,
        db: &AppDatabase,
        input: McpServerTargetInputDto,
    ) -> Result<McpServerRestartResultDto> {
        validate_target_input("restart", &input)?;
        let now = iso_millis_z(&(self.now)());
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start MCP Server restart transaction")?;
            let current = require_target(&transaction, &input)?;
            if current.lifecycle_status != "running" {
                return validation("serverId", "MCP Server can only restart while running");
            }
            let updated = lifecycle_record(
                &current,
                "running",
                &now,
                Some(now.clone()),
                Some(now.clone()),
            );
            update_server(&transaction, &updated)?;
            let updated_dto = load_server(&transaction, &updated.id)?
                .ok_or_else(|| ServiceError::not_found("server", "MCP Server was not found"))?;
            transaction
                .commit()
                .context("commit MCP Server restart transaction")?;
            validate_server(&updated_dto)?;
            Ok(McpServerRestartResultDto {
                action: "restart",
                server: updated_dto,
            })
        })?;
        validate_server_status_result(&result.server, "running")?;
        Ok(result)
    }

    /// Simulated connection test. Available for every stable lifecycle status;
    /// the outcome and summary come from the per-server fixture template
    /// (mirroring `MockMcpServerStore.connectionTemplate`), the receipt id and
    /// `testedAt` are fresh, and the server revision advances once. Headers and
    /// environment values never appear in the receipt (secret boundary).
    pub fn test_connection(
        &self,
        db: &AppDatabase,
        input: McpServerTargetInputDto,
    ) -> Result<McpServerTestResultDto> {
        validate_target_input("test-connection", &input)?;
        let now = iso_millis_z(&(self.now)());
        let receipt_id = format!("connection-{}", Uuid::new_v4());
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start MCP Server connection test transaction")?;
            let current = require_target(&transaction, &input)?;
            if !is_stable_status(&current.lifecycle_status) {
                return validation(
                    "serverId",
                    "MCP Server connection test is unavailable while transitioning",
                );
            }
            let (outcome, summary) = connection_outcome(&current.id);
            let receipt = McpServerConnectionTestReceiptDto {
                id: receipt_id,
                outcome: outcome.to_owned(),
                summary: summary.to_owned(),
                tested_at: now.clone(),
            };
            let updated = ServerRecord {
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
                lifecycle_status: current.lifecycle_status.clone(),
                health_status: outcome.to_owned(),
                created_at: current.created_at.clone(),
                updated_at: now.clone(),
                last_started_at: current.last_started_at.clone(),
                last_restarted_at: current.last_restarted_at.clone(),
                last_test: Some(receipt),
                last_diagnostics: current.last_diagnostics.clone(),
            };
            update_server(&transaction, &updated)?;
            let updated_dto = load_server(&transaction, &updated.id)?
                .ok_or_else(|| ServiceError::not_found("server", "MCP Server was not found"))?;
            transaction
                .commit()
                .context("commit MCP Server connection test transaction")?;
            validate_server(&updated_dto)?;
            Ok(McpServerTestResultDto {
                action: "test-connection",
                server: updated_dto,
            })
        })?;
        validate_server_result(&result.server)?;
        if result.server.last_test.is_none() {
            return validation(
                "snapshot",
                "MCP Server connection-test result is incomplete",
            );
        }
        Ok(result)
    }

    /// Deterministic diagnostic run. Available for every stable lifecycle
    /// status; checks come from the per-server fixture template (mirroring
    /// `MockMcpServerStore.diagnosticTemplate`), the report id and
    /// `generatedAt` are fresh, and the server revision advances once. The
    /// report contains only code-owned copy, never env/header values.
    pub fn run_diagnostics(
        &self,
        db: &AppDatabase,
        input: McpServerTargetInputDto,
    ) -> Result<McpServerDiagnoseResultDto> {
        validate_target_input("run-diagnostics", &input)?;
        let now = iso_millis_z(&(self.now)());
        let report_id = format!("diagnostic-{}", Uuid::new_v4());
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start MCP Server diagnostics transaction")?;
            let current = require_target(&transaction, &input)?;
            if !is_stable_status(&current.lifecycle_status) {
                return validation(
                    "serverId",
                    "MCP Server diagnostics are unavailable while transitioning",
                );
            }
            let (overall_severity, checks) = diagnostic_template(&current.id);
            let report = McpServerDiagnosticReportDto {
                id: report_id,
                overall_severity: overall_severity.to_owned(),
                generated_at: now.clone(),
                checks,
            };
            let updated = ServerRecord {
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
                lifecycle_status: current.lifecycle_status.clone(),
                health_status: current.health_status.clone(),
                created_at: current.created_at.clone(),
                updated_at: now.clone(),
                last_started_at: current.last_started_at.clone(),
                last_restarted_at: current.last_restarted_at.clone(),
                last_test: current.last_test.clone(),
                last_diagnostics: Some(report),
            };
            update_server(&transaction, &updated)?;
            let updated_dto = load_server(&transaction, &updated.id)?
                .ok_or_else(|| ServiceError::not_found("server", "MCP Server was not found"))?;
            transaction
                .commit()
                .context("commit MCP Server diagnostics transaction")?;
            validate_server(&updated_dto)?;
            Ok(McpServerDiagnoseResultDto {
                action: "run-diagnostics",
                server: updated_dto,
            })
        })?;
        validate_server_result(&result.server)?;
        if result.server.last_diagnostics.is_none() {
            return validation("snapshot", "MCP Server diagnostic result is incomplete");
        }
        Ok(result)
    }

    /// Fixture tool discovery. Available only while `running`; the catalog
    /// comes from the per-server fixture template (mirroring
    /// `MockMcpServerStore.toolCatalog`) and is returned without mutating any
    /// server state (`serverRevision` is the current revision, not advanced).
    pub fn list_tools(
        &self,
        db: &AppDatabase,
        input: McpServerTargetInputDto,
    ) -> Result<McpServerToolsResultDto> {
        validate_target_input("list-tools", &input)?;
        let result = db.with_config(|connection| {
            let current = require_target(connection, &input)?;
            if current.lifecycle_status != "running" {
                return validation(
                    "serverId",
                    "MCP Server tools are available only while running",
                );
            }
            let (tools_revision, tools) = tool_catalog(&current.id);
            let total = tools.len() as i64;
            Ok(McpServerToolsResultDto {
                action: "list-tools",
                server_id: current.id.clone(),
                server_revision: current.revision,
                tools_revision,
                tools,
                total,
                has_more: false,
                next_cursor: None,
            })
        })?;
        validate_tools_result(&result)?;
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

#[path = "store_tail.rs"]
mod tail;
pub(crate) use self::tail::*;

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;


