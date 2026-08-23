use std::collections::HashSet;

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension, Transaction};

use crate::{
    db::AppDatabase,
    services::{
        error::ServiceError,
        provider_model_settings::store::{
            load_snapshot as load_provider_snapshot, ProviderModelSettingsSnapshot,
        },
        skill_library::store::{SkillLibrarySnapshot, SkillLibraryStore},
        stage_workflow::{
            default_stages, ModelOptionDto, ProjectedStageDefinitionDto,
            RestoreStageWorkflowDefaultsRequest, SkillOptionDto, StageDefinitionDto,
            StageWorkflowCapabilitiesDto, StageWorkflowMutationBase, StageWorkflowMutationDto,
            StageWorkflowSnapshotDto, StageWorkflowStateDto, MAX_STAGE_DESCRIPTION_LENGTH,
            MAX_STAGE_ID_LENGTH, MAX_STAGE_LABEL_LENGTH, MAX_STAGE_MODEL_ID_LENGTH,
            MAX_STAGE_SKILL_BINDINGS, MAX_STAGE_WORKFLOW_STAGES,
        },
        workspace::path::workspace_path_key,
    },
};

/// Stateless Stage Workflow store. All persistence lives in the config DB; the
/// store holds no per-workspace caches. Constructed once and held in
/// [`crate::AppState`].
#[derive(Debug, Default)]
pub struct StageWorkflowStore;

impl StageWorkflowStore {
    pub fn new() -> Self {
        Self
    }
}

/// Loads (lazily seeding on first access) the Stage Workflow for one workspace
/// and projects a snapshot. The Skill catalog is reconciled first through the
/// Skill library store (its own config transaction); the Stage Workflow read and
/// lazy seed then run in a second config transaction.
pub fn load_workflow(
    db: &AppDatabase,
    skill_store: &SkillLibraryStore,
    workspace_path: &str,
) -> Result<StageWorkflowSnapshotDto> {
    let skill_snapshot = skill_store.load(db)?;
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start stage workflow load transaction")?;
        let state = ensure_state(&transaction, workspace_path)?;
        let provider_snapshot = load_provider_snapshot(&transaction)?;
        let projected =
            project_snapshot(workspace_path, &state, &provider_snapshot, &skill_snapshot)?;
        transaction
            .commit()
            .context("commit stage workflow load transaction")?;
        Ok(projected)
    })
}

/// Applies one Stage Workflow mutation under a config DB transaction with full
/// optimistic-lock, shape, and Model/Skill reference validation. A semantic
/// no-op returns the current projection without bumping the revision.
pub fn mutate_workflow(
    db: &AppDatabase,
    skill_store: &SkillLibraryStore,
    mutation: StageWorkflowMutationDto,
) -> Result<StageWorkflowSnapshotDto> {
    validate_mutation_shape(&mutation)?;
    let base = mutation.base();
    let skill_snapshot = skill_store.load(db)?;
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start stage workflow mutation transaction")?;
        let current = ensure_state(&transaction, &base.workspace_path)?;
        let provider_snapshot = load_provider_snapshot(&transaction)?;
        assert_revisions(&current, &provider_snapshot, &skill_snapshot, &base)?;

        let mut next = current.clone();
        apply_mutation(&mut next, &mutation)?;
        validate_state(&next)?;
        validate_references(&next, &provider_snapshot, &skill_snapshot)?;
        if next == current {
            // Semantic no-op: commit the (possibly fresh) seed but do not bump.
            let projected = project_snapshot(
                &base.workspace_path,
                &next,
                &provider_snapshot,
                &skill_snapshot,
            )?;
            transaction
                .commit()
                .context("commit stage workflow no-op transaction")?;
            return Ok(projected);
        }

        next.revision = current.revision + 1;
        persist_state(&transaction, &base.workspace_path, &next)?;
        transaction
            .commit()
            .context("commit stage workflow mutation transaction")?;
        project_snapshot(
            &base.workspace_path,
            &next,
            &provider_snapshot,
            &skill_snapshot,
        )
    })
}

/// Resets the workspace Stage Workflow to the default 4-stage fixture. Behaves
/// like a mutation: full optimistic-lock and reference checks, and a revision
/// bump only when the reset actually changes the persisted state.
pub fn restore_defaults(
    db: &AppDatabase,
    skill_store: &SkillLibraryStore,
    input: RestoreStageWorkflowDefaultsRequest,
) -> Result<StageWorkflowSnapshotDto> {
    validate_restore_input(&input)?;
    let skill_snapshot = skill_store.load(db)?;
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start stage workflow restore transaction")?;
        let current = ensure_state(&transaction, &input.workspace_path)?;
        let provider_snapshot = load_provider_snapshot(&transaction)?;
        assert_revisions(
            &current,
            &provider_snapshot,
            &skill_snapshot,
            &StageWorkflowMutationBase {
                workspace_path: input.workspace_path.clone(),
                expected_revision: input.expected_revision,
                expected_model_catalog_revision: input.expected_model_catalog_revision,
                expected_skill_catalog_revision: input.expected_skill_catalog_revision,
            },
        )?;

        let mut next = StageWorkflowStateDto {
            revision: current.revision,
            stages: default_stages(&provider_snapshot.default_model_id),
        };
        validate_references(&next, &provider_snapshot, &skill_snapshot)?;
        if next == current {
            // Already at the default fixture: commit the (possibly fresh) seed
            // but do not bump the revision.
            let projected = project_snapshot(
                &input.workspace_path,
                &next,
                &provider_snapshot,
                &skill_snapshot,
            )?;
            transaction
                .commit()
                .context("commit stage workflow restore no-op transaction")?;
            return Ok(projected);
        }

        next.revision = current.revision + 1;
        persist_state(&transaction, &input.workspace_path, &next)?;
        transaction
            .commit()
            .context("commit stage workflow restore transaction")?;
        project_snapshot(
            &input.workspace_path,
            &next,
            &provider_snapshot,
            &skill_snapshot,
        )
    })
}

/// Loads the persisted state for one workspace, seeding the default 4-stage
/// fixture on first access. The seed binds no Skills and prefers the catalog
/// default Model, so only the provider snapshot is needed here.
fn ensure_state(
    transaction: &Transaction<'_>,
    workspace_path: &str,
) -> Result<StageWorkflowStateDto> {
    let workspace_key = workspace_path_key(workspace_path)?;
    if let Some(state) = load_state(transaction, &workspace_key)? {
        return Ok(state);
    }
    let provider_snapshot = load_provider_snapshot(transaction)?;
    let seeded = StageWorkflowStateDto {
        revision: 1,
        stages: default_stages(&provider_snapshot.default_model_id),
    };
    validate_state(&seeded)?;
    persist_state(transaction, &workspace_key, &seeded)?;
    Ok(seeded)
}

/// Reads one workspace's state. Returns `None` when the workspace has never
/// been accessed (the caller seeds lazily).
fn load_state(
    connection: &Connection,
    workspace_key: &str,
) -> Result<Option<StageWorkflowStateDto>> {
    let revision = connection
        .query_row(
            "SELECT revision FROM stage_workflow_state WHERE workspace_path_key = ?1",
            params![workspace_key],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query stage workflow state")?;
    let Some(revision) = revision else {
        return Ok(None);
    };

    let mut stage_statement = connection
        .prepare(
            "SELECT id, enabled, required, label, description, preferred_model_id
             FROM stage_workflow_stage
             WHERE workspace_path_key = ?1
             ORDER BY sort_order ASC",
        )
        .context("prepare stage workflow stage query")?;
    let mut stages = stage_statement
        .query_map(params![workspace_key], |row| {
            Ok(StageDefinitionDto {
                id: row.get(0)?,
                enabled: row.get::<_, i64>(1)? != 0,
                required: row.get::<_, i64>(2)? != 0,
                label: row.get(3)?,
                description: row.get(4)?,
                preferred_model_id: row.get(5)?,
                skill_ids: Vec::new(),
            })
        })
        .context("query stage workflow stages")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stage_statement);

    let mut skill_statement = connection
        .prepare(
            "SELECT stage_id, skill_id
             FROM stage_workflow_stage_skill
             WHERE workspace_path_key = ?1
             ORDER BY stage_id ASC, sort_order ASC",
        )
        .context("prepare stage workflow skill query")?;
    let skills_by_stage = skill_statement
        .query_map(params![workspace_key], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .context("query stage workflow skills")?
        .collect::<rusqlite::Result<Vec<(String, String)>>>()?;
    drop(skill_statement);

    for stage in &mut stages {
        let stage_id = stage.id.clone();
        stage.skill_ids = skills_by_stage
            .iter()
            .filter(|(bound_stage_id, _)| bound_stage_id == &stage_id)
            .map(|(_, skill_id)| skill_id.clone())
            .collect();
    }

    Ok(Some(StageWorkflowStateDto { revision, stages }))
}

/// Persists one workspace's state with a full delete-and-reinsert of the Stage
/// and Stage→Skill tables, matching the agent_settings aggregate pattern.
fn persist_state(
    transaction: &Transaction<'_>,
    workspace_path: &str,
    state: &StageWorkflowStateDto,
) -> Result<()> {
    let workspace_key = workspace_path_key(workspace_path)?;
    transaction
        .execute(
            "DELETE FROM stage_workflow_stage_skill WHERE workspace_path_key = ?1",
            params![workspace_key],
        )
        .context("clear stage workflow stage skills")?;
    transaction
        .execute(
            "DELETE FROM stage_workflow_stage WHERE workspace_path_key = ?1",
            params![workspace_key],
        )
        .context("clear stage workflow stages")?;
    transaction
        .execute(
            "DELETE FROM stage_workflow_state WHERE workspace_path_key = ?1",
            params![workspace_key],
        )
        .context("clear stage workflow state")?;

    transaction
        .execute(
            "INSERT INTO stage_workflow_state (workspace_path_key, revision) VALUES (?1, ?2)",
            params![workspace_key, state.revision],
        )
        .context("insert stage workflow state")?;

    for (sort_order, stage) in state.stages.iter().enumerate() {
        transaction
            .execute(
                "INSERT INTO stage_workflow_stage (
                    id, workspace_path_key, sort_order, enabled, required,
                    label, description, preferred_model_id
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    stage.id,
                    workspace_key,
                    sort_order as i64,
                    i64::from(stage.enabled),
                    i64::from(stage.required),
                    stage.label,
                    stage.description,
                    stage.preferred_model_id,
                ],
            )
            .context("insert stage workflow stage")?;
        for (skill_order, skill_id) in stage.skill_ids.iter().enumerate() {
            transaction
                .execute(
                    "INSERT INTO stage_workflow_stage_skill (
                        stage_id, workspace_path_key, sort_order, skill_id
                     ) VALUES (?1, ?2, ?3, ?4)",
                    params![stage.id, workspace_key, skill_order as i64, skill_id],
                )
                .context("insert stage workflow stage skill")?;
        }
    }
    Ok(())
}

/// Projects one workspace's state into the public snapshot shape, resolving
/// effective Model bindings and per-stage available Skills. Mirrors
/// `projectStageWorkflowSnapshot` in `src/domain/stageWorkflow.ts`.
fn project_snapshot(
    workspace_path: &str,
    state: &StageWorkflowStateDto,
    provider_snapshot: &ProviderModelSettingsSnapshot,
    skill_snapshot: &SkillLibrarySnapshot,
) -> Result<StageWorkflowSnapshotDto> {
    validate_state(state)?;
    let available_models = project_available_models(provider_snapshot)?;
    let default_model_id = provider_snapshot.default_model_id.clone();
    // An empty catalog (no Provider configured yet) is legal; the default is
    // only checked when Provider settings actually name one.
    if !default_model_id.is_empty()
        && !available_models
            .iter()
            .any(|model| model.id == default_model_id)
    {
        return validation("modelCatalog");
    }
    let available_model_ids: HashSet<&str> = available_models
        .iter()
        .map(|model| model.id.as_str())
        .collect();

    let available_skills = project_available_skills(skill_snapshot);
    let available_skill_ids: HashSet<&str> = available_skills
        .iter()
        .map(|skill| skill.id.as_str())
        .collect();
    let bound_skill_ids: HashSet<&str> = state
        .stages
        .iter()
        .flat_map(|stage| stage.skill_ids.iter().map(String::as_str))
        .collect();
    for skill_id in &bound_skill_ids {
        if !available_skill_ids.contains(skill_id) {
            return validation("skillIds");
        }
    }

    let stages = state
        .stages
        .iter()
        .map(|stage| {
            let preferred_available =
                available_model_ids.contains(stage.preferred_model_id.as_str());
            let effective_model_id = if preferred_available {
                stage.preferred_model_id.clone()
            } else {
                default_model_id.clone()
            };
            let model_binding_status = if preferred_available {
                "available".to_owned()
            } else {
                "fallback".to_owned()
            };
            // A Stage may bind any Skill not bound elsewhere, plus its own.
            let stage_available_skills = available_skills
                .iter()
                .filter(|skill| {
                    !bound_skill_ids.contains(skill.id.as_str())
                        || stage.skill_ids.iter().any(|id| id == &skill.id)
                })
                .cloned()
                .collect();
            ProjectedStageDefinitionDto {
                id: stage.id.clone(),
                enabled: stage.enabled,
                required: stage.required,
                label: stage.label.clone(),
                description: stage.description.clone(),
                preferred_model_id: stage.preferred_model_id.clone(),
                skill_ids: stage.skill_ids.clone(),
                effective_model_id,
                model_binding_status,
                available_skills: stage_available_skills,
            }
        })
        .collect();

    Ok(StageWorkflowSnapshotDto {
        workspace_path: workspace_path.to_owned(),
        revision: state.revision,
        model_catalog_revision: provider_snapshot.revision,
        skill_catalog_revision: skill_snapshot.catalog_revision,
        capabilities: StageWorkflowCapabilitiesDto::default(),
        default_model_id,
        available_models,
        available_skills,
        stages,
    })
}

/// Builds the flat list of enabled Model options across all enabled providers.
fn project_available_models(
    provider_snapshot: &ProviderModelSettingsSnapshot,
) -> Result<Vec<ModelOptionDto>> {
    let models = provider_snapshot
        .providers
        .iter()
        .flat_map(|provider| {
            provider
                .models
                .iter()
                .filter(|model| model.enabled)
                .map(|model| ModelOptionDto {
                    id: model.id.clone(),
                    provider_id: provider.id.clone(),
                    label: model.label.clone(),
                    description: model.description.clone(),
                })
        })
        .collect::<Vec<_>>();
    let mut seen = HashSet::new();
    for model in &models {
        validate_identifier(&model.id, MAX_STAGE_MODEL_ID_LENGTH, "modelCatalog")?;
        validate_identifier(
            &model.provider_id,
            MAX_STAGE_MODEL_ID_LENGTH,
            "modelCatalog",
        )?;
        if !seen.insert(model.id.as_str()) {
            return validation("modelCatalog");
        }
    }
    Ok(models)
}

/// Projects the Skill catalog into the Stage option shape.
fn project_available_skills(skill_snapshot: &SkillLibrarySnapshot) -> Vec<SkillOptionDto> {
    skill_snapshot
        .skills
        .iter()
        .map(|skill| SkillOptionDto {
            id: skill.id.clone(),
            name: skill.name.clone(),
            description: skill.description.clone(),
            enabled: skill.enabled,
            health: skill.health.to_owned(),
        })
        .collect()
}

/// Validates the optimistic-lock revision trio (workflow + model catalog +
/// skill catalog) against the caller's expectations.
fn assert_revisions(
    state: &StageWorkflowStateDto,
    provider_snapshot: &ProviderModelSettingsSnapshot,
    skill_snapshot: &SkillLibrarySnapshot,
    base: &StageWorkflowMutationBase,
) -> Result<()> {
    if state.revision != base.expected_revision {
        return validation("expectedRevision");
    }
    if provider_snapshot.revision != base.expected_model_catalog_revision {
        return validation("expectedModelCatalogRevision");
    }
    if skill_snapshot.catalog_revision != base.expected_skill_catalog_revision {
        return validation("expectedSkillCatalogRevision");
    }
    Ok(())
}

/// Validates the high-level state invariants: positive revision, Stage count
/// within bound, unique Stage IDs, and per-Stage field shape.
fn validate_state(state: &StageWorkflowStateDto) -> Result<()> {
    if state.revision < 1 || state.stages.len() > MAX_STAGE_WORKFLOW_STAGES {
        return validation("snapshot");
    }
    let mut stage_ids = HashSet::new();
    for stage in &state.stages {
        validate_stage_definition(stage)?;
        if !stage_ids.insert(stage.id.as_str()) {
            return validation("stageId");
        }
    }
    Ok(())
}

/// Validates a stored Stage definition's field shape (IDs/text/lengths/Skills).
fn validate_stage_definition(stage: &StageDefinitionDto) -> Result<()> {
    validate_identifier(&stage.id, MAX_STAGE_ID_LENGTH, "stageId")?;
    validate_required_text(&stage.label, MAX_STAGE_LABEL_LENGTH, "label")?;
    validate_optional_text(
        &stage.description,
        MAX_STAGE_DESCRIPTION_LENGTH,
        "description",
    )?;
    // An unbound preferred Model ("") is legal: Stages seeded before any
    // Provider exists have nothing to point at yet.
    if !stage.preferred_model_id.is_empty() {
        validate_identifier(
            &stage.preferred_model_id,
            MAX_STAGE_MODEL_ID_LENGTH,
            "preferredModelId",
        )?;
    }
    validate_skill_ids(&stage.skill_ids)
}

/// Validates a mutation's shared base fields and per-variant payload shape
/// before any state is read or written.
fn validate_mutation_shape(mutation: &StageWorkflowMutationDto) -> Result<()> {
    let base = mutation.base();
    if base.workspace_path.trim().is_empty() {
        return validation("workspacePath");
    }
    if base.expected_revision < 1 {
        return validation("expectedRevision");
    }
    if base.expected_model_catalog_revision < 1 {
        return validation("expectedModelCatalogRevision");
    }
    if base.expected_skill_catalog_revision < 1 {
        return validation("expectedSkillCatalogRevision");
    }
    match mutation {
        StageWorkflowMutationDto::CreateStage { stage, .. } => validate_stage_definition(stage),
        StageWorkflowMutationDto::UpdateStage {
            stage_id,
            label,
            description,
            preferred_model_id,
            skill_ids,
            ..
        } => {
            validate_identifier(stage_id, MAX_STAGE_ID_LENGTH, "stageId")?;
            validate_required_text(label, MAX_STAGE_LABEL_LENGTH, "label")?;
            validate_optional_text(description, MAX_STAGE_DESCRIPTION_LENGTH, "description")?;
            validate_identifier(
                preferred_model_id,
                MAX_STAGE_MODEL_ID_LENGTH,
                "preferredModelId",
            )?;
            validate_skill_ids(skill_ids)
        }
        StageWorkflowMutationDto::RemoveStage { stage_id, .. }
        | StageWorkflowMutationDto::ToggleStage { stage_id, .. }
        | StageWorkflowMutationDto::SetStageRequired { stage_id, .. }
        | StageWorkflowMutationDto::ReorderStage { stage_id, .. } => {
            validate_identifier(stage_id, MAX_STAGE_ID_LENGTH, "stageId")
        }
    }
}

fn validate_restore_input(input: &RestoreStageWorkflowDefaultsRequest) -> Result<()> {
    if input.workspace_path.trim().is_empty() {
        return validation("workspacePath");
    }
    if input.expected_revision < 1 {
        return validation("expectedRevision");
    }
    if input.expected_model_catalog_revision < 1 {
        return validation("expectedModelCatalogRevision");
    }
    if input.expected_skill_catalog_revision < 1 {
        return validation("expectedSkillCatalogRevision");
    }
    Ok(())
}

/// Validates that every preferred Model and bound Skill referenced by the next
/// state is present in the current catalogs.
fn validate_references(
    state: &StageWorkflowStateDto,
    provider_snapshot: &ProviderModelSettingsSnapshot,
    skill_snapshot: &SkillLibrarySnapshot,
) -> Result<()> {
    let model_ids: HashSet<&str> = provider_snapshot
        .providers
        .iter()
        .flat_map(|provider| provider.models.iter().filter(|model| model.enabled))
        .map(|model| model.id.as_str())
        .collect();
    if model_ids.is_empty()
        && state
            .stages
            .iter()
            .any(|stage| !stage.preferred_model_id.is_empty())
    {
        return validation("modelCatalog");
    }
    let skill_ids: HashSet<&str> = skill_snapshot
        .skills
        .iter()
        .map(|skill| skill.id.as_str())
        .collect();
    for stage in &state.stages {
        if !stage.preferred_model_id.is_empty()
            && !model_ids.contains(stage.preferred_model_id.as_str())
        {
            return validation("preferredModelId");
        }
        for skill_id in &stage.skill_ids {
            if !skill_ids.contains(skill_id.as_str()) {
                return validation("skillIds");
            }
        }
    }
    Ok(())
}

/// Applies one mutation to a cloned state. Reference validation happens after
/// the apply so create/update share one code path.
fn apply_mutation(
    state: &mut StageWorkflowStateDto,
    mutation: &StageWorkflowMutationDto,
) -> Result<()> {
    match mutation {
        StageWorkflowMutationDto::CreateStage { stage, .. } => {
            if state.stages.iter().any(|existing| existing.id == stage.id) {
                return validation("stageId");
            }
            if state.stages.len() >= MAX_STAGE_WORKFLOW_STAGES {
                return validation("stageId");
            }
            state.stages.push(stage.clone());
        }
        StageWorkflowMutationDto::UpdateStage {
            stage_id,
            label,
            description,
            preferred_model_id,
            skill_ids,
            ..
        } => {
            let target = require_stage_mut(state, stage_id)?;
            target.label = label.clone();
            target.description = description.clone();
            target.preferred_model_id = preferred_model_id.clone();
            target.skill_ids = skill_ids.clone();
        }
        StageWorkflowMutationDto::RemoveStage { stage_id, .. } => {
            require_stage(state, stage_id)?;
            state.stages.retain(|stage| &stage.id != stage_id);
        }
        StageWorkflowMutationDto::ToggleStage {
            stage_id, enabled, ..
        } => {
            require_stage_mut(state, stage_id)?.enabled = *enabled;
        }
        StageWorkflowMutationDto::SetStageRequired {
            stage_id, required, ..
        } => {
            require_stage_mut(state, stage_id)?.required = *required;
        }
        StageWorkflowMutationDto::ReorderStage {
            stage_id,
            target_index,
            ..
        } => {
            let from = state
                .stages
                .iter()
                .position(|stage| &stage.id == stage_id)
                .ok_or_else(stage_not_found)?;
            if *target_index < 0 || *target_index as usize >= MAX_STAGE_WORKFLOW_STAGES {
                return validation("targetIndex");
            }
            // Clamp into the current list so a large-but-valid index lands on
            // the end instead of panicking or leaving a gap.
            let to = (*target_index as usize).min(state.stages.len() - 1);
            let stage = state.stages.remove(from);
            state.stages.insert(to, stage);
        }
    }
    Ok(())
}

fn stage_not_found() -> ServiceError {
    ServiceError::not_found("stage_workflow_stage", "stage workflow stage was not found")
}

fn require_stage<'a>(
    state: &'a StageWorkflowStateDto,
    stage_id: &str,
) -> Result<&'a StageDefinitionDto> {
    Ok(state
        .stages
        .iter()
        .find(|stage| stage.id == stage_id)
        .ok_or_else(stage_not_found)?)
}

fn require_stage_mut<'a>(
    state: &'a mut StageWorkflowStateDto,
    stage_id: &str,
) -> Result<&'a mut StageDefinitionDto> {
    Ok(state
        .stages
        .iter_mut()
        .find(|stage| stage.id == stage_id)
        .ok_or_else(stage_not_found)?)
}

// ---------- validation primitives ----------

/// Validates a lowercase-leading identifier like `validate_agent_id` in
/// `agent_settings/store.rs`, using UTF-16 code-unit length to match JavaScript.
fn validate_identifier(value: &str, max_length: usize, field: &'static str) -> Result<()> {
    if value.is_empty()
        || value != value.trim()
        || utf16_len(value) > max_length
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
        return validation(field);
    }
    Ok(())
}

fn validate_required_text(value: &str, max_length: usize, field: &'static str) -> Result<()> {
    if value.is_empty() || value != value.trim() || utf16_len(value) > max_length {
        return validation(field);
    }
    Ok(())
}

fn validate_optional_text(value: &str, max_length: usize, field: &'static str) -> Result<()> {
    if value != value.trim() || utf16_len(value) > max_length {
        return validation(field);
    }
    Ok(())
}

fn validate_skill_ids(skill_ids: &[String]) -> Result<()> {
    if skill_ids.len() > MAX_STAGE_SKILL_BINDINGS {
        return validation("skillIds");
    }
    let mut seen = HashSet::new();
    for skill_id in skill_ids {
        validate_identifier(skill_id, MAX_STAGE_ID_LENGTH, "skillIds")?;
        if !seen.insert(skill_id.as_str()) {
            return validation("skillIds");
        }
    }
    Ok(())
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn validation<T>(field: &'static str) -> Result<T> {
    Err(ServiceError::validation(field, "stage workflow input is invalid").into())
}

#[cfg(test)]
mod tests {
    use anyhow::{Error, Result};
    use serde_json::json;
    use tempfile::TempDir;

    use super::{load_workflow, mutate_workflow, restore_defaults, StageWorkflowStore};
    use crate::{
        db::AppDatabase,
        services::{
            error::ServiceError,
            skill_library::store::SkillLibraryStore,
            stage_workflow::{
                LoadStageWorkflowRequest, RestoreStageWorkflowDefaultsRequest, StageDefinitionDto,
                StageWorkflowMutationDto, StageWorkflowSnapshotDto,
            },
        },
    };

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        skill_store: SkillLibraryStore,
        _store: StageWorkflowStore,
        workspace_path: String,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            let skill_store = SkillLibraryStore::new(db.data_dir());
            skill_store.initialize()?;
            let workspace_path = root.path().join("workspace");
            std::fs::create_dir_all(&workspace_path)?;
            Ok(Self {
                _root: root,
                db,
                skill_store,
                _store: StageWorkflowStore::new(),
                workspace_path: workspace_path.to_string_lossy().to_string(),
            })
        }

        fn load(&self) -> Result<StageWorkflowSnapshotDto> {
            load_workflow(&self.db, &self.skill_store, &self.workspace_path)
        }

        fn mutate(&self, mutation: StageWorkflowMutationDto) -> Result<StageWorkflowSnapshotDto> {
            mutate_workflow(&self.db, &self.skill_store, mutation)
        }

        fn restore(&self, revision: i64) -> Result<StageWorkflowSnapshotDto> {
            restore_defaults(
                &self.db,
                &self.skill_store,
                RestoreStageWorkflowDefaultsRequest {
                    workspace_path: self.workspace_path.clone(),
                    expected_revision: revision,
                    expected_model_catalog_revision: 1,
                    expected_skill_catalog_revision: 1,
                },
            )
        }
    }

    fn stage_ids(snapshot: &StageWorkflowSnapshotDto) -> Vec<&str> {
        snapshot
            .stages
            .iter()
            .map(|stage| stage.id.as_str())
            .collect()
    }

    fn assert_validation(error: &Error, expected_field: &str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == expected_field
            ),
            "expected validation error on {expected_field}, got {error:?}"
        );
    }

    fn assert_not_found(error: &Error, expected_resource: &str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::NotFound { resource, .. }) if *resource == expected_resource
            ),
            "expected not-found on {expected_resource}, got {error:?}"
        );
    }

    #[test]
    fn load_seeds_default_workflow_on_first_access() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(
            stage_ids(&snapshot),
            vec!["design", "research", "coding", "audit"]
        );
        let design = snapshot
            .stages
            .iter()
            .find(|stage| stage.id == "design")
            .expect("design stage");
        assert!(design.enabled);
        assert!(design.required);
        assert_eq!(design.effective_model_id, snapshot.default_model_id);
        assert_eq!(design.model_binding_status, "available");
        assert!(!snapshot.available_models.is_empty());

        let audit = snapshot
            .stages
            .iter()
            .find(|stage| stage.id == "audit")
            .expect("audit stage");
        assert!(!audit.enabled);
        assert!(!audit.required);
        Ok(())
    }

    #[test]
    fn create_stage_appends_and_bumps_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        let created = fixture.mutate(StageWorkflowMutationDto::CreateStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage: StageDefinitionDto {
                id: "review".to_owned(),
                enabled: true,
                required: false,
                label: "Review".to_owned(),
                description: "Final review.".to_owned(),
                preferred_model_id: "claude-sonnet".to_owned(),
                skill_ids: Vec::new(),
            },
        })?;
        assert_eq!(created.revision, 2);
        assert_eq!(
            stage_ids(&created),
            vec!["design", "research", "coding", "audit", "review"]
        );
        Ok(())
    }

    #[test]
    fn update_stage_changes_fields() -> Result<()> {
        let fixture = Fixture::new()?;
        let updated = fixture.mutate(StageWorkflowMutationDto::UpdateStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "design".to_owned(),
            label: "Plan".to_owned(),
            description: "Updated plan.".to_owned(),
            preferred_model_id: "gemini-pro".to_owned(),
            skill_ids: Vec::new(),
        })?;
        assert_eq!(updated.revision, 2);
        let design = updated
            .stages
            .iter()
            .find(|stage| stage.id == "design")
            .expect("design stage");
        assert_eq!(design.label, "Plan");
        assert_eq!(design.description, "Updated plan.");
        assert_eq!(design.preferred_model_id, "gemini-pro");
        Ok(())
    }

    #[test]
    fn remove_stage_deletes() -> Result<()> {
        let fixture = Fixture::new()?;
        let removed = fixture.mutate(StageWorkflowMutationDto::RemoveStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "research".to_owned(),
        })?;
        assert_eq!(removed.revision, 2);
        assert!(!stage_ids(&removed).contains(&"research"));
        Ok(())
    }

    #[test]
    fn toggle_and_set_required() -> Result<()> {
        let fixture = Fixture::new()?;
        let toggled = fixture.mutate(StageWorkflowMutationDto::ToggleStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "audit".to_owned(),
            enabled: true,
        })?;
        assert_eq!(toggled.revision, 2);
        let audit = toggled
            .stages
            .iter()
            .find(|stage| stage.id == "audit")
            .expect("audit stage");
        assert!(audit.enabled);

        let required = fixture.mutate(StageWorkflowMutationDto::SetStageRequired {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 2,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "research".to_owned(),
            required: true,
        })?;
        assert_eq!(required.revision, 3);
        let research = required
            .stages
            .iter()
            .find(|stage| stage.id == "research")
            .expect("research stage");
        assert!(research.required);
        Ok(())
    }

    #[test]
    fn reorder_stage_moves_position() -> Result<()> {
        let fixture = Fixture::new()?;
        let reordered = fixture.mutate(StageWorkflowMutationDto::ReorderStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "coding".to_owned(),
            target_index: 0,
        })?;
        assert_eq!(reordered.revision, 2);
        assert_eq!(
            stage_ids(&reordered),
            vec!["coding", "design", "research", "audit"]
        );

        let clamped = fixture.mutate(StageWorkflowMutationDto::ReorderStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 2,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "coding".to_owned(),
            target_index: 31,
        })?;
        assert_eq!(clamped.revision, 3);
        assert_eq!(
            clamped.stages.last().map(|stage| stage.id.as_str()),
            Some("coding")
        );
        Ok(())
    }

    #[test]
    fn no_op_mutation_does_not_bump_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load()?;
        let no_op = fixture.mutate(StageWorkflowMutationDto::ToggleStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "design".to_owned(),
            enabled: true,
        })?;
        assert_eq!(no_op.revision, 1);
        assert_eq!(no_op.stages.len(), initial.stages.len());

        let still_no_op = fixture
            .mutate(StageWorkflowMutationDto::UpdateStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage_id: "design".to_owned(),
                label: "Design".to_owned(),
                description: "Shape the implementation boundary before code changes begin."
                    .to_owned(),
                preferred_model_id: initial.default_model_id.clone(),
                skill_ids: Vec::new(),
            })
            .expect("identical update is a semantic no-op");
        assert_eq!(still_no_op.revision, 1);
        Ok(())
    }

    #[test]
    fn stale_revision_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let stale = fixture
            .mutate(StageWorkflowMutationDto::RemoveStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 99,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage_id: "research".to_owned(),
            })
            .expect_err("stale workflow revision must fail");
        assert_validation(&stale, "expectedRevision");

        let stale_models = fixture
            .mutate(StageWorkflowMutationDto::RemoveStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 99,
                expected_skill_catalog_revision: 1,
                stage_id: "research".to_owned(),
            })
            .expect_err("stale model catalog revision must fail");
        assert_validation(&stale_models, "expectedModelCatalogRevision");

        let stale_skills = fixture
            .mutate(StageWorkflowMutationDto::RemoveStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 99,
                stage_id: "research".to_owned(),
            })
            .expect_err("stale skill catalog revision must fail");
        assert_validation(&stale_skills, "expectedSkillCatalogRevision");

        let after = fixture.load()?;
        assert_eq!(after.revision, 1);
        assert_eq!(stage_ids(&after).len(), 4);
        Ok(())
    }

    #[test]
    fn restore_defaults_resets_to_four_stages() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.mutate(StageWorkflowMutationDto::CreateStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage: StageDefinitionDto {
                id: "extra".to_owned(),
                enabled: true,
                required: false,
                label: "Extra".to_owned(),
                description: "Extra stage.".to_owned(),
                preferred_model_id: "claude-sonnet".to_owned(),
                skill_ids: Vec::new(),
            },
        })?;
        let restored = fixture.restore(2)?;
        assert_eq!(restored.revision, 3);
        assert_eq!(
            stage_ids(&restored),
            vec!["design", "research", "coding", "audit"]
        );

        let restore_no_op = fixture.restore(3)?;
        assert_eq!(restore_no_op.revision, 3, "identical defaults are a no-op");
        Ok(())
    }

    #[test]
    fn invalid_model_reference_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let invalid = fixture
            .mutate(StageWorkflowMutationDto::CreateStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage: StageDefinitionDto {
                    id: "bad-model".to_owned(),
                    enabled: true,
                    required: false,
                    label: "Bad".to_owned(),
                    description: "Bad model.".to_owned(),
                    preferred_model_id: "does-not-exist".to_owned(),
                    skill_ids: Vec::new(),
                },
            })
            .expect_err("missing preferred model must fail reference check");
        assert_validation(&invalid, "preferredModelId");
        Ok(())
    }

    #[test]
    fn invalid_skill_reference_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let invalid = fixture
            .mutate(StageWorkflowMutationDto::CreateStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage: StageDefinitionDto {
                    id: "bad-skill".to_owned(),
                    enabled: true,
                    required: false,
                    label: "Bad".to_owned(),
                    description: "Bad skill.".to_owned(),
                    preferred_model_id: "claude-sonnet".to_owned(),
                    skill_ids: vec!["ghost-skill".to_owned()],
                },
            })
            .expect_err("missing skill must fail reference check");
        assert_validation(&invalid, "skillIds");
        Ok(())
    }

    #[test]
    fn persisted_state_survives_db_reopen() -> Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        let workspace_dir = root.path().join("workspace");
        std::fs::create_dir_all(&workspace_dir)?;
        let workspace_path = workspace_dir.to_string_lossy().to_string();
        {
            let db = AppDatabase::open_at(data_dir.clone())?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            let skill_store = SkillLibraryStore::new(db.data_dir());
            skill_store.initialize()?;
            mutate_workflow(
                &db,
                &skill_store,
                StageWorkflowMutationDto::CreateStage {
                    workspace_path: workspace_path.clone(),
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    expected_skill_catalog_revision: 1,
                    stage: StageDefinitionDto {
                        id: "qa".to_owned(),
                        enabled: true,
                        required: false,
                        label: "QA".to_owned(),
                        description: "QA stage.".to_owned(),
                        preferred_model_id: "claude-sonnet".to_owned(),
                        skill_ids: Vec::new(),
                    },
                },
            )?;
        }

        let reopened = AppDatabase::open_at(data_dir)?;
        let skill_store = SkillLibraryStore::new(reopened.data_dir());
        skill_store.initialize()?;
        let snapshot = load_workflow(&reopened, &skill_store, &workspace_path)?;
        assert_eq!(snapshot.revision, 2);
        assert!(stage_ids(&snapshot).contains(&"qa"));
        Ok(())
    }

    #[test]
    fn missing_stage_target_is_not_found() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let missing = fixture
            .mutate(StageWorkflowMutationDto::RemoveStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage_id: "ghost".to_owned(),
            })
            .expect_err("missing stage must fail");
        assert_not_found(&missing, "stage_workflow_stage");
        Ok(())
    }

    #[test]
    fn duplicate_stage_id_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let duplicate = fixture
            .mutate(StageWorkflowMutationDto::CreateStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage: StageDefinitionDto {
                    id: "design".to_owned(),
                    enabled: true,
                    required: false,
                    label: "Duplicate".to_owned(),
                    description: "Duplicate stage.".to_owned(),
                    preferred_model_id: "claude-sonnet".to_owned(),
                    skill_ids: Vec::new(),
                },
            })
            .expect_err("duplicate stage id must fail");
        assert_validation(&duplicate, "stageId");
        Ok(())
    }

    #[test]
    fn per_workspace_state_is_isolated() -> Result<()> {
        let fixture = Fixture::new()?;
        let first = fixture.load()?;
        assert_eq!(first.revision, 1);

        // A second workspace under the same DB seeds independently.
        let second_dir = fixture._root.path().join("workspace-2");
        std::fs::create_dir_all(&second_dir)?;
        let second_path = second_dir.to_string_lossy().to_string();
        let second = load_workflow(&fixture.db, &fixture.skill_store, &second_path)?;
        assert_eq!(second.revision, 1);
        assert_eq!(second.workspace_path, second_path);

        mutate_workflow(
            &fixture.db,
            &fixture.skill_store,
            StageWorkflowMutationDto::RemoveStage {
                workspace_path: second_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage_id: "design".to_owned(),
            },
        )?;
        let first_after = fixture.load()?;
        assert_eq!(first_after.revision, 1, "other workspace is untouched");
        assert_eq!(stage_ids(&first_after).len(), 4);
        Ok(())
    }

    #[test]
    fn mutation_input_decodes_camel_case_and_kebab_actions() -> Result<()> {
        let decoded: StageWorkflowMutationDto = serde_json::from_value(json!({
            "action": "toggle-stage",
            "workspacePath": "E:/repo",
            "expectedRevision": 1,
            "expectedModelCatalogRevision": 1,
            "expectedSkillCatalogRevision": 1,
            "stageId": "design",
            "enabled": false
        }))?;
        match decoded {
            StageWorkflowMutationDto::ToggleStage {
                stage_id, enabled, ..
            } => {
                assert_eq!(stage_id, "design");
                assert!(!enabled);
            }
            other => panic!("expected ToggleStage, got {other:?}"),
        }

        let create: StageWorkflowMutationDto = serde_json::from_value(json!({
            "action": "create-stage",
            "workspacePath": "E:/repo",
            "expectedRevision": 1,
            "expectedModelCatalogRevision": 1,
            "expectedSkillCatalogRevision": 1,
            "stage": {
                "id": "design",
                "enabled": true,
                "required": true,
                "label": "Design",
                "description": "",
                "preferredModelId": "claude-sonnet",
                "skillIds": []
            }
        }))?;
        assert!(matches!(
            create,
            StageWorkflowMutationDto::CreateStage { .. }
        ));
        Ok(())
    }

    #[test]
    fn snapshot_uses_camel_case_wire_shape() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        let wire = serde_json::to_value(&snapshot)?;
        assert_eq!(wire["modelCatalogRevision"], 1);
        assert_eq!(wire["skillCatalogRevision"], 1);
        assert_eq!(wire["capabilities"]["configuration"], "simulated");
        assert_eq!(wire["capabilities"]["skillBinding"], "simulated");
        assert_eq!(wire["capabilities"]["execution"], "unavailable");
        assert_eq!(wire["capabilities"]["persistence"], "config");
        assert_eq!(wire["capabilities"]["scope"], "workspace");
        assert_eq!(
            wire["stages"][0]["preferredModelId"],
            snapshot.default_model_id
        );
        assert!(wire.get("model_catalog_revision").is_none());
        Ok(())
    }

    #[test]
    fn utf16_label_limit_matches_typescript() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let oversized = fixture
            .mutate(StageWorkflowMutationDto::CreateStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage: StageDefinitionDto {
                    id: "utf16".to_owned(),
                    enabled: true,
                    required: false,
                    label: "\u{1F600}".repeat(41),
                    description: "UTF-16 bound.".to_owned(),
                    preferred_model_id: "claude-sonnet".to_owned(),
                    skill_ids: Vec::new(),
                },
            })
            .expect_err("UTF-16 label limit must match JavaScript");
        assert_validation(&oversized, "label");
        Ok(())
    }

    #[test]
    fn load_request_carries_workspace_path() -> Result<()> {
        let fixture = Fixture::new()?;
        let request = LoadStageWorkflowRequest {
            workspace_path: fixture.workspace_path.clone(),
        };
        assert_eq!(request.workspace_path, fixture.workspace_path);
        Ok(())
    }
}
