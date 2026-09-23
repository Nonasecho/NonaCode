//! Terminal And Background Job supervisor store (Task 9.1.1).
//!
//! One shared aggregate serves both contracts (`terminal` and `backgroundJobs`),
//! mirroring the shared Mock store (src/mocks/MockTerminalJobsStore.ts) and the
//! TypeScript domain (src/domain/terminalJobs.ts): per-workspace state in the
//! config database (migration 018) with independent optimistic-lock revisions
//! for the Terminal and Background Job slices.
//!
//! The process supervisor is **deterministically simulated** (see design.md R1):
//! the security gate keeps the `terminal` gate `enabled: false`, the 6.2.1
//! execution policy process evaluator is always-deny, and no new Rust
//! dependencies are allowlisted, so no OS process or PTY is ever spawned and
//! `hostExecution` stays `disabled`. Sessions and jobs are plain persisted
//! records that reopen deterministically after an app restart; the "shutdown
//! child cleanup" acceptance is locked by tests asserting the store never
//! registers OS child handles (there is nothing to kill at exit).
//!
//! The workspace path is validated by the shared workspace path policy
//! (`workspace::path::workspace_path_key`, same absolute-path + platform
//! normalization used by Execution Policy and Stage Workflow), while the
//! snapshot echoes the caller-provided workspace path. The lazy seed mirrors
//! `createTerminalJobsFixture` exactly: the `/mock/workspace` path receives the
//! rich fixture (fixture copy shared verbatim with the Mock, 8.2.2 template
//! precedent) and every other workspace starts empty at revision 1.

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    services::{error::ServiceError, workspace::path::workspace_path_key},
};

// Bounds mirroring src/domain/terminalJobs.ts. JS string bounds are UTF-16
// code-unit counts, so Rust parity uses encode_utf16().count().
const MAX_WORKSPACE_PATH_LENGTH: usize = 4_096;
const MAX_SESSIONS: usize = 12;
const MAX_SESSION_ID_LENGTH: usize = 96;
const MAX_SESSION_LABEL_LENGTH: usize = 80;
const MAX_OUTPUT_LINES: usize = 500;
const MAX_OUTPUT_TEXT_LENGTH: usize = 2_000;
const MAX_COMMAND_LENGTH: usize = 512;
const MIN_COLUMNS: i64 = 40;
const MAX_COLUMNS: i64 = 240;
const MIN_ROWS: i64 = 10;
const MAX_ROWS: i64 = 80;
const MAX_JOBS: usize = 50;
const MAX_JOB_ID_LENGTH: usize = 96;
const MAX_JOB_LOG_LINES: usize = 500;
const MAX_JOB_LOG_TEXT_LENGTH: usize = 2_000;
const DEFAULT_COLUMNS: i64 = 100;
const DEFAULT_ROWS: i64 = 28;
const STOPPED_EXIT_CODE: i64 = 130;

/// Deterministic fixture workspace (mirrors the Mock's `/mock/workspace` seed
/// path). Must be an absolute path on the host platform because the workspace
/// path policy rejects non-absolute paths; the directory never needs to exist
/// (best-effort normalization in `workspace::path::workspace_path_key`).
#[cfg(windows)]
const FIXTURE_WORKSPACE_PATH: &str = r"E:\mock\workspace";
#[cfg(not(windows))]
const FIXTURE_WORKSPACE_PATH: &str = "/mock/workspace";

const OUTPUT_KINDS: [&str; 4] = ["system", "input", "stdout", "stderr"];
const SESSION_STATUSES: [&str; 3] = ["running", "exited", "failed"];
const JOB_STATUSES: [&str; 4] = ["running", "succeeded", "failed", "stopped"];

// ===========================================================================
// Wire DTOs (camelCase). Output DTOs Serialize; input DTOs Deserialize; the
// session/job DTOs also round-trip through the JSON persistence columns.
// ===========================================================================

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalCapabilitiesDto {
    pub adapter: &'static str,
    pub execution: &'static str,
    pub persistence: &'static str,
    pub host_execution: &'static str,
    pub scope: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundJobCapabilitiesDto {
    pub adapter: &'static str,
    pub execution: &'static str,
    pub persistence: &'static str,
    pub host_execution: &'static str,
    pub scope: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProcessOutputLineDto {
    pub sequence: i64,
    pub kind: String,
    pub text: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSessionDto {
    pub id: String,
    pub label: String,
    pub status: String,
    pub columns: i64,
    pub rows: i64,
    pub created_at: String,
    pub updated_at: String,
    pub exited_at: Option<String>,
    pub exit_code: Option<i64>,
    pub lines: Vec<ProcessOutputLineDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundJobDto {
    pub id: String,
    pub command: String,
    pub status: String,
    pub created_at: String,
    pub updated_at: String,
    pub finished_at: Option<String>,
    pub exit_code: Option<i64>,
    pub logs: Vec<ProcessOutputLineDto>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSnapshotDto {
    pub workspace_path: String,
    pub revision: i64,
    pub capabilities: TerminalCapabilitiesDto,
    pub sessions: Vec<TerminalSessionDto>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundJobSnapshotDto {
    pub workspace_path: String,
    pub revision: i64,
    pub capabilities: BackgroundJobCapabilitiesDto,
    pub jobs: Vec<BackgroundJobDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalLoadInputDto {
    pub workspace_path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalMutationInputDto {
    pub action: String,
    pub workspace_path: String,
    pub expected_revision: i64,
    pub session_id: Option<String>,
    pub input: Option<String>,
    pub columns: Option<i64>,
    pub rows: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundJobLoadInputDto {
    pub workspace_path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundJobMutationInputDto {
    pub action: String,
    pub workspace_path: String,
    pub expected_revision: i64,
    pub job_id: Option<String>,
    pub command: Option<String>,
}

// ===========================================================================
// Store
// ===========================================================================

#[derive(Debug)]
pub struct TerminalJobsStore {
    now: fn() -> DateTime<Utc>,
}

/// Internal per-workspace aggregate: one optimistic-lock slice per contract.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WorkspaceState {
    terminal: WorkspaceSlice,
    jobs: JobsSlice,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WorkspaceSlice {
    revision: i64,
    sessions: Vec<TerminalSessionDto>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct JobsSlice {
    revision: i64,
    jobs: Vec<BackgroundJobDto>,
}

/// One deterministic simulated command recipe, mirroring
/// `terminalCommandRecipes` in src/mocks/fixtures/terminalJobsFixtures.ts.
struct TerminalCommandRecipe {
    command: &'static str,
    output: &'static [(&'static str, &'static str)],
    terminal_status: Option<&'static str>,
    exit_code: Option<i64>,
}

const HELP_RECIPE_OUTPUT: &[(&str, &str)] = &[
    (
        "stdout",
        "Available Mock recipes: help, pwd, status, exit, mock-fail.",
    ),
    (
        "system",
        "Recipes update session memory only; no host command is executed.",
    ),
];
const PWD_RECIPE_OUTPUT: &[(&str, &str)] = &[("stdout", "/mock/workspace")];
const STATUS_RECIPE_OUTPUT: &[(&str, &str)] = &[
    ("stdout", "terminal=simulated"),
    ("stdout", "persistence=session-only"),
    ("stdout", "host-execution=disabled"),
];
const EXIT_RECIPE_OUTPUT: &[(&str, &str)] = &[("system", "Mock terminal session exited normally.")];
const FAIL_RECIPE_OUTPUT: &[(&str, &str)] = &[(
    "stderr",
    "The deterministic Mock recipe returned a failure.",
)];

const TERMINAL_COMMAND_RECIPES: &[TerminalCommandRecipe] = &[
    TerminalCommandRecipe {
        command: "help",
        output: HELP_RECIPE_OUTPUT,
        terminal_status: None,
        exit_code: None,
    },
    TerminalCommandRecipe {
        command: "pwd",
        output: PWD_RECIPE_OUTPUT,
        terminal_status: None,
        exit_code: None,
    },
    TerminalCommandRecipe {
        command: "status",
        output: STATUS_RECIPE_OUTPUT,
        terminal_status: None,
        exit_code: None,
    },
    TerminalCommandRecipe {
        command: "exit",
        output: EXIT_RECIPE_OUTPUT,
        terminal_status: Some("exited"),
        exit_code: Some(0),
    },
    TerminalCommandRecipe {
        command: "mock-fail",
        output: FAIL_RECIPE_OUTPUT,
        terminal_status: Some("failed"),
        exit_code: Some(1),
    },
];

impl TerminalJobsStore {
    pub fn new() -> Self {
        Self { now: Utc::now }
    }

    #[cfg(test)]
    pub(crate) fn with_now(now: fn() -> DateTime<Utc>) -> Self {
        Self { now }
    }

    pub fn get_capabilities(&self) -> TerminalCapabilitiesDto {
        terminal_capabilities()
    }

    pub fn get_background_job_capabilities(&self) -> BackgroundJobCapabilitiesDto {
        background_job_capabilities()
    }

    pub fn load_sessions(
        &self,
        db: &AppDatabase,
        input: TerminalLoadInputDto,
    ) -> Result<TerminalSnapshotDto> {
        let workspace_path = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Terminal load transaction")?;
            let state = ensure_state(&transaction, &workspace_path, &input.workspace_path, &now)?;
            let snapshot = project_terminal_snapshot(&input.workspace_path, &state.terminal)?;
            transaction
                .commit()
                .context("commit Terminal load transaction")?;
            Ok(snapshot)
        })
    }

    pub fn create_session(
        &self,
        db: &AppDatabase,
        input: TerminalMutationInputDto,
    ) -> Result<TerminalSnapshotDto> {
        validate_terminal_mutation(&input)?;
        let workspace_key = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        let session_id = format!("terminal-session-{}", Uuid::new_v4());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Terminal create transaction")?;
            let state = ensure_state(&transaction, &workspace_key, &input.workspace_path, &now)?;
            assert_terminal_revision(&state, input.expected_revision)?;
            if state.terminal.sessions.len() >= MAX_SESSIONS {
                return validation(
                    "workspacePath",
                    "Terminal session capacity has been reached",
                );
            }
            let next_number = next_terminal_session_number(&state.terminal.sessions);
            let mut sessions = state.terminal.sessions.clone();
            sessions.push(TerminalSessionDto {
                id: session_id,
                label: format!("Terminal {next_number}"),
                status: "running".to_owned(),
                columns: DEFAULT_COLUMNS,
                rows: DEFAULT_ROWS,
                created_at: now.clone(),
                updated_at: now.clone(),
                exited_at: None,
                exit_code: None,
                lines: vec![ProcessOutputLineDto {
                    sequence: 1,
                    kind: "system".to_owned(),
                    text: "Terminal session created; no host process was started.".to_owned(),
                    timestamp: now.clone(),
                }],
            });
            let next = WorkspaceState {
                terminal: WorkspaceSlice {
                    revision: state.terminal.revision + 1,
                    sessions,
                },
                jobs: state.jobs.clone(),
            };
            validate_state(&next)?;
            persist_state(&transaction, &workspace_key, &next, &now)?;
            let snapshot = project_terminal_snapshot(&input.workspace_path, &next.terminal)?;
            transaction
                .commit()
                .context("commit Terminal create transaction")?;
            Ok(snapshot)
        })
    }

    pub fn submit_input(
        &self,
        db: &AppDatabase,
        input: TerminalMutationInputDto,
    ) -> Result<TerminalSnapshotDto> {
        validate_terminal_mutation(&input)?;
        let workspace_key = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Terminal submit transaction")?;
            let state = ensure_state(&transaction, &workspace_key, &input.workspace_path, &now)?;
            assert_terminal_revision(&state, input.expected_revision)?;
            let session_id = input
                .session_id
                .as_deref()
                .ok_or_else(|| ServiceError::validation("sessionId", "Terminal session ID is invalid"))?;
            let submitted = input
                .input
                .as_deref()
                .ok_or_else(|| ServiceError::validation("input", "Terminal input is invalid"))?;
            let mut sessions = state.terminal.sessions.clone();
            let session = require_running_session_mut(&mut sessions, session_id)?;
            append_output_line(session, "input", submitted, &now)?;
            let recipe = TERMINAL_COMMAND_RECIPES
                .iter()
                .find(|candidate| candidate.command == submitted);
            match recipe {
                Some(recipe) => {
                    for (kind, text) in recipe.output {
                        append_output_line(session, kind, text, &now)?;
                    }
                    if let Some(status) = recipe.terminal_status {
                        session.status = status.to_owned();
                        session.exited_at = Some(now.clone());
                        session.exit_code = Some(recipe.exit_code.unwrap_or(if status == "exited" { 0 } else { 1 }));
                    }
                }
                None => {
                    append_output_line(
                        session,
                        "stderr",
                        "No deterministic Mock recipe matched this input; no host command was executed.",
                        &now,
                    )?;
                }
            }
            session.updated_at = now.clone();
            let next = WorkspaceState {
                terminal: WorkspaceSlice {
                    revision: state.terminal.revision + 1,
                    sessions,
                },
                jobs: state.jobs.clone(),
            };
            validate_state(&next)?;
            persist_state(&transaction, &workspace_key, &next, &now)?;
            let snapshot = project_terminal_snapshot(&input.workspace_path, &next.terminal)?;
            transaction
                .commit()
                .context("commit Terminal submit transaction")?;
            Ok(snapshot)
        })
    }

    pub fn resize_session(
        &self,
        db: &AppDatabase,
        input: TerminalMutationInputDto,
    ) -> Result<TerminalSnapshotDto> {
        validate_terminal_mutation(&input)?;
        let workspace_key = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Terminal resize transaction")?;
            let state = ensure_state(&transaction, &workspace_key, &input.workspace_path, &now)?;
            assert_terminal_revision(&state, input.expected_revision)?;
            let session_id = input.session_id.as_deref().ok_or_else(|| {
                ServiceError::validation("sessionId", "Terminal session ID is invalid")
            })?;
            let columns = input.columns.ok_or_else(|| {
                ServiceError::validation("columns", "Terminal columns are invalid")
            })?;
            let rows = input
                .rows
                .ok_or_else(|| ServiceError::validation("rows", "Terminal rows are invalid"))?;
            let mut sessions = state.terminal.sessions.clone();
            let session = require_running_session_mut(&mut sessions, session_id)?;
            if session.columns != columns || session.rows != rows {
                session.columns = columns;
                session.rows = rows;
                session.updated_at = now.clone();
            }
            let next = WorkspaceState {
                terminal: WorkspaceSlice {
                    revision: state.terminal.revision + 1,
                    sessions,
                },
                jobs: state.jobs.clone(),
            };
            // A semantic no-op (same dimensions) keeps the previous revision,
            // mirroring the Mock store's `changed` detection.
            let changed = next.terminal.sessions != state.terminal.sessions;
            if !changed {
                let next = WorkspaceState {
                    terminal: WorkspaceSlice {
                        revision: state.terminal.revision,
                        sessions: state.terminal.sessions.clone(),
                    },
                    jobs: state.jobs.clone(),
                };
                let snapshot = project_terminal_snapshot(&input.workspace_path, &next.terminal)?;
                transaction
                    .commit()
                    .context("commit Terminal resize transaction")?;
                return Ok(snapshot);
            }
            validate_state(&next)?;
            persist_state(&transaction, &workspace_key, &next, &now)?;
            let snapshot = project_terminal_snapshot(&input.workspace_path, &next.terminal)?;
            transaction
                .commit()
                .context("commit Terminal resize transaction")?;
            Ok(snapshot)
        })
    }

    pub fn stop_session(
        &self,
        db: &AppDatabase,
        input: TerminalMutationInputDto,
    ) -> Result<TerminalSnapshotDto> {
        validate_terminal_mutation(&input)?;
        let workspace_key = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Terminal stop transaction")?;
            let state = ensure_state(&transaction, &workspace_key, &input.workspace_path, &now)?;
            assert_terminal_revision(&state, input.expected_revision)?;
            let session_id = input.session_id.as_deref().ok_or_else(|| {
                ServiceError::validation("sessionId", "Terminal session ID is invalid")
            })?;
            let mut sessions = state.terminal.sessions.clone();
            let session = require_running_session_mut(&mut sessions, session_id)?;
            append_output_line(
                session,
                "system",
                "Terminal session stopped with deterministic exit code 130.",
                &now,
            )?;
            session.status = "exited".to_owned();
            session.updated_at = now.clone();
            session.exited_at = Some(now.clone());
            session.exit_code = Some(STOPPED_EXIT_CODE);
            let next = WorkspaceState {
                terminal: WorkspaceSlice {
                    revision: state.terminal.revision + 1,
                    sessions,
                },
                jobs: state.jobs.clone(),
            };
            validate_state(&next)?;
            persist_state(&transaction, &workspace_key, &next, &now)?;
            let snapshot = project_terminal_snapshot(&input.workspace_path, &next.terminal)?;
            transaction
                .commit()
                .context("commit Terminal stop transaction")?;
            Ok(snapshot)
        })
    }

    pub fn close_session(
        &self,
        db: &AppDatabase,
        input: TerminalMutationInputDto,
    ) -> Result<TerminalSnapshotDto> {
        validate_terminal_mutation(&input)?;
        let workspace_key = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Terminal close transaction")?;
            let state = ensure_state(&transaction, &workspace_key, &input.workspace_path, &now)?;
            assert_terminal_revision(&state, input.expected_revision)?;
            let session_id = input.session_id.as_deref().ok_or_else(|| {
                ServiceError::validation("sessionId", "Terminal session ID is invalid")
            })?;
            if !state
                .terminal
                .sessions
                .iter()
                .any(|session| session.id == session_id)
            {
                return Err(ServiceError::not_found(
                    "terminal_session",
                    "Terminal session was not found",
                )
                .into());
            }
            let sessions = state
                .terminal
                .sessions
                .iter()
                .filter(|session| session.id != session_id)
                .cloned()
                .collect::<Vec<_>>();
            let next = WorkspaceState {
                terminal: WorkspaceSlice {
                    revision: state.terminal.revision + 1,
                    sessions,
                },
                jobs: state.jobs.clone(),
            };
            validate_state(&next)?;
            persist_state(&transaction, &workspace_key, &next, &now)?;
            let snapshot = project_terminal_snapshot(&input.workspace_path, &next.terminal)?;
            transaction
                .commit()
                .context("commit Terminal close transaction")?;
            Ok(snapshot)
        })
    }

    pub fn load_jobs(
        &self,
        db: &AppDatabase,
        input: BackgroundJobLoadInputDto,
    ) -> Result<BackgroundJobSnapshotDto> {
        let workspace_path = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Background Job load transaction")?;
            let state = ensure_state(&transaction, &workspace_path, &input.workspace_path, &now)?;
            let snapshot = project_jobs_snapshot(&input.workspace_path, &state.jobs)?;
            transaction
                .commit()
                .context("commit Background Job load transaction")?;
            Ok(snapshot)
        })
    }

    pub fn start_job(
        &self,
        db: &AppDatabase,
        input: BackgroundJobMutationInputDto,
    ) -> Result<BackgroundJobSnapshotDto> {
        validate_background_job_mutation(&input)?;
        let workspace_key = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        let job_id = format!("background-job-{}", Uuid::new_v4());
        let command = input
            .command
            .as_deref()
            .unwrap_or_default()
            .trim()
            .to_owned();
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Background Job start transaction")?;
            let state = ensure_state(&transaction, &workspace_key, &input.workspace_path, &now)?;
            assert_jobs_revision(&state, input.expected_revision)?;
            if state.jobs.jobs.len() >= MAX_JOBS {
                return validation("workspacePath", "Background Job capacity has been reached");
            }
            let mut jobs = state.jobs.jobs.clone();
            jobs.insert(
                0,
                BackgroundJobDto {
                    id: job_id,
                    command,
                    status: "running".to_owned(),
                    created_at: now.clone(),
                    updated_at: now.clone(),
                    finished_at: None,
                    exit_code: None,
                    logs: vec![ProcessOutputLineDto {
                        sequence: 1,
                        kind: "system".to_owned(),
                        text: "Background Job started; no host process was started.".to_owned(),
                        timestamp: now.clone(),
                    }],
                },
            );
            let next = WorkspaceState {
                terminal: state.terminal.clone(),
                jobs: JobsSlice {
                    revision: state.jobs.revision + 1,
                    jobs,
                },
            };
            validate_state(&next)?;
            persist_state(&transaction, &workspace_key, &next, &now)?;
            let snapshot = project_jobs_snapshot(&input.workspace_path, &next.jobs)?;
            transaction
                .commit()
                .context("commit Background Job start transaction")?;
            Ok(snapshot)
        })
    }

    pub fn stop_job(
        &self,
        db: &AppDatabase,
        input: BackgroundJobMutationInputDto,
    ) -> Result<BackgroundJobSnapshotDto> {
        validate_background_job_mutation(&input)?;
        let workspace_key = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Background Job stop transaction")?;
            let state = ensure_state(&transaction, &workspace_key, &input.workspace_path, &now)?;
            assert_jobs_revision(&state, input.expected_revision)?;
            let job_id = input
                .job_id
                .as_deref()
                .ok_or_else(|| ServiceError::validation("jobId", "Background Job ID is invalid"))?;
            let mut jobs = state.jobs.jobs.clone();
            let job = require_running_job_mut(&mut jobs, job_id)?;
            append_job_log(
                job,
                "system",
                "Background Job stopped with deterministic exit code 130.",
                &now,
            )?;
            job.status = "stopped".to_owned();
            job.updated_at = now.clone();
            job.finished_at = Some(now.clone());
            job.exit_code = Some(STOPPED_EXIT_CODE);
            let next = WorkspaceState {
                terminal: state.terminal.clone(),
                jobs: JobsSlice {
                    revision: state.jobs.revision + 1,
                    jobs,
                },
            };
            validate_state(&next)?;
            persist_state(&transaction, &workspace_key, &next, &now)?;
            let snapshot = project_jobs_snapshot(&input.workspace_path, &next.jobs)?;
            transaction
                .commit()
                .context("commit Background Job stop transaction")?;
            Ok(snapshot)
        })
    }

    /// Restores the deterministic seed state. Idempotent: clearing and
    /// re-seeding produces the same state on every call, mirroring the Mock
    /// store's `reset()` (src/mocks/MockTerminalJobsStore.ts). Test/fixture
    /// boundary, not an IPC command.
    pub fn reset(&self, db: &AppDatabase) -> Result<()> {
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Terminal Jobs reset transaction")?;
            transaction
                .execute("DELETE FROM terminal_jobs_workspace_state", [])
                .context("clear Terminal Jobs state for reset")?;
            transaction
                .commit()
                .context("commit Terminal Jobs reset transaction")?;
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





