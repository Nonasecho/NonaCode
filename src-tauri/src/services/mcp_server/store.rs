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

/// Validates the closed target-operation shape shared by enable / disable /
/// restart / test-connection / run-diagnostics / list-tools (Task 8.2.2),
/// mirroring `targetOperationInputValidationError` in src/domain/mcpServer.ts.
fn validate_target_input(action: &str, input: &McpServerTargetInputDto) -> Result<()> {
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

/// Mirrors `serverResultValidationError`: the server itself must be valid and
/// its final lifecycle status must be the expected stable status (transient
/// statuses are never observable in results).
fn validate_server_status_result(server: &McpServerDto, expected_status: &str) -> Result<()> {
    validate_server(server)?;
    if server.lifecycle_status != expected_status || !is_stable_status(&server.lifecycle_status) {
        return validation("snapshot", "MCP Server operation final status is invalid");
    }
    Ok(())
}

fn validate_server_result(server: &McpServerDto) -> Result<()> {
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
fn validate_tools_result(result: &McpServerToolsResultDto) -> Result<()> {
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

fn validate_tool(tool: &McpServerToolDefinitionDto) -> Result<()> {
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

fn validate_tool_schema(schema: &McpServerToolInputSchemaDto) -> Result<()> {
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

fn validate_tool_property(property: &McpServerToolInputPropertyDto) -> Result<()> {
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
fn require_target(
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

fn is_stable_status(status: &str) -> bool {
    matches!(status, "disabled" | "running" | "error")
}

/// Builds the post-lifecycle record (Task 8.2.2): revision + 1, the stable
/// final status, health reset to `untested`, stale test/diagnostic data
/// cleared, and Mock `completeLifecycle` timestamp semantics.
fn lifecycle_record(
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

const LONG_DIAGNOSTIC_DETAIL: &str = "This deterministic diagnostic explains how the Mock profile is validated without opening a socket, spawning a process, reading host configuration, or contacting a registry. The intentionally long copy exercises wrapping inside the Server detail panel while remaining fixture-owned, bounded, repeatable, and free of environment or header values.";

const LONG_TOOL_DESCRIPTION: &str = "Inspect a deterministic repository-shaped fixture and return bounded metadata only. The definition is deliberately verbose so the management surface must contain long MCP tool copy, schema property names, and descriptions locally without widening the application root.";

fn connection_outcome(server_id: &str) -> (&'static str, &'static str) {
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

fn diagnostic_template(server_id: &str) -> (&'static str, Vec<McpServerDiagnosticCheckDto>) {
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

fn diagnostic_check(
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

fn tool_catalog(server_id: &str) -> (i64, Vec<McpServerToolDefinitionDto>) {
    match server_id {
        "knowledge-stream" => (2, vec![repository_inspect_tool(), schema_compare_tool()]),
        "legacy-events" => (1, vec![legacy_status_tool()]),
        _ => (1, Vec::new()),
    }
}

fn repository_inspect_tool() -> McpServerToolDefinitionDto {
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

fn schema_compare_tool() -> McpServerToolDefinitionDto {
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

fn legacy_status_tool() -> McpServerToolDefinitionDto {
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

#[cfg(test)]
mod tests {
    use chrono::NaiveDateTime;
    use serde_json::json;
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

    fn target_input(
        action: &str,
        server_id: &str,
        expected_server_revision: i64,
    ) -> McpServerTargetInputDto {
        McpServerTargetInputDto {
            action: action.to_owned(),
            server_id: server_id.to_owned(),
            expected_server_revision,
        }
    }

    #[test]
    fn enable_transitions_disabled_to_running_with_health_reset() -> Result<()> {
        let (_dir, db, store) = fixture();
        let result = store.enable(&db, target_input("enable", "local-fixture", 1))?;
        assert_eq!(result.action, "enable");
        assert_eq!(result.server.revision, 2);
        assert_eq!(result.server.lifecycle_status, "running");
        assert_eq!(result.server.health_status, "untested");
        assert_eq!(
            result.server.last_started_at.as_deref(),
            Some("2026-08-16T09:30:00.000Z")
        );
        assert_eq!(result.server.last_restarted_at, None);
        assert_eq!(result.server.last_test, None);
        assert_eq!(result.server.last_diagnostics, None);
        assert_eq!(result.server.updated_at, "2026-08-16T09:30:00.000Z");

        let reloaded = store.load(&db)?;
        let enabled = server(&reloaded, "local-fixture");
        assert_eq!(enabled.revision, 2);
        assert_eq!(enabled.lifecycle_status, "running");
        Ok(())
    }

    #[test]
    fn enable_recovers_from_error_state() -> Result<()> {
        let (_dir, db, store) = fixture();
        let result = store.enable(&db, target_input("enable", "legacy-events", 2))?;
        assert_eq!(result.server.revision, 3);
        assert_eq!(result.server.lifecycle_status, "running");
        assert_eq!(result.server.health_status, "untested");
        assert_eq!(result.server.last_test, None);
        assert_eq!(
            result.server.last_started_at.as_deref(),
            Some("2026-08-16T09:30:00.000Z")
        );
        Ok(())
    }

    #[test]
    fn disable_preserves_started_at_and_resets_health() -> Result<()> {
        let (_dir, db, store) = fixture();
        let result = store.disable(&db, target_input("disable", "knowledge-stream", 3))?;
        assert_eq!(result.action, "disable");
        assert_eq!(result.server.revision, 4);
        assert_eq!(result.server.lifecycle_status, "disabled");
        assert_eq!(result.server.health_status, "untested");
        assert_eq!(
            result.server.last_started_at.as_deref(),
            Some("2026-07-17T23:10:00.000Z")
        );
        assert_eq!(result.server.last_test, None);
        assert_eq!(result.server.last_diagnostics, None);
        Ok(())
    }

    #[test]
    fn disable_from_error_state_does_not_require_a_prior_start() -> Result<()> {
        let (_dir, db, store) = fixture();
        let result = store.disable(&db, target_input("disable", "legacy-events", 2))?;
        assert_eq!(result.server.revision, 3);
        assert_eq!(result.server.lifecycle_status, "disabled");
        assert_eq!(result.server.last_started_at, None);
        Ok(())
    }

    #[test]
    fn restart_requires_running_and_advances_both_timestamps() -> Result<()> {
        let (_dir, db, store) = fixture();
        let result = store.restart(&db, target_input("restart", "knowledge-stream", 3))?;
        assert_eq!(result.action, "restart");
        assert_eq!(result.server.revision, 4);
        assert_eq!(result.server.lifecycle_status, "running");
        assert_eq!(result.server.health_status, "untested");
        assert_eq!(
            result.server.last_started_at.as_deref(),
            Some("2026-08-16T09:30:00.000Z")
        );
        assert_eq!(
            result.server.last_restarted_at.as_deref(),
            Some("2026-08-16T09:30:00.000Z")
        );
        assert_eq!(result.server.last_test, None);
        assert_eq!(result.server.last_diagnostics, None);
        Ok(())
    }

    #[test]
    fn lifecycle_rejects_stale_revision_and_illegal_transitions() -> Result<()> {
        let (_dir, db, store) = fixture();

        let stale = store
            .enable(&db, target_input("enable", "local-fixture", 9))
            .expect_err("stale server revision must fail");
        assert!(matches!(
            stale.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedServerRevision"
        ));

        let already_running = store
            .enable(&db, target_input("enable", "knowledge-stream", 3))
            .expect_err("enabling a running server must fail");
        assert!(matches!(
            already_running.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "serverId"
        ));

        let restart_disabled = store
            .restart(&db, target_input("restart", "local-fixture", 1))
            .expect_err("restarting a disabled server must fail");
        assert!(matches!(
            restart_disabled.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "serverId"
        ));

        let disable_disabled = store
            .disable(&db, target_input("disable", "local-fixture", 1))
            .expect_err("disabling a disabled server must fail");
        assert!(matches!(
            disable_disabled.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "serverId"
        ));

        let missing = store
            .disable(&db, target_input("disable", "missing-server", 1))
            .expect_err("missing server must be classified");
        assert!(matches!(
            missing.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "server"
        ));

        let bad_action = store
            .enable(&db, target_input("upsert", "local-fixture", 1))
            .expect_err("invalid action must fail");
        assert!(matches!(
            bad_action.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "action"
        ));

        let bad_id = store
            .restart(&db, target_input("restart", "bad id", 1))
            .expect_err("invalid server id must fail");
        assert!(matches!(
            bad_id.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "serverId"
        ));

        let zero_revision = store
            .test_connection(&db, target_input("test-connection", "local-fixture", 0))
            .expect_err("non-positive revision must fail");
        assert!(matches!(
            zero_revision.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedServerRevision"
        ));
        Ok(())
    }

    #[test]
    fn test_connection_uses_the_per_server_fixture_template() -> Result<()> {
        let (_dir, db, store) = fixture();

        let local =
            store.test_connection(&db, target_input("test-connection", "local-fixture", 1))?;
        assert_eq!(local.action, "test-connection");
        assert_eq!(local.server.revision, 2);
        assert_eq!(local.server.health_status, "healthy");
        let local_receipt = local.server.last_test.as_ref().expect("receipt");
        assert_eq!(local_receipt.outcome, "healthy");
        assert_eq!(
            local_receipt.summary,
            "The local Mock profile accepts its deterministic configuration."
        );
        assert_eq!(local_receipt.tested_at, "2026-08-16T09:30:00.000Z");
        assert!(local_receipt.id.starts_with("connection-"));

        let legacy =
            store.test_connection(&db, target_input("test-connection", "legacy-events", 2))?;
        assert_eq!(legacy.server.health_status, "unhealthy");
        assert_eq!(
            legacy.server.last_test.as_ref().expect("receipt").summary,
            "The legacy SSE fixture reports a deterministic compatibility warning."
        );

        let knowledge =
            store.test_connection(&db, target_input("test-connection", "knowledge-stream", 3))?;
        assert_eq!(knowledge.server.revision, 4);
        assert_eq!(knowledge.server.health_status, "healthy");
        assert_eq!(
            knowledge
                .server
                .last_test
                .as_ref()
                .expect("receipt")
                .summary,
            "The streamable HTTP fixture reports a healthy simulated handshake."
        );
        Ok(())
    }

    #[test]
    fn run_diagnostics_uses_the_per_server_fixture_template_and_preserves_health() -> Result<()> {
        let (_dir, db, store) = fixture();

        let local =
            store.run_diagnostics(&db, target_input("run-diagnostics", "local-fixture", 1))?;
        assert_eq!(local.action, "run-diagnostics");
        assert_eq!(local.server.revision, 2);
        assert_eq!(local.server.health_status, "untested");
        let local_report = local.server.last_diagnostics.as_ref().expect("report");
        assert_eq!(local_report.overall_severity, "pass");
        assert_eq!(local_report.checks.len(), 1);
        assert_eq!(local_report.checks[0].id, "local-shape");
        assert_eq!(local_report.generated_at, "2026-08-16T09:30:00.000Z");
        assert!(local_report.id.starts_with("diagnostic-"));

        let knowledge =
            store.run_diagnostics(&db, target_input("run-diagnostics", "knowledge-stream", 3))?;
        assert_eq!(knowledge.server.revision, 4);
        let knowledge_report = knowledge.server.last_diagnostics.as_ref().expect("report");
        assert_eq!(knowledge_report.overall_severity, "warning");
        assert_eq!(knowledge_report.checks.len(), 2);
        assert_eq!(knowledge_report.checks[1].id, "knowledge-review");
        // Diagnostics preserves the retained health receipt.
        assert_eq!(knowledge.server.health_status, "healthy");
        assert!(knowledge.server.last_test.is_some());

        let legacy =
            store.run_diagnostics(&db, target_input("run-diagnostics", "legacy-events", 2))?;
        assert_eq!(
            legacy
                .server
                .last_diagnostics
                .as_ref()
                .expect("report")
                .overall_severity,
            "fail"
        );
        Ok(())
    }

    #[test]
    fn test_and_diagnose_reject_persisted_transient_status() -> Result<()> {
        // A transient lifecycle status is never produced by this store (every
        // operation commits a stable status atomically), but a corrupted row
        // must be rejected rather than tested/diagnosed (crash-cleanup guard).
        let (_dir, db, store) = fixture();
        db.with_config_mut(|connection| {
            connection
                .execute(
                    "UPDATE mcp_server SET lifecycle_status = 'enabling' WHERE id = 'local-fixture'",
                    [],
                )
                .context("corrupt lifecycle status")?;
            Ok(())
        })?;

        let test_error = store
            .test_connection(&db, target_input("test-connection", "local-fixture", 1))
            .expect_err("transient status must fail the connection test");
        assert!(matches!(
            test_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "serverId"
        ));

        let diagnose_error = store
            .run_diagnostics(&db, target_input("run-diagnostics", "local-fixture", 1))
            .expect_err("transient status must fail diagnostics");
        assert!(matches!(
            diagnose_error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "serverId"
        ));
        Ok(())
    }

    #[test]
    fn list_tools_returns_the_fixture_catalog_without_mutating_state() -> Result<()> {
        let (_dir, db, store) = fixture();
        let before = store.load(&db)?;

        let result = store.list_tools(&db, target_input("list-tools", "knowledge-stream", 3))?;
        assert_eq!(result.action, "list-tools");
        assert_eq!(result.server_id, "knowledge-stream");
        assert_eq!(result.server_revision, 3);
        assert_eq!(result.tools_revision, 2);
        assert_eq!(result.total, 2);
        assert!(!result.has_more);
        assert_eq!(result.next_cursor, None);
        assert_eq!(result.tools[0].name, "repository.inspect");
        assert_eq!(result.tools[1].name, "schema.compare");
        let inspect_schema = &result.tools[0].input_schema;
        assert_eq!(
            inspect_schema
                .properties
                .get("detailLevel")
                .expect("property")
                .enum_values,
            Some(vec!["summary".to_owned(), "detailed".to_owned()])
        );

        let after = store.load(&db)?;
        assert_eq!(after, before, "list-tools must not mutate canonical state");
        Ok(())
    }

    #[test]
    fn list_tools_requires_running_and_validates_inputs() -> Result<()> {
        let (_dir, db, store) = fixture();

        let disabled = store
            .list_tools(&db, target_input("list-tools", "local-fixture", 1))
            .expect_err("tools of a disabled server must fail");
        assert!(matches!(
            disabled.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "serverId"
        ));

        let error_state = store
            .list_tools(&db, target_input("list-tools", "legacy-events", 2))
            .expect_err("tools of an error server must fail");
        assert!(matches!(
            error_state.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "serverId"
        ));

        let stale = store
            .list_tools(&db, target_input("list-tools", "knowledge-stream", 99))
            .expect_err("stale server revision must fail");
        assert!(matches!(
            stale.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedServerRevision"
        ));

        let missing = store
            .list_tools(&db, target_input("list-tools", "missing-server", 1))
            .expect_err("missing server must be classified");
        assert!(matches!(
            missing.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "server"
        ));
        Ok(())
    }

    #[test]
    fn created_servers_default_to_empty_tool_catalog_after_enable() -> Result<()> {
        let (_dir, db, store) = fixture();
        let created = store.create(&db, create_input(stdio_draft(), 1))?;
        let enabled = store.enable(
            &db,
            target_input("enable", &created.server.id, created.server.revision),
        )?;
        let result = store.list_tools(
            &db,
            target_input("list-tools", &enabled.server.id, enabled.server.revision),
        )?;
        assert_eq!(result.tools_revision, 1);
        assert_eq!(result.tools, Vec::<McpServerToolDefinitionDto>::new());
        assert_eq!(result.total, 0);
        assert_eq!(result.server_revision, enabled.server.revision);
        Ok(())
    }

    #[test]
    fn lifecycle_test_diagnose_and_tools_chain_with_exact_revision_advancement() -> Result<()> {
        let (_dir, db, store) = fixture();

        let tested =
            store.test_connection(&db, target_input("test-connection", "local-fixture", 1))?;
        assert_eq!(tested.server.revision, 2);

        let diagnosed = store.run_diagnostics(
            &db,
            target_input("run-diagnostics", "local-fixture", tested.server.revision),
        )?;
        assert_eq!(diagnosed.server.revision, 3);
        assert_eq!(diagnosed.server.last_test, tested.server.last_test);

        let enabled = store.enable(
            &db,
            target_input("enable", "local-fixture", diagnosed.server.revision),
        )?;
        assert_eq!(enabled.server.revision, 4);
        assert_eq!(enabled.server.lifecycle_status, "running");
        assert_eq!(enabled.server.last_test, None);
        assert_eq!(enabled.server.last_diagnostics, None);

        let restarted = store.restart(
            &db,
            target_input("restart", "local-fixture", enabled.server.revision),
        )?;
        assert_eq!(restarted.server.revision, 5);

        let tools = store.list_tools(
            &db,
            target_input("list-tools", "local-fixture", restarted.server.revision),
        )?;
        assert_eq!(
            tools.server_revision, 5,
            "tools does not advance the revision"
        );

        let disabled = store.disable(
            &db,
            target_input("disable", "local-fixture", restarted.server.revision),
        )?;
        assert_eq!(disabled.server.revision, 6);
        assert_eq!(disabled.server.lifecycle_status, "disabled");
        Ok(())
    }

    #[test]
    fn fixtures_round_trip_on_the_wire_in_camel_case() -> Result<()> {
        let tool = repository_inspect_tool();
        let wire = serde_json::to_value(&tool).expect("serialize tool");
        assert_eq!(wire["id"], "repository-inspect");
        assert_eq!(wire["sortOrder"], 10);
        assert_eq!(wire["inputSchema"]["type"], "object");
        assert_eq!(wire["inputSchema"]["additionalProperties"], false);
        assert_eq!(wire["inputSchema"]["required"], json!(["path"]));
        assert_eq!(wire["inputSchema"]["properties"]["path"]["type"], "string");
        assert_eq!(
            wire["inputSchema"]["properties"]["detailLevel"]["enumValues"],
            json!(["summary", "detailed"])
        );
        assert_eq!(wire["hints"]["readOnly"], true);

        let legacy = legacy_status_tool();
        let legacy_wire = serde_json::to_value(&legacy).expect("serialize legacy tool");
        assert_eq!(legacy_wire["inputSchema"]["properties"], json!({}));
        assert_eq!(legacy_wire["inputSchema"]["required"], json!([]));
        Ok(())
    }
}
