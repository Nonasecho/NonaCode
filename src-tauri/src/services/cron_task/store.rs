//! Persisted Cron task catalog (Task 7.1.1).
//!
//! Global singleton aggregate in the config database. The catalog revision
//! locks membership mutations (create/delete); each task's revision locks
//! target mutations (update/enable/disable), matching the Mock store and the
//! TypeScript domain in `src/domain/cronTask.ts`. Validation replicates the
//! domain's `CRON_TASK_BOUNDS`, `CRON_TASK_KINDS`, `CRON_HTTP_METHODS`,
//! normalization, cron-expression rules (strict five fields, Etc/UTC), and
//! next-run projection (croner, exclusive next occurrence, UTC timestamps).

use std::collections::HashSet;

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use croner::Cron;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use url::Url;
use uuid::Uuid;

use crate::{db::AppDatabase, services::error::ServiceError};

// Bounds mirroring CRON_TASK_BOUNDS in src/domain/cronTask.ts. JS string bounds
// are UTF-16 code-unit counts, so Rust parity uses encode_utf16().count().
const MAX_NAME_LENGTH: usize = 120;
const MAX_DESCRIPTION_LENGTH: usize = 1_000;
const MAX_SCRIPT_LENGTH: usize = 20_000;
const MAX_WORKING_DIRECTORY_LENGTH: usize = 1_000;
const MAX_URL_LENGTH: usize = 2_048;
const MAX_HEADERS: usize = 50;
const MAX_HEADER_NAME_LENGTH: usize = 200;
const MAX_HEADER_VALUE_LENGTH: usize = 8_000;
const MAX_BODY_LENGTH: usize = 50_000;
const MAX_PROMPT_LENGTH: usize = 20_000;

const HTTP_METHODS: [&str; 5] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

// ===========================================================================
// Wire DTOs (camelCase). Output DTOs Serialize; input DTOs Deserialize.
// ===========================================================================

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronTaskSnapshotDto {
    pub catalog_revision: i64,
    pub capabilities: CronTaskCapabilitiesDto,
    pub tasks: Vec<CronTaskDto>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronTaskCapabilitiesDto {
    pub adapter: &'static str,
    pub persistence: &'static str,
    pub scheduler: &'static str,
    pub mutations: &'static str,
    pub host_execution: &'static str,
    pub network_access: &'static str,
    pub model_execution: &'static str,
    pub logs: &'static str,
    pub results: &'static str,
    pub prompt_handoff: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronTaskDto {
    pub id: String,
    pub revision: i64,
    pub enabled: bool,
    pub name: String,
    pub description: Option<String>,
    pub cron_expression: String,
    pub remaining_runs: Option<i64>,
    pub next_run_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub action: CronTaskActionDto,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind")]
pub enum CronTaskActionDto {
    #[serde(rename = "bash")]
    Bash {
        script: String,
        #[serde(rename = "workingDirectory")]
        working_directory: Option<String>,
    },
    #[serde(rename = "http")]
    Http {
        method: String,
        url: String,
        headers: Vec<CronHttpHeaderDto>,
        body: Option<String>,
    },
    #[serde(rename = "prompt")]
    Prompt {
        prompt: String,
        #[serde(rename = "workingDirectory")]
        working_directory: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronHttpHeaderDto {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CronTaskDraftDto {
    pub name: String,
    pub description: Option<String>,
    pub cron_expression: String,
    pub remaining_runs: Option<i64>,
    pub action: CronTaskActionDto,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "action")]
pub enum CronTaskMutationInputDto {
    #[serde(rename = "create")]
    Create {
        #[serde(rename = "expectedCatalogRevision")]
        expected_catalog_revision: i64,
        enabled: bool,
        draft: CronTaskDraftDto,
    },
    #[serde(rename = "update")]
    Update {
        #[serde(rename = "taskId")]
        task_id: String,
        #[serde(rename = "expectedCatalogRevision")]
        expected_catalog_revision: i64,
        #[serde(rename = "expectedTaskRevision")]
        expected_task_revision: i64,
        draft: CronTaskDraftDto,
    },
    #[serde(rename = "delete")]
    Delete {
        #[serde(rename = "taskId")]
        task_id: String,
        #[serde(rename = "expectedCatalogRevision")]
        expected_catalog_revision: i64,
        #[serde(rename = "expectedTaskRevision")]
        expected_task_revision: i64,
    },
    #[serde(rename = "enable")]
    Enable {
        #[serde(rename = "taskId")]
        task_id: String,
        #[serde(rename = "expectedCatalogRevision")]
        expected_catalog_revision: i64,
        #[serde(rename = "expectedTaskRevision")]
        expected_task_revision: i64,
    },
    #[serde(rename = "disable")]
    Disable {
        #[serde(rename = "taskId")]
        task_id: String,
        #[serde(rename = "expectedCatalogRevision")]
        expected_catalog_revision: i64,
        #[serde(rename = "expectedTaskRevision")]
        expected_task_revision: i64,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronTaskMutationResultDto {
    pub action: &'static str,
    pub task_id: String,
    pub snapshot: CronTaskSnapshotDto,
}

// ===========================================================================
// Store
// ===========================================================================

#[derive(Debug)]
pub struct CronTaskStore {
    now: fn() -> DateTime<Utc>,
}

impl CronTaskStore {
    pub fn new() -> Self {
        Self { now: Utc::now }
    }

    #[cfg(test)]
    pub(crate) fn with_now(now: fn() -> DateTime<Utc>) -> Self {
        Self { now }
    }

    pub fn load(&self, db: &AppDatabase) -> Result<CronTaskSnapshotDto> {
        db.with_config(load_snapshot)
    }

    pub fn create(
        &self,
        db: &AppDatabase,
        input: CronTaskMutationInputDto,
    ) -> Result<CronTaskMutationResultDto> {
        let CronTaskMutationInputDto::Create {
            expected_catalog_revision,
            enabled,
            draft,
        } = input
        else {
            return validation("action", "Cron task mutation action is invalid");
        };
        validate_catalog_revision(expected_catalog_revision)?;
        let normalized = normalize_draft(draft)?;
        if enabled && normalized.remaining_runs == Some(0) {
            return validation("enabled", "Exhausted Cron task cannot be enabled");
        }
        let task_id = format!("cron-{}", Uuid::new_v4());
        let now = (self.now)();
        let timestamp = iso_millis_z(&now);
        let next_run_at = project_next_run_at(
            &normalized.cron_expression,
            enabled,
            normalized.remaining_runs,
            now,
        )?;
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start cron task create transaction")?;
            assert_catalog_revision(&transaction, expected_catalog_revision)?;
            assert_unique_name(&transaction, &normalized.name, None)?;
            insert_task(
                &transaction,
                &task_id,
                1,
                enabled,
                &normalized,
                next_run_at.as_deref(),
                &timestamp,
                &timestamp,
            )?;
            bump_catalog_revision(&transaction)?;
            let snapshot = load_snapshot(&transaction)?;
            transaction
                .commit()
                .context("commit cron task create transaction")?;
            Ok(snapshot)
        })?;
        Ok(mutation_result("create", task_id, result))
    }

    pub fn update(
        &self,
        db: &AppDatabase,
        input: CronTaskMutationInputDto,
    ) -> Result<CronTaskMutationResultDto> {
        let CronTaskMutationInputDto::Update {
            task_id,
            expected_catalog_revision,
            expected_task_revision,
            draft,
        } = input
        else {
            return validation("action", "Cron task mutation action is invalid");
        };
        validate_target(&task_id, expected_catalog_revision, expected_task_revision)?;
        let normalized = normalize_draft(draft)?;
        let now = (self.now)();
        let timestamp = iso_millis_z(&now);
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start cron task update transaction")?;
            assert_catalog_revision(&transaction, expected_catalog_revision)?;
            let current = assert_task_revision(&transaction, &task_id, expected_task_revision)?;
            if current.enabled && normalized.remaining_runs == Some(0) {
                return validation("remainingRuns", "Exhausted Cron task cannot be enabled");
            }
            assert_unique_name(&transaction, &normalized.name, Some(&task_id))?;
            let next_run_at = project_next_run_at(
                &normalized.cron_expression,
                current.enabled,
                normalized.remaining_runs,
                now,
            )?;
            update_task(
                &transaction,
                &task_id,
                current.revision + 1,
                &normalized,
                next_run_at.as_deref(),
                &timestamp,
            )?;
            let snapshot = load_snapshot(&transaction)?;
            transaction
                .commit()
                .context("commit cron task update transaction")?;
            Ok(snapshot)
        })?;
        Ok(mutation_result("update", task_id, result))
    }

    pub fn delete(
        &self,
        db: &AppDatabase,
        input: CronTaskMutationInputDto,
    ) -> Result<CronTaskMutationResultDto> {
        let CronTaskMutationInputDto::Delete {
            task_id,
            expected_catalog_revision,
            expected_task_revision,
        } = input
        else {
            return validation("action", "Cron task mutation action is invalid");
        };
        validate_target(&task_id, expected_catalog_revision, expected_task_revision)?;
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start cron task delete transaction")?;
            assert_catalog_revision(&transaction, expected_catalog_revision)?;
            assert_task_revision(&transaction, &task_id, expected_task_revision)?;
            delete_task(&transaction, &task_id)?;
            bump_catalog_revision(&transaction)?;
            let snapshot = load_snapshot(&transaction)?;
            transaction
                .commit()
                .context("commit cron task delete transaction")?;
            Ok(snapshot)
        })?;
        Ok(mutation_result("delete", task_id, result))
    }

    pub fn enable(
        &self,
        db: &AppDatabase,
        input: CronTaskMutationInputDto,
    ) -> Result<CronTaskMutationResultDto> {
        self.set_enablement(db, input, true)
    }

    pub fn disable(
        &self,
        db: &AppDatabase,
        input: CronTaskMutationInputDto,
    ) -> Result<CronTaskMutationResultDto> {
        self.set_enablement(db, input, false)
    }

    /// Restores the seeded fixture catalog. Idempotent: deleting every task and
    /// re-seeding produces the same state on every call, mirroring the Mock
    /// store's `reset()` (src/mocks/MockCronTaskStore.ts). This is a
    /// test/fixture boundary, not an IPC command (Task 7.1.1 keeps six
    /// commands); the Tauri service advertises `reset` as unsupported.
    pub fn reset(&self, db: &AppDatabase) -> Result<()> {
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start cron task reset transaction")?;
            transaction
                .execute("DELETE FROM cron_task", [])
                .context("clear cron tasks for reset")?;
            transaction
                .execute("DELETE FROM cron_task_catalog_state", [])
                .context("clear cron catalog state for reset")?;
            insert_seed_rows(&transaction)?;
            transaction
                .commit()
                .context("commit cron task reset transaction")?;
            Ok(())
        })
    }

    fn set_enablement(
        &self,
        db: &AppDatabase,
        input: CronTaskMutationInputDto,
        enabled: bool,
    ) -> Result<CronTaskMutationResultDto> {
        let (task_id, expected_catalog_revision, expected_task_revision) = match input {
            CronTaskMutationInputDto::Enable {
                task_id,
                expected_catalog_revision,
                expected_task_revision,
            } if enabled => (task_id, expected_catalog_revision, expected_task_revision),
            CronTaskMutationInputDto::Disable {
                task_id,
                expected_catalog_revision,
                expected_task_revision,
            } if !enabled => (task_id, expected_catalog_revision, expected_task_revision),
            _ => {
                return validation("action", "Cron task mutation action is invalid");
            }
        };
        validate_target(&task_id, expected_catalog_revision, expected_task_revision)?;
        let now = (self.now)();
        let timestamp = iso_millis_z(&now);
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start cron task enablement transaction")?;
            assert_catalog_revision(&transaction, expected_catalog_revision)?;
            let current = assert_task_revision(&transaction, &task_id, expected_task_revision)?;
            if enabled {
                if current.enabled {
                    return validation("enabled", "Cron task is already enabled");
                }
                if current.remaining_runs == Some(0) {
                    return validation("enabled", "Exhausted Cron task cannot be enabled");
                }
            } else if !current.enabled {
                return validation("enabled", "Cron task is already disabled");
            }
            let next_run_at = project_next_run_at(
                &current.cron_expression,
                enabled,
                current.remaining_runs,
                now,
            )?;
            set_task_enabled(
                &transaction,
                &task_id,
                current.revision + 1,
                enabled,
                next_run_at.as_deref(),
                &timestamp,
            )?;
            let snapshot = load_snapshot(&transaction)?;
            transaction
                .commit()
                .context("commit cron task enablement transaction")?;
            Ok(snapshot)
        })?;
        Ok(mutation_result(
            if enabled { "enable" } else { "disable" },
            task_id,
            result,
        ))
    }
}

impl Default for CronTaskStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/cronTask.ts)
// ===========================================================================

fn normalize_draft(draft: CronTaskDraftDto) -> Result<CronTaskDraftDto> {
    let normalized = CronTaskDraftDto {
        name: draft.name.trim().to_owned(),
        description: normalize_nullable_text(draft.description.as_deref()),
        cron_expression: normalize_cron_expression(&draft.cron_expression),
        remaining_runs: draft.remaining_runs,
        action: normalize_action(draft.action),
    };
    validate_draft(&normalized)?;
    Ok(normalized)
}

fn normalize_action(action: CronTaskActionDto) -> CronTaskActionDto {
    match action {
        CronTaskActionDto::Bash {
            script,
            working_directory,
        } => CronTaskActionDto::Bash {
            script,
            working_directory: normalize_nullable_text(working_directory.as_deref()),
        },
        CronTaskActionDto::Http {
            method,
            url,
            headers,
            body,
        } => CronTaskActionDto::Http {
            method,
            url: url.trim().to_owned(),
            headers: headers
                .into_iter()
                .map(|header| CronHttpHeaderDto {
                    name: header.name.trim().to_owned(),
                    value: header.value,
                })
                .collect(),
            body: normalize_nullable_multiline(body.as_deref()),
        },
        CronTaskActionDto::Prompt {
            prompt,
            working_directory,
        } => CronTaskActionDto::Prompt {
            prompt,
            working_directory: normalize_nullable_text(working_directory.as_deref()),
        },
    }
}

fn validate_draft(draft: &CronTaskDraftDto) -> Result<()> {
    canonical_required_text(&draft.name, MAX_NAME_LENGTH, "name")?;
    if let Some(description) = &draft.description {
        canonical_required_text(description, MAX_DESCRIPTION_LENGTH, "description")?;
    }
    if let Some(error) = cron_expression_validation_error(&draft.cron_expression) {
        return validation("cronExpression", error);
    }
    if draft.remaining_runs.is_some_and(|runs| runs < 1) {
        return validation(
            "remainingRuns",
            "Cron task remaining runs must be a positive integer or unlimited",
        );
    }
    validate_action(&draft.action)
}

fn validate_action(action: &CronTaskActionDto) -> Result<()> {
    match action {
        CronTaskActionDto::Bash {
            script,
            working_directory,
        } => {
            authored_multiline(script, MAX_SCRIPT_LENGTH, "script")?;
            if let Some(directory) = working_directory {
                canonical_required_text(
                    directory,
                    MAX_WORKING_DIRECTORY_LENGTH,
                    "workingDirectory",
                )?;
            }
            Ok(())
        }
        CronTaskActionDto::Http {
            method,
            url,
            headers,
            body,
        } => {
            if !HTTP_METHODS.contains(&method.as_str()) {
                return validation("method", "Cron HTTP method is invalid");
            }
            validate_http_url(url)?;
            if headers.len() > MAX_HEADERS {
                return validation("headers", "Cron HTTP headers are invalid");
            }
            let mut names = HashSet::new();
            for header in headers {
                canonical_required_text(&header.name, MAX_HEADER_NAME_LENGTH, "headerName")?;
                if utf16_len(&header.value) > MAX_HEADER_VALUE_LENGTH {
                    return validation("headerValue", "Cron HTTP header value is invalid");
                }
                let normalized = header.name.to_lowercase();
                if !names.insert(normalized) {
                    return validation("headers", "Cron HTTP header names must be unique");
                }
            }
            if let Some(body_value) = body {
                authored_multiline(body_value, MAX_BODY_LENGTH, "body")?;
            }
            Ok(())
        }
        CronTaskActionDto::Prompt {
            prompt,
            working_directory,
        } => {
            authored_multiline(prompt, MAX_PROMPT_LENGTH, "prompt")?;
            if let Some(directory) = working_directory {
                canonical_required_text(
                    directory,
                    MAX_WORKING_DIRECTORY_LENGTH,
                    "workingDirectory",
                )?;
            }
            Ok(())
        }
    }
}

fn cron_expression_validation_error(value: &str) -> Option<String> {
    if value.is_empty() || value != normalize_cron_expression(value) {
        return Some("Cron expression must be normalized".to_owned());
    }
    if value.split_whitespace().count() != 5 {
        return Some("Cron expression must contain exactly five fields".to_owned());
    }
    if Cron::parse(value).is_err() {
        return Some("Cron expression is invalid".to_owned());
    }
    None
}

fn next_occurrence(expression: &str, reference: DateTime<Utc>) -> Result<DateTime<Utc>> {
    let cron = Cron::parse(expression)
        .map_err(|_| ServiceError::validation("cronExpression", "Cron schedule is invalid"))?;
    let next = cron.find_next_occurrence(&reference, false).map_err(|_| {
        ServiceError::validation("cronExpression", "Cron schedule has no next occurrence")
    })?;
    Ok(next)
}

/// Projects the next-run timestamp for a task state. Shared with the cron run
/// store, which recomputes next_run_at after consuming one remaining run.
pub(crate) fn project_next_run_at(
    expression: &str,
    enabled: bool,
    remaining_runs: Option<i64>,
    reference: DateTime<Utc>,
) -> Result<Option<String>> {
    if !enabled || remaining_runs == Some(0) {
        return Ok(None);
    }
    let next = next_occurrence(expression, reference)?;
    Ok(Some(iso_millis_z(&next)))
}

fn normalize_cron_expression(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn canonical_required_text(value: &str, max: usize, field: &'static str) -> Result<()> {
    if value.is_empty() || value != value.trim() || utf16_len(value) > max {
        return validation(field, "Cron task text is invalid");
    }
    Ok(())
}

fn authored_multiline(value: &str, max: usize, field: &'static str) -> Result<()> {
    if value.trim().is_empty() || utf16_len(value) > max {
        return validation(field, "Cron task authored text is invalid");
    }
    Ok(())
}

fn validate_http_url(value: &str) -> Result<()> {
    if value.is_empty() || value != value.trim() || utf16_len(value) > MAX_URL_LENGTH {
        return validation("url", "Cron HTTP URL is invalid");
    }
    let parsed = Url::parse(value)
        .map_err(|_| ServiceError::validation("url", "Cron HTTP URL is invalid"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return validation("url", "Cron HTTP URL is invalid");
    }
    Ok(())
}

fn normalize_nullable_text(value: Option<&str>) -> Option<String> {
    let normalized = value.map(str::trim).unwrap_or("").to_owned();
    if normalized.is_empty() {
        None
    } else {
        Some(normalized)
    }
}

fn normalize_nullable_multiline(value: Option<&str>) -> Option<String> {
    match value {
        Some(value) if !value.trim().is_empty() => Some(value.to_owned()),
        _ => None,
    }
}

fn validate_target(task_id: &str, catalog_revision: i64, task_revision: i64) -> Result<()> {
    if !valid_id(task_id) {
        return validation("taskId", "Cron task ID is invalid");
    }
    validate_catalog_revision(catalog_revision)?;
    if task_revision < 1 {
        return validation(
            "expectedTaskRevision",
            "Cron task expected revision must be positive",
        );
    }
    Ok(())
}

fn validate_catalog_revision(catalog_revision: i64) -> Result<()> {
    if catalog_revision < 1 {
        return validation(
            "expectedCatalogRevision",
            "Cron task expected catalog revision must be positive",
        );
    }
    Ok(())
}

/// Matches the domain's Cron task ID rule (lowercase/digit/dash, max 100).
/// Shared with the cron run store, which validates task/run IDs.
pub(crate) fn valid_id(value: &str) -> bool {
    if value.is_empty() || value.len() > 100 {
        return false;
    }
    let mut chars = value.chars();
    let first = chars.next();
    matches!(first, Some(character) if character.is_ascii_lowercase() || character.is_ascii_digit())
        && chars.all(|character| {
            character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'
        })
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

/// Formats a UTC timestamp as the domain's millisecond-precision `Z` ISO
/// string. Shared with the cron run store for run timestamps.
pub(crate) fn iso_millis_z(value: &DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

// ===========================================================================
// Persistence helpers
// ===========================================================================

/// Loads the full catalog snapshot from an open connection. Shared with the
/// cron run store (Task 7.2.1), which returns the current task snapshot as
/// part of a run/retry mutation result.
pub(crate) fn load_snapshot(connection: &Connection) -> Result<CronTaskSnapshotDto> {
    let catalog_revision = connection
        .query_row(
            "SELECT catalog_revision FROM cron_task_catalog_state WHERE singleton_id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query cron catalog state")?
        .ok_or_else(|| ServiceError::not_found("catalog", "cron task catalog state is missing"))?;
    let mut statement = connection
        .prepare(
            "SELECT id, revision, enabled, name, description, cron_expression, remaining_runs,
                    next_run_at, created_at, updated_at, kind, script, working_directory,
                    method, url, headers_json, body, prompt
             FROM cron_task
             ORDER BY updated_at DESC, id ASC",
        )
        .context("prepare cron task catalog query")?;
    let tasks = statement
        .query_map([], read_task_row)
        .context("query cron task catalog")?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("collect cron task catalog")?;
    let snapshot = CronTaskSnapshotDto {
        catalog_revision,
        capabilities: capabilities(),
        tasks,
    };
    validate_snapshot(&snapshot)?;
    Ok(snapshot)
}

fn read_task_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CronTaskDto> {
    let id: String = row.get(0)?;
    let kind: String = row.get(10)?;
    let action = match kind.as_str() {
        "bash" => CronTaskActionDto::Bash {
            script: row.get(11)?,
            working_directory: row.get(12)?,
        },
        "http" => CronTaskActionDto::Http {
            method: row.get(13)?,
            url: row.get(14)?,
            headers: parse_headers(row.get::<_, Option<String>>(15)?),
            body: row.get(16)?,
        },
        "prompt" => CronTaskActionDto::Prompt {
            prompt: row.get(17)?,
            working_directory: row.get(12)?,
        },
        other => {
            return Err(rusqlite::Error::InvalidColumnName(format!(
                "unsupported cron task kind {other}"
            )));
        }
    };
    Ok(CronTaskDto {
        id,
        revision: row.get(1)?,
        enabled: row.get::<_, i64>(2)? != 0,
        name: row.get(3)?,
        description: row.get(4)?,
        cron_expression: row.get(5)?,
        remaining_runs: row.get(6)?,
        next_run_at: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        action,
    })
}

fn parse_headers(headers_json: Option<String>) -> Vec<CronHttpHeaderDto> {
    match headers_json {
        None => Vec::new(),
        Some(json) => serde_json::from_str(&json).unwrap_or_default(),
    }
}

#[allow(clippy::too_many_arguments)]
fn insert_task(
    transaction: &Transaction<'_>,
    id: &str,
    revision: i64,
    enabled: bool,
    draft: &CronTaskDraftDto,
    next_run_at: Option<&str>,
    created_at: &str,
    updated_at: &str,
) -> Result<()> {
    let columns = action_columns(&draft.action);
    transaction
        .execute(
            "INSERT INTO cron_task (
                id, revision, enabled, name, description, cron_expression, remaining_runs,
                next_run_at, created_at, updated_at, kind, script, working_directory,
                method, url, headers_json, body, prompt
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
            params![
                id,
                revision,
                i64::from(enabled),
                draft.name,
                draft.description,
                draft.cron_expression,
                draft.remaining_runs,
                next_run_at,
                created_at,
                updated_at,
                columns.kind,
                columns.script,
                columns.working_directory,
                columns.method,
                columns.url,
                columns.headers_json,
                columns.body,
                columns.prompt,
            ],
        )
        .context("insert cron task row")?;
    Ok(())
}

fn update_task(
    transaction: &Transaction<'_>,
    id: &str,
    revision: i64,
    draft: &CronTaskDraftDto,
    next_run_at: Option<&str>,
    updated_at: &str,
) -> Result<()> {
    let columns = action_columns(&draft.action);
    let changed = transaction
        .execute(
            "UPDATE cron_task
             SET revision = ?2, name = ?3, description = ?4, cron_expression = ?5,
                 remaining_runs = ?6, next_run_at = ?7, updated_at = ?8,
                 kind = ?9, script = ?10, working_directory = ?11, method = ?12,
                 url = ?13, headers_json = ?14, body = ?15, prompt = ?16
             WHERE id = ?1",
            params![
                id,
                revision,
                draft.name,
                draft.description,
                draft.cron_expression,
                draft.remaining_runs,
                next_run_at,
                updated_at,
                columns.kind,
                columns.script,
                columns.working_directory,
                columns.method,
                columns.url,
                columns.headers_json,
                columns.body,
                columns.prompt,
            ],
        )
        .context("update cron task row")?;
    if changed == 0 {
        return Err(ServiceError::not_found("task", "Cron task was not found").into());
    }
    Ok(())
}

fn set_task_enabled(
    transaction: &Transaction<'_>,
    id: &str,
    revision: i64,
    enabled: bool,
    next_run_at: Option<&str>,
    updated_at: &str,
) -> Result<()> {
    let changed = transaction
        .execute(
            "UPDATE cron_task
             SET revision = ?2, enabled = ?3, next_run_at = ?4, updated_at = ?5
             WHERE id = ?1",
            params![id, revision, i64::from(enabled), next_run_at, updated_at],
        )
        .context("update cron task enablement row")?;
    if changed == 0 {
        return Err(ServiceError::not_found("task", "Cron task was not found").into());
    }
    Ok(())
}

fn delete_task(transaction: &Transaction<'_>, id: &str) -> Result<()> {
    let changed = transaction
        .execute("DELETE FROM cron_task WHERE id = ?1", params![id])
        .context("delete cron task row")?;
    if changed == 0 {
        return Err(ServiceError::not_found("task", "Cron task was not found").into());
    }
    Ok(())
}

fn bump_catalog_revision(transaction: &Transaction<'_>) -> Result<()> {
    transaction
        .execute(
            "UPDATE cron_task_catalog_state
             SET catalog_revision = catalog_revision + 1
             WHERE singleton_id = 1",
            [],
        )
        .context("bump cron catalog revision")?;
    Ok(())
}

fn assert_catalog_revision(connection: &Connection, expected: i64) -> Result<()> {
    let current: i64 = connection
        .query_row(
            "SELECT catalog_revision FROM cron_task_catalog_state WHERE singleton_id = 1",
            [],
            |row| row.get(0),
        )
        .context("query cron catalog revision")?;
    if current != expected {
        return validation(
            "expectedCatalogRevision",
            "Cron task catalog revision is stale",
        );
    }
    Ok(())
}

fn assert_task_revision(
    connection: &Connection,
    task_id: &str,
    expected: i64,
) -> Result<CronTaskDto> {
    let task = load_task(connection, task_id)?
        .ok_or_else(|| ServiceError::not_found("task", "Cron task was not found"))?;
    if task.revision != expected {
        return validation("expectedTaskRevision", "Cron task revision is stale");
    }
    Ok(task)
}

/// Loads one task row from an open connection. Shared with the cron run store,
/// which validates the task before executing a simulated run/retry.
pub(crate) fn load_task(connection: &Connection, task_id: &str) -> Result<Option<CronTaskDto>> {
    let mut statement = connection
        .prepare(
            "SELECT id, revision, enabled, name, description, cron_expression, remaining_runs,
                    next_run_at, created_at, updated_at, kind, script, working_directory,
                    method, url, headers_json, body, prompt
             FROM cron_task
             WHERE id = ?1",
        )
        .context("prepare cron task query")?;
    let mut rows = statement
        .query_map(params![task_id], read_task_row)
        .context("query cron task")?;
    let task = rows.next().transpose().context("read cron task")?;
    Ok(task)
}

fn assert_unique_name(
    connection: &Connection,
    name: &str,
    excluded_id: Option<&str>,
) -> Result<()> {
    // LOWER() matches the domain's case-insensitive (en-US) uniqueness rule
    // for ASCII names; SQLite TEXT equality is case-sensitive by default.
    let count: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM cron_task WHERE LOWER(name) = LOWER(?1) AND (?2 IS NULL OR id <> ?2)",
            params![name, excluded_id],
            |row| row.get(0),
        )
        .context("query cron task name uniqueness")?;
    if count > 0 {
        return validation("name", "Cron task name must be unique");
    }
    Ok(())
}

struct ActionColumns {
    kind: &'static str,
    script: Option<String>,
    working_directory: Option<String>,
    method: Option<String>,
    url: Option<String>,
    headers_json: Option<String>,
    body: Option<String>,
    prompt: Option<String>,
}

fn action_columns(action: &CronTaskActionDto) -> ActionColumns {
    match action {
        CronTaskActionDto::Bash {
            script,
            working_directory,
        } => ActionColumns {
            kind: "bash",
            script: Some(script.clone()),
            working_directory: working_directory.clone(),
            method: None,
            url: None,
            headers_json: None,
            body: None,
            prompt: None,
        },
        CronTaskActionDto::Http {
            method,
            url,
            headers,
            body,
        } => ActionColumns {
            kind: "http",
            script: None,
            working_directory: None,
            method: Some(method.clone()),
            url: Some(url.clone()),
            headers_json: Some(serde_json::to_string(headers).unwrap_or_else(|_| "[]".to_owned())),
            body: body.clone(),
            prompt: None,
        },
        CronTaskActionDto::Prompt {
            prompt,
            working_directory,
        } => ActionColumns {
            kind: "prompt",
            script: None,
            working_directory: working_directory.clone(),
            method: None,
            url: None,
            headers_json: None,
            body: None,
            prompt: Some(prompt.clone()),
        },
    }
}

fn mutation_result(
    action: &'static str,
    task_id: String,
    snapshot: CronTaskSnapshotDto,
) -> CronTaskMutationResultDto {
    CronTaskMutationResultDto {
        action,
        task_id,
        snapshot,
    }
}

fn capabilities() -> CronTaskCapabilitiesDto {
    CronTaskCapabilitiesDto {
        adapter: "tauri",
        persistence: "config",
        scheduler: "simulated",
        mutations: "simulated",
        host_execution: "disabled",
        network_access: "disabled",
        model_execution: "disabled",
        logs: "simulated",
        results: "simulated",
        prompt_handoff: "simulated",
    }
}

/// Replicates the aggregate invariants from `cronTaskSnapshotValidationError`
/// (unique ids/names, exhausted-not-enabled, next-run consistency) so the
/// catalog cannot persist an invalid state.
fn validate_snapshot(snapshot: &CronTaskSnapshotDto) -> Result<()> {
    if snapshot.catalog_revision < 1 {
        return validation("snapshot", "Cron task snapshot is invalid");
    }
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    for task in &snapshot.tasks {
        if !valid_id(&task.id) || task.revision < 1 {
            return validation("snapshot", "Cron task snapshot is invalid");
        }
        if !ids.insert(task.id.as_str()) {
            return validation("snapshot", "Cron task IDs must be unique");
        }
        if !names.insert(task.name.to_lowercase()) {
            return validation("snapshot", "Cron task names must be unique");
        }
        if task.remaining_runs == Some(0) && task.enabled {
            return validation("snapshot", "Exhausted Cron task cannot be enabled");
        }
        if !task.enabled && task.next_run_at.is_some() {
            return validation("snapshot", "Inactive Cron task cannot have a next run");
        }
        if task.enabled && task.remaining_runs != Some(0) && task.next_run_at.is_none() {
            return validation("snapshot", "Enabled Cron task must have a next run");
        }
    }
    Ok(())
}

fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

// ===========================================================================
// Seed fixture (mirrors migration 013 and src/mocks/fixtures/cronTaskFixtures.ts)
// ===========================================================================

fn insert_seed_rows(transaction: &Transaction<'_>) -> Result<()> {
    transaction
        .execute(
            "INSERT INTO cron_task_catalog_state (singleton_id, catalog_revision) VALUES (1, 1)",
            [],
        )
        .context("seed cron catalog state")?;
    insert_seed_task(
        transaction,
        "cron-workspace-check",
        1,
        "Workspace health check",
        Some("A finite Bash configuration for deterministic workspace checks."),
        "*/30 * * * *",
        Some(6),
        Some("2026-07-18T00:30:00.000Z"),
        "2026-07-17T08:00:00.000Z",
        CronTaskActionDto::Bash {
            script: "pnpm check:hardcoding\npnpm exec tsc --noEmit --pretty false".to_owned(),
            working_directory: Some("/workspace/nona".to_owned()),
        },
    )?;
    insert_seed_task(
        transaction,
        "cron-http-summary",
        0,
        "Fixture summary request",
        Some("An unlimited HTTP configuration kept disabled by default."),
        "15 9 * * MON-FRI",
        None,
        None,
        "2026-07-17T09:00:00.000Z",
        CronTaskActionDto::Http {
            method: "POST".to_owned(),
            url: "https://fixtures.invalid/api/summary".to_owned(),
            headers: vec![
                CronHttpHeaderDto {
                    name: "Content-Type".to_owned(),
                    value: "application/json".to_owned(),
                },
                CronHttpHeaderDto {
                    name: "X-Fixture-Token".to_owned(),
                    value: "fixture-private-value".to_owned(),
                },
            ],
            body: Some("{\"scope\":\"workspace\"}".to_owned()),
        },
    )?;
    insert_seed_task(
        transaction,
        "cron-prompt-review",
        0,
        "Review prompt handoff",
        Some("An exhausted Prompt configuration retained for inspection."),
        "0 16 * * FRI",
        Some(0),
        None,
        "2026-07-17T10:00:00.000Z",
        CronTaskActionDto::Prompt {
            prompt: "Review the current workspace changes and summarize unresolved risks."
                .to_owned(),
            working_directory: Some("/workspace/nona".to_owned()),
        },
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn insert_seed_task(
    transaction: &Transaction<'_>,
    id: &str,
    enabled: i64,
    name: &str,
    description: Option<&str>,
    cron_expression: &str,
    remaining_runs: Option<i64>,
    next_run_at: Option<&str>,
    created_at: &str,
    action: CronTaskActionDto,
) -> Result<()> {
    let columns = action_columns(&action);
    transaction
        .execute(
            "INSERT INTO cron_task (
                id, revision, enabled, name, description, cron_expression, remaining_runs,
                next_run_at, created_at, updated_at, kind, script, working_directory,
                method, url, headers_json, body, prompt
             ) VALUES (?1, 1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            params![
                id,
                enabled,
                name,
                description,
                cron_expression,
                remaining_runs,
                next_run_at,
                created_at,
                columns.kind,
                columns.script,
                columns.working_directory,
                columns.method,
                columns.url,
                columns.headers_json,
                columns.body,
                columns.prompt,
            ],
        )
        .context("seed cron task row")?;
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

    fn fixture() -> (TempDir, AppDatabase, CronTaskStore) {
        let temp_dir = TempDir::new().expect("create temp dir");
        let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
        let store = CronTaskStore::with_now(|| fixed_now("2026-07-23T10:00:00.000Z"));
        (temp_dir, db, store)
    }

    fn bash_draft(name: &str) -> CronTaskDraftDto {
        CronTaskDraftDto {
            name: name.to_owned(),
            description: Some("Capture a deterministic workspace snapshot.".to_owned()),
            cron_expression: "*/15 9-17 * * MON-FRI".to_owned(),
            remaining_runs: Some(4),
            action: CronTaskActionDto::Bash {
                script: "pnpm test --run".to_owned(),
                working_directory: Some("/workspace/demo".to_owned()),
            },
        }
    }

    fn create_input(draft: CronTaskDraftDto, enabled: bool) -> CronTaskMutationInputDto {
        CronTaskMutationInputDto::Create {
            expected_catalog_revision: 1,
            enabled,
            draft,
        }
    }

    fn first_task<'a>(snapshot: &'a CronTaskSnapshotDto, id: &str) -> &'a CronTaskDto {
        snapshot
            .tasks
            .iter()
            .find(|task| task.id == id)
            .expect("task exists")
    }

    #[test]
    fn loads_the_seeded_catalog_with_persisted_capabilities() -> Result<()> {
        let (_dir, db, store) = fixture();
        let snapshot = store.load(&db)?;
        assert_eq!(snapshot.catalog_revision, 1);
        assert_eq!(snapshot.capabilities.adapter, "tauri");
        assert_eq!(snapshot.capabilities.persistence, "config");
        assert_eq!(snapshot.tasks.len(), 3);
        let bash = first_task(&snapshot, "cron-workspace-check");
        assert!(bash.enabled);
        assert_eq!(bash.remaining_runs, Some(6));
        assert_eq!(
            bash.next_run_at.as_deref(),
            Some("2026-07-18T00:30:00.000Z")
        );
        let http = first_task(&snapshot, "cron-http-summary");
        assert_eq!(
            http.action,
            CronTaskActionDto::Http {
                method: "POST".to_owned(),
                url: "https://fixtures.invalid/api/summary".to_owned(),
                headers: vec![
                    CronHttpHeaderDto {
                        name: "Content-Type".to_owned(),
                        value: "application/json".to_owned(),
                    },
                    CronHttpHeaderDto {
                        name: "X-Fixture-Token".to_owned(),
                        value: "fixture-private-value".to_owned(),
                    },
                ],
                body: Some("{\"scope\":\"workspace\"}".to_owned()),
            }
        );
        assert!(!http.enabled);
        assert!(http.next_run_at.is_none());
        let prompt = first_task(&snapshot, "cron-prompt-review");
        assert_eq!(prompt.remaining_runs, Some(0));
        assert!(!prompt.enabled);
        Ok(())
    }

    #[test]
    fn creates_updates_and_deletes_tasks_with_double_optimistic_locking() -> Result<()> {
        let (_dir, db, store) = fixture();

        let created = store.create(&db, create_input(bash_draft("Backup snapshot"), true))?;
        assert_eq!(created.action, "create");
        assert_eq!(created.snapshot.catalog_revision, 2);
        let task = first_task(&created.snapshot, &created.task_id);
        assert_eq!(task.revision, 1);
        assert!(task.enabled);
        assert_eq!(task.name, "Backup snapshot");
        assert_eq!(
            task.next_run_at.as_deref(),
            Some("2026-07-23T10:15:00.000Z")
        );
        let task_id = created.task_id.clone();

        let updated = store.update(
            &db,
            CronTaskMutationInputDto::Update {
                task_id: task_id.clone(),
                expected_catalog_revision: 2,
                expected_task_revision: 1,
                draft: CronTaskDraftDto {
                    name: "Backup snapshot updated".to_owned(),
                    description: None,
                    cron_expression: "30 9 * * *".to_owned(),
                    remaining_runs: None,
                    action: CronTaskActionDto::Prompt {
                        prompt: "Summarize the workspace.".to_owned(),
                        working_directory: None,
                    },
                },
            },
        )?;
        assert_eq!(updated.snapshot.catalog_revision, 2);
        let task = first_task(&updated.snapshot, &task_id);
        assert_eq!(task.revision, 2);
        assert_eq!(task.name, "Backup snapshot updated");
        assert_eq!(task.cron_expression, "30 9 * * *");
        assert_eq!(
            task.next_run_at.as_deref(),
            Some("2026-07-24T09:30:00.000Z")
        );
        assert!(task.enabled);

        let deleted = store.delete(
            &db,
            CronTaskMutationInputDto::Delete {
                task_id: task_id.clone(),
                expected_catalog_revision: 2,
                expected_task_revision: 2,
            },
        )?;
        assert_eq!(deleted.snapshot.catalog_revision, 3);
        assert!(!deleted.snapshot.tasks.iter().any(|task| task.id == task_id));
        assert_eq!(store.load(&db)?.catalog_revision, 3);
        Ok(())
    }

    #[test]
    fn enable_disable_flip_state_and_recompute_next_run_in_utc() -> Result<()> {
        let (_dir, db, store) = fixture();
        let snapshot = store.load(&db)?;
        let http = first_task(&snapshot, "cron-http-summary");
        assert!(!http.enabled);

        let enabled = store.enable(
            &db,
            CronTaskMutationInputDto::Enable {
                task_id: http.id.clone(),
                expected_catalog_revision: 1,
                expected_task_revision: 1,
            },
        )?;
        let task = first_task(&enabled.snapshot, &http.id);
        assert!(task.enabled);
        assert_eq!(task.revision, 2);
        assert_eq!(
            task.next_run_at.as_deref(),
            Some("2026-07-24T09:15:00.000Z")
        );

        let disabled = store.disable(
            &db,
            CronTaskMutationInputDto::Disable {
                task_id: http.id.clone(),
                expected_catalog_revision: 1,
                expected_task_revision: 2,
            },
        )?;
        let task = first_task(&disabled.snapshot, &http.id);
        assert!(!task.enabled);
        assert_eq!(task.revision, 3);
        assert!(task.next_run_at.is_none());
        Ok(())
    }

    #[test]
    fn rejects_stale_revisions_not_found_and_invalid_drafts() -> Result<()> {
        let (_dir, db, store) = fixture();

        let stale = store
            .create(
                &db,
                CronTaskMutationInputDto::Create {
                    expected_catalog_revision: 99,
                    enabled: true,
                    draft: bash_draft("Stale create"),
                },
            )
            .expect_err("stale catalog revision must fail");
        assert!(matches!(
            stale.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedCatalogRevision"
        ));

        let missing = store
            .disable(
                &db,
                CronTaskMutationInputDto::Disable {
                    task_id: "cron-missing".to_owned(),
                    expected_catalog_revision: 1,
                    expected_task_revision: 1,
                },
            )
            .expect_err("missing task must be classified");
        assert!(matches!(
            missing.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "task"
        ));

        let duplicate = store
            .create(
                &db,
                create_input(bash_draft("Workspace health check"), false),
            )
            .expect_err("duplicate name must be rejected");
        assert!(matches!(
            duplicate.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "name"
        ));

        let invalid_cron = store
            .create(
                &db,
                create_input(
                    CronTaskDraftDto {
                        name: "Broken schedule".to_owned(),
                        description: None,
                        cron_expression: "61 * * * *".to_owned(),
                        remaining_runs: None,
                        action: CronTaskActionDto::Bash {
                            script: "echo hi".to_owned(),
                            working_directory: None,
                        },
                    },
                    false,
                ),
            )
            .expect_err("invalid cron expression must be rejected");
        assert!(matches!(
            invalid_cron.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "cronExpression"
        ));

        let exhausted = store
            .enable(
                &db,
                CronTaskMutationInputDto::Enable {
                    task_id: "cron-prompt-review".to_owned(),
                    expected_catalog_revision: 1,
                    expected_task_revision: 1,
                },
            )
            .expect_err("exhausted task cannot be enabled");
        assert!(matches!(
            exhausted.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "enabled"
        ));

        let already_enabled = store
            .enable(
                &db,
                CronTaskMutationInputDto::Enable {
                    task_id: "cron-workspace-check".to_owned(),
                    expected_catalog_revision: 1,
                    expected_task_revision: 1,
                },
            )
            .expect_err("already-enabled task must be rejected");
        assert!(matches!(
            already_enabled.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "enabled"
        ));
        Ok(())
    }

    #[test]
    fn reset_is_idempotent_and_restores_the_seed() -> Result<()> {
        let (_dir, db, store) = fixture();
        let initial = store.load(&db)?;
        let created = store.create(&db, create_input(bash_draft("Transient task"), false))?;
        assert_eq!(created.snapshot.catalog_revision, 2);
        assert_eq!(created.snapshot.tasks.len(), 4);

        store.reset(&db)?;
        let after_first = store.load(&db)?;
        assert_eq!(after_first.catalog_revision, 1);
        assert_eq!(after_first.tasks.len(), 3);
        // The migration seed and the store reset seed must agree on every
        // task-shaped field. The multi-line authored script is compared by
        // normalized content so a CRLF checkout of the SQL file does not turn
        // a byte-identical seed into a spurious difference.
        for task in &after_first.tasks {
            let seeded = initial
                .tasks
                .iter()
                .find(|candidate| candidate.id == task.id)
                .expect("seed task exists");
            assert_eq!(task.id, seeded.id);
            assert_eq!(task.revision, seeded.revision);
            assert_eq!(task.enabled, seeded.enabled);
            assert_eq!(task.name, seeded.name);
            assert_eq!(task.description, seeded.description);
            assert_eq!(task.cron_expression, seeded.cron_expression);
            assert_eq!(task.remaining_runs, seeded.remaining_runs);
            assert_eq!(task.next_run_at, seeded.next_run_at);
            assert_eq!(task.created_at, seeded.created_at);
            assert_eq!(task.updated_at, seeded.updated_at);
            assert_eq!(
                normalize_action_line_endings(&task.action),
                normalize_action_line_endings(&seeded.action),
            );
        }

        // Idempotent: a second reset produces the same catalog.
        store.reset(&db)?;
        assert_eq!(store.load(&db)?, after_first);
        Ok(())
    }

    /// Normalizes multi-line authored content so a CRLF checkout of the SQL
    /// seed file compares equal to the LF store constants.
    fn normalize_action_line_endings(action: &CronTaskActionDto) -> CronTaskActionDto {
        match action {
            CronTaskActionDto::Bash {
                script,
                working_directory,
            } => CronTaskActionDto::Bash {
                script: script.replace("\r\n", "\n"),
                working_directory: working_directory.clone(),
            },
            CronTaskActionDto::Http {
                method,
                url,
                headers,
                body,
            } => CronTaskActionDto::Http {
                method: method.clone(),
                url: url.clone(),
                headers: headers.clone(),
                body: body.clone(),
            },
            CronTaskActionDto::Prompt {
                prompt,
                working_directory,
            } => CronTaskActionDto::Prompt {
                prompt: prompt.replace("\r\n", "\n"),
                working_directory: working_directory.clone(),
            },
        }
    }

    #[test]
    fn rejects_invalid_action_shapes_and_urls() -> Result<()> {
        let (_dir, db, store) = fixture();

        let file_url = store
            .create(
                &db,
                create_input(
                    CronTaskDraftDto {
                        name: "Bad url".to_owned(),
                        description: None,
                        cron_expression: "0 0 * * *".to_owned(),
                        remaining_runs: None,
                        action: CronTaskActionDto::Http {
                            method: "GET".to_owned(),
                            url: "file:///workspace/private".to_owned(),
                            headers: Vec::new(),
                            body: None,
                        },
                    },
                    false,
                ),
            )
            .expect_err("non-http url must be rejected");
        assert!(matches!(
            file_url.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "url"
        ));

        let duplicate_header = store
            .create(
                &db,
                create_input(
                    CronTaskDraftDto {
                        name: "Duplicate header".to_owned(),
                        description: None,
                        cron_expression: "0 0 * * *".to_owned(),
                        remaining_runs: None,
                        action: CronTaskActionDto::Http {
                            method: "GET".to_owned(),
                            url: "https://fixtures.invalid".to_owned(),
                            headers: vec![
                                CronHttpHeaderDto {
                                    name: "Authorization".to_owned(),
                                    value: "first".to_owned(),
                                },
                                CronHttpHeaderDto {
                                    name: "authorization".to_owned(),
                                    value: "second".to_owned(),
                                },
                            ],
                            body: None,
                        },
                    },
                    false,
                ),
            )
            .expect_err("duplicate header names must be rejected");
        assert!(matches!(
            duplicate_header.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "headers"
        ));

        let blank_script = store
            .create(
                &db,
                create_input(
                    CronTaskDraftDto {
                        name: "Blank script".to_owned(),
                        description: None,
                        cron_expression: "0 0 * * *".to_owned(),
                        remaining_runs: None,
                        action: CronTaskActionDto::Bash {
                            script: "   ".to_owned(),
                            working_directory: None,
                        },
                    },
                    false,
                ),
            )
            .expect_err("blank script must be rejected");
        assert!(matches!(
            blank_script.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "script"
        ));
        Ok(())
    }

    #[test]
    fn normalizes_drafts_while_preserving_authored_multiline_content() -> Result<()> {
        let (_dir, db, store) = fixture();
        let created = store.create(
            &db,
            CronTaskMutationInputDto::Create {
                expected_catalog_revision: 1,
                enabled: true,
                draft: CronTaskDraftDto {
                    name: "  Workspace snapshot  ".to_owned(),
                    description: Some("   ".to_owned()),
                    cron_expression: "  */15   9-17 * * MON-FRI ".to_owned(),
                    remaining_runs: Some(4),
                    action: CronTaskActionDto::Bash {
                        script: "  echo \"keep indentation\"\n  pwd".to_owned(),
                        working_directory: Some("  /workspace/demo  ".to_owned()),
                    },
                },
            },
        )?;
        let task = first_task(&created.snapshot, &created.task_id);
        assert_eq!(task.name, "Workspace snapshot");
        assert_eq!(task.description, None);
        assert_eq!(task.cron_expression, "*/15 9-17 * * MON-FRI");
        assert_eq!(
            task.action,
            CronTaskActionDto::Bash {
                script: "  echo \"keep indentation\"\n  pwd".to_owned(),
                working_directory: Some("/workspace/demo".to_owned()),
            }
        );
        Ok(())
    }
}
