//! Unit tests for the store in this directory, split out of `store.rs` (#11).
//!
//! Declared from `store.rs` via `#[path]`, so `super` is still the store module and the
//! `use super::*` in here resolves exactly as it did inline.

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
    let other_workspace = if cfg!(windows) {
        "E:/other-workspace"
    } else {
        "/other-workspace"
    };
    let snapshot = store.load_sessions(&db, load_input(other_workspace))?;
    assert_eq!(snapshot.revision, 1);
    assert!(snapshot.sessions.is_empty());
    let jobs = store.load_jobs(
        &db,
        BackgroundJobLoadInputDto {
            workspace_path: other_workspace.to_owned(),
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
