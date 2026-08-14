// Task 6.2.1 establishes this enforcement API before the first gated consumer
// (terminal/tunnel gates and later pipeline consumers call it).
#[allow(dead_code)]
pub mod enforcement;
pub mod store;

use serde::{Deserialize, Serialize};

/// Maximum number of Stages one workspace policy may carry. Matches
/// `MAX_EXECUTION_POLICY_STAGES` in `src/domain/executionPolicy.ts`.
pub const MAX_EXECUTION_POLICY_STAGES: usize = 32;
pub(crate) const MAX_STAGE_ID_LENGTH: usize = 64;
pub(crate) const MAX_ALLOWED_OUTPUT_PATHS: usize = 24;
pub(crate) const MAX_ALLOWED_OUTPUT_PATH_LENGTH: usize = 512;

/// Isolation mode preference recorded per Stage. Purely declarative in this
/// slice: no worktree is created and no file is applied. Mirrors
/// `ExecutionIsolationMode` from `src/domain/executionPolicy.ts`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExecutionIsolationModeDto {
    Readonly,
    Worktree,
}

/// Apply policy preference recorded per Stage. Mirrors
/// `ExecutionApplyPolicy` from `src/domain/executionPolicy.ts`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExecutionApplyPolicyDto {
    None,
    Explicit,
    Auto,
}

/// Capabilities projected on every Execution Policy snapshot. Mirrors
/// `ExecutionPolicyCapabilities` from `src/domain/executionPolicy.ts` except
/// `persistence`, which is `"config"` here because the policy state is
/// persisted in the config database instead of session memory.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionPolicyCapabilitiesDto {
    pub configuration: &'static str,
    pub execution: &'static str,
    pub worktrees: &'static str,
    pub apply: &'static str,
    pub persistence: &'static str,
    pub scope: &'static str,
}

impl Default for ExecutionPolicyCapabilitiesDto {
    fn default() -> Self {
        Self {
            configuration: "simulated",
            execution: "unavailable",
            worktrees: "unavailable",
            apply: "unavailable",
            persistence: "config",
            scope: "workspace",
        }
    }
}

/// Explicit per-Stage execution policy preference. Mirrors
/// `StageExecutionPolicyPreference`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StageExecutionPolicyPreferenceDto {
    pub stage_id: String,
    pub mode: ExecutionIsolationModeDto,
    pub apply_policy: ExecutionApplyPolicyDto,
    pub allowed_output_paths: Vec<String>,
}

/// Projected Stage policy (snapshot shape). Extends the preference with the
/// Stage Workflow identity fields the caller needs to render one row.
/// Mirrors `ExecutionPolicyStage`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionPolicyStageDto {
    pub stage_id: String,
    pub mode: ExecutionIsolationModeDto,
    pub apply_policy: ExecutionApplyPolicyDto,
    pub allowed_output_paths: Vec<String>,
    pub stage_label: String,
    pub stage_enabled: bool,
    pub stage_required: bool,
}

/// Internal Execution Policy state (revision + materialized preferences).
/// Never serialized directly; only projected through
/// [`ExecutionPolicySnapshotDto`]. Mirrors `ExecutionPolicyState`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExecutionPolicyStateDto {
    pub revision: i64,
    pub preferences: Vec<StageExecutionPolicyPreferenceDto>,
}

/// Public Execution Policy snapshot returned by every command. Mirrors
/// `ExecutionPolicySnapshot`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionPolicySnapshotDto {
    pub workspace_path: String,
    pub revision: i64,
    pub stage_workflow_revision: i64,
    pub capabilities: ExecutionPolicyCapabilitiesDto,
    pub stages: Vec<ExecutionPolicyStageDto>,
}

/// Request payload for `execution_policy_load`. Mirrors
/// `LoadExecutionPolicyInput`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadExecutionPolicyRequest {
    pub workspace_path: String,
}

/// Request payload for `execution_policy_update_stage`. Mirrors
/// `UpdateStageExecutionPolicyInput`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStagePolicyRequest {
    pub workspace_path: String,
    pub expected_revision: i64,
    pub expected_stage_workflow_revision: i64,
    pub stage_id: String,
    pub mode: ExecutionIsolationModeDto,
    pub apply_policy: ExecutionApplyPolicyDto,
    pub allowed_output_paths: Vec<String>,
}

/// Request payload for `execution_policy_restore_defaults`. Mirrors
/// `RestoreExecutionPolicyDefaultsInput`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePolicyDefaultsRequest {
    pub workspace_path: String,
    pub expected_revision: i64,
    pub expected_stage_workflow_revision: i64,
}

/// Default preference applied when a Stage carries no explicit preference.
/// Mirrors `defaultStageExecutionPolicyPreference`.
pub(crate) fn default_stage_preference(stage_id: &str) -> StageExecutionPolicyPreferenceDto {
    StageExecutionPolicyPreferenceDto {
        stage_id: stage_id.to_owned(),
        mode: ExecutionIsolationModeDto::Readonly,
        apply_policy: ExecutionApplyPolicyDto::None,
        allowed_output_paths: Vec::new(),
    }
}

/// Default preferences seeded lazily on first workspace access and restored by
/// `restore_policy_defaults`. Mirrors `initialPolicyDefaults` in
/// `src/mocks/fixtures/executionCoordinationFixtures.ts` (coding records a
/// worktree/explicit preference with the src/tests allowlist; every other
/// default Stage stays readonly/none with no paths).
pub(crate) fn default_preferences() -> Vec<StageExecutionPolicyPreferenceDto> {
    vec![
        StageExecutionPolicyPreferenceDto {
            stage_id: "design".to_owned(),
            mode: ExecutionIsolationModeDto::Readonly,
            apply_policy: ExecutionApplyPolicyDto::None,
            allowed_output_paths: Vec::new(),
        },
        StageExecutionPolicyPreferenceDto {
            stage_id: "research".to_owned(),
            mode: ExecutionIsolationModeDto::Readonly,
            apply_policy: ExecutionApplyPolicyDto::None,
            allowed_output_paths: Vec::new(),
        },
        StageExecutionPolicyPreferenceDto {
            stage_id: "coding".to_owned(),
            mode: ExecutionIsolationModeDto::Worktree,
            apply_policy: ExecutionApplyPolicyDto::Explicit,
            allowed_output_paths: vec!["src/**".to_owned(), "tests/**".to_owned()],
        },
        StageExecutionPolicyPreferenceDto {
            stage_id: "audit".to_owned(),
            mode: ExecutionIsolationModeDto::Readonly,
            apply_policy: ExecutionApplyPolicyDto::None,
            allowed_output_paths: Vec::new(),
        },
    ]
}
