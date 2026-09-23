use std::collections::HashSet;

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension, Transaction};

use crate::{
    db::AppDatabase,
    services::{
        error::ServiceError,
        execution_policy::{
            default_preferences, default_stage_preference, ExecutionApplyPolicyDto,
            ExecutionIsolationModeDto, ExecutionPolicyCapabilitiesDto, ExecutionPolicySnapshotDto,
            ExecutionPolicyStageDto, ExecutionPolicyStateDto, RestorePolicyDefaultsRequest,
            StageExecutionPolicyPreferenceDto, UpdateStagePolicyRequest, MAX_ALLOWED_OUTPUT_PATHS,
            MAX_ALLOWED_OUTPUT_PATH_LENGTH, MAX_EXECUTION_POLICY_STAGES, MAX_STAGE_ID_LENGTH,
        },
        skill_library::store::SkillLibraryStore,
        stage_workflow::store::load_workflow as load_stage_workflow,
        workspace::path::workspace_path_key,
    },
};

/// Stateless Execution Policy store. All persistence lives in the config DB;
/// the store holds no per-workspace caches. Constructed once and held in
/// [`crate::AppState`].
#[derive(Debug, Default)]
pub struct ExecutionPolicyStore;

impl ExecutionPolicyStore {
    pub fn new() -> Self {
        Self
    }
}

/// Minimal Stage Workflow projection this aggregate needs: the workflow
/// revision (the second optimistic lock) and the stage directory used to
/// materialize and project per-Stage preferences.
struct StageWorkflowInfo {
    revision: i64,
    stages: Vec<StageIdentity>,
}

struct StageIdentity {
    id: String,
    enabled: bool,
    required: bool,
    label: String,
}

/// Loads (lazily seeding on first access) the Execution Policy for one
/// workspace and projects a snapshot. The Stage Workflow is loaded first
/// through its own store (its own config transaction) so its lazy seed has run
/// and the stage directory exists; the policy read and lazy seed then run in a
/// second config transaction.
pub fn load_policy(
    db: &AppDatabase,
    skill_store: &SkillLibraryStore,
    workspace_path: &str,
) -> Result<ExecutionPolicySnapshotDto> {
    load_stage_workflow(db, skill_store, workspace_path)?;
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start execution policy load transaction")?;
        let workspace_key = workspace_path_key(workspace_path)?;
        let workflow = require_stage_workflow_info(&transaction, &workspace_key)?;
        let state = ensure_state(&transaction, &workspace_key, &workflow)?;
        let projected = project_snapshot(workspace_path, &state, &workflow)?;
        transaction
            .commit()
            .context("commit execution policy load transaction")?;
        Ok(projected)
    })
}

/// Applies one Stage preference update under a config DB transaction with the
/// dual optimistic lock (policy revision + Stage Workflow revision), Stage
/// existence, combination, and path validation. A semantic no-op returns the
/// current projection without bumping the revision.
pub fn update_stage_policy(
    db: &AppDatabase,
    skill_store: &SkillLibraryStore,
    input: UpdateStagePolicyRequest,
) -> Result<ExecutionPolicySnapshotDto> {
    validate_mutation_base(
        &input.workspace_path,
        input.expected_revision,
        input.expected_stage_workflow_revision,
    )?;
    let preference = StageExecutionPolicyPreferenceDto {
        stage_id: input.stage_id.clone(),
        mode: input.mode,
        apply_policy: input.apply_policy,
        allowed_output_paths: input.allowed_output_paths.clone(),
    };
    load_stage_workflow(db, skill_store, &input.workspace_path)?;
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start execution policy update transaction")?;
        let workspace_key = workspace_path_key(&input.workspace_path)?;
        let workflow = require_stage_workflow_info(&transaction, &workspace_key)?;
        let current = ensure_state(&transaction, &workspace_key, &workflow)?;
        if workflow.revision != input.expected_stage_workflow_revision {
            return validation("expectedStageWorkflowRevision");
        }
        if !workflow
            .stages
            .iter()
            .any(|stage| stage.id == preference.stage_id)
        {
            return Err(ServiceError::not_found(
                "execution_policy_stage",
                "execution policy stage was not found",
            )
            .into());
        }
        if current.revision != input.expected_revision {
            return validation("expectedRevision");
        }
        validate_preference(&preference)?;

        let mut next = current.clone();
        match next
            .preferences
            .iter_mut()
            .find(|candidate| candidate.stage_id == preference.stage_id)
        {
            Some(existing) => *existing = preference,
            None => next.preferences.push(preference),
        }
        validate_state(&next, &workflow)?;
        if next == current {
            // Semantic no-op: commit the (possibly fresh) seed but do not bump.
            let projected = project_snapshot(&input.workspace_path, &next, &workflow)?;
            transaction
                .commit()
                .context("commit execution policy no-op transaction")?;
            return Ok(projected);
        }

        next.revision = current.revision + 1;
        persist_state(&transaction, &workspace_key, &next)?;
        transaction
            .commit()
            .context("commit execution policy update transaction")?;
        project_snapshot(&input.workspace_path, &next, &workflow)
    })
}

/// Resets the workspace Execution Policy to the default fixture preferences.
/// Behaves like an update: full dual optimistic-lock validation and a revision
/// bump only when the reset actually changes the persisted state.
pub fn restore_policy_defaults(
    db: &AppDatabase,
    skill_store: &SkillLibraryStore,
    input: RestorePolicyDefaultsRequest,
) -> Result<ExecutionPolicySnapshotDto> {
    validate_mutation_base(
        &input.workspace_path,
        input.expected_revision,
        input.expected_stage_workflow_revision,
    )?;
    load_stage_workflow(db, skill_store, &input.workspace_path)?;
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start execution policy restore transaction")?;
        let workspace_key = workspace_path_key(&input.workspace_path)?;
        let workflow = require_stage_workflow_info(&transaction, &workspace_key)?;
        let current = ensure_state(&transaction, &workspace_key, &workflow)?;
        if workflow.revision != input.expected_stage_workflow_revision {
            return validation("expectedStageWorkflowRevision");
        }
        if current.revision != input.expected_revision {
            return validation("expectedRevision");
        }

        let mut next = ExecutionPolicyStateDto {
            revision: current.revision,
            preferences: default_projected_preferences(&workflow),
        };
        validate_state(&next, &workflow)?;
        if next == current {
            // Already at the default fixture: commit the (possibly fresh) seed
            // but do not bump the revision.
            let projected = project_snapshot(&input.workspace_path, &next, &workflow)?;
            transaction
                .commit()
                .context("commit execution policy restore no-op transaction")?;
            return Ok(projected);
        }

        next.revision = current.revision + 1;
        persist_state(&transaction, &workspace_key, &next)?;
        transaction
            .commit()
            .context("commit execution policy restore transaction")?;
        project_snapshot(&input.workspace_path, &next, &workflow)
    })
}

/// Loads the persisted state for one workspace, seeding the default fixture
/// preferences on first access. Preferences for Stages without an explicit
/// persisted row (no allowed output paths) materialize as the
/// readonly/none/empty default, mirroring the projection fallback in
/// `projectExecutionPolicySnapshot`.
fn ensure_state(
    transaction: &Transaction<'_>,
    workspace_key: &str,
    workflow: &StageWorkflowInfo,
) -> Result<ExecutionPolicyStateDto> {
    if let Some(state) = load_state(transaction, workspace_key, workflow)? {
        return Ok(state);
    }
    let seeded = ExecutionPolicyStateDto {
        revision: 1,
        preferences: default_projected_preferences(workflow),
    };
    validate_state(&seeded, workflow)?;
    persist_state(transaction, workspace_key, &seeded)?;
    Ok(seeded)
}

/// Reads one workspace's state. Returns `None` when the workspace has never
/// been accessed (the caller seeds lazily). Only path-carrying preferences are
/// persisted; every other Stage materializes from the generic default.
fn load_state(
    connection: &Connection,
    workspace_key: &str,
    workflow: &StageWorkflowInfo,
) -> Result<Option<ExecutionPolicyStateDto>> {
    let revision = connection
        .query_row(
            "SELECT revision FROM execution_policy_state WHERE workspace_path_key = ?1",
            params![workspace_key],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query execution policy state")?;
    let Some(revision) = revision else {
        return Ok(None);
    };
    let explicit = load_explicit_preferences(connection, workspace_key)?;
    let preferences = workflow
        .stages
        .iter()
        .map(|stage| {
            explicit
                .iter()
                .find(|preference| preference.stage_id == stage.id)
                .cloned()
                .unwrap_or_else(|| default_stage_preference(&stage.id))
        })
        .collect();
    Ok(Some(ExecutionPolicyStateDto {
        revision,
        preferences,
    }))
}

/// Reads the persisted preference rows. Rows are ordered by stage_id and
/// sort_order, so consecutive rows of one Stage are grouped into a single
/// preference with its paths in sort order.
fn load_explicit_preferences(
    connection: &Connection,
    workspace_key: &str,
) -> Result<Vec<StageExecutionPolicyPreferenceDto>> {
    let mut statement = connection
        .prepare(
            "SELECT stage_id, mode, apply_policy, allowed_output_path
             FROM execution_policy_preference
             WHERE workspace_path_key = ?1
             ORDER BY stage_id ASC, sort_order ASC",
        )
        .context("prepare execution policy preference query")?;
    let rows = statement
        .query_map(params![workspace_key], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .context("query execution policy preferences")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(statement);

    let mut preferences: Vec<StageExecutionPolicyPreferenceDto> = Vec::new();
    for (stage_id, mode, apply_policy, allowed_output_path) in rows {
        let mode =
            parse_mode(&mode).context("decode execution policy isolation mode from storage")?;
        let apply_policy = parse_apply_policy(&apply_policy)
            .context("decode execution policy apply policy from storage")?;
        match preferences
            .last_mut()
            .filter(|existing| existing.stage_id == stage_id)
        {
            Some(existing) => existing.allowed_output_paths.push(allowed_output_path),
            None => preferences.push(StageExecutionPolicyPreferenceDto {
                stage_id,
                mode,
                apply_policy,
                allowed_output_paths: vec![allowed_output_path],
            }),
        }
    }
    Ok(preferences)
}

/// Persists one workspace's state with a full delete-and-reinsert, matching
/// the stage_workflow aggregate pattern. A preference with no allowed output
/// paths keeps no rows (the generic default covers it at projection time);
/// otherwise one row is written per path.
fn persist_state(
    transaction: &Transaction<'_>,
    workspace_key: &str,
    state: &ExecutionPolicyStateDto,
) -> Result<()> {
    transaction
        .execute(
            "DELETE FROM execution_policy_preference WHERE workspace_path_key = ?1",
            params![workspace_key],
        )
        .context("clear execution policy preferences")?;
    transaction
        .execute(
            "DELETE FROM execution_policy_state WHERE workspace_path_key = ?1",
            params![workspace_key],
        )
        .context("clear execution policy state")?;

    transaction
        .execute(
            "INSERT INTO execution_policy_state (workspace_path_key, revision) VALUES (?1, ?2)",
            params![workspace_key, state.revision],
        )
        .context("insert execution policy state")?;

    for preference in &state.preferences {
        for (sort_order, path) in preference.allowed_output_paths.iter().enumerate() {
            transaction
                .execute(
                    "INSERT INTO execution_policy_preference (
                        workspace_path_key, stage_id, mode, apply_policy,
                        allowed_output_path, sort_order
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        workspace_key,
                        preference.stage_id,
                        mode_value(preference.mode),
                        apply_policy_value(preference.apply_policy),
                        path,
                        sort_order as i64,
                    ],
                )
                .context("insert execution policy preference")?;
        }
    }
    Ok(())
}

/// Projects one workspace's state onto the public snapshot shape, resolving
/// each Stage Workflow stage into an `ExecutionPolicyStage`. Mirrors
/// `projectExecutionPolicySnapshot` in `src/domain/executionPolicy.ts`.
fn project_snapshot(
    workspace_path: &str,
    state: &ExecutionPolicyStateDto,
    workflow: &StageWorkflowInfo,
) -> Result<ExecutionPolicySnapshotDto> {
    validate_state(state, workflow)?;
    let stages = workflow
        .stages
        .iter()
        .map(|stage| {
            let preference = state
                .preferences
                .iter()
                .find(|candidate| candidate.stage_id == stage.id)
                .cloned()
                .unwrap_or_else(|| default_stage_preference(&stage.id));
            ExecutionPolicyStageDto {
                stage_id: preference.stage_id,
                mode: preference.mode,
                apply_policy: preference.apply_policy,
                allowed_output_paths: preference.allowed_output_paths,
                stage_label: stage.label.clone(),
                stage_enabled: stage.enabled,
                stage_required: stage.required,
            }
        })
        .collect();

    Ok(ExecutionPolicySnapshotDto {
        workspace_path: workspace_path.to_owned(),
        revision: state.revision,
        stage_workflow_revision: workflow.revision,
        capabilities: ExecutionPolicyCapabilitiesDto::default(),
        stages,
    })
}

/// The default fixture preferences projected onto the current Stage Workflow
/// directory: a fixture stage keeps its fixture preference, any other stage
/// (e.g. a stage added later to the workflow) falls back to the generic
/// readonly/none/empty default.
fn default_projected_preferences(
    workflow: &StageWorkflowInfo,
) -> Vec<StageExecutionPolicyPreferenceDto> {
    workflow
        .stages
        .iter()
        .map(|stage| {
            default_preferences()
                .into_iter()
                .find(|preference| preference.stage_id == stage.id)
                .unwrap_or_else(|| default_stage_preference(&stage.id))
        })
        .collect()
}

/// Reads the Stage Workflow revision and stage directory for one workspace.
/// Returns `None` when the workspace has never accessed its Stage Workflow.
fn load_stage_workflow_info(
    connection: &Connection,
    workspace_key: &str,
) -> Result<Option<StageWorkflowInfo>> {
    let revision = connection
        .query_row(
            "SELECT revision FROM stage_workflow_state WHERE workspace_path_key = ?1",
            params![workspace_key],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query stage workflow revision")?;
    let Some(revision) = revision else {
        return Ok(None);
    };

    let mut statement = connection
        .prepare(
            "SELECT id, enabled, required, label
             FROM stage_workflow_stage
             WHERE workspace_path_key = ?1
             ORDER BY sort_order ASC",
        )
        .context("prepare stage workflow stage query")?;
    let stages = statement
        .query_map(params![workspace_key], |row| {
            Ok(StageIdentity {
                id: row.get(0)?,
                enabled: row.get::<_, i64>(1)? != 0,
                required: row.get::<_, i64>(2)? != 0,
                label: row.get(3)?,
            })
        })
        .context("query stage workflow stages")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Some(StageWorkflowInfo { revision, stages }))
}

/// Loads the Stage Workflow info, failing closed when the lazy seed performed
/// by the caller's pre-step is not observable.
fn require_stage_workflow_info(
    connection: &Connection,
    workspace_key: &str,
) -> Result<StageWorkflowInfo> {
    load_stage_workflow_info(connection, workspace_key)?
        .context("stage workflow state is missing after its lazy seed")
}

// ---------- validation ----------

/// Validates the optimistic-lock base shared by update and restore before any
/// database work.
fn validate_mutation_base(
    workspace_path: &str,
    expected_revision: i64,
    expected_stage_workflow_revision: i64,
) -> Result<()> {
    if workspace_path.trim().is_empty() {
        return validation("workspacePath");
    }
    if expected_revision < 1 {
        return validation("expectedRevision");
    }
    if expected_stage_workflow_revision < 1 {
        return validation("expectedStageWorkflowRevision");
    }
    Ok(())
}

/// Validates the high-level state invariants: positive revision, preference
/// count within bound, unique Stage IDs, per-preference shape, and that every
/// preference targets a stage of the current workflow.
fn validate_state(state: &ExecutionPolicyStateDto, workflow: &StageWorkflowInfo) -> Result<()> {
    if state.revision < 1 || state.preferences.len() > MAX_EXECUTION_POLICY_STAGES {
        return validation("snapshot");
    }
    let workflow_stage_ids: HashSet<&str> = workflow
        .stages
        .iter()
        .map(|stage| stage.id.as_str())
        .collect();
    let mut stage_ids = HashSet::new();
    for preference in &state.preferences {
        validate_preference(preference)?;
        if !workflow_stage_ids.contains(preference.stage_id.as_str())
            || !stage_ids.insert(preference.stage_id.as_str())
        {
            return validation("stageId");
        }
    }
    Ok(())
}

/// Validates one preference: Stage ID shape, path list budget and uniqueness,
/// and the four legal mode/apply-policy/path combinations. Mirrors
/// `stageExecutionPolicyPreferenceValidationError` in
/// `src/domain/executionPolicy.ts`.
fn validate_preference(preference: &StageExecutionPolicyPreferenceDto) -> Result<()> {
    validate_stage_id(&preference.stage_id)?;
    if preference.allowed_output_paths.len() > MAX_ALLOWED_OUTPUT_PATHS {
        return validation("allowedOutputPaths");
    }
    let mut seen = HashSet::new();
    for path in &preference.allowed_output_paths {
        validate_allowed_output_path(path)?;
        if !seen.insert(path.as_str()) {
            return validation("allowedOutputPaths");
        }
    }
    if preference.mode == ExecutionIsolationModeDto::Readonly
        && (preference.apply_policy != ExecutionApplyPolicyDto::None
            || !preference.allowed_output_paths.is_empty())
    {
        return validation("mode");
    }
    if preference.mode == ExecutionIsolationModeDto::Worktree
        && preference.apply_policy == ExecutionApplyPolicyDto::None
        && !preference.allowed_output_paths.is_empty()
    {
        return validation("applyPolicy");
    }
    if preference.mode == ExecutionIsolationModeDto::Worktree
        && preference.apply_policy != ExecutionApplyPolicyDto::None
        && preference.allowed_output_paths.is_empty()
    {
        return validation("allowedOutputPaths");
    }
    Ok(())
}

/// Validates one workspace-relative path. Mirrors
/// `allowedOutputPathValidationError`: trimmed, non-empty, within the UTF-16
/// length bound, no NUL, forward slashes only, not absolute (no leading
/// slash, no drive prefix), and no empty or traversal segments.
fn validate_allowed_output_path(path: &str) -> Result<()> {
    if path.trim().is_empty()
        || path != path.trim()
        || utf16_len(path) > MAX_ALLOWED_OUTPUT_PATH_LENGTH
        || path.contains('\0')
        || path.contains('\\')
        || path.contains(':')
        || path.starts_with('/')
        || path
            .split('/')
            .any(|segment| segment.is_empty() || segment == "." || segment == "..")
    {
        return validation("allowedOutputPaths");
    }
    Ok(())
}

/// Validates a lowercase-leading Stage identifier, mirroring the
/// `STAGE_ID_PATTERN` and `validate_identifier` in `stage_workflow/store.rs`,
/// using UTF-16 code-unit length to match JavaScript.
fn validate_stage_id(value: &str) -> Result<()> {
    if value.is_empty()
        || value != value.trim()
        || utf16_len(value) > MAX_STAGE_ID_LENGTH
        || !value
            .chars()
            .next()
            .is_some_and(|character| character.is_ascii_lowercase() || character.is_ascii_digit())
        || !value.chars().all(|character| {
            character.is_ascii_lowercase()
                || character.is_ascii_digit()
                || matches!(character, '.' | '_' | '-')
        })
    {
        return validation("stageId");
    }
    Ok(())
}

fn parse_mode(value: &str) -> Option<ExecutionIsolationModeDto> {
    match value {
        "readonly" => Some(ExecutionIsolationModeDto::Readonly),
        "worktree" => Some(ExecutionIsolationModeDto::Worktree),
        _ => None,
    }
}

fn parse_apply_policy(value: &str) -> Option<ExecutionApplyPolicyDto> {
    match value {
        "none" => Some(ExecutionApplyPolicyDto::None),
        "explicit" => Some(ExecutionApplyPolicyDto::Explicit),
        "auto" => Some(ExecutionApplyPolicyDto::Auto),
        _ => None,
    }
}

fn mode_value(mode: ExecutionIsolationModeDto) -> &'static str {
    match mode {
        ExecutionIsolationModeDto::Readonly => "readonly",
        ExecutionIsolationModeDto::Worktree => "worktree",
    }
}

fn apply_policy_value(apply_policy: ExecutionApplyPolicyDto) -> &'static str {
    match apply_policy {
        ExecutionApplyPolicyDto::None => "none",
        ExecutionApplyPolicyDto::Explicit => "explicit",
        ExecutionApplyPolicyDto::Auto => "auto",
    }
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn validation<T>(field: &'static str) -> Result<T> {
    Err(ServiceError::validation(field, "execution policy input is invalid").into())
}

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 
