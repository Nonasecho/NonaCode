use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs::{self, Metadata},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, MutexGuard,
    },
};

use anyhow::{Context, Result};
use chrono::{SecondsFormat, Utc};
use rusqlite::{params, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};

use super::manifest_fs::{
    ensure_child_absent, read_bounded_manifest, replace_manifest_bytes, scan_manifest,
    validate_existing_direct_child, write_new_file, write_new_manifest,
};
use crate::{db::AppDatabase, services::error::ServiceError};

const SKILL_ROOT_DIR: &str = "skills";
const SKILL_PACKAGE_ROOT_DIR: &str = "skill-packages";
pub(super) const SKILL_MANIFEST_FILE: &str = "SKILL.md";
const MAX_SKILLS: usize = 100;
pub(super) const MAX_MANIFEST_BYTES: u64 = 24_000;
const MAX_ID_LENGTH: usize = 96;
const MAX_NAME_LENGTH: usize = 120;
const MAX_DESCRIPTION_LENGTH: usize = 600;
const MAX_VERSION_LENGTH: usize = 48;
const MAX_TAG_LENGTH: usize = 60;
const MAX_TAGS: usize = 12;
const MAX_DEPENDENCIES: usize = 12;

const DEFAULT_VERSION: &str = "1.0.0";
const DEFAULT_TAG: &str = "local";
const INVALID_VERSION: &str = "0.0.0";
const INVALID_TAG: &str = "invalid";
const INVALID_DESCRIPTION: &str = "This Skill cannot be used until its manifest is corrected.";

const INVALID_MANIFEST_DETAIL: &str = "Skill manifest is invalid or unavailable.";
const DUPLICATE_NAME_DETAIL: &str = "Skill name conflicts with another catalog entry.";
const DEPENDENCY_CYCLE_DETAIL: &str = "Skill dependency cycle detected.";
const VALIDATION_WARNING_DETAIL: &str = "Skill validation reported a warning.";
const VALIDATION_INVALID_DETAIL: &str = "Skill validation reported errors.";
const VALIDATION_MISSING_HEADING_MESSAGE: &str = "Skill Markdown requires a top-level heading.";
const VALIDATION_MISSING_INSTRUCTIONS_MESSAGE: &str =
    "Skill Markdown requires bounded instructions after its heading.";
const VALIDATION_FIXTURE_WARNING_MESSAGE: &str =
    "The deterministic Mock fixture marks this Skill for attention.";
const VALIDATION_FIXTURE_INVALID_MESSAGE: &str =
    "The deterministic Mock fixture marks this Skill invalid.";
const VALIDATION_FIXTURE_WARNING_MARKER: &str = "<!-- mock-validation:warning -->";
const VALIDATION_FIXTURE_INVALID_MARKER: &str = "<!-- mock-validation:invalid -->";

#[path = "catalog_sql.rs"]
mod catalog_sql;

use catalog_sql::*;


#[path = "store_ops.rs"]
mod ops;

#[derive(Debug, Clone)]





pub struct SkillLibraryStore {
    root: PathBuf,
    package_root: PathBuf,
    mutation_guard: Arc<Mutex<()>>,
    pub(super) next_mutation_id: Arc<AtomicU64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibrarySnapshot {
    pub catalog_revision: i64,
    pub capabilities: SkillLibraryCapabilities,
    pub skills: Vec<SkillLibraryItem>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryCapabilities {
    pub adapter: &'static str,
    pub persistence: &'static str,
    pub enablement: &'static str,
    pub preview: &'static str,
    pub import: &'static str,
    pub filesystem_access: &'static str,
    pub package_execution: &'static str,
    pub network_access: &'static str,
    pub authoring: &'static str,
    pub validation: &'static str,
    pub packaging: &'static str,
    pub stage_binding: &'static str,
    pub scope: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryItem {
    pub id: String,
    pub revision: i64,
    pub sort_order: i64,
    pub name: String,
    pub description: String,
    pub version: String,
    pub source: &'static str,
    pub enablement_policy: &'static str,
    pub enabled: bool,
    pub health: &'static str,
    pub health_detail: Option<String>,
    pub tags: Vec<String>,
    pub installed_at: String,
    pub updated_at: String,
    pub checked_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryEnablementInput {
    pub action: String,
    pub skill_id: String,
    pub expected_skill_revision: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryEnablementResult {
    pub action: String,
    pub catalog_revision: i64,
    pub skill: SkillLibraryItem,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryPreviewInput {
    pub skill_id: String,
    pub expected_skill_revision: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryPreview {
    pub skill_id: String,
    pub skill_revision: i64,
    pub name: String,
    pub description: String,
    pub version: String,
    pub markdown: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryImportInput {
    pub action: String,
    pub expected_catalog_revision: i64,
    pub source_path: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryImportResult {
    pub catalog_revision: i64,
    pub skill: SkillLibraryItem,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryCreateInput {
    pub action: String,
    pub expected_catalog_revision: i64,
    pub id: String,
    pub name: String,
    pub description: String,
    pub version: String,
    pub tags: Vec<String>,
    pub markdown: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryCreateResult {
    pub catalog_revision: i64,
    pub skill: SkillLibraryItem,
    pub preview: SkillLibraryPreview,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryValidationInput {
    pub action: String,
    pub skill_id: String,
    pub expected_skill_revision: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillValidationDiagnostic {
    pub severity: String,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillValidationReport {
    pub skill_id: String,
    pub skill_revision: i64,
    pub status: String,
    pub checked_at: String,
    pub diagnostics: Vec<SkillValidationDiagnostic>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryValidationResult {
    pub catalog_revision: i64,
    pub skill: SkillLibraryItem,
    pub preview: SkillLibraryPreview,
    pub report: SkillValidationReport,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryPackageInput {
    pub action: String,
    pub skill_id: String,
    pub expected_skill_revision: i64,
    pub expected_preview_revision: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillPackageArtifact {
    pub artifact_id: String,
    pub skill_id: String,
    pub skill_revision: i64,
    pub preview_revision: i64,
    pub name: String,
    pub format: &'static str,
    pub entry_count: i64,
    pub byte_count: i64,
    pub checksum: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryDeleteInput {
    pub action: String,
    pub skill_id: String,
    pub expected_catalog_revision: i64,
    pub expected_skill_revision: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryDeleteResult {
    pub catalog_revision: i64,
    pub removed_skill_id: String,
    pub removed_skill_revision: i64,
}

/// Registry mutation request shared with ClawHub (Task 8.3.1). Mirrors
/// `SkillLibraryRegistryMutationRequest` in src/mocks/MockSkillLibraryStore.ts:
/// `install` carries a generated Skill ID while `update`/`replace` carry the
/// installed target identity and expected revision.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryRegistryMutationRequest {
    pub action: String,
    pub expected_catalog_revision: i64,
    pub skill_id: Option<String>,
    pub expected_skill_revision: Option<i64>,
    pub generated_skill_id: Option<String>,
    pub candidate: SkillLibraryRegistryCandidate,
}

/// ClawHub-authored Skill candidate. Mirrors
/// `SkillLibraryRegistryCandidate` in src/mocks/MockSkillLibraryStore.ts; the
/// Markdown is always present because ClawHub detail content is required.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryRegistryCandidate {
    pub name: String,
    pub description: String,
    pub version: String,
    pub tags: Vec<String>,
    pub markdown: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLibraryRegistryMutationResult {
    pub action: String,
    pub catalog_revision: i64,
    pub skill: SkillLibraryItem,
    pub preview: SkillLibraryPreview,
}

#[derive(Debug, Clone)]
pub(super) struct ScannedSkill {
    pub(super) id: String,
    pub(super) fingerprint: String,
    pub(super) manifest: Option<SkillManifest>,
}

#[derive(Debug, Clone)]
pub(crate) struct SkillManifest {
    name: String,
    description: String,
    version: String,
    tags: Vec<String>,
    dependencies: Vec<String>,
    enabled_by_default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct StoredEntry {
    revision: i64,
    fingerprint: String,
    enabled: bool,
    source: String,
    installed_at: String,
    updated_at: String,
    validation_fingerprint: Option<String>,
    validation_status: Option<String>,
    validation_checked_at: Option<String>,
}

#[derive(Debug, Clone)]
struct ProjectedEntry {
    item: SkillLibraryItem,
    dependencies: Vec<String>,
}

pub(crate) struct ReconciledCatalog {
    catalog_revision: i64,
    entries: BTreeMap<String, StoredEntry>,
    projected: Vec<ProjectedEntry>,
}


#[path = "store_tail.rs"]
mod tail;
pub(crate) use self::tail::*;

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;









