pub mod store;

use serde::{Deserialize, Serialize};

/// Maximum number of Stages a single workspace workflow may define. Matches
/// `MAX_STAGE_WORKFLOW_STAGES` in `src/domain/stageWorkflow.ts`.
pub const MAX_STAGE_WORKFLOW_STAGES: usize = 32;
/// Upper bound for a single Stage binding list, mirroring the TypeScript domain
/// (`MAX_STAGE_SKILL_BINDINGS`).
pub const MAX_STAGE_SKILL_BINDINGS: usize = 100;

pub(crate) const MAX_STAGE_ID_LENGTH: usize = 64;
pub(crate) const MAX_STAGE_LABEL_LENGTH: usize = 80;
pub(crate) const MAX_STAGE_DESCRIPTION_LENGTH: usize = 320;
pub(crate) const MAX_STAGE_MODEL_ID_LENGTH: usize = 96;

/// Capabilities projected on every Stage Workflow snapshot. Mirrors
/// `StageWorkflowCapabilities` from `src/domain/stageWorkflow.ts`; `persistence`
/// is `"config"` because Stage Workflow is persisted in the config database.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StageWorkflowCapabilitiesDto {
    pub configuration: &'static str,
    pub skill_binding: &'static str,
    pub execution: &'static str,
    pub persistence: &'static str,
    pub scope: &'static str,
}

impl Default for StageWorkflowCapabilitiesDto {
    fn default() -> Self {
        Self {
            configuration: "simulated",
            skill_binding: "simulated",
            execution: "unavailable",
            persistence: "config",
            scope: "workspace",
        }
    }
}

/// One Model option the workflow may bind a Stage to. Mirrors the
/// `id`/`providerId`/`label`/`description` shape of `StageModelOption`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelOptionDto {
    pub id: String,
    pub provider_id: String,
    pub label: String,
    pub description: String,
}

/// One Skill option the workflow may bind a Stage to. Mirrors the projected
/// `StageSkillOption` (`id`/`name`/`description`/`enabled`/`health`).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillOptionDto {
    pub id: String,
    pub name: String,
    pub description: String,
    pub enabled: bool,
    pub health: String,
}

/// Stored Stage definition (persisted shape). Mirrors `StoredStageDefinition`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StageDefinitionDto {
    pub id: String,
    pub enabled: bool,
    pub required: bool,
    pub label: String,
    pub description: String,
    pub preferred_model_id: String,
    pub skill_ids: Vec<String>,
}

/// Projected Stage definition (snapshot shape). Extends the stored fields with
/// the resolved `effective_model_id`, `model_binding_status`, and the Skills the
/// Stage may bind to. Mirrors `StageDefinition`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectedStageDefinitionDto {
    pub id: String,
    pub enabled: bool,
    pub required: bool,
    pub label: String,
    pub description: String,
    pub preferred_model_id: String,
    pub skill_ids: Vec<String>,
    pub effective_model_id: String,
    pub model_binding_status: String,
    pub available_skills: Vec<SkillOptionDto>,
}

/// Internal Stage Workflow state (revision + ordered Stages). Never serialized
/// directly; only projected through [`StageWorkflowSnapshotDto`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StageWorkflowStateDto {
    pub revision: i64,
    pub stages: Vec<StageDefinitionDto>,
}

/// Public Stage Workflow snapshot returned by every command. Mirrors
/// `StageWorkflowSnapshot`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StageWorkflowSnapshotDto {
    pub workspace_path: String,
    pub revision: i64,
    pub model_catalog_revision: i64,
    pub skill_catalog_revision: i64,
    pub capabilities: StageWorkflowCapabilitiesDto,
    pub default_model_id: String,
    pub available_models: Vec<ModelOptionDto>,
    pub available_skills: Vec<SkillOptionDto>,
    pub stages: Vec<ProjectedStageDefinitionDto>,
}

/// Request payload for `stage_workflow_load`. Mirrors `LoadStageWorkflowInput`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadStageWorkflowRequest {
    pub workspace_path: String,
}

/// Request payload for `stage_workflow_restore_defaults`. Mirrors
/// `RestoreStageWorkflowDefaultsInput`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreStageWorkflowDefaultsRequest {
    pub workspace_path: String,
    pub expected_revision: i64,
    pub expected_model_catalog_revision: i64,
    pub expected_skill_catalog_revision: i64,
}

/// Shared `workspacePath` + expected-revision fields carried by every mutation
/// variant. Kept as a struct for internal use; the wire shape flattens these
/// onto each variant (serde cannot `flatten` inside an internally-tagged enum).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageWorkflowMutationBase {
    pub workspace_path: String,
    pub expected_revision: i64,
    pub expected_model_catalog_revision: i64,
    pub expected_skill_catalog_revision: i64,
}

/// Stage Workflow mutation envelope. The `action` tag is kebab-cased and the
/// variant fields camel-cased to match the flat TypeScript input union in
/// `src/domain/stageWorkflow.ts`.
#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum StageWorkflowMutationDto {
    #[serde(rename = "create-stage")]
    CreateStage {
        workspace_path: String,
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        expected_skill_catalog_revision: i64,
        stage: StageDefinitionDto,
    },
    #[serde(rename = "update-stage")]
    UpdateStage {
        workspace_path: String,
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        expected_skill_catalog_revision: i64,
        stage_id: String,
        label: String,
        description: String,
        preferred_model_id: String,
        skill_ids: Vec<String>,
    },
    #[serde(rename = "remove-stage")]
    RemoveStage {
        workspace_path: String,
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        expected_skill_catalog_revision: i64,
        stage_id: String,
    },
    #[serde(rename = "toggle-stage")]
    ToggleStage {
        workspace_path: String,
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        expected_skill_catalog_revision: i64,
        stage_id: String,
        enabled: bool,
    },
    #[serde(rename = "set-stage-required")]
    SetStageRequired {
        workspace_path: String,
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        expected_skill_catalog_revision: i64,
        stage_id: String,
        required: bool,
    },
    #[serde(rename = "reorder-stage")]
    ReorderStage {
        workspace_path: String,
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        expected_skill_catalog_revision: i64,
        stage_id: String,
        target_index: i64,
    },
}

impl StageWorkflowMutationDto {
    /// Extracts the shared optimistic-lock fields from any variant.
    pub(crate) fn base(&self) -> StageWorkflowMutationBase {
        let (workspace_path, revision, model_revision, skill_revision) = match self {
            Self::CreateStage {
                workspace_path,
                expected_revision,
                expected_model_catalog_revision,
                expected_skill_catalog_revision,
                ..
            }
            | Self::UpdateStage {
                workspace_path,
                expected_revision,
                expected_model_catalog_revision,
                expected_skill_catalog_revision,
                ..
            }
            | Self::RemoveStage {
                workspace_path,
                expected_revision,
                expected_model_catalog_revision,
                expected_skill_catalog_revision,
                ..
            }
            | Self::ToggleStage {
                workspace_path,
                expected_revision,
                expected_model_catalog_revision,
                expected_skill_catalog_revision,
                ..
            }
            | Self::SetStageRequired {
                workspace_path,
                expected_revision,
                expected_model_catalog_revision,
                expected_skill_catalog_revision,
                ..
            }
            | Self::ReorderStage {
                workspace_path,
                expected_revision,
                expected_model_catalog_revision,
                expected_skill_catalog_revision,
                ..
            } => (
                workspace_path.clone(),
                *expected_revision,
                *expected_model_catalog_revision,
                *expected_skill_catalog_revision,
            ),
        };
        StageWorkflowMutationBase {
            workspace_path,
            expected_revision: revision,
            expected_model_catalog_revision: model_revision,
            expected_skill_catalog_revision: skill_revision,
        }
    }
}

/// Default 4-stage fixture seeded lazily on first workspace access and restored
/// by `restore_defaults`. Mirrors `initialStageWorkflowFixture` in
/// `src/mocks/fixtures/stageWorkflowFixtures.ts` with `preferred_model_id`
/// resolved to the catalog default Model at seed time.
pub(crate) fn default_stages(default_model_id: &str) -> Vec<StageDefinitionDto> {
    vec![
        StageDefinitionDto {
            id: "design".to_owned(),
            enabled: true,
            required: true,
            label: "Design".to_owned(),
            description: "Shape the implementation boundary before code changes begin.".to_owned(),
            preferred_model_id: default_model_id.to_owned(),
            skill_ids: Vec::new(),
        },
        StageDefinitionDto {
            id: "research".to_owned(),
            enabled: true,
            required: false,
            label: "Research".to_owned(),
            description: "Collect source-backed evidence for uncertain technical choices."
                .to_owned(),
            preferred_model_id: default_model_id.to_owned(),
            skill_ids: Vec::new(),
        },
        StageDefinitionDto {
            id: "coding".to_owned(),
            enabled: true,
            required: true,
            label: "Coding".to_owned(),
            description: "Implement the approved scope and its focused tests.".to_owned(),
            preferred_model_id: default_model_id.to_owned(),
            skill_ids: Vec::new(),
        },
        StageDefinitionDto {
            id: "audit".to_owned(),
            enabled: false,
            required: false,
            label: "Audit".to_owned(),
            description: "Review behavior, regressions, and completion evidence.".to_owned(),
            preferred_model_id: default_model_id.to_owned(),
            skill_ids: Vec::new(),
        },
    ]
}
