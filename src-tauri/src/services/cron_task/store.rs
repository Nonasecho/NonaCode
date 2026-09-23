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

#[path = "store_tail.rs"]
mod tail;
pub(crate) use self::tail::*;

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;


