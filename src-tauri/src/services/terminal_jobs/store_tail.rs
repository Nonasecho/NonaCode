//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(crate)` here exposes these items to the parent
//! (and its test child, which imports some of them by name) without widening the public API.

use super::*;

impl Default for TerminalJobsStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/terminalJobs.ts)
// ===========================================================================

pub(crate) fn validate_workspace_path(workspace_path: &str) -> Result<String> {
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

pub(crate) fn validate_terminal_mutation(input: &TerminalMutationInputDto) -> Result<()> {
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

pub(crate) fn validate_background_job_mutation(input: &BackgroundJobMutationInputDto) -> Result<()> {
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

pub(crate) fn valid_command(value: &str) -> bool {
    let trimmed = value.trim();
    !trimmed.is_empty()
        && trimmed == value
        && utf16_len(value) <= MAX_COMMAND_LENGTH
        && !value.contains('\n')
        && !value.contains('\r')
}

pub(crate) fn valid_dimensions(columns: i64, rows: i64) -> bool {
    (MIN_COLUMNS..=MAX_COLUMNS).contains(&columns) && (MIN_ROWS..=MAX_ROWS).contains(&rows)
}

pub(crate) fn validate_session_id(value: Option<&str>) -> Result<()> {
    match value {
        Some(id) if valid_entity_id(id, MAX_SESSION_ID_LENGTH) => Ok(()),
        _ => validation("sessionId", "Terminal session ID is invalid"),
    }
}

pub(crate) fn validate_job_id(value: Option<&str>) -> Result<()> {
    match value {
        Some(id) if valid_entity_id(id, MAX_JOB_ID_LENGTH) => Ok(()),
        _ => validation("jobId", "Background Job ID is invalid"),
    }
}

/// Matches the domain ID rule `/^[a-zA-Z0-9._:-]+$/` with trim and bound.
pub(crate) fn valid_entity_id(value: &str, maximum: usize) -> bool {
    if value.is_empty() || value != value.trim() || utf16_len(value) > maximum {
        return false;
    }
    value.chars().all(|character| {
        character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | ':' | '-')
    })
}

pub(crate) fn assert_terminal_revision(state: &WorkspaceState, expected: i64) -> Result<()> {
    if state.terminal.revision != expected {
        return validation("expectedRevision", "Terminal revision is stale");
    }
    Ok(())
}

pub(crate) fn assert_jobs_revision(state: &WorkspaceState, expected: i64) -> Result<()> {
    if state.jobs.revision != expected {
        return validation("expectedRevision", "Background Job revision is stale");
    }
    Ok(())
}

pub(crate) fn require_running_session_mut<'a>(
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

pub(crate) fn require_running_job_mut<'a>(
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

pub(crate) fn append_output_line(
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

pub(crate) fn append_job_log(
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

pub(crate) fn next_terminal_session_number(sessions: &[TerminalSessionDto]) -> i64 {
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

pub(crate) fn ensure_state(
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

pub(crate) fn load_state(connection: &Connection, workspace_key: &str) -> Result<Option<WorkspaceState>> {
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

pub(crate) fn persist_state(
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

pub(crate) fn seed_state_for(workspace_path: &str) -> WorkspaceState {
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

pub(crate) fn rich_fixture_state() -> WorkspaceState {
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

pub(crate) fn validate_state(state: &WorkspaceState) -> Result<()> {
    validate_terminal_slice(&state.terminal)?;
    validate_jobs_slice(&state.jobs)?;
    Ok(())
}

pub(crate) fn validate_terminal_slice(slice: &WorkspaceSlice) -> Result<()> {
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

pub(crate) fn validate_jobs_slice(slice: &JobsSlice) -> Result<()> {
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

pub(crate) fn validate_session(session: &TerminalSessionDto) -> Result<()> {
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

pub(crate) fn validate_background_job(job: &BackgroundJobDto) -> Result<()> {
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

pub(crate) fn validate_lifetime(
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

pub(crate) fn validate_exit_code(exit_code: Option<i64>, label: &str) -> Result<()> {
    if let Some(code) = exit_code {
        if !(0..=255).contains(&code) {
            return validation("snapshot", format!("{label} is invalid"));
        }
    }
    Ok(())
}

pub(crate) fn validate_output_lines(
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

pub(crate) fn project_terminal_snapshot(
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

pub(crate) fn project_jobs_snapshot(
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

pub(crate) fn validate_terminal_snapshot(snapshot: &TerminalSnapshotDto) -> Result<()> {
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

pub(crate) fn validate_background_job_snapshot(snapshot: &BackgroundJobSnapshotDto) -> Result<()> {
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

pub(crate) fn terminal_capabilities() -> TerminalCapabilitiesDto {
    TerminalCapabilitiesDto {
        adapter: "tauri",
        execution: "simulated",
        persistence: "config",
        host_execution: "disabled",
        scope: "workspace",
    }
}

pub(crate) fn background_job_capabilities() -> BackgroundJobCapabilitiesDto {
    BackgroundJobCapabilitiesDto {
        adapter: "tauri",
        execution: "simulated",
        persistence: "config",
        host_execution: "disabled",
        scope: "workspace",
    }
}

pub(crate) fn canonical_iso(value: &str) -> bool {
    DateTime::parse_from_rfc3339(value)
        .map(|parsed| parsed.to_rfc3339_opts(SecondsFormat::Millis, true) == value)
        .unwrap_or(false)
}

pub(crate) fn parse_iso(value: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(value)
        .expect("canonical ISO timestamp")
        .with_timezone(&Utc)
}

pub(crate) fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

pub(crate) fn iso_millis_z(value: &DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

