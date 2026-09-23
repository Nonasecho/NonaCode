//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(crate)` here exposes these items to the parent
//! (and its test child, which imports some of them by name) without widening the public API.

use super::*;

impl Default for CronTaskStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/cronTask.ts)
// ===========================================================================

pub(crate) fn normalize_draft(draft: CronTaskDraftDto) -> Result<CronTaskDraftDto> {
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

pub(crate) fn normalize_action(action: CronTaskActionDto) -> CronTaskActionDto {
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

pub(crate) fn validate_draft(draft: &CronTaskDraftDto) -> Result<()> {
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

pub(crate) fn validate_action(action: &CronTaskActionDto) -> Result<()> {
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

pub(crate) fn cron_expression_validation_error(value: &str) -> Option<String> {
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

pub(crate) fn next_occurrence(expression: &str, reference: DateTime<Utc>) -> Result<DateTime<Utc>> {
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

pub(crate) fn normalize_cron_expression(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(crate) fn canonical_required_text(value: &str, max: usize, field: &'static str) -> Result<()> {
    if value.is_empty() || value != value.trim() || utf16_len(value) > max {
        return validation(field, "Cron task text is invalid");
    }
    Ok(())
}

pub(crate) fn authored_multiline(value: &str, max: usize, field: &'static str) -> Result<()> {
    if value.trim().is_empty() || utf16_len(value) > max {
        return validation(field, "Cron task authored text is invalid");
    }
    Ok(())
}

pub(crate) fn validate_http_url(value: &str) -> Result<()> {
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

pub(crate) fn normalize_nullable_text(value: Option<&str>) -> Option<String> {
    let normalized = value.map(str::trim).unwrap_or("").to_owned();
    if normalized.is_empty() {
        None
    } else {
        Some(normalized)
    }
}

pub(crate) fn normalize_nullable_multiline(value: Option<&str>) -> Option<String> {
    match value {
        Some(value) if !value.trim().is_empty() => Some(value.to_owned()),
        _ => None,
    }
}

pub(crate) fn validate_target(task_id: &str, catalog_revision: i64, task_revision: i64) -> Result<()> {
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

pub(crate) fn validate_catalog_revision(catalog_revision: i64) -> Result<()> {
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

pub(crate) fn utf16_len(value: &str) -> usize {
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

pub(crate) fn read_task_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CronTaskDto> {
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

pub(crate) fn parse_headers(headers_json: Option<String>) -> Vec<CronHttpHeaderDto> {
    match headers_json {
        None => Vec::new(),
        Some(json) => serde_json::from_str(&json).unwrap_or_default(),
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn insert_task(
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

pub(crate) fn update_task(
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

pub(crate) fn set_task_enabled(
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

pub(crate) fn delete_task(transaction: &Transaction<'_>, id: &str) -> Result<()> {
    let changed = transaction
        .execute("DELETE FROM cron_task WHERE id = ?1", params![id])
        .context("delete cron task row")?;
    if changed == 0 {
        return Err(ServiceError::not_found("task", "Cron task was not found").into());
    }
    Ok(())
}

pub(crate) fn bump_catalog_revision(transaction: &Transaction<'_>) -> Result<()> {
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

pub(crate) fn assert_catalog_revision(connection: &Connection, expected: i64) -> Result<()> {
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

pub(crate) fn assert_task_revision(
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

pub(crate) fn assert_unique_name(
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

pub(crate) struct ActionColumns {
    pub(crate) kind: &'static str,
    pub(crate) script: Option<String>,
    pub(crate) working_directory: Option<String>,
    pub(crate) method: Option<String>,
    pub(crate) url: Option<String>,
    pub(crate) headers_json: Option<String>,
    pub(crate) body: Option<String>,
    pub(crate) prompt: Option<String>,
}

pub(crate) fn action_columns(action: &CronTaskActionDto) -> ActionColumns {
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

pub(crate) fn mutation_result(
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

pub(crate) fn capabilities() -> CronTaskCapabilitiesDto {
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
pub(crate) fn validate_snapshot(snapshot: &CronTaskSnapshotDto) -> Result<()> {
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

pub(crate) fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

// ===========================================================================
// Seed fixture (mirrors migration 013 and src/mocks/fixtures/cronTaskFixtures.ts)
// ===========================================================================

pub(crate) fn insert_seed_rows(transaction: &Transaction<'_>) -> Result<()> {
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
pub(crate) fn insert_seed_task(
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

