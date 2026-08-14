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
struct WorkspaceState {
    terminal: WorkspaceSlice,
    jobs: JobsSlice,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct WorkspaceSlice {
    revision: i64,
    sessions: Vec<TerminalSessionDto>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct JobsSlice {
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

impl Default for TerminalJobsStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/terminalJobs.ts)
// ===========================================================================

fn validate_workspace_path(workspace_path: &str) -> Result<String> {
    if workspace_path.is_empty()
        || workspace_path != workspace_path.trim()
        || utf16_len(workspace_path) > MAX_WORKSPACE_PATH_LENGTH
    {
        return validation(
            "workspacePath",
            "Terminal and Background Job workspace path is required, trimmed, and bounded",
        );
    }
    // Shared workspace path policy: absolute path + platform normalization.
    workspace_path_key(workspace_path)
}

fn validate_terminal_mutation(input: &TerminalMutationInputDto) -> Result<()> {
    if input.expected_revision < 1 {
        return validation(
            "expectedRevision",
            "Terminal expected revision must be positive",
        );
    }
    match input.action.as_str() {
        "create-session" => Ok(()),
        "submit-input" => {
            validate_session_id(input.session_id.as_deref())?;
            let command = input
                .input
                .as_deref()
                .ok_or_else(|| ServiceError::validation("input", "Terminal input is invalid"))?;
            if !valid_command(command) {
                return validation("input", "Terminal input is required, trimmed, and bounded");
            }
            Ok(())
        }
        "resize-session" => {
            validate_session_id(input.session_id.as_deref())?;
            let columns = input.columns.ok_or_else(|| {
                ServiceError::validation("columns", "Terminal columns are invalid")
            })?;
            let rows = input
                .rows
                .ok_or_else(|| ServiceError::validation("rows", "Terminal rows are invalid"))?;
            if !valid_dimensions(columns, rows) {
                return validation("dimensions", "Terminal dimensions are out of bounds");
            }
            Ok(())
        }
        "stop-session" | "close-session" => validate_session_id(input.session_id.as_deref()),
        _ => validation("action", "Terminal mutation action is invalid"),
    }
}

fn validate_background_job_mutation(input: &BackgroundJobMutationInputDto) -> Result<()> {
    if input.expected_revision < 1 {
        return validation(
            "expectedRevision",
            "Background Job expected revision must be positive",
        );
    }
    match input.action.as_str() {
        "start-job" => {
            let command = input.command.as_deref().ok_or_else(|| {
                ServiceError::validation("command", "Background Job command is invalid")
            })?;
            if !valid_command(command) {
                return validation(
                    "command",
                    "Background Job command is required, trimmed, and bounded",
                );
            }
            Ok(())
        }
        "stop-job" => validate_job_id(input.job_id.as_deref()),
        _ => validation("action", "Background Job mutation action is invalid"),
    }
}

fn valid_command(value: &str) -> bool {
    let trimmed = value.trim();
    !trimmed.is_empty()
        && trimmed == value
        && utf16_len(value) <= MAX_COMMAND_LENGTH
        && !value.contains('\n')
        && !value.contains('\r')
}

fn valid_dimensions(columns: i64, rows: i64) -> bool {
    (MIN_COLUMNS..=MAX_COLUMNS).contains(&columns) && (MIN_ROWS..=MAX_ROWS).contains(&rows)
}

fn validate_session_id(value: Option<&str>) -> Result<()> {
    match value {
        Some(id) if valid_entity_id(id, MAX_SESSION_ID_LENGTH) => Ok(()),
        _ => validation("sessionId", "Terminal session ID is invalid"),
    }
}

fn validate_job_id(value: Option<&str>) -> Result<()> {
    match value {
        Some(id) if valid_entity_id(id, MAX_JOB_ID_LENGTH) => Ok(()),
        _ => validation("jobId", "Background Job ID is invalid"),
    }
}

/// Matches the domain ID rule `/^[a-zA-Z0-9._:-]+$/` with trim and bound.
fn valid_entity_id(value: &str, maximum: usize) -> bool {
    if value.is_empty() || value != value.trim() || utf16_len(value) > maximum {
        return false;
    }
    value.chars().all(|character| {
        character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | ':' | '-')
    })
}

fn assert_terminal_revision(state: &WorkspaceState, expected: i64) -> Result<()> {
    if state.terminal.revision != expected {
        return validation("expectedRevision", "Terminal revision is stale");
    }
    Ok(())
}

fn assert_jobs_revision(state: &WorkspaceState, expected: i64) -> Result<()> {
    if state.jobs.revision != expected {
        return validation("expectedRevision", "Background Job revision is stale");
    }
    Ok(())
}

fn require_running_session_mut<'a>(
    sessions: &'a mut [TerminalSessionDto],
    session_id: &str,
) -> Result<&'a mut TerminalSessionDto> {
    let session = sessions
        .iter_mut()
        .find(|candidate| candidate.id == session_id)
        .ok_or_else(|| {
            ServiceError::not_found("terminal_session", "Terminal session was not found")
        })?;
    if session.status != "running" {
        return validation("sessionId", "Terminal session is not running");
    }
    Ok(session)
}

fn require_running_job_mut<'a>(
    jobs: &'a mut [BackgroundJobDto],
    job_id: &str,
) -> Result<&'a mut BackgroundJobDto> {
    let job = jobs
        .iter_mut()
        .find(|candidate| candidate.id == job_id)
        .ok_or_else(|| ServiceError::not_found("background_job", "Background Job was not found"))?;
    if job.status != "running" {
        return validation("jobId", "Background Job is not running");
    }
    Ok(job)
}

fn append_output_line(
    session: &mut TerminalSessionDto,
    kind: &str,
    text: &str,
    timestamp: &str,
) -> Result<()> {
    if session.lines.len() >= MAX_OUTPUT_LINES {
        return validation("workspacePath", "Terminal output capacity has been reached");
    }
    session.lines.push(ProcessOutputLineDto {
        sequence: session.lines.len() as i64 + 1,
        kind: kind.to_owned(),
        text: text.to_owned(),
        timestamp: timestamp.to_owned(),
    });
    Ok(())
}

fn append_job_log(
    job: &mut BackgroundJobDto,
    kind: &str,
    text: &str,
    timestamp: &str,
) -> Result<()> {
    if job.logs.len() >= MAX_JOB_LOG_LINES {
        return validation(
            "workspacePath",
            "Background Job log capacity has been reached",
        );
    }
    job.logs.push(ProcessOutputLineDto {
        sequence: job.logs.len() as i64 + 1,
        kind: kind.to_owned(),
        text: text.to_owned(),
        timestamp: timestamp.to_owned(),
    });
    Ok(())
}

fn next_terminal_session_number(sessions: &[TerminalSessionDto]) -> i64 {
    let highest = sessions
        .iter()
        .filter_map(|session| {
            let number = session
                .label
                .strip_prefix("Terminal ")
                .and_then(|rest| rest.parse::<i64>().ok());
            number.filter(|value| *value >= 1)
        })
        .max()
        .unwrap_or(0);
    highest + 1
}

// ===========================================================================
// Persistence (config DB, migration 018)
// ===========================================================================

fn ensure_state(
    connection: &Transaction<'_>,
    workspace_key: &str,
    workspace_path: &str,
    now: &str,
) -> Result<WorkspaceState> {
    if let Some(state) = load_state(connection, workspace_key)? {
        return Ok(state);
    }
    let state = seed_state_for(workspace_path);
    validate_state(&state)?;
    persist_state(connection, workspace_key, &state, now)?;
    Ok(state)
}

fn load_state(connection: &Connection, workspace_key: &str) -> Result<Option<WorkspaceState>> {
    let row = connection
        .query_row(
            "SELECT terminal_revision, jobs_revision, terminal_json, jobs_json
             FROM terminal_jobs_workspace_state WHERE workspace_path_key = ?1",
            params![workspace_key],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            },
        )
        .optional()?;
    let Some((terminal_revision, jobs_revision, terminal_json, jobs_json)) = row else {
        return Ok(None);
    };
    let sessions: Vec<TerminalSessionDto> =
        serde_json::from_str(&terminal_json).context("parse Terminal sessions")?;
    let jobs: Vec<BackgroundJobDto> =
        serde_json::from_str(&jobs_json).context("parse Background Jobs")?;
    Ok(Some(WorkspaceState {
        terminal: WorkspaceSlice {
            revision: terminal_revision,
            sessions,
        },
        jobs: JobsSlice {
            revision: jobs_revision,
            jobs,
        },
    }))
}

fn persist_state(
    connection: &Transaction<'_>,
    workspace_key: &str,
    state: &WorkspaceState,
    now: &str,
) -> Result<()> {
    let terminal_json =
        serde_json::to_string(&state.terminal.sessions).context("serialize Terminal sessions")?;
    let jobs_json = serde_json::to_string(&state.jobs.jobs).context("serialize Background Jobs")?;
    connection
        .execute(
            "INSERT INTO terminal_jobs_workspace_state (
                workspace_path_key, terminal_revision, jobs_revision,
                terminal_json, jobs_json, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(workspace_path_key) DO UPDATE SET
                terminal_revision = excluded.terminal_revision,
                jobs_revision = excluded.jobs_revision,
                terminal_json = excluded.terminal_json,
                jobs_json = excluded.jobs_json,
                updated_at = excluded.updated_at",
            params![
                workspace_key,
                state.terminal.revision,
                state.jobs.revision,
                terminal_json,
                jobs_json,
                now
            ],
        )
        .context("persist Terminal Jobs state")?;
    Ok(())
}

// ===========================================================================
// Seed fixture (mirrors src/mocks/fixtures/terminalJobsFixtures.ts verbatim)
// ===========================================================================

fn seed_state_for(workspace_path: &str) -> WorkspaceState {
    if workspace_path == FIXTURE_WORKSPACE_PATH {
        rich_fixture_state()
    } else {
        WorkspaceState {
            terminal: WorkspaceSlice {
                revision: 1,
                sessions: Vec::new(),
            },
            jobs: JobsSlice {
                revision: 1,
                jobs: Vec::new(),
            },
        }
    }
}

fn rich_fixture_state() -> WorkspaceState {
    WorkspaceState {
        terminal: WorkspaceSlice {
            revision: 1,
            sessions: vec![
                TerminalSessionDto {
                    id: "terminal-fixture-main".to_owned(),
                    label: "Terminal 1".to_owned(),
                    status: "running".to_owned(),
                    columns: 100,
                    rows: 28,
                    created_at: "2026-07-17T23:55:00.000Z".to_owned(),
                    updated_at: "2026-07-17T23:58:00.000Z".to_owned(),
                    exited_at: None,
                    exit_code: None,
                    lines: vec![
                        ProcessOutputLineDto {
                            sequence: 1,
                            kind: "system".to_owned(),
                            text: "Mock terminal session restored from session memory.".to_owned(),
                            timestamp: "2026-07-17T23:55:00.000Z".to_owned(),
                        },
                        ProcessOutputLineDto {
                            sequence: 2,
                            kind: "stdout".to_owned(),
                            text: "No shell or host process is attached.".to_owned(),
                            timestamp: "2026-07-17T23:58:00.000Z".to_owned(),
                        },
                    ],
                },
                TerminalSessionDto {
                    id: "terminal-fixture-build".to_owned(),
                    label: "Terminal 2".to_owned(),
                    status: "exited".to_owned(),
                    columns: 120,
                    rows: 32,
                    created_at: "2026-07-17T23:40:00.000Z".to_owned(),
                    updated_at: "2026-07-17T23:45:00.000Z".to_owned(),
                    exited_at: Some("2026-07-17T23:45:00.000Z".to_owned()),
                    exit_code: Some(0),
                    lines: vec![
                        ProcessOutputLineDto {
                            sequence: 1,
                            kind: "system".to_owned(),
                            text: "Mock terminal session created; no host process was started."
                                .to_owned(),
                            timestamp: "2026-07-17T23:40:00.000Z".to_owned(),
                        },
                        ProcessOutputLineDto {
                            sequence: 2,
                            kind: "input".to_owned(),
                            text: "status".to_owned(),
                            timestamp: "2026-07-17T23:44:00.000Z".to_owned(),
                        },
                        ProcessOutputLineDto {
                            sequence: 3,
                            kind: "stdout".to_owned(),
                            text: "terminal=simulated".to_owned(),
                            timestamp: "2026-07-17T23:44:00.000Z".to_owned(),
                        },
                        ProcessOutputLineDto {
                            sequence: 4,
                            kind: "system".to_owned(),
                            text: "Mock terminal session exited normally.".to_owned(),
                            timestamp: "2026-07-17T23:45:00.000Z".to_owned(),
                        },
                    ],
                },
            ],
        },
        jobs: JobsSlice {
            revision: 1,
            jobs: vec![
                BackgroundJobDto {
                    id: "job-fixture-running".to_owned(),
                    command: "pnpm test --run".to_owned(),
                    status: "running".to_owned(),
                    created_at: "2026-07-17T23:50:00.000Z".to_owned(),
                    updated_at: "2026-07-17T23:50:00.000Z".to_owned(),
                    finished_at: None,
                    exit_code: None,
                    logs: vec![
                        ProcessOutputLineDto {
                            sequence: 1,
                            kind: "system".to_owned(),
                            text: "Simulated Background Job started in session memory.".to_owned(),
                            timestamp: "2026-07-17T23:50:00.000Z".to_owned(),
                        },
                        ProcessOutputLineDto {
                            sequence: 2,
                            kind: "stdout".to_owned(),
                            text: "Waiting in the deterministic running state.".to_owned(),
                            timestamp: "2026-07-17T23:50:00.000Z".to_owned(),
                        },
                    ],
                },
                BackgroundJobDto {
                    id: "job-fixture-success".to_owned(),
                    command: "pnpm check:hardcoding".to_owned(),
                    status: "succeeded".to_owned(),
                    created_at: "2026-07-17T23:30:00.000Z".to_owned(),
                    updated_at: "2026-07-17T23:31:00.000Z".to_owned(),
                    finished_at: Some("2026-07-17T23:31:00.000Z".to_owned()),
                    exit_code: Some(0),
                    logs: vec![ProcessOutputLineDto {
                        sequence: 1,
                        kind: "system".to_owned(),
                        text: "Simulated Background Job completed successfully.".to_owned(),
                        timestamp: "2026-07-17T23:31:00.000Z".to_owned(),
                    }],
                },
                BackgroundJobDto {
                    id: "job-fixture-failed".to_owned(),
                    command: "pnpm mock:failure".to_owned(),
                    status: "failed".to_owned(),
                    created_at: "2026-07-17T23:20:00.000Z".to_owned(),
                    updated_at: "2026-07-17T23:21:00.000Z".to_owned(),
                    finished_at: Some("2026-07-17T23:21:00.000Z".to_owned()),
                    exit_code: Some(1),
                    logs: vec![ProcessOutputLineDto {
                        sequence: 1,
                        kind: "stderr".to_owned(),
                        text: "The fixture-owned simulated job failed.".to_owned(),
                        timestamp: "2026-07-17T23:21:00.000Z".to_owned(),
                    }],
                },
            ],
        },
    }
}

// ===========================================================================
// Aggregate invariants (mirroring the domain snapshot/state validators)
// ===========================================================================

fn validate_state(state: &WorkspaceState) -> Result<()> {
    validate_terminal_slice(&state.terminal)?;
    validate_jobs_slice(&state.jobs)?;
    Ok(())
}

fn validate_terminal_slice(slice: &WorkspaceSlice) -> Result<()> {
    if slice.revision < 1 {
        return validation("snapshot", "Terminal revision must be positive");
    }
    if slice.sessions.len() > MAX_SESSIONS {
        return validation("snapshot", "Terminal session count is invalid");
    }
    let mut ids = std::collections::HashSet::new();
    for session in &slice.sessions {
        validate_session(session)?;
        if !ids.insert(session.id.clone()) {
            return validation("snapshot", "Terminal session IDs must be unique");
        }
    }
    Ok(())
}

fn validate_jobs_slice(slice: &JobsSlice) -> Result<()> {
    if slice.revision < 1 {
        return validation("snapshot", "Background Job revision must be positive");
    }
    if slice.jobs.len() > MAX_JOBS {
        return validation("snapshot", "Background Job count is invalid");
    }
    let mut ids = std::collections::HashSet::new();
    for job in &slice.jobs {
        validate_background_job(job)?;
        if !ids.insert(job.id.clone()) {
            return validation("snapshot", "Background Job IDs must be unique");
        }
    }
    Ok(())
}

fn validate_session(session: &TerminalSessionDto) -> Result<()> {
    if !valid_entity_id(&session.id, MAX_SESSION_ID_LENGTH) {
        return validation("snapshot", "Terminal session ID is invalid");
    }
    if session.label.is_empty()
        || session.label != session.label.trim()
        || utf16_len(&session.label) > MAX_SESSION_LABEL_LENGTH
    {
        return validation("snapshot", "Terminal session label is invalid");
    }
    if !SESSION_STATUSES.contains(&session.status.as_str()) {
        return validation("snapshot", "Terminal session status is invalid");
    }
    if !valid_dimensions(session.columns, session.rows) {
        return validation("snapshot", "Terminal session dimensions are invalid");
    }
    validate_lifetime(
        &session.created_at,
        &session.updated_at,
        session.exited_at.as_deref(),
        "Terminal session",
    )?;
    validate_exit_code(session.exit_code, "Terminal session exitCode")?;
    validate_output_lines(
        &session.lines,
        MAX_OUTPUT_LINES,
        MAX_OUTPUT_TEXT_LENGTH,
        "Terminal session output",
    )?;
    let running = session.status == "running";
    if running && (session.exited_at.is_some() || session.exit_code.is_some()) {
        return validation(
            "snapshot",
            "Running Terminal sessions cannot have exit metadata",
        );
    }
    if !running && (session.exited_at.is_none() || session.exit_code.is_none()) {
        return validation("snapshot", "Exited Terminal sessions require exit metadata");
    }
    if session.status == "failed" && session.exit_code == Some(0) {
        return validation(
            "snapshot",
            "Failed Terminal sessions require a non-zero exit code",
        );
    }
    Ok(())
}

fn validate_background_job(job: &BackgroundJobDto) -> Result<()> {
    if !valid_entity_id(&job.id, MAX_JOB_ID_LENGTH) {
        return validation("snapshot", "Background Job ID is invalid");
    }
    if !valid_command(&job.command) {
        return validation("snapshot", "Background Job command is invalid");
    }
    if !JOB_STATUSES.contains(&job.status.as_str()) {
        return validation("snapshot", "Background Job status is invalid");
    }
    validate_lifetime(
        &job.created_at,
        &job.updated_at,
        job.finished_at.as_deref(),
        "Background Job",
    )?;
    validate_exit_code(job.exit_code, "Background Job exitCode")?;
    validate_output_lines(
        &job.logs,
        MAX_JOB_LOG_LINES,
        MAX_JOB_LOG_TEXT_LENGTH,
        "Background Job logs",
    )?;
    let running = job.status == "running";
    if running && (job.finished_at.is_some() || job.exit_code.is_some()) {
        return validation(
            "snapshot",
            "Running Background Jobs cannot have exit metadata",
        );
    }
    if !running && (job.finished_at.is_none() || job.exit_code.is_none()) {
        return validation("snapshot", "Finished Background Jobs require exit metadata");
    }
    if job.status == "succeeded" && job.exit_code != Some(0) {
        return validation("snapshot", "Succeeded Background Jobs require exit code 0");
    }
    if job.status == "failed" && job.exit_code == Some(0) {
        return validation(
            "snapshot",
            "Failed Background Jobs require a non-zero exit code",
        );
    }
    if job.status == "stopped" && job.exit_code != Some(STOPPED_EXIT_CODE) {
        return validation("snapshot", "Stopped Background Jobs require exit code 130");
    }
    Ok(())
}

fn validate_lifetime(
    created_at: &str,
    updated_at: &str,
    finished_at: Option<&str>,
    label: &str,
) -> Result<()> {
    if !canonical_iso(created_at) || !canonical_iso(updated_at) {
        return validation(
            "snapshot",
            format!("{label} lifetime timestamps are invalid"),
        );
    }
    let created = parse_iso(created_at);
    let updated = parse_iso(updated_at);
    if updated < created {
        return validation(
            "snapshot",
            format!("{label} updatedAt cannot precede createdAt"),
        );
    }
    if let Some(finished_at) = finished_at {
        if !canonical_iso(finished_at) {
            return validation("snapshot", format!("{label} exit timestamp is invalid"));
        }
        let finished = parse_iso(finished_at);
        if finished < created || finished > updated {
            return validation(
                "snapshot",
                format!("{label} exit timestamp is inconsistent"),
            );
        }
    }
    Ok(())
}

fn validate_exit_code(exit_code: Option<i64>, label: &str) -> Result<()> {
    if let Some(code) = exit_code {
        if !(0..=255).contains(&code) {
            return validation("snapshot", format!("{label} is invalid"));
        }
    }
    Ok(())
}

fn validate_output_lines(
    lines: &[ProcessOutputLineDto],
    maximum_lines: usize,
    maximum_text_length: usize,
    label: &str,
) -> Result<()> {
    if lines.len() > maximum_lines {
        return validation("snapshot", format!("{label} line count is invalid"));
    }
    let mut previous_timestamp = DateTime::<Utc>::MIN_UTC;
    for (index, line) in lines.iter().enumerate() {
        let expected_sequence = index as i64 + 1;
        if line.sequence != expected_sequence || line.sequence <= 0 {
            return validation("snapshot", format!("{label} sequence must be contiguous"));
        }
        if !OUTPUT_KINDS.contains(&line.kind.as_str()) {
            return validation("snapshot", format!("{label} kind is invalid"));
        }
        if line.text.is_empty()
            || utf16_len(&line.text) > maximum_text_length
            || line.text.contains('\n')
            || line.text.contains('\r')
        {
            return validation("snapshot", format!("{label} text is invalid"));
        }
        if !canonical_iso(&line.timestamp) {
            return validation("snapshot", format!("{label} timestamp is invalid"));
        }
        let timestamp = parse_iso(&line.timestamp);
        if timestamp < previous_timestamp {
            return validation("snapshot", format!("{label} timestamps must be ordered"));
        }
        previous_timestamp = timestamp;
    }
    Ok(())
}

fn project_terminal_snapshot(
    workspace_path: &str,
    terminal: &WorkspaceSlice,
) -> Result<TerminalSnapshotDto> {
    let snapshot = TerminalSnapshotDto {
        workspace_path: workspace_path.to_owned(),
        revision: terminal.revision,
        capabilities: terminal_capabilities(),
        sessions: terminal.sessions.clone(),
    };
    validate_terminal_snapshot(&snapshot)?;
    Ok(snapshot)
}

fn project_jobs_snapshot(
    workspace_path: &str,
    jobs: &JobsSlice,
) -> Result<BackgroundJobSnapshotDto> {
    let snapshot = BackgroundJobSnapshotDto {
        workspace_path: workspace_path.to_owned(),
        revision: jobs.revision,
        capabilities: background_job_capabilities(),
        jobs: jobs.jobs.clone(),
    };
    validate_background_job_snapshot(&snapshot)?;
    Ok(snapshot)
}

fn validate_terminal_snapshot(snapshot: &TerminalSnapshotDto) -> Result<()> {
    if snapshot.workspace_path.is_empty()
        || snapshot.workspace_path != snapshot.workspace_path.trim()
        || utf16_len(&snapshot.workspace_path) > MAX_WORKSPACE_PATH_LENGTH
    {
        return validation("snapshot", "Terminal snapshot workspace path is invalid");
    }
    if snapshot.revision < 1 {
        return validation("snapshot", "Terminal snapshot revision is invalid");
    }
    let expected = terminal_capabilities();
    if snapshot.capabilities.adapter != expected.adapter
        || snapshot.capabilities.execution != expected.execution
        || snapshot.capabilities.persistence != expected.persistence
        || snapshot.capabilities.host_execution != expected.host_execution
        || snapshot.capabilities.scope != expected.scope
    {
        return validation("snapshot", "Terminal capabilities are invalid");
    }
    validate_terminal_slice(&WorkspaceSlice {
        revision: snapshot.revision,
        sessions: snapshot.sessions.clone(),
    })
}

fn validate_background_job_snapshot(snapshot: &BackgroundJobSnapshotDto) -> Result<()> {
    if snapshot.workspace_path.is_empty()
        || snapshot.workspace_path != snapshot.workspace_path.trim()
        || utf16_len(&snapshot.workspace_path) > MAX_WORKSPACE_PATH_LENGTH
    {
        return validation(
            "snapshot",
            "Background Job snapshot workspace path is invalid",
        );
    }
    if snapshot.revision < 1 {
        return validation("snapshot", "Background Job snapshot revision is invalid");
    }
    let expected = background_job_capabilities();
    if snapshot.capabilities.adapter != expected.adapter
        || snapshot.capabilities.execution != expected.execution
        || snapshot.capabilities.persistence != expected.persistence
        || snapshot.capabilities.host_execution != expected.host_execution
        || snapshot.capabilities.scope != expected.scope
    {
        return validation("snapshot", "Background Job capabilities are invalid");
    }
    validate_jobs_slice(&JobsSlice {
        revision: snapshot.revision,
        jobs: snapshot.jobs.clone(),
    })
}

fn terminal_capabilities() -> TerminalCapabilitiesDto {
    TerminalCapabilitiesDto {
        adapter: "tauri",
        execution: "simulated",
        persistence: "config",
        host_execution: "disabled",
        scope: "workspace",
    }
}

fn background_job_capabilities() -> BackgroundJobCapabilitiesDto {
    BackgroundJobCapabilitiesDto {
        adapter: "tauri",
        execution: "simulated",
        persistence: "config",
        host_execution: "disabled",
        scope: "workspace",
    }
}

fn canonical_iso(value: &str) -> bool {
    DateTime::parse_from_rfc3339(value)
        .map(|parsed| parsed.to_rfc3339_opts(SecondsFormat::Millis, true) == value)
        .unwrap_or(false)
}

fn parse_iso(value: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(value)
        .expect("canonical ISO timestamp")
        .with_timezone(&Utc)
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn iso_millis_z(value: &DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDateTime;
    use tempfile::TempDir;

    use super::*;
    use crate::db::AppDatabase;

    fn fixture_workspace() -> &'static str {
        FIXTURE_WORKSPACE_PATH
    }

    fn fixed_now(iso: &str) -> DateTime<Utc> {
        NaiveDateTime::parse_from_str(iso, "%Y-%m-%dT%H:%M:%S%.fZ")
            .expect("valid fixed now")
            .and_utc()
    }

    fn fixture() -> (TempDir, AppDatabase, TerminalJobsStore) {
        let temp_dir = TempDir::new().expect("create temp dir");
        let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
        let store = TerminalJobsStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
        (temp_dir, db, store)
    }

    fn load_input(workspace_path: &str) -> TerminalLoadInputDto {
        TerminalLoadInputDto {
            workspace_path: workspace_path.to_owned(),
        }
    }

    fn mutation(
        action: &str,
        workspace_path: &str,
        expected_revision: i64,
    ) -> TerminalMutationInputDto {
        TerminalMutationInputDto {
            action: action.to_owned(),
            workspace_path: workspace_path.to_owned(),
            expected_revision,
            session_id: None,
            input: None,
            columns: None,
            rows: None,
        }
    }

    fn job_mutation(
        action: &str,
        workspace_path: &str,
        expected_revision: i64,
    ) -> BackgroundJobMutationInputDto {
        BackgroundJobMutationInputDto {
            action: action.to_owned(),
            workspace_path: workspace_path.to_owned(),
            expected_revision,
            job_id: None,
            command: None,
        }
    }

    fn session<'a>(snapshot: &'a TerminalSnapshotDto, id: &str) -> &'a TerminalSessionDto {
        snapshot
            .sessions
            .iter()
            .find(|session| session.id == id)
            .expect("session exists in snapshot")
    }

    fn job<'a>(snapshot: &'a BackgroundJobSnapshotDto, id: &str) -> &'a BackgroundJobDto {
        snapshot
            .jobs
            .iter()
            .find(|job| job.id == id)
            .expect("job exists in snapshot")
    }

    fn service_error(error: &anyhow::Error) -> &ServiceError {
        error
            .downcast_ref::<ServiceError>()
            .expect("typed service error")
    }

    #[test]
    fn loads_the_seeded_fixture_with_persisted_capabilities() -> Result<()> {
        let (_dir, db, store) = fixture();
        let snapshot = store.load_sessions(&db, load_input(fixture_workspace()))?;
        assert_eq!(snapshot.workspace_path, fixture_workspace());
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.capabilities.adapter, "tauri");
        assert_eq!(snapshot.capabilities.execution, "simulated");
        assert_eq!(snapshot.capabilities.persistence, "config");
        assert_eq!(snapshot.capabilities.host_execution, "disabled");
        assert_eq!(snapshot.capabilities.scope, "workspace");
        assert_eq!(snapshot.sessions.len(), 2);
        let main = session(&snapshot, "terminal-fixture-main");
        assert_eq!(main.status, "running");
        assert_eq!(main.columns, 100);
        assert_eq!(main.rows, 28);
        assert_eq!(main.lines.len(), 2);
        assert_eq!(main.lines[0].sequence, 1);
        assert_eq!(main.lines[0].kind, "system");
        assert_eq!(
            main.lines[0].text,
            "Mock terminal session restored from session memory."
        );

        let jobs = store.load_jobs(
            &db,
            BackgroundJobLoadInputDto {
                workspace_path: fixture_workspace().to_owned(),
            },
        )?;
        assert_eq!(jobs.revision, 1);
        assert_eq!(jobs.jobs.len(), 3);
        assert_eq!(job(&jobs, "job-fixture-running").status, "running");
        assert_eq!(job(&jobs, "job-fixture-success").status, "succeeded");
        assert_eq!(job(&jobs, "job-fixture-failed").exit_code, Some(1));
        Ok(())
    }

    #[test]
    fn fresh_workspace_starts_empty_and_is_isolated() -> Result<()> {
        let (_dir, db, store) = fixture();
        let snapshot = store.load_sessions(&db, load_input("E:/other-workspace"))?;
        assert_eq!(snapshot.revision, 1);
        assert!(snapshot.sessions.is_empty());
        let jobs = store.load_jobs(
            &db,
            BackgroundJobLoadInputDto {
                workspace_path: "E:/other-workspace".to_owned(),
            },
        )?;
        assert!(jobs.jobs.is_empty());
        // The fixture workspace is untouched.
        let fixture_snapshot = store.load_sessions(&db, load_input(fixture_workspace()))?;
        assert_eq!(fixture_snapshot.sessions.len(), 2);
        Ok(())
    }

    #[test]
    fn create_session_advances_revision_and_labels_sequentially() -> Result<()> {
        let (_dir, db, store) = fixture();
        let first =
            store.create_session(&db, mutation("create-session", fixture_workspace(), 1))?;
        assert_eq!(first.revision, 2);
        let created = &first.sessions[2];
        assert_eq!(created.label, "Terminal 3");
        assert_eq!(created.status, "running");
        assert_eq!(created.columns, 100);
        assert_eq!(created.rows, 28);
        assert_eq!(created.created_at, "2026-08-16T09:30:00.000Z");
        assert_eq!(
            created.lines[0].text,
            "Terminal session created; no host process was started."
        );
        assert!(created.id.starts_with("terminal-session-"));

        let second =
            store.create_session(&db, mutation("create-session", fixture_workspace(), 2))?;
        assert_eq!(second.revision, 3);
        assert_eq!(second.sessions[3].label, "Terminal 4");
        Ok(())
    }

    #[test]
    fn submit_input_appends_recipe_output_and_transitions() -> Result<()> {
        let (_dir, db, store) = fixture();
        let mut input = mutation("submit-input", fixture_workspace(), 1);
        input.session_id = Some("terminal-fixture-main".to_owned());
        input.input = Some("status".to_owned());
        let snapshot = store.submit_input(&db, input)?;
        assert_eq!(snapshot.revision, 2);
        let main = session(&snapshot, "terminal-fixture-main");
        assert_eq!(main.status, "running");
        assert_eq!(main.lines.len(), 6);
        assert_eq!(main.lines[2].kind, "input");
        assert_eq!(main.lines[2].text, "status");
        assert_eq!(main.lines[3].text, "terminal=simulated");
        assert_eq!(main.lines[4].text, "persistence=session-only");
        assert_eq!(main.lines[5].text, "host-execution=disabled");

        let mut exit_input = mutation("submit-input", fixture_workspace(), 2);
        exit_input.session_id = Some("terminal-fixture-main".to_owned());
        exit_input.input = Some("exit".to_owned());
        let exited = store.submit_input(&db, exit_input)?;
        let main = session(&exited, "terminal-fixture-main");
        assert_eq!(main.status, "exited");
        assert_eq!(main.exit_code, Some(0));
        assert_eq!(main.exited_at.as_deref(), Some("2026-08-16T09:30:00.000Z"));
        Ok(())
    }

    #[test]
    fn unknown_recipe_emits_stderr_without_transition() -> Result<()> {
        let (_dir, db, store) = fixture();
        let mut input = mutation("submit-input", fixture_workspace(), 1);
        input.session_id = Some("terminal-fixture-main".to_owned());
        input.input = Some("unknown-command".to_owned());
        let snapshot = store.submit_input(&db, input)?;
        let main = session(&snapshot, "terminal-fixture-main");
        assert_eq!(main.status, "running");
        assert_eq!(main.lines[3].kind, "stderr");
        assert_eq!(
            main.lines[3].text,
            "No deterministic Mock recipe matched this input; no host command was executed."
        );
        Ok(())
    }

    #[test]
    fn resize_session_updates_dimensions_and_allows_noop() -> Result<()> {
        let (_dir, db, store) = fixture();
        let mut input = mutation("resize-session", fixture_workspace(), 1);
        input.session_id = Some("terminal-fixture-main".to_owned());
        input.columns = Some(120);
        input.rows = Some(40);
        let snapshot = store.resize_session(&db, input)?;
        assert_eq!(snapshot.revision, 2);
        let main = session(&snapshot, "terminal-fixture-main");
        assert_eq!(main.columns, 120);
        assert_eq!(main.rows, 40);

        // Same dimensions is a semantic no-op: revision stays.
        let mut noop = mutation("resize-session", fixture_workspace(), 2);
        noop.session_id = Some("terminal-fixture-main".to_owned());
        noop.columns = Some(120);
        noop.rows = Some(40);
        let snapshot = store.resize_session(&db, noop)?;
        assert_eq!(snapshot.revision, 2);
        Ok(())
    }

    #[test]
    fn stop_session_keeps_session_with_exit_code_130() -> Result<()> {
        let (_dir, db, store) = fixture();
        let mut input = mutation("stop-session", fixture_workspace(), 1);
        input.session_id = Some("terminal-fixture-main".to_owned());
        let snapshot = store.stop_session(&db, input)?;
        assert_eq!(snapshot.revision, 2);
        let main = session(&snapshot, "terminal-fixture-main");
        assert_eq!(main.status, "exited");
        assert_eq!(main.exit_code, Some(130));
        assert_eq!(
            main.lines[2].text,
            "Terminal session stopped with deterministic exit code 130."
        );
        Ok(())
    }

    #[test]
    fn close_session_removes_the_session() -> Result<()> {
        let (_dir, db, store) = fixture();
        let mut input = mutation("close-session", fixture_workspace(), 1);
        input.session_id = Some("terminal-fixture-build".to_owned());
        let snapshot = store.close_session(&db, input)?;
        assert_eq!(snapshot.revision, 2);
        assert_eq!(snapshot.sessions.len(), 1);
        assert!(snapshot
            .sessions
            .iter()
            .all(|s| s.id != "terminal-fixture-build"));
        Ok(())
    }

    #[test]
    fn terminal_operations_reject_stale_revision_and_missing_sessions() -> Result<()> {
        let (_dir, db, store) = fixture();
        let error = store
            .create_session(&db, mutation("create-session", fixture_workspace(), 7))
            .expect_err("stale revision must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "expectedRevision"
        ));

        let mut missing = mutation("submit-input", fixture_workspace(), 1);
        missing.session_id = Some("missing-session".to_owned());
        missing.input = Some("pwd".to_owned());
        let error = store
            .submit_input(&db, missing)
            .expect_err("missing session must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::NotFound { resource, .. } if *resource == "terminal_session"
        ));

        let mut not_running = mutation("stop-session", fixture_workspace(), 1);
        not_running.session_id = Some("terminal-fixture-build".to_owned());
        let error = store
            .stop_session(&db, not_running)
            .expect_err("stopping an exited session must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "sessionId"
        ));
        Ok(())
    }

    #[test]
    fn terminal_mutation_rejects_invalid_action_and_dimensions() -> Result<()> {
        let (_dir, db, store) = fixture();
        let error = store
            .create_session(&db, mutation("explode", fixture_workspace(), 1))
            .expect_err("invalid action must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "action"
        ));

        let mut dimensions = mutation("resize-session", fixture_workspace(), 1);
        dimensions.session_id = Some("terminal-fixture-main".to_owned());
        dimensions.columns = Some(20);
        dimensions.rows = Some(5);
        let error = store
            .resize_session(&db, dimensions)
            .expect_err("out-of-bounds dimensions must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "dimensions"
        ));
        Ok(())
    }

    #[test]
    fn start_job_unshifts_a_running_job_and_advances_revision() -> Result<()> {
        let (_dir, db, store) = fixture();
        let mut input = job_mutation("start-job", fixture_workspace(), 1);
        input.command = Some("pnpm check".to_owned());
        let snapshot = store.start_job(&db, input)?;
        assert_eq!(snapshot.revision, 2);
        assert_eq!(snapshot.jobs.len(), 4);
        assert_eq!(snapshot.jobs[0].command, "pnpm check");
        assert_eq!(snapshot.jobs[0].status, "running");
        assert_eq!(
            snapshot.jobs[0].logs[0].text,
            "Background Job started; no host process was started."
        );
        assert!(snapshot.jobs[0].id.starts_with("background-job-"));
        Ok(())
    }

    #[test]
    fn stop_job_marks_stopped_with_exit_code_130() -> Result<()> {
        let (_dir, db, store) = fixture();
        let mut input = job_mutation("stop-job", fixture_workspace(), 1);
        input.job_id = Some("job-fixture-running".to_owned());
        let snapshot = store.stop_job(&db, input)?;
        assert_eq!(snapshot.revision, 2);
        let stopped = job(&snapshot, "job-fixture-running");
        assert_eq!(stopped.status, "stopped");
        assert_eq!(stopped.exit_code, Some(130));
        assert_eq!(
            stopped.logs[2].text,
            "Background Job stopped with deterministic exit code 130."
        );
        Ok(())
    }

    #[test]
    fn job_operations_reject_stale_revision_missing_and_finished_jobs() -> Result<()> {
        let (_dir, db, store) = fixture();
        let mut stale = job_mutation("start-job", fixture_workspace(), 9);
        stale.command = Some("pnpm check".to_owned());
        let error = store
            .start_job(&db, stale)
            .expect_err("stale job revision must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "expectedRevision"
        ));

        let mut missing = job_mutation("stop-job", fixture_workspace(), 1);
        missing.job_id = Some("missing-job".to_owned());
        let error = store
            .stop_job(&db, missing)
            .expect_err("missing job must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::NotFound { resource, .. } if *resource == "background_job"
        ));

        let mut finished = job_mutation("stop-job", fixture_workspace(), 1);
        finished.job_id = Some("job-fixture-success".to_owned());
        let error = store
            .stop_job(&db, finished)
            .expect_err("stopping a finished job must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "jobId"
        ));
        Ok(())
    }

    #[test]
    fn job_mutation_rejects_invalid_action_and_command() -> Result<()> {
        let (_dir, db, store) = fixture();
        let error = store
            .start_job(&db, job_mutation("nope", fixture_workspace(), 1))
            .expect_err("invalid action must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "action"
        ));

        let mut bad_command = job_mutation("start-job", fixture_workspace(), 1);
        bad_command.command = Some("line one\nline two".to_owned());
        let error = store
            .start_job(&db, bad_command)
            .expect_err("multi-line command must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "command"
        ));
        Ok(())
    }

    #[test]
    fn workspace_path_policy_rejects_relative_paths() -> Result<()> {
        let (_dir, db, store) = fixture();
        let error = store
            .load_sessions(&db, load_input("relative/workspace"))
            .expect_err("relative workspace path must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "path"
        ));
        Ok(())
    }

    #[test]
    fn revisions_reopen_after_store_restart_and_reset_is_idempotent() -> Result<()> {
        let temp_dir = TempDir::new().expect("create temp dir");
        let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
        let store = TerminalJobsStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
        let mut stop_input = mutation("stop-session", fixture_workspace(), 1);
        stop_input.session_id = Some("terminal-fixture-main".to_owned());
        store.stop_session(&db, stop_input)?;
        let mut start_input = job_mutation("start-job", fixture_workspace(), 1);
        start_input.command = Some("pnpm check".to_owned());
        store.start_job(&db, start_input)?;

        // Reopen: persisted revisions and states restore deterministically and
        // remain usable (no lifecycle replay).
        let reopened = TerminalJobsStore::with_now(|| fixed_now("2026-08-16T10:00:00.000Z"));
        let terminal = reopened.load_sessions(&db, load_input(fixture_workspace()))?;
        assert_eq!(terminal.revision, 2);
        assert_eq!(terminal.sessions[0].status, "exited");
        assert_eq!(terminal.sessions[0].exit_code, Some(130));
        let jobs = reopened.load_jobs(
            &db,
            BackgroundJobLoadInputDto {
                workspace_path: fixture_workspace().to_owned(),
            },
        )?;
        assert_eq!(jobs.revision, 2);
        assert_eq!(jobs.jobs[0].command, "pnpm check");

        // The simulated supervisor never registers OS children: reopening or
        // dropping the store requires no process cleanup (shutdown safety).
        reopened.reset(&db)?;
        let reset_terminal = reopened.load_sessions(&db, load_input(fixture_workspace()))?;
        assert_eq!(reset_terminal.revision, 1);
        assert_eq!(reset_terminal.sessions.len(), 2);
        Ok(())
    }
}
