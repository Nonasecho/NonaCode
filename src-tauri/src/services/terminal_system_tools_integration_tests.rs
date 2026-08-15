//! Terminal And System Tools integration gate (Task 9.4.1).
//!
//! Verifies the Phase 9 chain end to end on one migrated config database, in
//! the same test-only fashion as `mcp_hubs_integration_tests.rs` (8.4.1):
//! the Terminal/Background Job supervisor (9.1.1), the Tunnel (9.2.1) and the
//! System Tool Settings/Hooks (9.3.1) run under the same unified policy —
//! the shared workspace path policy (`workspace_path_key`, absolute path +
//! platform normalization) for every workspace-scoped aggregate, the 6.2.1
//! enforcement evaluators staying always-deny for process/network, and the
//! security gate keeping the `terminal`/`tunnel`/`hook` gates `enabled:
//! false`. The gate asserts the cross-aggregate spine (lazy seeds at revision
//! 1, independent optimistic-lock slices, one database), the permission
//! defaults (ask/allow-always/deny), dangerous command and workspace path
//! rejection, tunnel port bounds plus the same-workspace active conflict,
//! deterministic app-exit cleanup (a reopen restores every aggregate with no
//! transient rows and no OS child/listener handles to clean up), the resource
//! caps (sessions ≤12, jobs ≤50, output lines ≤500), and platform
//! normalization of `workspace_path_key` (one row shared across path
//! spellings and across the Terminal and Tunnel stores). No production
//! behavior is modified by this gate (tests only).

use anyhow::{Context, Result};
use chrono::{DateTime, NaiveDateTime, Utc};
use rusqlite::params;

use crate::db::AppDatabase;
use crate::services::error::ServiceError;
use crate::services::execution_policy::enforcement::{
    evaluate_network, evaluate_process, PolicyDecision,
};
use crate::services::execution_policy::{
    ExecutionApplyPolicyDto, ExecutionIsolationModeDto, StageExecutionPolicyPreferenceDto,
};
use crate::services::system_tools::store::{
    HookSettingsMutationInputDto, SystemToolSettingsMutationInputDto, SystemToolsStore,
};
use crate::services::terminal_jobs::store::{
    BackgroundJobDto, BackgroundJobLoadInputDto, BackgroundJobMutationInputDto,
    BackgroundJobSnapshotDto, ProcessOutputLineDto, TerminalJobsStore, TerminalLoadInputDto,
    TerminalMutationInputDto, TerminalSessionDto, TerminalSnapshotDto,
};
use crate::services::tunnel::store::{TunnelLoadInputDto, TunnelMutationInputDto, TunnelStore};
use crate::services::workspace::path::workspace_path_key;

/// Deterministic gate workspace. Must be an absolute path on the host
/// platform because the workspace path policy rejects non-absolute paths; the
/// directory never needs to exist (best-effort normalization in
/// `workspace::path::workspace_path_key`).
#[cfg(windows)]
const WORKSPACE: &str = r"E:\gate\workspace";
#[cfg(not(windows))]
const WORKSPACE: &str = "/gate/workspace";

/// Second workspace used to prove per-workspace isolation.
#[cfg(windows)]
const OTHER_WORKSPACE: &str = r"E:\gate\other";
#[cfg(not(windows))]
const OTHER_WORKSPACE: &str = "/gate/other";

/// The shared fixture workspace both the Terminal and the Tunnel store lazy
/// seed the rich fixture into (mirrors `FIXTURE_WORKSPACE_PATH` in each
/// store; must be the same normalized path on this platform).
#[cfg(windows)]
const FIXTURE_WORKSPACE: &str = r"E:\mock\workspace";
#[cfg(not(windows))]
const FIXTURE_WORKSPACE: &str = "/mock/workspace";

/// Resource bounds mirroring `src/domain/terminalJobs.ts` and the store
/// (sessions ≤ 12, jobs ≤ 50, output lines ≤ 500). The store unit tests pin
/// the constants; this gate asserts the observable caps.
const MAX_SESSIONS: usize = 12;
const MAX_JOBS: usize = 50;
const MAX_OUTPUT_LINES: usize = 500;

/// Fixed clock injected into all three Phase 9 stores so every timestamp is
/// deterministic across the whole gate.
fn fixed_now() -> DateTime<Utc> {
    NaiveDateTime::parse_from_str("2026-08-18T09:30:00.000Z", "%Y-%m-%dT%H:%M:%S%.fZ")
        .expect("valid fixed now")
        .and_utc()
}

/// Shared fixture: one temp data dir + one migrated AppDatabase + the Phase 9
/// stores (Terminal Jobs, Tunnel, System Tools/Hooks).
struct Fixture {
    _root: tempfile::TempDir,
    db: AppDatabase,
    terminal: TerminalJobsStore,
    tunnel: TunnelStore,
    system_tools: SystemToolsStore,
}

impl Fixture {
    fn new() -> Result<Self> {
        let root = tempfile::tempdir()?;
        let db = AppDatabase::open_at(root.path().join("data"))?;
        Ok(Self {
            _root: root,
            db,
            terminal: TerminalJobsStore::with_now(fixed_now),
            tunnel: TunnelStore::with_now(fixed_now),
            system_tools: SystemToolsStore::with_now(fixed_now),
        })
    }
}

fn load_sessions(workspace: &str) -> TerminalLoadInputDto {
    TerminalLoadInputDto {
        workspace_path: workspace.to_owned(),
    }
}

fn load_jobs(workspace: &str) -> BackgroundJobLoadInputDto {
    BackgroundJobLoadInputDto {
        workspace_path: workspace.to_owned(),
    }
}

fn load_tunnel(workspace: &str) -> TunnelLoadInputDto {
    TunnelLoadInputDto {
        workspace_path: workspace.to_owned(),
    }
}

fn terminal_mutation(
    action: &str,
    workspace: &str,
    expected_revision: i64,
) -> TerminalMutationInputDto {
    TerminalMutationInputDto {
        action: action.to_owned(),
        workspace_path: workspace.to_owned(),
        expected_revision,
        session_id: None,
        input: None,
        columns: None,
        rows: None,
    }
}

fn submit_input(
    workspace: &str,
    expected_revision: i64,
    session_id: &str,
    command: &str,
) -> TerminalMutationInputDto {
    TerminalMutationInputDto {
        action: "submit-input".to_owned(),
        workspace_path: workspace.to_owned(),
        expected_revision,
        session_id: Some(session_id.to_owned()),
        input: Some(command.to_owned()),
        columns: None,
        rows: None,
    }
}

fn job_mutation(
    action: &str,
    workspace: &str,
    expected_revision: i64,
) -> BackgroundJobMutationInputDto {
    BackgroundJobMutationInputDto {
        action: action.to_owned(),
        workspace_path: workspace.to_owned(),
        expected_revision,
        job_id: None,
        command: None,
    }
}

fn tunnel_create(
    workspace: &str,
    expected_revision: i64,
    local_port: i64,
) -> TunnelMutationInputDto {
    TunnelMutationInputDto {
        action: "create-tunnel".to_owned(),
        workspace_path: workspace.to_owned(),
        expected_revision,
        local_port: Some(local_port),
        tunnel_id: None,
    }
}

fn tunnel_stop(workspace: &str, expected_revision: i64, tunnel_id: &str) -> TunnelMutationInputDto {
    TunnelMutationInputDto {
        action: "stop-tunnel".to_owned(),
        workspace_path: workspace.to_owned(),
        expected_revision,
        local_port: None,
        tunnel_id: Some(tunnel_id.to_owned()),
    }
}

fn tools_mutation(
    action: &str,
    expected_revision: i64,
    tool_id: Option<&str>,
    permission: Option<&str>,
) -> SystemToolSettingsMutationInputDto {
    SystemToolSettingsMutationInputDto {
        action: action.to_owned(),
        expected_revision,
        tool_id: tool_id.map(str::to_owned),
        permission: permission.map(str::to_owned),
    }
}

fn hooks_mutation(
    action: &str,
    expected_revision: i64,
    hook_id: Option<&str>,
    enabled: Option<bool>,
) -> HookSettingsMutationInputDto {
    HookSettingsMutationInputDto {
        action: action.to_owned(),
        expected_revision,
        hook_id: hook_id.map(str::to_owned),
        enabled,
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

fn assert_validation(error: &anyhow::Error, expected_field: &str) {
    assert!(
        matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == expected_field
        ),
        "expected validation error on {expected_field}, got {error:?}"
    );
}

/// R1 spine: Terminal/Background Jobs, Tunnel and System Tool Settings/Hooks
/// cooperate on one migrated config database. Every aggregate lazily seeds at
/// revision 1, each mutation bumps only its own optimistic-lock slice, a
/// stale mutation fails without touching the sibling slices, and the loaded
/// state stays coherent across all four aggregates.
#[test]
fn terminal_tunnel_and_system_tools_cooperate_on_one_database() -> Result<()> {
    let fixture = Fixture::new()?;

    // Lazy seeds: every aggregate starts at revision 1 on the same workspace.
    let sessions = fixture
        .terminal
        .load_sessions(&fixture.db, load_sessions(WORKSPACE))?;
    assert_eq!(sessions.revision, 1);
    assert!(sessions.sessions.is_empty());
    let jobs = fixture
        .terminal
        .load_jobs(&fixture.db, load_jobs(WORKSPACE))?;
    assert_eq!(jobs.revision, 1);
    assert!(jobs.jobs.is_empty());
    let tunnel = fixture.tunnel.load(&fixture.db, load_tunnel(WORKSPACE))?;
    assert_eq!(tunnel.revision, 1);
    assert!(tunnel.tunnel.is_none());
    let tools = fixture.system_tools.load_system_tools(&fixture.db)?;
    assert_eq!(tools.revision, 1);
    let hooks = fixture.system_tools.load_hooks(&fixture.db)?;
    assert_eq!(hooks.revision, 1);

    // Independent optimistic-lock slices: each mutation bumps only its own
    // aggregate to revision 2 while every other aggregate stays at 1.
    let created = fixture.terminal.create_session(
        &fixture.db,
        terminal_mutation("create-session", WORKSPACE, 1),
    )?;
    assert_eq!(created.revision, 2);
    assert_eq!(created.sessions.len(), 1);
    assert_eq!(
        created.sessions[0].lines[0].text,
        "Terminal session created; no host process was started."
    );

    let mut start = job_mutation("start-job", WORKSPACE, 1);
    start.command = Some("pnpm check".to_owned());
    let started = fixture.terminal.start_job(&fixture.db, start)?;
    assert_eq!(started.revision, 2);
    assert_eq!(started.jobs.len(), 1);

    let tunneled = fixture
        .tunnel
        .create(&fixture.db, tunnel_create(WORKSPACE, 1, 8_080))?;
    assert_eq!(tunneled.revision, 2);
    assert_eq!(
        tunneled
            .tunnel
            .as_ref()
            .map(|tunnel| tunnel.status.as_str()),
        Some("active")
    );

    let changed_tools = fixture.system_tools.set_permission(
        &fixture.db,
        tools_mutation("set-permission", 1, Some("filesystem.read"), Some("deny")),
    )?;
    assert_eq!(changed_tools.revision, 2);
    assert_eq!(changed_tools.tools[1].permission, "deny");

    let changed_hooks = fixture.system_tools.set_hook_enabled(
        &fixture.db,
        hooks_mutation(
            "set-enabled",
            1,
            Some("after-assistant-response"),
            Some(true),
        ),
    )?;
    assert_eq!(changed_hooks.revision, 2);
    assert!(changed_hooks.hooks[3].enabled);

    // The Terminal and Background Job slices stay independent inside the same
    // shared store aggregate: a stale Terminal mutation fails and does not
    // bump the Jobs slice.
    let stale = fixture
        .terminal
        .create_session(
            &fixture.db,
            terminal_mutation("create-session", WORKSPACE, 7),
        )
        .expect_err("stale Terminal revision must fail");
    assert_validation(&stale, "expectedRevision");
    let jobs_after_stale = fixture
        .terminal
        .load_jobs(&fixture.db, load_jobs(WORKSPACE))?;
    assert_eq!(
        jobs_after_stale.revision, 2,
        "a failed Terminal mutation must not touch the Jobs slice"
    );
    assert_eq!(jobs_after_stale.jobs.len(), 1);
    assert_eq!(
        jobs_after_stale.jobs[0].command, "pnpm check",
        "the Background Job is the one started above"
    );

    // Everything stays coherent in one final load across all aggregates.
    let final_sessions = fixture
        .terminal
        .load_sessions(&fixture.db, load_sessions(WORKSPACE))?;
    assert_eq!(final_sessions.revision, 2);
    assert_eq!(final_sessions.sessions.len(), 1);
    let final_tunnel = fixture.tunnel.load(&fixture.db, load_tunnel(WORKSPACE))?;
    assert_eq!(final_tunnel.revision, 2);
    assert!(final_tunnel.tunnel.is_some());
    let final_tools = fixture.system_tools.load_system_tools(&fixture.db)?;
    assert_eq!(final_tools.revision, 2);
    let final_hooks = fixture.system_tools.load_hooks(&fixture.db)?;
    assert_eq!(final_hooks.revision, 2);

    Ok(())
}

/// R1: the shared permission defaults cover all three enum variants
/// (ask / allow-always / deny) and the Hook enablement defaults are exact.
#[test]
fn permission_defaults_cover_ask_allow_always_and_deny() -> Result<()> {
    let fixture = Fixture::new()?;

    let tools = fixture.system_tools.load_system_tools(&fixture.db)?;
    let permissions: Vec<(&str, &str)> = tools
        .tools
        .iter()
        .map(|entry| (entry.id.as_str(), entry.permission.as_str()))
        .collect();
    assert_eq!(
        permissions,
        vec![
            ("workspace.inspect", "allow-always"),
            ("filesystem.read", "ask"),
            ("filesystem.write", "deny"),
            ("terminal.exec", "ask"),
            ("network.request", "deny"),
            ("mcp.call", "ask"),
        ]
    );

    let hooks = fixture.system_tools.load_hooks(&fixture.db)?;
    let enablement: Vec<(&str, bool)> = hooks
        .hooks
        .iter()
        .map(|entry| (entry.id.as_str(), entry.enabled))
        .collect();
    assert_eq!(
        enablement,
        vec![
            ("before-user-message", true),
            ("before-tool-call", true),
            ("after-tool-call", true),
            ("after-assistant-response", false),
        ]
    );

    Ok(())
}

/// R1: dangerous commands (multi-line, untrimmed, empty) are rejected by both
/// the Terminal and Background Job contracts, and invalid workspace paths
/// (relative, empty) are rejected by every workspace-scoped aggregate under
/// the shared workspace path policy.
#[test]
fn dangerous_commands_and_invalid_workspace_paths_are_rejected() -> Result<()> {
    let fixture = Fixture::new()?;

    // Multi-line input is rejected as a dangerous command shape for Terminal
    // submit-input.
    let multi_line = submit_input(WORKSPACE, 1, "terminal-fixture-main", "echo one\necho two");
    let error = fixture
        .terminal
        .submit_input(&fixture.db, multi_line)
        .expect_err("multi-line Terminal input must fail");
    assert_validation(&error, "input");

    // Untrimmed command is rejected by the same validator.
    let mut untrimmed = terminal_mutation("submit-input", WORKSPACE, 1);
    untrimmed.session_id = Some("terminal-fixture-main".to_owned());
    untrimmed.input = Some("  pwd  ".to_owned());
    let error = fixture
        .terminal
        .submit_input(&fixture.db, untrimmed)
        .expect_err("untrimmed Terminal input must fail");
    assert_validation(&error, "input");

    // Multi-line and empty Background Job commands are rejected.
    let mut job_command = job_mutation("start-job", WORKSPACE, 1);
    job_command.command = Some("pnpm check\n&& pnpm build".to_owned());
    let error = fixture
        .terminal
        .start_job(&fixture.db, job_command)
        .expect_err("multi-line Background Job command must fail");
    assert_validation(&error, "command");

    let mut empty_command = job_mutation("start-job", WORKSPACE, 1);
    empty_command.command = Some("   ".to_owned());
    let error = fixture
        .terminal
        .start_job(&fixture.db, empty_command)
        .expect_err("blank Background Job command must fail");
    assert_validation(&error, "command");

    // Relative workspace paths are rejected by the shared path policy for
    // Terminal, Background Jobs and Tunnel alike.
    let error = fixture
        .terminal
        .load_sessions(&fixture.db, load_sessions("relative/workspace"))
        .expect_err("relative Terminal workspace path must fail");
    assert_validation(&error, "path");

    let error = fixture
        .terminal
        .load_jobs(&fixture.db, load_jobs("relative/workspace"))
        .expect_err("relative Background Job workspace path must fail");
    assert_validation(&error, "path");

    let error = fixture
        .tunnel
        .load(&fixture.db, load_tunnel("relative/workspace"))
        .expect_err("relative Tunnel workspace path must fail");
    assert_validation(&error, "path");

    // Empty workspace paths are rejected by the store-level validator before
    // the path policy runs.
    let error = fixture
        .terminal
        .load_jobs(&fixture.db, load_jobs(""))
        .expect_err("empty Background Job workspace path must fail");
    assert_validation(&error, "workspacePath");

    Ok(())
}

/// R1: tunnel local ports outside 1-65535 are rejected, the boundary ports
/// are accepted, and the same-workspace active conflict is scoped per
/// workspace (a different workspace can create its own tunnel independently).
#[test]
fn tunnel_ports_are_bounded_and_active_conflicts_are_workspace_scoped() -> Result<()> {
    let fixture = Fixture::new()?;

    // Out-of-bounds ports are rejected without bumping the revision.
    let error = fixture
        .tunnel
        .create(&fixture.db, tunnel_create(WORKSPACE, 1, 0))
        .expect_err("port 0 must fail");
    assert_validation(&error, "localPort");
    let error = fixture
        .tunnel
        .create(&fixture.db, tunnel_create(WORKSPACE, 1, 65_536))
        .expect_err("port 65536 must fail");
    assert_validation(&error, "localPort");

    // Boundary ports are accepted on independent workspaces.
    let low = fixture
        .tunnel
        .create(&fixture.db, tunnel_create(WORKSPACE, 1, 1))?;
    assert_eq!(low.revision, 2);
    assert_eq!(low.tunnel.as_ref().map(|tunnel| tunnel.local_port), Some(1));
    let high = fixture
        .tunnel
        .create(&fixture.db, tunnel_create(OTHER_WORKSPACE, 1, 65_535))?;
    assert_eq!(high.revision, 2);
    assert_eq!(
        high.tunnel.as_ref().map(|tunnel| tunnel.local_port),
        Some(65_535)
    );

    // The same workspace rejects a second active tunnel; the other workspace
    // is untouched and stays active.
    let error = fixture
        .tunnel
        .create(&fixture.db, tunnel_create(WORKSPACE, 2, 8_080))
        .expect_err("an active Tunnel must block a second create");
    assert_validation(&error, "workspacePath");
    assert!(error
        .to_string()
        .contains("An active Tunnel already exists"));
    let other = fixture
        .tunnel
        .load(&fixture.db, load_tunnel(OTHER_WORKSPACE))?;
    assert_eq!(other.revision, 2);
    assert_eq!(
        other.tunnel.as_ref().map(|tunnel| tunnel.local_port),
        Some(65_535),
        "the other workspace's Tunnel is untouched"
    );

    // After stopping, the same workspace can create a replacement tunnel.
    let low_tunnel_id = low
        .tunnel
        .as_ref()
        .expect("created low-port tunnel exists")
        .id
        .clone();
    let stopped = fixture
        .tunnel
        .stop(&fixture.db, tunnel_stop(WORKSPACE, 2, &low_tunnel_id))?;
    assert_eq!(stopped.revision, 3);
    let replacement = fixture
        .tunnel
        .create(&fixture.db, tunnel_create(WORKSPACE, 3, 9_000))?;
    assert_eq!(replacement.revision, 4);
    assert_eq!(
        replacement.tunnel.as_ref().map(|tunnel| tunnel.local_port),
        Some(9_000)
    );

    Ok(())
}

/// R1: application-exit cleanup is deterministic — after the stores are
/// dropped without any cleanup call, a fresh set of stores reopens every
/// aggregate to the exact persisted revision and state, no transient status
/// row exists, and `reset` is idempotent (the simulated supervisor never
/// registers OS child/listener handles, so there is nothing to kill at exit).
#[test]
fn app_exit_cleanup_reopens_deterministically_without_transient_state() -> Result<()> {
    let root = tempfile::tempdir()?;
    let data_dir = root.path().join("data");
    let session_id;
    let job_id;
    let tunnel_id;

    {
        let db = AppDatabase::open_at(data_dir.clone())?;
        let terminal = TerminalJobsStore::with_now(fixed_now);
        let tunnel = TunnelStore::with_now(fixed_now);
        let system_tools = SystemToolsStore::with_now(fixed_now);

        let created =
            terminal.create_session(&db, terminal_mutation("create-session", WORKSPACE, 1))?;
        session_id = created.sessions[0].id.clone();
        let mut start = job_mutation("start-job", WORKSPACE, 1);
        start.command = Some("pnpm check".to_owned());
        let started = terminal.start_job(&db, start)?;
        job_id = started.jobs[0].id.clone();
        let tunneled = tunnel.create(&db, tunnel_create(WORKSPACE, 1, 8_080))?;
        tunnel_id = tunneled.tunnel.as_ref().expect("tunnel exists").id.clone();
        system_tools.set_permission(
            &db,
            tools_mutation("set-permission", 1, Some("mcp.call"), Some("deny")),
        )?;
        system_tools.set_hook_enabled(
            &db,
            hooks_mutation("set-enabled", 1, Some("before-user-message"), Some(false)),
        )?;
    } // stores dropped: no child processes or listeners to clean up

    // Reopen with fresh stores on the same data dir: every aggregate restores
    // its revision and state deterministically.
    let reopened = AppDatabase::open_at(data_dir)?;
    let terminal = TerminalJobsStore::with_now(fixed_now);
    let tunnel = TunnelStore::with_now(fixed_now);
    let system_tools = SystemToolsStore::with_now(fixed_now);

    let sessions = terminal.load_sessions(&reopened, load_sessions(WORKSPACE))?;
    assert_eq!(sessions.revision, 2, "Terminal slice survives the reopen");
    let session = session(&sessions, &session_id);
    assert_eq!(session.status, "running");
    assert_eq!(session.lines.len(), 1);

    let jobs = terminal.load_jobs(&reopened, load_jobs(WORKSPACE))?;
    assert_eq!(jobs.revision, 2, "Jobs slice survives the reopen");
    let job = job(&jobs, &job_id);
    assert_eq!(job.status, "running");
    assert_eq!(job.command, "pnpm check");

    let tunneled = tunnel.load(&reopened, load_tunnel(WORKSPACE))?;
    assert_eq!(tunneled.revision, 2, "Tunnel survives the reopen");
    assert_eq!(
        tunneled.tunnel.as_ref().map(|tunnel| tunnel.id.as_str()),
        Some(tunnel_id.as_str())
    );
    assert_eq!(
        tunneled
            .tunnel
            .as_ref()
            .map(|tunnel| tunnel.status.as_str()),
        Some("active")
    );

    let tools = system_tools.load_system_tools(&reopened)?;
    assert_eq!(tools.revision, 2, "System tool settings survive the reopen");
    assert_eq!(tools.tools[5].permission, "deny");
    let hooks = system_tools.load_hooks(&reopened)?;
    assert_eq!(hooks.revision, 2, "Hook settings survive the reopen");
    assert!(!hooks.hooks[0].enabled);

    // No transient rows: exactly one workspace row per touched aggregate and
    // one application-scoped singleton row, all at a positive revision.
    let terminal_rows: i64 = reopened.with_config(|connection| {
        connection
            .query_row(
                "SELECT COUNT(*) FROM terminal_jobs_workspace_state",
                [],
                |row| row.get(0),
            )
            .map_err(anyhow::Error::from)
    })?;
    assert_eq!(terminal_rows, 1, "one Terminal/Jobs workspace row");
    let tunnel_rows: i64 = reopened.with_config(|connection| {
        connection
            .query_row("SELECT COUNT(*) FROM tunnel_workspace_state", [], |row| {
                row.get(0)
            })
            .map_err(anyhow::Error::from)
    })?;
    assert_eq!(tunnel_rows, 1, "one Tunnel workspace row");
    let singleton_rows: i64 = reopened.with_config(|connection| {
        connection
            .query_row("SELECT COUNT(*) FROM system_tool_hooks_state", [], |row| {
                row.get(0)
            })
            .map_err(anyhow::Error::from)
    })?;
    assert_eq!(singleton_rows, 1, "one System Tools/Hooks singleton row");

    // `reset` is idempotent on the reopened stores: the deterministic seed is
    // restored and every aggregate remains fully operable.
    terminal.reset(&reopened)?;
    tunnel.reset(&reopened)?;
    system_tools.reset(&reopened)?;
    let reset_sessions = terminal.load_sessions(&reopened, load_sessions(WORKSPACE))?;
    assert_eq!(reset_sessions.revision, 1);
    assert!(reset_sessions.sessions.is_empty());
    let reset_tunnel = tunnel.load(&reopened, load_tunnel(WORKSPACE))?;
    assert_eq!(reset_tunnel.revision, 1);
    assert!(reset_tunnel.tunnel.is_none());
    let reset_tools = system_tools.load_system_tools(&reopened)?;
    assert_eq!(reset_tools.revision, 1);
    assert_eq!(reset_tools.tools[5].permission, "ask");

    Ok(())
}

/// R1: the resource caps are enforced — sessions ≤ 12, jobs ≤ 50, and the
/// output line cap rejects further appends without advancing the revision;
/// an over-cap persisted Background Job log fails closed on load.
#[test]
fn resource_caps_bound_sessions_jobs_and_output_lines() -> Result<()> {
    let fixture = Fixture::new()?;

    // Sessions ≤ 12 per workspace.
    let mut session_revision = 1;
    for _ in 0..MAX_SESSIONS {
        let snapshot = fixture.terminal.create_session(
            &fixture.db,
            terminal_mutation("create-session", OTHER_WORKSPACE, session_revision),
        )?;
        session_revision = snapshot.revision;
    }
    assert_eq!(session_revision, MAX_SESSIONS as i64 + 1);
    let error = fixture
        .terminal
        .create_session(
            &fixture.db,
            terminal_mutation("create-session", OTHER_WORKSPACE, session_revision),
        )
        .expect_err("a 13th session must fail");
    assert_validation(&error, "workspacePath");
    assert!(error.to_string().contains("Terminal session capacity"));
    // Closing one session frees the slot.
    let sessions = fixture
        .terminal
        .load_sessions(&fixture.db, load_sessions(OTHER_WORKSPACE))?;
    let close_id = sessions.sessions[0].id.clone();
    let mut close = terminal_mutation("close-session", OTHER_WORKSPACE, session_revision);
    close.session_id = Some(close_id);
    let closed = fixture.terminal.close_session(&fixture.db, close)?;
    assert_eq!(closed.revision, session_revision + 1);
    let refilled = fixture.terminal.create_session(
        &fixture.db,
        terminal_mutation("create-session", OTHER_WORKSPACE, closed.revision),
    )?;
    assert_eq!(refilled.revision, closed.revision + 1);
    assert_eq!(refilled.sessions.len(), MAX_SESSIONS);

    // Jobs ≤ 50 per workspace.
    let mut job_revision = 1;
    for _ in 0..MAX_JOBS {
        let mut start = job_mutation("start-job", WORKSPACE, job_revision);
        start.command = Some("pnpm check".to_owned());
        let snapshot = fixture.terminal.start_job(&fixture.db, start)?;
        job_revision = snapshot.revision;
    }
    assert_eq!(job_revision, MAX_JOBS as i64 + 1);
    let mut overflow = job_mutation("start-job", WORKSPACE, job_revision);
    overflow.command = Some("pnpm check".to_owned());
    let error = fixture
        .terminal
        .start_job(&fixture.db, overflow)
        .expect_err("a 51st job must fail");
    assert_validation(&error, "workspacePath");
    assert!(error.to_string().contains("Background Job capacity"));
    let jobs = fixture
        .terminal
        .load_jobs(&fixture.db, load_jobs(WORKSPACE))?;
    assert_eq!(
        jobs.revision, job_revision,
        "the rejected start must not bump the revision"
    );
    assert_eq!(jobs.jobs.len(), MAX_JOBS);

    // Session output line cap (500): fill with the `help` recipe (1 input + 3
    // output lines per submit) until the next append is rejected without
    // advancing the revision. WORKSPACE has 50 jobs but an untouched Terminal
    // slice, so its session revision starts at 1.
    let created = fixture.terminal.create_session(
        &fixture.db,
        terminal_mutation("create-session", WORKSPACE, 1),
    )?;
    let capped_session_id = created.sessions[0].id.clone();
    let mut revision = created.revision;
    let mut capped = false;
    for _ in 0..200 {
        match fixture.terminal.submit_input(
            &fixture.db,
            submit_input(WORKSPACE, revision, &capped_session_id, "help"),
        ) {
            Ok(snapshot) => revision = snapshot.revision,
            Err(error) => {
                assert_validation(&error, "workspacePath");
                assert!(error.to_string().contains("Terminal output capacity"));
                capped = true;
                break;
            }
        }
    }
    assert!(capped, "the output cap must reject the overflow append");
    let after = fixture
        .terminal
        .load_sessions(&fixture.db, load_sessions(WORKSPACE))?;
    assert_eq!(
        after.revision, revision,
        "the rejected submit must not advance the revision"
    );
    assert!(
        session(&after, &capped_session_id).lines.len() <= MAX_OUTPUT_LINES,
        "accepted output stays within the 500-line cap"
    );

    // A persisted Background Job whose logs exceed the cap fails closed on
    // load (no path in the store API can produce it, so this proves the
    // snapshot validator rejects over-cap state). The WORKSPACE row already
    // exists from the 50-job loop, so the overflow block is written in place.
    let key = workspace_path_key(WORKSPACE)?;
    let overflow_logs: Vec<ProcessOutputLineDto> = (1..=MAX_OUTPUT_LINES as i64 + 1)
        .map(|sequence| ProcessOutputLineDto {
            sequence,
            kind: "stdout".to_owned(),
            text: format!("line {sequence}"),
            timestamp: "2026-08-18T09:30:00.000Z".to_owned(),
        })
        .collect();
    let overflow_job = BackgroundJobDto {
        id: "background-job-log-overflow".to_owned(),
        command: "pnpm check".to_owned(),
        status: "succeeded".to_owned(),
        created_at: "2026-08-18T09:30:00.000Z".to_owned(),
        updated_at: "2026-08-18T09:31:00.000Z".to_owned(),
        finished_at: Some("2026-08-18T09:31:00.000Z".to_owned()),
        exit_code: Some(0),
        logs: overflow_logs,
    };
    let jobs_json =
        serde_json::to_string(&vec![overflow_job]).context("serialize overflow job state")?;
    fixture.db.with_config_mut(|connection| {
        connection
            .execute(
                "UPDATE terminal_jobs_workspace_state
                 SET jobs_json = ?1, jobs_revision = 1 WHERE workspace_path_key = ?2",
                params![jobs_json, key],
            )
            .context("inject over-cap job log state")?;
        Ok(())
    })?;
    let error = fixture
        .terminal
        .load_jobs(&fixture.db, load_jobs(WORKSPACE))
        .expect_err("over-cap job logs must fail closed");
    assert_validation(&error, "snapshot");

    Ok(())
}

/// R4: the shared `workspace_path_key` normalizes path spellings (case,
/// separator style, trailing separator, `\\?\` prefix on Windows) to one key,
/// so the Terminal, Background Job and Tunnel aggregates share one persisted
/// row across spellings, and the Terminal and Tunnel stores lazy-seed the
/// same rich fixture workspace. Command validation is platform-independent.
#[test]
fn workspace_path_spellings_share_one_row_across_aggregates() -> Result<()> {
    let fixture = Fixture::new()?;

    #[cfg(windows)]
    let spellings = [
        r"E:\gate\workspace",
        r"e:/gate/workspace/",
        r"\\?\E:\gate\workspace",
    ];
    #[cfg(not(windows))]
    let spellings = ["/gate/workspace", "/gate/workspace/"];

    // Every spelling normalizes to the same workspace_path_key.
    let keys: Vec<String> = spellings
        .iter()
        .map(|spelling| workspace_path_key(spelling))
        .collect::<Result<Vec<_>>>()?;
    for key in &keys[1..] {
        assert_eq!(
            *key, keys[0],
            "platform normalization must share one workspace_path_key"
        );
    }

    // A session created through the first spelling is visible through every
    // other spelling: they hit the same persisted Terminal row.
    let created = fixture.terminal.create_session(
        &fixture.db,
        terminal_mutation("create-session", spellings[0], 1),
    )?;
    let session_id = created.sessions[0].id.clone();
    for spelling in &spellings[1..] {
        let snapshot = fixture
            .terminal
            .load_sessions(&fixture.db, load_sessions(spelling))?;
        assert_eq!(
            snapshot.revision, 2,
            "spelling {spelling} hits the same row"
        );
        assert_eq!(
            snapshot.workspace_path, *spelling,
            "the snapshot echoes the caller-provided spelling"
        );
        assert_eq!(session(&snapshot, &session_id).status, "running");
    }

    // The same holds for the Background Job slice.
    let mut start = job_mutation("start-job", spellings[0], 1);
    start.command = Some("pnpm check".to_owned());
    let started = fixture.terminal.start_job(&fixture.db, start)?;
    let job_id = started.jobs[0].id.clone();
    for spelling in &spellings[1..] {
        let snapshot = fixture
            .terminal
            .load_jobs(&fixture.db, load_jobs(spelling))?;
        assert_eq!(
            snapshot.revision, 2,
            "spelling {spelling} hits the same row"
        );
        assert_eq!(job(&snapshot, &job_id).command, "pnpm check");
    }

    // And for the Tunnel aggregate.
    let tunneled = fixture
        .tunnel
        .create(&fixture.db, tunnel_create(spellings[0], 1, 8_080))?;
    let tunnel_id = tunneled.tunnel.as_ref().expect("tunnel exists").id.clone();
    for spelling in &spellings[1..] {
        let snapshot = fixture.tunnel.load(&fixture.db, load_tunnel(spelling))?;
        assert_eq!(
            snapshot.revision, 2,
            "spelling {spelling} hits the same row"
        );
        assert_eq!(
            snapshot.tunnel.as_ref().map(|tunnel| tunnel.id.as_str()),
            Some(tunnel_id.as_str())
        );
    }

    // The Terminal and Tunnel stores lazy-seed the same shared fixture
    // workspace (both normalize the fixture path to the same key), and a
    // spelling variant of it also lands on the rich fixture row.
    let sessions = fixture
        .terminal
        .load_sessions(&fixture.db, load_sessions(FIXTURE_WORKSPACE))?;
    assert_eq!(sessions.revision, 1);
    assert_eq!(sessions.sessions.len(), 2);
    let tunnel = fixture
        .tunnel
        .load(&fixture.db, load_tunnel(FIXTURE_WORKSPACE))?;
    assert_eq!(tunnel.revision, 1);
    assert_eq!(
        tunnel.tunnel.as_ref().map(|tunnel| tunnel.id.as_str()),
        Some("tunnel-fixture-active")
    );

    #[cfg(windows)]
    let fixture_variant = r"e:\mock\workspace\";
    #[cfg(not(windows))]
    let fixture_variant = "/mock/workspace/";
    let variant_sessions = fixture
        .terminal
        .load_sessions(&fixture.db, load_sessions(fixture_variant))?;
    assert_eq!(
        variant_sessions.revision, 1,
        "the fixture path spelling variant shares the seeded row"
    );
    assert_eq!(variant_sessions.sessions.len(), 2);

    // Command validation is deterministic and platform-independent: the same
    // multi-line command is rejected on every platform.
    let mut multi_line = job_mutation("start-job", spellings[0], 1);
    multi_line.command = Some("line one\nline two".to_owned());
    let error = fixture
        .terminal
        .start_job(&fixture.db, multi_line)
        .expect_err("multi-line Background Job command must fail on every platform");
    assert_validation(&error, "command");

    Ok(())
}

/// R2: every Phase 9 capability surface keeps the high-risk execution domains
/// disabled — Terminal/Jobs `hostExecution`, Tunnel `hostExecution` +
/// `networkExposure`, System Tools `execution` + `hostExecution`, Hooks
/// `execution` + `registration` — and the enforcement evaluators still deny
/// process/network access for any stage preference (no new execution surface).
#[test]
fn capabilities_stay_disabled_and_enforcement_denies_process_and_network() -> Result<()> {
    let fixture = Fixture::new()?;

    let terminal = fixture.terminal.get_capabilities();
    assert_eq!(terminal.adapter, "tauri");
    assert_eq!(terminal.execution, "simulated");
    assert_eq!(terminal.persistence, "config");
    assert_eq!(terminal.host_execution, "disabled");
    assert_eq!(terminal.scope, "workspace");

    let jobs = fixture.terminal.get_background_job_capabilities();
    assert_eq!(jobs.adapter, "tauri");
    assert_eq!(jobs.execution, "simulated");
    assert_eq!(jobs.persistence, "config");
    assert_eq!(jobs.host_execution, "disabled");
    assert_eq!(jobs.scope, "workspace");

    let tunnel = fixture.tunnel.get_capabilities();
    assert_eq!(tunnel.adapter, "tauri");
    assert_eq!(tunnel.exposure, "simulated");
    assert_eq!(tunnel.persistence, "config");
    assert_eq!(tunnel.host_execution, "disabled");
    assert_eq!(tunnel.network_exposure, "disabled");
    assert_eq!(tunnel.scope, "workspace");

    let tools = fixture.system_tools.load_system_tools(&fixture.db)?;
    assert_eq!(tools.capabilities.adapter, "tauri");
    assert_eq!(tools.capabilities.policy, "session-only");
    assert_eq!(tools.capabilities.execution, "disabled");
    assert_eq!(tools.capabilities.persistence, "config");
    assert_eq!(tools.capabilities.host_execution, "disabled");
    assert_eq!(tools.capabilities.scope, "application");

    let hooks = fixture.system_tools.load_hooks(&fixture.db)?;
    assert_eq!(hooks.capabilities.adapter, "tauri");
    assert_eq!(hooks.capabilities.configuration, "simulated");
    assert_eq!(hooks.capabilities.execution, "disabled");
    assert_eq!(hooks.capabilities.persistence, "config");
    assert_eq!(hooks.capabilities.registration, "disabled");
    assert_eq!(hooks.capabilities.scope, "application");

    // Enforcement: no stage preference can unlock process or network access,
    // which is the semantic a real terminal/tunnel execution would be denied
    // by while the security gates stay disabled.
    let preference = StageExecutionPolicyPreferenceDto {
        stage_id: "coding".to_owned(),
        mode: ExecutionIsolationModeDto::Worktree,
        apply_policy: ExecutionApplyPolicyDto::Auto,
        allowed_output_paths: vec!["src/**".to_owned()],
    };
    let process = evaluate_process(&preference);
    assert_eq!(process.decision, PolicyDecision::Deny);
    assert!(!process.reason.is_empty(), "denial reason is code-owned");
    let network = evaluate_network(&preference);
    assert_eq!(network.decision, PolicyDecision::Deny);
    assert!(!network.reason.is_empty(), "denial reason is code-owned");

    let readonly = StageExecutionPolicyPreferenceDto {
        stage_id: "audit".to_owned(),
        mode: ExecutionIsolationModeDto::Readonly,
        apply_policy: ExecutionApplyPolicyDto::None,
        allowed_output_paths: Vec::new(),
    };
    assert_eq!(evaluate_process(&readonly).decision, PolicyDecision::Deny);
    assert_eq!(evaluate_network(&readonly).decision, PolicyDecision::Deny);

    Ok(())
}
