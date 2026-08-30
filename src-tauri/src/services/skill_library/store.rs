use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs::{self, File, Metadata},
    io::{Read, Write},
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

use crate::{db::AppDatabase, services::error::ServiceError};

const SKILL_ROOT_DIR: &str = "skills";
const SKILL_PACKAGE_ROOT_DIR: &str = "skill-packages";
const SKILL_MANIFEST_FILE: &str = "SKILL.md";
const MAX_SKILLS: usize = 100;
const MAX_MANIFEST_BYTES: u64 = 24_000;
const MAX_ID_LENGTH: usize = 96;
const MAX_NAME_LENGTH: usize = 120;
const MAX_DESCRIPTION_LENGTH: usize = 600;
const MAX_VERSION_LENGTH: usize = 48;
const MAX_TAG_LENGTH: usize = 60;
const MAX_TAGS: usize = 12;
const MAX_DEPENDENCIES: usize = 12;
const MAX_STAGING_ATTEMPTS: usize = 128;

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

#[derive(Debug, Clone)]
pub struct SkillLibraryStore {
    root: PathBuf,
    package_root: PathBuf,
    mutation_guard: Arc<Mutex<()>>,
    next_mutation_id: Arc<AtomicU64>,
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
struct ScannedSkill {
    id: String,
    fingerprint: String,
    manifest: Option<SkillManifest>,
}

#[derive(Debug, Clone)]
struct SkillManifest {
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

struct ReconciledCatalog {
    catalog_revision: i64,
    entries: BTreeMap<String, StoredEntry>,
    projected: Vec<ProjectedEntry>,
}

impl SkillLibraryStore {
    pub fn new(data_dir: impl AsRef<Path>) -> Self {
        Self {
            root: data_dir.as_ref().join(SKILL_ROOT_DIR),
            package_root: data_dir.as_ref().join(SKILL_PACKAGE_ROOT_DIR),
            mutation_guard: Arc::new(Mutex::new(())),
            next_mutation_id: Arc::new(AtomicU64::new(1)),
        }
    }

    /// Creates the app-owned catalog root and proves it is a real, readable
    /// directory. The root is code-owned; IPC callers cannot supply a path.
    pub fn initialize(&self) -> Result<()> {
        self.ensure_root()?;
        self.ensure_package_root()?;
        fs::read_dir(&self.root).context("read Skill catalog root")?;
        fs::read_dir(&self.package_root).context("read Skill package root")?;
        Ok(())
    }

    pub fn load(&self, db: &AppDatabase) -> Result<SkillLibrarySnapshot> {
        let _catalog_guard = self.lock_catalog()?;
        let scanned = self.scan()?;
        let now = now_iso();
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill catalog reconciliation")?;
            let reconciled = reconcile(&transaction, &scanned, &now)?;
            transaction
                .commit()
                .context("commit Skill catalog reconciliation")?;
            Ok(SkillLibrarySnapshot {
                catalog_revision: reconciled.catalog_revision,
                capabilities: tauri_capabilities(),
                skills: reconciled
                    .projected
                    .into_iter()
                    .map(|entry| entry.item)
                    .collect(),
            })
        })
    }

    pub fn set_enablement(
        &self,
        db: &AppDatabase,
        input: SkillLibraryEnablementInput,
    ) -> Result<SkillLibraryEnablementResult> {
        validate_enablement_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let next_enabled = input.action == "enable";
        let scanned = self.scan()?;
        let now = now_iso();
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill enablement transaction")?;
            let mut reconciled = reconcile(&transaction, &scanned, &now)?;
            let target = find_projected(&reconciled.projected, &input.skill_id)?.clone();
            if target.item.revision != input.expected_skill_revision {
                return validation("expectedSkillRevision");
            }
            if target.item.enabled == next_enabled || target.item.health == "invalid" {
                return validation("action");
            }
            check_dependency_guard(&reconciled.projected, &target, next_enabled)?;

            let stored = reconciled
                .entries
                .get_mut(&input.skill_id)
                .ok_or_else(|| ServiceError::not_found("skill", "Skill state is missing"))?;
            stored.enabled = next_enabled;
            stored.revision += 1;
            // `updated_at` stays on the last reconciled filesystem observation so
            // the contract's enablement merge sees stable `updatedAt`/`checkedAt`
            // metadata; the enablement change itself is carried by `revision`.
            persist_entry(&transaction, &input.skill_id, stored)?;

            reconciled.projected = project_entries(&scanned, &reconciled.entries);
            let skill = find_projected(&reconciled.projected, &input.skill_id)?
                .item
                .clone();
            transaction
                .commit()
                .context("commit Skill enablement transaction")?;
            Ok(SkillLibraryEnablementResult {
                action: input.action,
                catalog_revision: reconciled.catalog_revision,
                skill,
            })
        })
    }

    /// Reads the on-disk `SKILL.md` for one skill and returns a bounded preview.
    /// No writes, no config touch, no reconciliation. A broken manifest yields
    /// `markdown: None` rather than an error so the UI can still show metadata.
    pub fn load_preview(
        &self,
        db: &AppDatabase,
        input: SkillLibraryPreviewInput,
    ) -> Result<SkillLibraryPreview> {
        validate_preview_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let scanned = self.scan()?;
        let now = now_iso();
        let snapshot = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill preview reconciliation")?;
            let reconciled = reconcile(&transaction, &scanned, &now)?;
            transaction
                .commit()
                .context("commit Skill preview reconciliation")?;
            Ok::<_, anyhow::Error>(reconciled)
        })?;
        let target = find_projected(&snapshot.projected, &input.skill_id)?;
        if target.item.revision != input.expected_skill_revision {
            return validation("expectedSkillRevision");
        }
        // Re-read the manifest bytes for the preview through the same direct-child
        // and no-link checks used by mutations. The preview never exposes a path.
        let canonical_root = self.canonical_skill_root()?;
        let markdown = self
            .read_owned_manifest(&canonical_root, &input.skill_id)
            .ok()
            .and_then(|bytes| std::str::from_utf8(&bytes).ok().map(str::to_owned))
            .filter(|text| parse_manifest(text).is_some());
        Ok(SkillLibraryPreview {
            skill_id: target.item.id.clone(),
            skill_revision: target.item.revision,
            name: target.item.name.clone(),
            description: target.item.description.clone(),
            version: target.item.version.clone(),
            markdown,
        })
    }

    /// Renders a strict, scanner-valid manifest and publishes it through an
    /// app-owned staging directory. The process-local catalog guard intentionally
    /// spans only bounded local I/O plus the config transitions so concurrent
    /// commands cannot observe a half-published Skill.
    pub fn create_skill(
        &self,
        db: &AppDatabase,
        input: SkillLibraryCreateInput,
    ) -> Result<SkillLibraryCreateResult> {
        validate_create_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let manifest_bytes = render_canonical_manifest(&input)?;
        let canonical_root = self.canonical_skill_root()?;

        let initial = self.reconcile_current(db, "create preflight")?;
        check_create_preconditions(&initial, &input)?;
        let staging = self.create_staging_directory(&canonical_root, "skill-create")?;
        let destination = canonical_root.join(&input.id);
        let mut published = false;
        let result = (|| -> Result<SkillLibraryCreateResult> {
            write_new_manifest(&staging, &manifest_bytes)?;

            // Reconcile once more immediately before publication. This catches
            // catalog changes made outside this process while the bounded staging
            // write was in progress without exposing any filesystem details.
            let current = self.reconcile_current(db, "create publish preflight")?;
            check_create_preconditions(&current, &input)?;
            ensure_child_absent(&destination, "id")?;
            self.publish_staged_directory(&canonical_root, &staging, &destination)?;
            published = true;

            let now = now_iso();
            db.with_config_mut(|connection| {
                let transaction = connection
                    .transaction()
                    .context("start Skill create catalog reconciliation")?;
                let scanned = self.scan()?;
                let reconciled = reconcile(&transaction, &scanned, &now)?;
                let skill = find_projected(&reconciled.projected, &input.id)?
                    .item
                    .clone();
                transaction
                    .commit()
                    .context("commit Skill create catalog reconciliation")?;
                Ok(SkillLibraryCreateResult {
                    catalog_revision: reconciled.catalog_revision,
                    skill: skill.clone(),
                    // The create correspondence contract deliberately returns the
                    // authored body. Subsequent previews return canonical SKILL.md.
                    preview: SkillLibraryPreview {
                        skill_id: skill.id,
                        skill_revision: skill.revision,
                        name: skill.name,
                        description: skill.description,
                        version: skill.version,
                        markdown: Some(input.markdown.clone()),
                    },
                })
            })
        })();

        match result {
            Ok(result) => Ok(result),
            Err(error) => {
                if published {
                    self.cleanup_owned_directory(
                        &canonical_root,
                        &destination,
                        "create-compensation",
                    );
                } else {
                    self.cleanup_owned_directory(&canonical_root, &staging, "create-staging");
                }
                Err(error)
            }
        }
    }

    /// Runs structural validation over the current persisted manifest. Only the
    /// code-owned status/fingerprint/timestamp are retained; authored Markdown
    /// and diagnostic payloads remain on disk and never enter config state.
    pub fn validate_skill(
        &self,
        db: &AppDatabase,
        input: SkillLibraryValidationInput,
    ) -> Result<SkillLibraryValidationResult> {
        validate_validation_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let canonical_root = self.canonical_skill_root()?;
        let manifest_bytes = self.read_owned_manifest(&canonical_root, &input.skill_id)?;
        let manifest_text = std::str::from_utf8(&manifest_bytes)
            .map_err(|_| validation::<()>("manifest").unwrap_err())?
            .to_owned();
        if parse_manifest(&manifest_text).is_none() {
            return validation("manifest");
        }
        let observed_fingerprint = fingerprint(&manifest_bytes);
        let diagnostics = derive_validation_diagnostics(&manifest_text);
        let status = validation_status(&diagnostics);
        let scanned = self.scan()?;
        let now = now_iso();

        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill validation transaction")?;
            let mut reconciled = reconcile(&transaction, &scanned, &now)?;
            let target = find_projected(&reconciled.projected, &input.skill_id)?.clone();
            if target.item.revision != input.expected_skill_revision {
                return validation("expectedSkillRevision");
            }
            let scanned_target = scanned
                .iter()
                .find(|candidate| candidate.id == input.skill_id)
                .ok_or_else(|| ServiceError::not_found("skill", "requested Skill was not found"))?;
            if scanned_target.manifest.is_none()
                || scanned_target.fingerprint != observed_fingerprint
            {
                return validation("manifest");
            }

            // A previous invalid manual validation must not prevent a corrected
            // body from being validated again. All other inherent/dependency
            // health conditions remain guards because the result contract maps a
            // validation status to exactly one projected health state.
            let mut baseline_entries = reconciled.entries.clone();
            if let Some(entry) = baseline_entries.get_mut(&input.skill_id) {
                entry.validation_fingerprint = None;
                entry.validation_status = None;
                entry.validation_checked_at = None;
            }
            let baseline = project_entries(&scanned, &baseline_entries);
            if find_projected(&baseline, &input.skill_id)?.item.health != "ready" {
                return validation("skill");
            }

            let stored = reconciled
                .entries
                .get_mut(&input.skill_id)
                .ok_or_else(|| ServiceError::not_found("skill", "Skill state is missing"))?;
            if stored.fingerprint != observed_fingerprint {
                return validation("expectedSkillRevision");
            }
            stored.revision += 1;
            stored.updated_at = now.clone();
            stored.validation_fingerprint = Some(observed_fingerprint.clone());
            stored.validation_status = Some(status.to_owned());
            stored.validation_checked_at = Some(now.clone());
            if status == "invalid" {
                stored.enabled = false;
            }
            persist_entry(&transaction, &input.skill_id, stored)?;

            reconciled.projected = project_entries(&scanned, &reconciled.entries);
            let skill = find_projected(&reconciled.projected, &input.skill_id)?
                .item
                .clone();
            let report = SkillValidationReport {
                skill_id: skill.id.clone(),
                skill_revision: skill.revision,
                status: status.to_owned(),
                checked_at: now.clone(),
                diagnostics,
            };
            transaction
                .commit()
                .context("commit Skill validation transaction")?;
            Ok(SkillLibraryValidationResult {
                catalog_revision: reconciled.catalog_revision,
                preview: SkillLibraryPreview {
                    skill_id: skill.id.clone(),
                    skill_revision: skill.revision,
                    name: skill.name.clone(),
                    description: skill.description.clone(),
                    version: skill.version.clone(),
                    markdown: Some(manifest_text.clone()),
                },
                skill,
                report,
            })
        })
    }

    /// Writes a directory package below the app-owned package root. The wire
    /// result intentionally carries metadata only; no artifact path is exposed.
    pub fn package_skill(
        &self,
        db: &AppDatabase,
        input: SkillLibraryPackageInput,
    ) -> Result<SkillPackageArtifact> {
        validate_package_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let canonical_root = self.canonical_skill_root()?;
        let canonical_package_root = self.canonical_package_root()?;
        let scanned = self.scan()?;
        let now = now_iso();
        let catalog = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill package reconciliation")?;
            let reconciled = reconcile(&transaction, &scanned, &now)?;
            transaction
                .commit()
                .context("commit Skill package reconciliation")?;
            Ok::<_, anyhow::Error>(reconciled)
        })?;
        let target = find_projected(&catalog.projected, &input.skill_id)?.clone();
        if target.item.revision != input.expected_skill_revision {
            return validation("expectedSkillRevision");
        }
        if input.expected_preview_revision != target.item.revision || target.item.health != "ready"
        {
            return validation("skill");
        }
        let manifest_bytes = self.read_owned_manifest(&canonical_root, &input.skill_id)?;
        let manifest_text = std::str::from_utf8(&manifest_bytes)
            .map_err(|_| validation::<()>("manifest").unwrap_err())?;
        if parse_manifest(manifest_text).is_none() {
            return validation("manifest");
        }
        let stored = catalog
            .entries
            .get(&input.skill_id)
            .ok_or_else(|| ServiceError::not_found("skill", "Skill state is missing"))?;
        if fingerprint(&manifest_bytes) != stored.fingerprint {
            return validation("expectedSkillRevision");
        }

        let artifact_id = self.next_artifact_id(&canonical_package_root)?;
        let destination = canonical_package_root.join(&artifact_id);
        let staging = self.create_staging_directory(&canonical_package_root, "skill-package")?;
        let artifact = SkillPackageArtifact {
            artifact_id,
            skill_id: target.item.id.clone(),
            skill_revision: target.item.revision,
            preview_revision: input.expected_preview_revision,
            name: format!(
                "{}-{}.local-skill-directory",
                target.item.id, target.item.version
            ),
            format: "local-skill-directory",
            entry_count: 1,
            byte_count: manifest_bytes.len() as i64,
            checksum: fingerprint(&manifest_bytes),
            created_at: now,
        };
        let result = (|| -> Result<()> {
            let package_skill_directory = staging.join(&target.item.id);
            fs::create_dir(&package_skill_directory).context("create Skill package directory")?;
            validate_existing_direct_child(&staging, &package_skill_directory, "package")?;
            write_new_manifest(&package_skill_directory, &manifest_bytes)?;
            ensure_child_absent(&destination, "package")?;
            self.publish_staged_directory(&canonical_package_root, &staging, &destination)
        })();
        if let Err(error) = result {
            self.cleanup_owned_directory(&canonical_package_root, &staging, "package-staging");
            return Err(error);
        }
        Ok(artifact)
    }

    /// Removes a user-controlled local/imported Skill only after the on-disk
    /// member has moved out of the scanner root. Config failure restores that
    /// code-owned staging directory where possible; package artifacts stay put.
    pub fn delete_skill(
        &self,
        db: &AppDatabase,
        input: SkillLibraryDeleteInput,
    ) -> Result<SkillLibraryDeleteResult> {
        validate_delete_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let canonical_root = self.canonical_skill_root()?;
        let scanned = self.scan()?;
        let now = now_iso();
        let catalog = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill delete preflight reconciliation")?;
            let reconciled = reconcile(&transaction, &scanned, &now)?;
            transaction
                .commit()
                .context("commit Skill delete preflight reconciliation")?;
            Ok::<_, anyhow::Error>(reconciled)
        })?;
        if catalog.catalog_revision != input.expected_catalog_revision {
            return validation("expectedCatalogRevision");
        }
        let target = find_projected(&catalog.projected, &input.skill_id)?.clone();
        if target.item.revision != input.expected_skill_revision {
            return validation("expectedSkillRevision");
        }
        let stored = catalog
            .entries
            .get(&input.skill_id)
            .ok_or_else(|| ServiceError::not_found("skill", "Skill state is missing"))?;
        if !matches!(stored.source.as_str(), "local" | "imported")
            || target.item.enablement_policy != "user-controlled"
        {
            return validation("source");
        }
        if catalog.projected.iter().any(|candidate| {
            candidate.item.id != input.skill_id && candidate.dependencies.contains(&input.skill_id)
        }) {
            return validation("dependency");
        }
        // Active-pipeline Stage→Skill binding check (Task 2.3.3 P0): refuse
        // to delete a Skill still referenced by a running Stage. Mirrors
        // Mock `MockSkillLibraryService.deleteSkill` ordering — dependency
        // check (cheap, in-process) runs first; the cross-DB binding query
        // only runs when the in-catalog graph is clean.
        let bindings = crate::services::skill_library::bindings::find_active_skill_bindings(
            db,
            &input.skill_id,
        )?;
        if let Some(detail) =
            crate::services::skill_library::bindings::format_skill_binding_error(&bindings)
        {
            return Err(ServiceError::validation("skill", detail).into());
        }

        let source = self.owned_skill_directory(&canonical_root, &input.skill_id)?;
        let deletion_staging = self.next_available_child_path(&canonical_root, "skill-delete")?;
        fs::rename(&source, &deletion_staging).context("stage Skill deletion")?;
        if let Err(error) =
            validate_existing_direct_child(&canonical_root, &deletion_staging, "skill")
        {
            self.restore_deleted_directory(&canonical_root, &deletion_staging, &source);
            return Err(error);
        }

        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill delete catalog reconciliation")?;
            let re_scanned = self.scan()?;
            let reconciled = reconcile(&transaction, &re_scanned, &now)?;
            if reconciled.entries.contains_key(&input.skill_id) {
                return validation("skill");
            }
            transaction
                .commit()
                .context("commit Skill delete catalog reconciliation")?;
            Ok::<_, anyhow::Error>(SkillLibraryDeleteResult {
                catalog_revision: reconciled.catalog_revision,
                removed_skill_id: input.skill_id.clone(),
                removed_skill_revision: input.expected_skill_revision,
            })
        });
        match result {
            Ok(result) => {
                self.cleanup_owned_directory(&canonical_root, &deletion_staging, "delete-staging");
                Ok(result)
            }
            Err(error) => {
                self.restore_deleted_directory(&canonical_root, &deletion_staging, &source);
                Err(error)
            }
        }
    }

    /// Validates and atomically installs a local Skill source (directory or
    /// single `.md` file) into `~/.nonacode/skills/<id>/SKILL.md`, then lets
    /// `load()` reconcile. Rejects id/name collisions, traversal, symlinks,
    /// oversized manifests, and invalid frontmatter without partial writes.
    pub fn import_skill(
        &self,
        db: &AppDatabase,
        input: SkillLibraryImportInput,
    ) -> Result<SkillLibraryImportResult> {
        validate_import_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let (skill_id, manifest_bytes) = read_import_source(&input.source_path)?;
        let manifest_text = std::str::from_utf8(&manifest_bytes)
            .map_err(|_| validation::<()>("manifest").unwrap_err())?;
        let manifest = parse_manifest(manifest_text)
            .ok_or_else(|| validation::<()>("manifest").unwrap_err())?;
        if manifest
            .dependencies
            .iter()
            .any(|dependency| dependency == &skill_id)
        {
            return validation("manifest");
        }

        let canonical_root = self.canonical_skill_root()?;
        let destination = canonical_root.join(&skill_id);
        let initial = self.reconcile_current(db, "import preflight")?;
        check_import_preconditions(&initial, &input, &skill_id, &manifest)?;
        ensure_child_absent(&destination, "sourcePath")?;

        let staging = self.create_staging_directory(&canonical_root, "skill-import")?;
        let mut published = false;
        let result = (|| -> Result<SkillLibraryImportResult> {
            write_new_manifest(&staging, &manifest_bytes)?;
            let current = self.reconcile_current(db, "import publish preflight")?;
            check_import_preconditions(&current, &input, &skill_id, &manifest)?;
            ensure_child_absent(&destination, "sourcePath")?;
            self.publish_staged_directory(&canonical_root, &staging, &destination)?;
            published = true;

            let now = now_iso();
            db.with_config_mut(|connection| {
                let transaction = connection
                    .transaction()
                    .context("start Skill import catalog reconciliation")?;
                let re_scanned = self.scan()?;
                let mut reconciled = reconcile(&transaction, &re_scanned, &now)?;
                let entry = reconciled
                    .entries
                    .get_mut(&skill_id)
                    .ok_or_else(|| ServiceError::not_found("skill", "Skill state is missing"))?;
                entry.source = "imported".to_owned();
                persist_entry(&transaction, &skill_id, entry)?;
                reconciled.projected = project_entries(&re_scanned, &reconciled.entries);
                let skill = find_projected(&reconciled.projected, &skill_id)?
                    .item
                    .clone();
                transaction
                    .commit()
                    .context("commit Skill import catalog reconciliation")?;
                Ok(SkillLibraryImportResult {
                    catalog_revision: reconciled.catalog_revision,
                    skill,
                })
            })
        })();
        match result {
            Ok(result) => Ok(result),
            Err(error) => {
                if published {
                    self.cleanup_owned_directory(
                        &canonical_root,
                        &destination,
                        "import-compensation",
                    );
                } else {
                    self.cleanup_owned_directory(&canonical_root, &staging, "import-staging");
                }
                Err(error)
            }
        }
    }

    /// ClawHub registry mutation (Task 8.3.1). Installs a new ClawHub Skill,
    /// updates an existing ClawHub Skill, or replaces a same-named non-ClawHub
    /// Skill with a ClawHub copy. Mirrors
    /// `MockSkillLibraryStore.beginRegistryMutation`/`completeRegistryMutation`
    /// against the real filesystem catalog + config state:
    ///
    /// - `install` publishes a new `skills/<generated-id>/SKILL.md` (catalog
    ///   revision bumps on membership change), the new Skill is `clawhub` /
    ///   `user-controlled` / disabled.
    /// - `update` rewrites the manifest of an existing `clawhub` Skill in place
    ///   (entry revision bumps, catalog revision stays).
    /// - `replace` rewrites the manifest of a same-named non-ClawHub Skill and
    ///   flips its stored source to `clawhub`, disables it, and resets
    ///   `installedAt` (entry revision bumps, catalog revision stays).
    ///
    /// Writes are staged and atomically published; every failure path removes
    /// the published directory (install) or restores the previous manifest
    /// (update/replace) so no half-published Skill is observable.
    pub fn registry_mutation(
        &self,
        db: &AppDatabase,
        request: SkillLibraryRegistryMutationRequest,
    ) -> Result<SkillLibraryRegistryMutationResult> {
        validate_registry_request(&request)?;
        let _catalog_guard = self.lock_catalog()?;
        let now = now_iso();
        match request.action.as_str() {
            "install" => self.registry_install(db, &request, &now),
            "update" => self.registry_update(db, &request, &now, false),
            "replace" => self.registry_update(db, &request, &now, true),
            _ => validation("action"),
        }
    }

    fn registry_install(
        &self,
        db: &AppDatabase,
        request: &SkillLibraryRegistryMutationRequest,
        now: &str,
    ) -> Result<SkillLibraryRegistryMutationResult> {
        let generated_skill_id = request.generated_skill_id.clone().ok_or_else(|| {
            ServiceError::validation("skillId", "ClawHub install requires a generated Skill ID")
        })?;
        if validate_skill_id(&generated_skill_id).is_err() {
            return validation("skillId");
        }
        let canonical_root = self.canonical_skill_root()?;
        let destination = canonical_root.join(&generated_skill_id);
        let initial = self.reconcile_current(db, "registry install preflight")?;
        check_registry_install_preconditions(&initial, request, &generated_skill_id)?;
        let manifest_bytes = render_registry_manifest(request)?;
        let staging = self.create_staging_directory(&canonical_root, "skill-registry")?;
        let mut published = false;
        let result = (|| -> Result<SkillLibraryRegistryMutationResult> {
            write_new_manifest(&staging, &manifest_bytes)?;
            let current = self.reconcile_current(db, "registry install publish preflight")?;
            check_registry_install_preconditions(&current, request, &generated_skill_id)?;
            ensure_child_absent(&destination, "skillId")?;
            self.publish_staged_directory(&canonical_root, &staging, &destination)?;
            published = true;

            let snapshot = db.with_config_mut(|connection| {
                let transaction = connection
                    .transaction()
                    .context("start ClawHub registry install reconciliation")?;
                let scanned = self.scan()?;
                let mut reconciled = reconcile(&transaction, &scanned, now)?;
                // Re-validate the name graph immediately before commit so a
                // same-named Skill published concurrently is never shadowed.
                if reconciled.projected.iter().any(|entry| {
                    entry.item.id != generated_skill_id
                        && normalize_name(&entry.item.name)
                            == normalize_name(request.candidate.name.as_str())
                }) {
                    return validation("skillId");
                }
                let stored = reconciled
                    .entries
                    .get_mut(&generated_skill_id)
                    .ok_or_else(|| {
                        ServiceError::not_found("skill", "ClawHub Skill state is missing")
                    })?;
                stored.source = "clawhub".to_owned();
                persist_entry(&transaction, &generated_skill_id, stored)?;
                reconciled.projected = project_entries(&scanned, &reconciled.entries);
                let skill = find_projected(&reconciled.projected, &generated_skill_id)?
                    .item
                    .clone();
                transaction
                    .commit()
                    .context("commit ClawHub registry install reconciliation")?;
                Ok::<_, anyhow::Error>(SkillLibraryRegistryMutationResult {
                    action: "install".to_owned(),
                    catalog_revision: reconciled.catalog_revision,
                    preview: SkillLibraryPreview {
                        skill_id: skill.id.clone(),
                        skill_revision: skill.revision,
                        name: skill.name.clone(),
                        description: skill.description.clone(),
                        version: skill.version.clone(),
                        markdown: Some(request.candidate.markdown.clone()),
                    },
                    skill,
                })
            })?;
            Ok(snapshot)
        })();
        match result {
            Ok(result) => Ok(result),
            Err(error) => {
                if published {
                    self.cleanup_owned_directory(
                        &canonical_root,
                        &destination,
                        "registry-install-compensation",
                    );
                } else {
                    self.cleanup_owned_directory(
                        &canonical_root,
                        &staging,
                        "registry-install-staging",
                    );
                }
                Err(error)
            }
        }
    }

    fn registry_update(
        &self,
        db: &AppDatabase,
        request: &SkillLibraryRegistryMutationRequest,
        now: &str,
        replacing: bool,
    ) -> Result<SkillLibraryRegistryMutationResult> {
        let skill_id = request.skill_id.clone().ok_or_else(|| {
            ServiceError::validation("skillId", "ClawHub mutation requires a target Skill ID")
        })?;
        if validate_skill_id(&skill_id).is_err() {
            return validation("skillId");
        }
        let canonical_root = self.canonical_skill_root()?;
        let directory = self.owned_skill_directory(&canonical_root, &skill_id)?;
        let previous_manifest = self.read_owned_manifest(&canonical_root, &skill_id)?;
        let current = self.reconcile_current(db, "registry mutation preflight")?;
        check_registry_update_preconditions(&current, request, &skill_id, replacing)?;
        let manifest_bytes = render_registry_manifest(request)?;
        let manifest_path = directory.join(SKILL_MANIFEST_FILE);
        let staging = directory.join(format!(
            ".manifest-{}",
            self.next_mutation_id.fetch_add(1, Ordering::Relaxed)
        ));
        write_new_file(&staging, &manifest_bytes).context("stage ClawHub registry manifest")?;
        let published =
            fs::rename(&staging, &manifest_path).context("publish ClawHub registry manifest");
        if let Err(error) = published {
            let _ = fs::remove_file(&staging);
            return Err(error);
        }
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start ClawHub registry mutation reconciliation")?;
            if read_catalog_revision(&transaction)? != request.expected_catalog_revision {
                return validation("expectedCatalogRevision");
            }
            let scanned = self.scan()?;
            let mut reconciled = reconcile(&transaction, &scanned, now)?;
            let stored = reconciled.entries.get_mut(&skill_id).ok_or_else(|| {
                ServiceError::not_found("skill", "ClawHub Skill state is missing")
            })?;
            stored.source = "clawhub".to_owned();
            if replacing {
                stored.enabled = false;
                stored.installed_at = now.to_owned();
            }
            persist_entry(&transaction, &skill_id, stored)?;
            reconciled.projected = project_entries(&scanned, &reconciled.entries);
            let skill = find_projected(&reconciled.projected, &skill_id)?
                .item
                .clone();
            transaction
                .commit()
                .context("commit ClawHub registry mutation reconciliation")?;
            Ok::<_, anyhow::Error>(SkillLibraryRegistryMutationResult {
                action: request.action.clone(),
                catalog_revision: reconciled.catalog_revision,
                preview: SkillLibraryPreview {
                    skill_id: skill.id.clone(),
                    skill_revision: skill.revision,
                    name: skill.name.clone(),
                    description: skill.description.clone(),
                    version: skill.version.clone(),
                    markdown: Some(request.candidate.markdown.clone()),
                },
                skill,
            })
        });
        match result {
            Ok(result) => Ok(result),
            Err(error) => {
                let _ = replace_manifest_bytes(&directory, &previous_manifest);
                Err(error)
            }
        }
    }

    fn lock_catalog(&self) -> Result<MutexGuard<'_, ()>> {
        self.mutation_guard.lock().map_err(|_| {
            ServiceError::conflict(
                "skill_library",
                "Skill catalog mutation state is unavailable",
            )
            .into()
        })
    }

    fn reconcile_current(
        &self,
        db: &AppDatabase,
        operation: &'static str,
    ) -> Result<ReconciledCatalog> {
        let scanned = self.scan()?;
        let now = now_iso();
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .with_context(|| format!("start Skill {operation} catalog reconciliation"))?;
            let reconciled = reconcile(&transaction, &scanned, &now)?;
            transaction
                .commit()
                .with_context(|| format!("commit Skill {operation} catalog reconciliation"))?;
            Ok::<_, anyhow::Error>(reconciled)
        })
    }

    fn canonical_skill_root(&self) -> Result<PathBuf> {
        self.ensure_root()?;
        let canonical = fs::canonicalize(&self.root).context("canonicalize Skill catalog root")?;
        let metadata =
            fs::symlink_metadata(&canonical).context("inspect canonical Skill catalog root")?;
        validate_real_directory(&metadata)?;
        Ok(canonical)
    }

    fn canonical_package_root(&self) -> Result<PathBuf> {
        self.ensure_package_root()?;
        let canonical =
            fs::canonicalize(&self.package_root).context("canonicalize Skill package root")?;
        let metadata =
            fs::symlink_metadata(&canonical).context("inspect canonical Skill package root")?;
        validate_real_directory(&metadata)?;
        Ok(canonical)
    }

    fn create_staging_directory(
        &self,
        canonical_root: &Path,
        prefix: &'static str,
    ) -> Result<PathBuf> {
        for _ in 0..MAX_STAGING_ATTEMPTS {
            let candidate = self.next_available_child_path(canonical_root, prefix)?;
            match fs::create_dir(&candidate) {
                Ok(()) => {
                    validate_existing_direct_child(canonical_root, &candidate, "skill")?;
                    return fs::canonicalize(&candidate)
                        .context("canonicalize Skill staging directory");
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => {
                    return Err(anyhow::Error::new(error).context("create Skill staging directory"))
                }
            }
        }
        Err(ServiceError::conflict(
            "skill_library",
            "Unable to create a Skill staging directory",
        )
        .into())
    }

    fn next_available_child_path(
        &self,
        canonical_root: &Path,
        prefix: &'static str,
    ) -> Result<PathBuf> {
        for _ in 0..MAX_STAGING_ATTEMPTS {
            let sequence = self.next_mutation_id.fetch_add(1, Ordering::Relaxed);
            let candidate = canonical_root.join(format!(".{prefix}-{sequence}"));
            match fs::symlink_metadata(&candidate) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(candidate),
                Ok(_) => continue,
                Err(error) => {
                    return Err(anyhow::Error::new(error).context("inspect Skill staging target"));
                }
            }
        }
        Err(ServiceError::conflict(
            "skill_library",
            "Unable to reserve a Skill staging directory",
        )
        .into())
    }

    fn next_artifact_id(&self, canonical_package_root: &Path) -> Result<String> {
        for _ in 0..MAX_STAGING_ATTEMPTS {
            let sequence = self.next_mutation_id.fetch_add(1, Ordering::Relaxed);
            let artifact_id = format!("skill-package-{sequence}");
            let candidate = canonical_package_root.join(&artifact_id);
            match fs::symlink_metadata(candidate) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    return Ok(artifact_id)
                }
                Ok(_) => continue,
                Err(error) => {
                    return Err(anyhow::Error::new(error).context("inspect Skill package target"))
                }
            }
        }
        Err(ServiceError::conflict(
            "skill_library",
            "Unable to reserve a Skill package artifact",
        )
        .into())
    }

    fn owned_skill_directory(&self, canonical_root: &Path, skill_id: &str) -> Result<PathBuf> {
        validate_skill_id(skill_id)?;
        let directory = canonical_root.join(skill_id);
        validate_existing_direct_child(canonical_root, &directory, "skill")?;
        Ok(directory)
    }

    fn read_owned_manifest(&self, canonical_root: &Path, skill_id: &str) -> Result<Vec<u8>> {
        let directory = self.owned_skill_directory(canonical_root, skill_id)?;
        let manifest_path = directory.join(SKILL_MANIFEST_FILE);
        let metadata = fs::symlink_metadata(&manifest_path).map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                validation::<()>("manifest").unwrap_err()
            } else {
                anyhow::Error::new(error).context("inspect Skill manifest")
            }
        })?;
        if !metadata.is_file() || is_link_like(&metadata) || metadata.len() > MAX_MANIFEST_BYTES {
            return validation("manifest");
        }
        let canonical_manifest =
            fs::canonicalize(&manifest_path).context("canonicalize Skill manifest")?;
        if canonical_manifest.strip_prefix(&directory).is_err()
            || canonical_manifest.strip_prefix(canonical_root).is_err()
        {
            return validation("manifest");
        }
        read_bounded_manifest(&canonical_manifest, &metadata)
            .ok_or_else(|| validation::<Vec<u8>>("manifest").unwrap_err())
    }

    fn publish_staged_directory(
        &self,
        canonical_root: &Path,
        staging: &Path,
        destination: &Path,
    ) -> Result<()> {
        validate_existing_direct_child(canonical_root, staging, "skill")?;
        ensure_child_absent(destination, "skill")?;
        fs::rename(staging, destination).context("publish staged Skill directory")?;
        Ok(())
    }

    fn cleanup_owned_directory(
        &self,
        canonical_root: &Path,
        directory: &Path,
        operation: &'static str,
    ) {
        let exists = match fs::symlink_metadata(directory) {
            Ok(_) => true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            Err(_) => {
                tracing::warn!(
                    target: "skill_library",
                    operation,
                    status = "cleanup_inspection_failed",
                );
                return;
            }
        };
        if exists && remove_owned_directory(canonical_root, directory, "skill").is_err() {
            tracing::warn!(
                target: "skill_library",
                operation,
                status = "cleanup_failed",
            );
        }
    }

    fn restore_deleted_directory(&self, canonical_root: &Path, staging: &Path, destination: &Path) {
        let restored = (|| -> Result<()> {
            validate_existing_direct_child(canonical_root, staging, "skill")?;
            ensure_child_absent(destination, "skill")?;
            fs::rename(staging, destination).context("restore staged Skill deletion")?;
            validate_existing_direct_child(canonical_root, destination, "skill")
        })();
        if restored.is_err() {
            tracing::warn!(
                target: "skill_library",
                operation = "delete-compensation",
                status = "restore_failed",
            );
        }
    }

    fn ensure_root(&self) -> Result<()> {
        match fs::symlink_metadata(&self.root) {
            Ok(metadata) => validate_real_directory(&metadata),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir_all(&self.root).context("create Skill catalog root")?;
                let metadata = fs::symlink_metadata(&self.root)
                    .context("inspect created Skill catalog root")?;
                validate_real_directory(&metadata)
            }
            Err(error) => Err(anyhow::Error::new(error).context("inspect Skill catalog root")),
        }
    }

    fn ensure_package_root(&self) -> Result<()> {
        match fs::symlink_metadata(&self.package_root) {
            Ok(metadata) => validate_real_directory(&metadata),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir_all(&self.package_root).context("create Skill package root")?;
                let metadata = fs::symlink_metadata(&self.package_root)
                    .context("inspect created Skill package root")?;
                validate_real_directory(&metadata)
            }
            Err(error) => Err(anyhow::Error::new(error).context("inspect Skill package root")),
        }
    }

    /// Reads at most [`MAX_SKILLS`] direct children in deterministic name order.
    /// Candidate names are collected into a bounded set so a hostile directory
    /// with many entries cannot grow the scan beyond the catalog limit.
    fn scan(&self) -> Result<Vec<ScannedSkill>> {
        self.ensure_root()?;
        let canonical_root =
            fs::canonicalize(&self.root).context("canonicalize Skill catalog root")?;
        let mut candidates = BTreeSet::<String>::new();
        for entry in fs::read_dir(&self.root).context("read Skill catalog root")? {
            let Ok(entry) = entry else { continue };
            let name = entry.file_name();
            let Some(id) = name.to_str() else { continue };
            if validate_skill_id(id).is_err() {
                continue;
            }
            candidates.insert(id.to_owned());
            if candidates.len() > MAX_SKILLS {
                let last = candidates
                    .iter()
                    .next_back()
                    .cloned()
                    .unwrap_or_else(|| id.to_owned());
                candidates.remove(&last);
            }
        }

        let mut scanned = Vec::with_capacity(candidates.len());
        for id in candidates {
            let path = self.root.join(&id);
            let Ok(metadata) = fs::symlink_metadata(&path) else {
                continue;
            };
            if validate_real_directory(&metadata).is_err() {
                continue;
            }
            let Ok(directory) = fs::canonicalize(&path) else {
                continue;
            };
            if directory.strip_prefix(&canonical_root).is_err() {
                continue;
            }
            scanned.push(scan_manifest(&id, &canonical_root, &directory));
        }
        tracing::info!(
            target: "skill_library",
            operation = "scan",
            item_count = scanned.len(),
            status = "completed",
        );
        Ok(scanned)
    }
}

fn ensure_child_absent(path: &Path, field: &'static str) -> Result<()> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Ok(_) => validation(field),
        Err(error) => Err(anyhow::Error::new(error).context("inspect Skill child target")),
    }
}

/// Checks that an existing candidate is a real direct child of a canonical,
/// app-owned root. This prevents cleanup/rename paths from ever targeting the
/// root itself, a nested directory, or a reparse point.
fn validate_existing_direct_child(
    root: &Path,
    candidate: &Path,
    field: &'static str,
) -> Result<()> {
    let root_metadata = fs::symlink_metadata(root).context("inspect Skill operation root")?;
    validate_real_directory(&root_metadata)?;
    let metadata = fs::symlink_metadata(candidate).context("inspect Skill operation target")?;
    if !metadata.is_dir() || is_link_like(&metadata) {
        return validation(field);
    }
    let canonical = fs::canonicalize(candidate).context("canonicalize Skill operation target")?;
    let relative = canonical
        .strip_prefix(root)
        .map_err(|_| validation::<()>(field).unwrap_err())?;
    let mut components = relative.components();
    if !matches!(components.next(), Some(std::path::Component::Normal(_)))
        || components.next().is_some()
    {
        return validation(field);
    }
    Ok(())
}

/// `remove_dir_all` is used only after the direct-child/no-link validation
/// above. Nested links are removed as links; the helper never follows or removes
/// an app root or an arbitrary caller-provided path.
fn remove_owned_directory(root: &Path, directory: &Path, field: &'static str) -> Result<()> {
    validate_existing_direct_child(root, directory, field)?;
    fs::remove_dir_all(directory).context("remove app-owned Skill directory")
}

/// Projects one candidate directory into a scanned entry. Every failure mode
/// yields an entry without a manifest so a single broken Skill stays isolated;
/// the synthetic fingerprint keeps its persisted revision stable until the
/// failure mode or the file content actually changes.
fn scan_manifest(id: &str, canonical_root: &Path, directory: &Path) -> ScannedSkill {
    let unreadable = |reason: &str| ScannedSkill {
        id: id.to_owned(),
        fingerprint: fingerprint(format!("{id}\u{0}{reason}").as_bytes()),
        manifest: None,
    };
    let manifest_path = directory.join(SKILL_MANIFEST_FILE);
    let metadata = match fs::symlink_metadata(&manifest_path) {
        Ok(value) if value.is_file() && !is_link_like(&value) => value,
        _ => return unreadable("missing-or-linked"),
    };
    if metadata.len() > MAX_MANIFEST_BYTES {
        return unreadable("oversized");
    }
    let canonical = match fs::canonicalize(&manifest_path) {
        Ok(value) if value.strip_prefix(canonical_root).is_ok() => value,
        _ => return unreadable("outside-root"),
    };
    let Some(bytes) = read_bounded_manifest(&canonical, &metadata) else {
        return unreadable("unreadable");
    };
    let fingerprint = fingerprint(&bytes);
    let manifest = std::str::from_utf8(&bytes).ok().and_then(parse_manifest);
    ScannedSkill {
        id: id.to_owned(),
        fingerprint,
        manifest,
    }
}

/// Opens the manifest and revalidates the observed metadata against the opened
/// handle before reading. The read itself is capped independently of the
/// reported size so a file growing during the scan cannot exceed the bound.
fn read_bounded_manifest(path: &Path, observed: &Metadata) -> Option<Vec<u8>> {
    let mut file = File::open(path).ok()?;
    let opened = file.metadata().ok()?;
    if !opened.is_file() || opened.len() != observed.len() || opened.len() > MAX_MANIFEST_BYTES {
        return None;
    }
    let mut bytes = Vec::with_capacity(opened.len() as usize);
    let read = Read::by_ref(&mut file)
        .take(MAX_MANIFEST_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if read as u64 > MAX_MANIFEST_BYTES {
        return None;
    }
    Some(bytes)
}

fn write_new_manifest(directory: &Path, bytes: &[u8]) -> Result<()> {
    if bytes.is_empty() || bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return validation("manifest");
    }
    let path = directory.join(SKILL_MANIFEST_FILE);
    let mut file = File::options()
        .write(true)
        .create_new(true)
        .open(path)
        .context("create staged Skill manifest")?;
    file.write_all(bytes)
        .context("write staged Skill manifest")?;
    file.sync_all().context("sync staged Skill manifest")?;
    Ok(())
}

fn read_import_source(source_path: &str) -> Result<(String, Vec<u8>)> {
    let supplied = Path::new(source_path);
    let supplied_metadata = fs::symlink_metadata(supplied).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            validation::<()>("sourcePath").unwrap_err()
        } else {
            anyhow::Error::new(error).context("inspect Skill import source")
        }
    })?;
    if is_link_like(&supplied_metadata) {
        return validation("sourcePath");
    }
    let source = fs::canonicalize(supplied).context("resolve Skill import source")?;
    let source_metadata =
        fs::symlink_metadata(&source).context("inspect resolved Skill import source")?;
    if is_link_like(&source_metadata) {
        return validation("sourcePath");
    }
    if source_metadata.is_file() {
        let file_name = source
            .file_stem()
            .and_then(|name| name.to_str())
            .ok_or_else(|| validation::<()>("sourcePath").unwrap_err())?;
        if validate_skill_id(file_name).is_err() {
            return validation("sourcePath");
        }
        if source_metadata.len() > MAX_MANIFEST_BYTES {
            return validation("manifest");
        }
        let bytes = read_bounded_manifest(&source, &source_metadata)
            .ok_or_else(|| validation::<Vec<u8>>("manifest").unwrap_err())?;
        return Ok((file_name.to_owned(), bytes));
    }
    if !source_metadata.is_dir() {
        return validation("sourcePath");
    }
    let skill_id = source
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| validation::<()>("sourcePath").unwrap_err())?;
    if validate_skill_id(skill_id).is_err() {
        return validation("sourcePath");
    }
    let manifest_path = source.join(SKILL_MANIFEST_FILE);
    let manifest_metadata = fs::symlink_metadata(&manifest_path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            validation::<()>("manifest").unwrap_err()
        } else {
            anyhow::Error::new(error).context("inspect Skill import manifest")
        }
    })?;
    if !manifest_metadata.is_file()
        || is_link_like(&manifest_metadata)
        || manifest_metadata.len() > MAX_MANIFEST_BYTES
    {
        return validation("manifest");
    }
    let canonical_manifest =
        fs::canonicalize(&manifest_path).context("canonicalize Skill import manifest")?;
    if canonical_manifest.strip_prefix(&source).is_err() {
        return validation("sourcePath");
    }
    let bytes = read_bounded_manifest(&canonical_manifest, &manifest_metadata)
        .ok_or_else(|| validation::<Vec<u8>>("manifest").unwrap_err())?;
    Ok((skill_id.to_owned(), bytes))
}

fn render_canonical_manifest(input: &SkillLibraryCreateInput) -> Result<Vec<u8>> {
    let mut manifest = String::with_capacity(input.markdown.len() + 256);
    manifest.push_str("---\nname: \"");
    manifest.push_str(&input.name);
    manifest.push_str("\"\ndescription: \"");
    manifest.push_str(&input.description);
    manifest.push_str("\"\nversion: \"");
    manifest.push_str(&input.version);
    manifest.push_str("\"\ntags: [");
    for (index, tag) in input.tags.iter().enumerate() {
        if index > 0 {
            manifest.push_str(", ");
        }
        manifest.push('"');
        manifest.push_str(tag);
        manifest.push('"');
    }
    manifest.push_str("]\nenabled-by-default: false\n---\n");
    manifest.push_str(&input.markdown);
    if manifest.len() as u64 > MAX_MANIFEST_BYTES || parse_manifest(&manifest).is_none() {
        return validation("manifest");
    }
    Ok(manifest.into_bytes())
}

fn derive_validation_diagnostics(markdown: &str) -> Vec<SkillValidationDiagnostic> {
    let normalized = markdown.replace("\r\n", "\n");
    let lines = normalized.lines().map(str::trim).collect::<Vec<_>>();
    let heading_index = lines.iter().position(is_top_level_heading);
    let mut diagnostics = Vec::new();
    if heading_index.is_none() {
        diagnostics.push(SkillValidationDiagnostic {
            severity: "error".to_owned(),
            code: "missing-heading".to_owned(),
            message: VALIDATION_MISSING_HEADING_MESSAGE.to_owned(),
        });
    }
    let has_instructions = heading_index.is_some_and(|index| {
        lines[index + 1..]
            .iter()
            .any(|line| !line.is_empty() && !line.starts_with("<!--") && !line.starts_with('#'))
    });
    if !has_instructions {
        diagnostics.push(SkillValidationDiagnostic {
            severity: "error".to_owned(),
            code: "missing-instructions".to_owned(),
            message: VALIDATION_MISSING_INSTRUCTIONS_MESSAGE.to_owned(),
        });
    }
    if markdown.contains(VALIDATION_FIXTURE_INVALID_MARKER) {
        diagnostics.push(SkillValidationDiagnostic {
            severity: "error".to_owned(),
            code: "fixture-invalid".to_owned(),
            message: VALIDATION_FIXTURE_INVALID_MESSAGE.to_owned(),
        });
    } else if markdown.contains(VALIDATION_FIXTURE_WARNING_MARKER) {
        diagnostics.push(SkillValidationDiagnostic {
            severity: "warning".to_owned(),
            code: "fixture-warning".to_owned(),
            message: VALIDATION_FIXTURE_WARNING_MESSAGE.to_owned(),
        });
    }
    diagnostics
}

fn is_top_level_heading(line: &&str) -> bool {
    let Some(rest) = line.strip_prefix('#') else {
        return false;
    };
    let mut characters = rest.chars();
    matches!(characters.next(), Some(character) if character.is_whitespace())
        && characters.any(|character| !character.is_whitespace())
}

fn validation_status(diagnostics: &[SkillValidationDiagnostic]) -> &'static str {
    if diagnostics
        .iter()
        .any(|diagnostic| diagnostic.severity == "error")
    {
        "invalid"
    } else if diagnostics.is_empty() {
        "valid"
    } else {
        "warning"
    }
}

fn check_create_preconditions(
    catalog: &ReconciledCatalog,
    input: &SkillLibraryCreateInput,
) -> Result<()> {
    if catalog.catalog_revision != input.expected_catalog_revision {
        return validation("expectedCatalogRevision");
    }
    if catalog.projected.len() >= MAX_SKILLS {
        return validation("catalog");
    }
    let normalized_name = normalize_name(&input.name);
    if catalog.projected.iter().any(|entry| {
        entry.item.id == input.id || normalize_name(&entry.item.name) == normalized_name
    }) {
        return validation("id");
    }
    Ok(())
}

fn check_import_preconditions(
    catalog: &ReconciledCatalog,
    input: &SkillLibraryImportInput,
    skill_id: &str,
    manifest: &SkillManifest,
) -> Result<()> {
    if catalog.catalog_revision != input.expected_catalog_revision {
        return validation("expectedCatalogRevision");
    }
    if catalog.projected.len() >= MAX_SKILLS {
        return validation("catalog");
    }
    let normalized_name = normalize_name(&manifest.name);
    if catalog.projected.iter().any(|entry| {
        entry.item.id == skill_id || normalize_name(&entry.item.name) == normalized_name
    }) {
        return validation("sourcePath");
    }
    Ok(())
}

/// Validates the closed registry-mutation shape (Task 8.3.1), mirroring
/// `MockSkillLibraryStore.assertRegistryRequest`.
fn validate_registry_request(request: &SkillLibraryRegistryMutationRequest) -> Result<()> {
    if !matches!(request.action.as_str(), "install" | "update" | "replace") {
        return validation("action");
    }
    if request.expected_catalog_revision < 1 {
        return validation("expectedCatalogRevision");
    }
    let target_shape_valid = if request.action == "install" {
        request.skill_id.is_none()
            && request.expected_skill_revision.is_none()
            && request
                .generated_skill_id
                .as_ref()
                .is_some_and(|id| validate_skill_id(id).is_ok())
    } else {
        request
            .skill_id
            .as_ref()
            .is_some_and(|id| validate_skill_id(id).is_ok())
            && request
                .expected_skill_revision
                .is_some_and(|revision| revision >= 1)
            && request.generated_skill_id.is_none()
    };
    if !target_shape_valid {
        return validation("skillId");
    }
    validate_registry_candidate(&request.candidate)
}

/// Validates the ClawHub-authored candidate bounds (Task 8.3.1), mirroring
/// `MockSkillLibraryStore.assertRegistryCandidate` plus the manifest bounds
/// used by `validate_create_input`.
fn validate_registry_candidate(candidate: &SkillLibraryRegistryCandidate) -> Result<()> {
    validate_frontmatter_scalar(&candidate.name, MAX_NAME_LENGTH, "name")?;
    validate_frontmatter_scalar(
        &candidate.description,
        MAX_DESCRIPTION_LENGTH,
        "description",
    )?;
    validate_frontmatter_scalar(&candidate.version, MAX_VERSION_LENGTH, "version")?;
    if !is_semantic_version(&candidate.version) {
        return validation("version");
    }
    if candidate.tags.is_empty() || candidate.tags.len() > MAX_TAGS {
        return validation("tags");
    }
    let mut normalized_tags = HashSet::new();
    for tag in &candidate.tags {
        validate_frontmatter_scalar(tag, MAX_TAG_LENGTH, "tags")?;
        if tag.contains(',') || !normalized_tags.insert(normalize_name(tag)) {
            return validation("tags");
        }
    }
    if utf16_len(&candidate.markdown) < 24
        || utf16_len(&candidate.markdown) > MAX_MANIFEST_BYTES as usize
        || candidate.markdown != candidate.markdown.trim()
        || candidate.markdown.contains('\0')
    {
        return validation("markdown");
    }
    Ok(())
}

fn check_registry_install_preconditions(
    catalog: &ReconciledCatalog,
    request: &SkillLibraryRegistryMutationRequest,
    generated_skill_id: &str,
) -> Result<()> {
    if catalog.catalog_revision != request.expected_catalog_revision {
        return validation("expectedCatalogRevision");
    }
    if catalog.projected.len() >= MAX_SKILLS {
        return validation("catalog");
    }
    let normalized_name = normalize_name(&request.candidate.name);
    if catalog.projected.iter().any(|entry| {
        entry.item.id == generated_skill_id || normalize_name(&entry.item.name) == normalized_name
    }) {
        return validation("skillId");
    }
    Ok(())
}

fn check_registry_update_preconditions(
    catalog: &ReconciledCatalog,
    request: &SkillLibraryRegistryMutationRequest,
    skill_id: &str,
    replacing: bool,
) -> Result<()> {
    if catalog.catalog_revision != request.expected_catalog_revision {
        return validation("expectedCatalogRevision");
    }
    let target = find_projected(&catalog.projected, skill_id)?.clone();
    if target.item.revision != request.expected_skill_revision.unwrap_or(0) {
        return validation("expectedSkillRevision");
    }
    if target.item.enablement_policy == "always-on" && replacing {
        return validation("skillId");
    }
    if normalize_name(&target.item.name) != normalize_name(&request.candidate.name) {
        return validation("candidate");
    }
    if !replacing && target.item.source != "clawhub" {
        return validation("skillId");
    }
    if replacing && target.item.source == "clawhub" {
        return validation("skillId");
    }
    Ok(())
}

/// Renders the canonical `SKILL.md` for a ClawHub registry candidate, mirroring
/// `render_canonical_manifest` for authored skills.
fn render_registry_manifest(request: &SkillLibraryRegistryMutationRequest) -> Result<Vec<u8>> {
    let mut manifest = String::with_capacity(request.candidate.markdown.len() + 256);
    manifest.push_str("---\nname: \"");
    manifest.push_str(&request.candidate.name);
    manifest.push_str("\"\ndescription: \"");
    manifest.push_str(&request.candidate.description);
    manifest.push_str("\"\nversion: \"");
    manifest.push_str(&request.candidate.version);
    manifest.push_str("\"\ntags: [");
    for (index, tag) in request.candidate.tags.iter().enumerate() {
        if index > 0 {
            manifest.push_str(", ");
        }
        manifest.push('"');
        manifest.push_str(tag);
        manifest.push('"');
    }
    manifest.push_str("]\nenabled-by-default: false\n---\n");
    manifest.push_str(&request.candidate.markdown);
    if manifest.len() as u64 > MAX_MANIFEST_BYTES || parse_manifest(&manifest).is_none() {
        return validation("manifest");
    }
    Ok(manifest.into_bytes())
}

/// Writes a new file with `create_new` semantics at an explicit path (used for
/// staged registry manifests inside an owned Skill directory).
fn write_new_file(path: &Path, bytes: &[u8]) -> Result<()> {
    if bytes.is_empty() || bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return validation("manifest");
    }
    let mut file = File::options()
        .write(true)
        .create_new(true)
        .open(path)
        .context("create staged registry manifest")?;
    file.write_all(bytes)
        .context("write staged registry manifest")?;
    file.sync_all().context("sync staged registry manifest")?;
    Ok(())
}

/// Best-effort restore of a previous manifest after a failed update/replace.
fn replace_manifest_bytes(directory: &Path, bytes: &[u8]) -> Result<()> {
    let manifest_path = directory.join(SKILL_MANIFEST_FILE);
    if bytes.is_empty() || bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return validation("manifest");
    }
    let staging = manifest_path.with_extension("restore");
    let mut file = File::options()
        .write(true)
        .create_new(true)
        .open(&staging)
        .context("create registry manifest restore staging")?;
    file.write_all(bytes)
        .context("write registry manifest restore staging")?;
    file.sync_all()
        .context("sync registry manifest restore staging")?;
    drop(file);
    fs::rename(&staging, &manifest_path).context("restore previous registry manifest")
}

fn reconcile(
    transaction: &Transaction<'_>,
    scanned: &[ScannedSkill],
    now: &str,
) -> Result<ReconciledCatalog> {
    let mut catalog_revision = transaction
        .query_row(
            "SELECT catalog_revision FROM skill_library_state WHERE singleton_id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query Skill catalog state")?
        .ok_or_else(|| {
            ServiceError::not_found("skill_library", "Skill catalog state is missing")
        })?;
    let mut entries = load_entries(transaction)?;
    let existing_ids = entries.keys().cloned().collect::<BTreeSet<_>>();
    let scanned_ids = scanned
        .iter()
        .map(|skill| skill.id.clone())
        .collect::<BTreeSet<_>>();
    let membership_changed = existing_ids != scanned_ids;
    let mut dirty = BTreeSet::new();

    for skill_id in existing_ids.difference(&scanned_ids) {
        entries.remove(skill_id);
        transaction
            .execute(
                "DELETE FROM skill_library_entry_state WHERE skill_id = ?1",
                params![skill_id],
            )
            .context("delete missing Skill state")?;
    }
    for skill in scanned {
        match entries.get_mut(&skill.id) {
            Some(stored) if stored.fingerprint != skill.fingerprint => {
                stored.fingerprint = skill.fingerprint.clone();
                stored.revision += 1;
                stored.updated_at = now.to_owned();
                stored.validation_fingerprint = None;
                stored.validation_status = None;
                stored.validation_checked_at = None;
                dirty.insert(skill.id.clone());
            }
            Some(_) => {}
            None => {
                entries.insert(
                    skill.id.clone(),
                    StoredEntry {
                        revision: 1,
                        fingerprint: skill.fingerprint.clone(),
                        enabled: skill
                            .manifest
                            .as_ref()
                            .is_some_and(|manifest| manifest.enabled_by_default),
                        source: "local".to_owned(),
                        installed_at: now.to_owned(),
                        updated_at: now.to_owned(),
                        validation_fingerprint: None,
                        validation_status: None,
                        validation_checked_at: None,
                    },
                );
                dirty.insert(skill.id.clone());
            }
        }
    }

    // Invalid, cyclic, and dependency-broken Skills are persisted disabled so a
    // restart cannot resurrect an enablement the projection already refused.
    let projected = project_entries(scanned, &entries);
    for entry in &projected {
        let Some(stored) = entries.get_mut(&entry.item.id) else {
            continue;
        };
        if stored.enabled && !entry.item.enabled {
            stored.enabled = false;
            if !dirty.contains(&entry.item.id) {
                stored.revision += 1;
                stored.updated_at = now.to_owned();
                dirty.insert(entry.item.id.clone());
            }
        }
    }
    let projected = if dirty.is_empty() {
        projected
    } else {
        project_entries(scanned, &entries)
    };
    for skill_id in &dirty {
        if let Some(entry) = entries.get(skill_id) {
            persist_entry(transaction, skill_id, entry)?;
        }
    }
    if membership_changed {
        catalog_revision += 1;
        transaction
            .execute(
                "UPDATE skill_library_state
                 SET catalog_revision = ?1, updated_at = ?2
                 WHERE singleton_id = 1",
                params![catalog_revision, now],
            )
            .context("update Skill catalog revision")?;
    }
    Ok(ReconciledCatalog {
        catalog_revision,
        entries,
        projected,
    })
}

fn read_catalog_revision(transaction: &Transaction<'_>) -> Result<i64> {
    transaction
        .query_row(
            "SELECT catalog_revision FROM skill_library_state WHERE singleton_id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .context("query Skill catalog revision")
}

fn load_entries(transaction: &Transaction<'_>) -> Result<BTreeMap<String, StoredEntry>> {
    let mut statement = transaction
        .prepare(
            "SELECT skill_id, revision, content_fingerprint, enabled, source, installed_at, updated_at,
                    validation_fingerprint, validation_status, validation_checked_at
             FROM skill_library_entry_state ORDER BY skill_id ASC",
        )
        .context("prepare Skill state query")?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                StoredEntry {
                    revision: row.get(1)?,
                    fingerprint: row.get(2)?,
                    enabled: row.get::<_, i64>(3)? != 0,
                    source: row.get(4)?,
                    installed_at: row.get(5)?,
                    updated_at: row.get(6)?,
                    validation_fingerprint: row.get(7)?,
                    validation_status: row.get(8)?,
                    validation_checked_at: row.get(9)?,
                },
            ))
        })
        .context("query Skill state")?
        .collect::<rusqlite::Result<BTreeMap<_, _>>>()
        .context("map Skill state rows")?;
    Ok(rows)
}

fn persist_entry(transaction: &Transaction<'_>, skill_id: &str, entry: &StoredEntry) -> Result<()> {
    transaction
        .execute(
            "INSERT INTO skill_library_entry_state (
                skill_id, revision, content_fingerprint, enabled, source, installed_at, updated_at,
                validation_fingerprint, validation_status, validation_checked_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(skill_id) DO UPDATE SET
                revision = excluded.revision,
                content_fingerprint = excluded.content_fingerprint,
                enabled = excluded.enabled,
                source = excluded.source,
                installed_at = excluded.installed_at,
                updated_at = excluded.updated_at,
                validation_fingerprint = excluded.validation_fingerprint,
                validation_status = excluded.validation_status,
                validation_checked_at = excluded.validation_checked_at",
            params![
                skill_id,
                entry.revision,
                entry.fingerprint,
                i64::from(entry.enabled),
                entry.source,
                entry.installed_at,
                entry.updated_at,
                entry.validation_fingerprint,
                entry.validation_status,
                entry.validation_checked_at,
            ],
        )
        .context("persist Skill state")?;
    Ok(())
}

fn find_projected<'a>(
    projected: &'a [ProjectedEntry],
    skill_id: &str,
) -> Result<&'a ProjectedEntry> {
    projected
        .iter()
        .find(|entry| entry.item.id == skill_id)
        .ok_or_else(|| ServiceError::not_found("skill", "requested Skill was not found").into())
}

/// Enabling requires every dependency to exist, be non-invalid, and already be
/// enabled. Disabling is refused while an enabled Skill depends on the target.
fn check_dependency_guard(
    projected: &[ProjectedEntry],
    target: &ProjectedEntry,
    next_enabled: bool,
) -> Result<()> {
    if next_enabled {
        for dependency in &target.dependencies {
            let ready = projected.iter().any(|entry| {
                entry.item.id == *dependency && entry.item.health != "invalid" && entry.item.enabled
            });
            if !ready {
                return validation("dependency");
            }
        }
        return Ok(());
    }
    let referenced = projected.iter().any(|entry| {
        entry.item.enabled
            && entry.item.id != target.item.id
            && entry.dependencies.contains(&target.item.id)
    });
    if referenced {
        return validation("dependency");
    }
    Ok(())
}

/// Facts derived once per scan so name, health, and enablement decisions stay
/// consistent between the persisted state and the projected snapshot.
struct CatalogFacts {
    names: HashMap<String, String>,
    duplicates: HashSet<String>,
    cycles: HashSet<String>,
    enabled: HashMap<String, bool>,
}

fn project_entries(
    scanned: &[ScannedSkill],
    entries: &BTreeMap<String, StoredEntry>,
) -> Vec<ProjectedEntry> {
    let facts = derive_facts(scanned, entries);
    let by_id = scanned
        .iter()
        .map(|skill| (skill.id.as_str(), skill))
        .collect::<HashMap<_, _>>();
    scanned
        .iter()
        .enumerate()
        .filter_map(|(index, skill)| {
            let stored = entries.get(&skill.id)?;
            let name = facts
                .names
                .get(&skill.id)
                .cloned()
                .unwrap_or_else(|| invalid_display_name(&skill.id));
            let (description, version, tags, dependencies, mut health, mut health_detail) =
                match &skill.manifest {
                    None => (
                        INVALID_DESCRIPTION.to_owned(),
                        INVALID_VERSION.to_owned(),
                        vec![INVALID_TAG.to_owned()],
                        Vec::new(),
                        "invalid",
                        Some(INVALID_MANIFEST_DETAIL.to_owned()),
                    ),
                    Some(manifest) => {
                        let (health, detail) = if facts.duplicates.contains(&skill.id) {
                            ("invalid", Some(DUPLICATE_NAME_DETAIL.to_owned()))
                        } else if facts.cycles.contains(&skill.id) {
                            ("invalid", Some(DEPENDENCY_CYCLE_DETAIL.to_owned()))
                        } else if let Some(detail) = dependency_detail(manifest, &by_id, &facts) {
                            ("needs-attention", Some(detail))
                        } else {
                            ("ready", None)
                        };
                        (
                            manifest.description.clone(),
                            manifest.version.clone(),
                            manifest.tags.clone(),
                            manifest.dependencies.clone(),
                            health,
                            detail,
                        )
                    }
                };
            if health == "ready"
                && stored.validation_fingerprint.as_deref() == Some(skill.fingerprint.as_str())
            {
                match stored.validation_status.as_deref() {
                    Some("warning") => {
                        health = "needs-attention";
                        health_detail = Some(VALIDATION_WARNING_DETAIL.to_owned());
                    }
                    Some("invalid") => {
                        health = "invalid";
                        health_detail = Some(VALIDATION_INVALID_DETAIL.to_owned());
                    }
                    Some("valid") | None => {}
                    Some(_) => {
                        health = "invalid";
                        health_detail = Some(VALIDATION_INVALID_DETAIL.to_owned());
                    }
                }
            }
            let checked_at =
                if stored.validation_fingerprint.as_deref() == Some(skill.fingerprint.as_str()) {
                    stored
                        .validation_checked_at
                        .as_ref()
                        .unwrap_or(&stored.updated_at)
                        .clone()
                } else {
                    stored.updated_at.clone()
                };
            Some(ProjectedEntry {
                item: SkillLibraryItem {
                    id: skill.id.clone(),
                    revision: stored.revision,
                    sort_order: index as i64 + 1,
                    name,
                    description,
                    version,
                    source: source_str(&stored.source),
                    enablement_policy: "user-controlled",
                    enabled: facts.enabled.get(&skill.id).copied().unwrap_or(false),
                    health,
                    health_detail,
                    tags,
                    installed_at: stored.installed_at.clone(),
                    updated_at: stored.updated_at.clone(),
                    checked_at,
                },
                dependencies,
            })
        })
        .collect()
}

fn derive_facts(scanned: &[ScannedSkill], entries: &BTreeMap<String, StoredEntry>) -> CatalogFacts {
    let cycles = dependency_cycles(scanned);
    let mut names = HashMap::new();
    let mut duplicates = HashSet::new();
    let mut used = HashSet::new();
    for skill in scanned {
        let base = match &skill.manifest {
            Some(manifest) => manifest.name.clone(),
            None => invalid_display_name(&skill.id),
        };
        if used.insert(normalize_name(&base)) {
            names.insert(skill.id.clone(), base);
            continue;
        }
        let unique = unique_display_name(&base, &skill.id, &used);
        used.insert(normalize_name(&unique));
        names.insert(skill.id.clone(), unique);
        duplicates.insert(skill.id.clone());
    }

    let by_id = scanned
        .iter()
        .map(|skill| (skill.id.as_str(), skill))
        .collect::<HashMap<_, _>>();
    let mut enabled = entries
        .iter()
        .map(|(id, entry)| (id.clone(), entry.enabled))
        .collect::<HashMap<_, _>>();
    for skill in scanned {
        if skill.manifest.is_none()
            || duplicates.contains(&skill.id)
            || cycles.contains(&skill.id)
            || entries.get(&skill.id).is_some_and(validation_is_invalid)
        {
            enabled.insert(skill.id.clone(), false);
        }
    }
    // A Skill can only stay enabled while its whole dependency closure is
    // enabled, so disabling propagates until the assignment stops changing.
    loop {
        let mut changed = false;
        for skill in scanned {
            if !enabled.get(&skill.id).copied().unwrap_or(false) {
                continue;
            }
            let Some(manifest) = &skill.manifest else {
                continue;
            };
            let ready = manifest.dependencies.iter().all(|dependency| {
                dependency_usable(dependency, &by_id, &duplicates, &cycles)
                    && enabled.get(dependency).copied().unwrap_or(false)
            });
            if !ready {
                enabled.insert(skill.id.clone(), false);
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    CatalogFacts {
        names,
        duplicates,
        cycles,
        enabled,
    }
}

fn validation_is_invalid(entry: &StoredEntry) -> bool {
    entry.validation_fingerprint.as_deref() == Some(entry.fingerprint.as_str())
        && entry.validation_status.as_deref() == Some("invalid")
}

fn dependency_usable(
    dependency: &str,
    by_id: &HashMap<&str, &ScannedSkill>,
    duplicates: &HashSet<String>,
    cycles: &HashSet<String>,
) -> bool {
    by_id
        .get(dependency)
        .is_some_and(|candidate| candidate.manifest.is_some())
        && !duplicates.contains(dependency)
        && !cycles.contains(dependency)
}

fn dependency_detail(
    manifest: &SkillManifest,
    by_id: &HashMap<&str, &ScannedSkill>,
    facts: &CatalogFacts,
) -> Option<String> {
    for dependency in &manifest.dependencies {
        if !by_id.contains_key(dependency.as_str()) {
            return Some(format!("Required Skill `{dependency}` is missing."));
        }
        if !dependency_usable(dependency, by_id, &facts.duplicates, &facts.cycles) {
            return Some(format!("Required Skill `{dependency}` is invalid."));
        }
        if !facts.enabled.get(dependency).copied().unwrap_or(false) {
            return Some(format!("Required Skill `{dependency}` is disabled."));
        }
    }
    None
}

fn dependency_cycles(scanned: &[ScannedSkill]) -> HashSet<String> {
    let dependencies = scanned
        .iter()
        .filter_map(|skill| {
            skill
                .manifest
                .as_ref()
                .map(|manifest| (skill.id.clone(), manifest.dependencies.clone()))
        })
        .collect::<HashMap<_, _>>();
    let mut states = HashMap::<String, u8>::new();
    let mut stack = Vec::new();
    let mut cycles = HashSet::new();
    for id in scanned.iter().map(|skill| skill.id.as_str()) {
        visit_dependencies(id, &dependencies, &mut states, &mut stack, &mut cycles);
    }
    cycles
}

fn visit_dependencies(
    id: &str,
    dependencies: &HashMap<String, Vec<String>>,
    states: &mut HashMap<String, u8>,
    stack: &mut Vec<String>,
    cycles: &mut HashSet<String>,
) {
    match states.get(id).copied().unwrap_or(0) {
        2 => return,
        1 => {
            if let Some(index) = stack.iter().position(|candidate| candidate == id) {
                cycles.extend(stack[index..].iter().cloned());
            }
            return;
        }
        _ => {}
    }
    states.insert(id.to_owned(), 1);
    stack.push(id.to_owned());
    if let Some(children) = dependencies.get(id) {
        for child in children {
            if dependencies.contains_key(child) {
                visit_dependencies(child, dependencies, states, stack, cycles);
            }
        }
    }
    stack.pop();
    states.insert(id.to_owned(), 2);
}

fn tauri_capabilities() -> SkillLibraryCapabilities {
    SkillLibraryCapabilities {
        adapter: "tauri",
        persistence: "config",
        enablement: "persisted",
        preview: "filesystem",
        import: "filesystem",
        filesystem_access: "app-owned-read-write",
        package_execution: "disabled",
        network_access: "disabled",
        authoring: "filesystem",
        validation: "filesystem",
        packaging: "filesystem-artifact",
        stage_binding: "unavailable",
        scope: "application",
    }
}

/// Maps a stored source string to a static lifetime reference. Unknown values
/// fall back to "local" so a future source type never breaks the projection.
fn source_str(source: &str) -> &'static str {
    match source {
        "imported" => "imported",
        "clawhub" => "clawhub",
        _ => "local",
    }
}

fn validate_preview_input(input: &SkillLibraryPreviewInput) -> Result<()> {
    if validate_skill_id(&input.skill_id).is_err() {
        return validation("skillId");
    }
    if input.expected_skill_revision < 1 {
        return validation("expectedSkillRevision");
    }
    Ok(())
}

fn validate_create_input(input: &SkillLibraryCreateInput) -> Result<()> {
    if input.action != "create" {
        return validation("action");
    }
    if input.expected_catalog_revision < 1 {
        return validation("expectedCatalogRevision");
    }
    if validate_skill_id(&input.id).is_err() {
        return validation("id");
    }
    validate_frontmatter_scalar(&input.name, MAX_NAME_LENGTH, "name")?;
    validate_frontmatter_scalar(&input.description, MAX_DESCRIPTION_LENGTH, "description")?;
    validate_frontmatter_scalar(&input.version, MAX_VERSION_LENGTH, "version")?;
    if !is_semantic_version(&input.version) {
        return validation("version");
    }
    if input.tags.is_empty() || input.tags.len() > MAX_TAGS {
        return validation("tags");
    }
    let mut normalized_tags = HashSet::new();
    for tag in &input.tags {
        validate_frontmatter_scalar(tag, MAX_TAG_LENGTH, "tags")?;
        if tag.contains(',') || !normalized_tags.insert(normalize_name(tag)) {
            return validation("tags");
        }
    }
    if utf16_len(&input.markdown) < 24
        || utf16_len(&input.markdown) > MAX_MANIFEST_BYTES as usize
        || input.markdown != input.markdown.trim()
        || input.markdown.contains('\0')
    {
        return validation("markdown");
    }
    Ok(())
}

fn validate_validation_input(input: &SkillLibraryValidationInput) -> Result<()> {
    if input.action != "validate" {
        return validation("action");
    }
    if validate_skill_id(&input.skill_id).is_err() {
        return validation("skillId");
    }
    if input.expected_skill_revision < 1 {
        return validation("expectedSkillRevision");
    }
    Ok(())
}

fn validate_package_input(input: &SkillLibraryPackageInput) -> Result<()> {
    if input.action != "package" {
        return validation("action");
    }
    if validate_skill_id(&input.skill_id).is_err() {
        return validation("skillId");
    }
    if input.expected_skill_revision < 1 {
        return validation("expectedSkillRevision");
    }
    if input.expected_preview_revision < 1 {
        return validation("expectedPreviewRevision");
    }
    Ok(())
}

fn validate_delete_input(input: &SkillLibraryDeleteInput) -> Result<()> {
    if input.action != "delete" {
        return validation("action");
    }
    if validate_skill_id(&input.skill_id).is_err() {
        return validation("skillId");
    }
    if input.expected_catalog_revision < 1 {
        return validation("expectedCatalogRevision");
    }
    if input.expected_skill_revision < 1 {
        return validation("expectedSkillRevision");
    }
    Ok(())
}

fn validate_import_input(input: &SkillLibraryImportInput) -> Result<()> {
    if input.action != "import" {
        return validation("action");
    }
    if input.expected_catalog_revision < 1 {
        return validation("expectedCatalogRevision");
    }
    let path = &input.source_path;
    if path.is_empty() || utf16_len(path) > 1024 || path != path.trim() || path.contains('\0') {
        return validation("sourcePath");
    }
    Ok(())
}

fn validate_frontmatter_scalar(value: &str, max_length: usize, field: &'static str) -> Result<()> {
    if value.is_empty()
        || value != value.trim()
        || utf16_len(value) > max_length
        || value.contains(['\0', '\n', '\r', '"', '\\'])
    {
        return validation(field);
    }
    Ok(())
}

fn is_semantic_version(value: &str) -> bool {
    let (numeric, prerelease) = match value.split_once('-') {
        Some((numeric, prerelease)) => (numeric, Some(prerelease)),
        None => (value, None),
    };
    let numeric_parts = numeric.split('.').collect::<Vec<_>>();
    if numeric_parts.len() != 3
        || numeric_parts.iter().any(|part| {
            part.is_empty() || !part.chars().all(|character| character.is_ascii_digit())
        })
    {
        return false;
    }
    match prerelease {
        None => true,
        Some(value) => {
            !value.is_empty()
                && value.chars().all(|character| {
                    character.is_ascii_alphanumeric() || matches!(character, '.' | '-')
                })
        }
    }
}

fn invalid_display_name(id: &str) -> String {
    format!("Invalid Skill ({id})")
}

/// Derives a bounded, snapshot-unique display name for a duplicate entry.
/// Skill IDs are unique, so the first candidate resolves every real duplicate;
/// the counter only guards an authored name that already equals that form.
fn unique_display_name(base: &str, id: &str, used: &HashSet<String>) -> String {
    for attempt in 1..=MAX_SKILLS + 1 {
        let suffix = if attempt == 1 {
            format!(" ({id})")
        } else {
            format!(" ({id}-{attempt})")
        };
        let head = truncate_utf16(base, MAX_NAME_LENGTH.saturating_sub(utf16_len(&suffix)));
        let candidate = if head.is_empty() {
            suffix.trim().to_owned()
        } else {
            format!("{head}{suffix}")
        };
        if !used.contains(&normalize_name(&candidate)) {
            return candidate;
        }
    }
    truncate_utf16(id, MAX_NAME_LENGTH)
}

fn truncate_utf16(value: &str, max_units: usize) -> String {
    let mut truncated = String::new();
    let mut units = 0;
    for character in value.chars() {
        let width = character.len_utf16();
        if units + width > max_units {
            break;
        }
        truncated.push(character);
        units += width;
    }
    truncated.trim().to_owned()
}

fn normalize_name(value: &str) -> String {
    value.trim().to_lowercase()
}

/// Accepts the documented frontmatter subset only: `---` delimiters, plain or
/// quoted scalars, inline or dash lists, and ignored unknown keys. Anything
/// outside that grammar classifies the entry invalid instead of reaching a
/// general-purpose deserializer.
fn parse_manifest(text: &str) -> Option<SkillManifest> {
    let normalized = text.replace("\r\n", "\n");
    let mut lines = normalized.lines();
    if lines.next()? != "---" {
        return None;
    }
    let mut frontmatter = Vec::new();
    let mut closed = false;
    for line in lines {
        if line == "---" {
            closed = true;
            break;
        }
        frontmatter.push(line);
    }
    if !closed || frontmatter.is_empty() {
        return None;
    }

    let mut scalars = HashMap::<String, String>::new();
    let mut lists = HashMap::<String, Vec<String>>::new();
    let mut seen = HashSet::<String>::new();
    let mut active_list: Option<String> = None;
    for raw_line in frontmatter {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(value) = line.strip_prefix("- ") {
            let key = active_list.as_ref()?;
            lists
                .entry(key.clone())
                .or_default()
                .push(parse_scalar(value)?);
            continue;
        }
        let (raw_key, raw_value) = line.split_once(':')?;
        let key = raw_key.trim().to_ascii_lowercase();
        if key.is_empty() || !seen.insert(key.clone()) {
            return None;
        }
        let value = raw_value.trim();
        active_list = None;
        if matches!(key.as_str(), "tags" | "dependencies") {
            if value.is_empty() {
                active_list = Some(key.clone());
                lists.entry(key).or_default();
            } else {
                lists.insert(key, parse_inline_list(value)?);
            }
        } else if matches!(
            key.as_str(),
            "name" | "description" | "version" | "enabled-by-default"
        ) {
            scalars.insert(key, parse_scalar(value)?);
        } else if value.is_empty() {
            active_list = Some(format!("ignored:{key}"));
        }
    }

    let name = scalars.remove("name")?;
    let description = scalars.remove("description")?;
    let version = scalars
        .remove("version")
        .unwrap_or_else(|| DEFAULT_VERSION.to_owned());
    validate_bounded_text(&name, MAX_NAME_LENGTH).ok()?;
    validate_bounded_text(&description, MAX_DESCRIPTION_LENGTH).ok()?;
    validate_bounded_text(&version, MAX_VERSION_LENGTH).ok()?;

    let tags = lists
        .remove("tags")
        .filter(|values| !values.is_empty())
        .unwrap_or_else(|| vec![DEFAULT_TAG.to_owned()]);
    if tags.len() > MAX_TAGS {
        return None;
    }
    let mut normalized_tags = HashSet::new();
    for tag in &tags {
        validate_bounded_text(tag, MAX_TAG_LENGTH).ok()?;
        if !normalized_tags.insert(normalize_name(tag)) {
            return None;
        }
    }
    let dependencies = lists.remove("dependencies").unwrap_or_default();
    if dependencies.len() > MAX_DEPENDENCIES {
        return None;
    }
    let mut dependency_ids = HashSet::new();
    for dependency in &dependencies {
        validate_skill_id(dependency).ok()?;
        if !dependency_ids.insert(dependency.clone()) {
            return None;
        }
    }
    let enabled_by_default = match scalars.get("enabled-by-default").map(String::as_str) {
        None | Some("false") => false,
        Some("true") => true,
        _ => return None,
    };
    Some(SkillManifest {
        name,
        description,
        version,
        tags,
        dependencies,
        enabled_by_default,
    })
}

fn parse_inline_list(value: &str) -> Option<Vec<String>> {
    let inner = value.strip_prefix('[')?.strip_suffix(']')?.trim();
    if inner.is_empty() {
        return Some(Vec::new());
    }
    inner.split(',').map(parse_scalar).collect()
}

fn parse_scalar(value: &str) -> Option<String> {
    let value = value.trim();
    if value.is_empty() || matches!(value, "|" | ">") {
        return None;
    }
    let parsed = if let Some(inner) = value.strip_prefix('"').and_then(|v| v.strip_suffix('"')) {
        if inner.contains('"') || inner.contains('\\') {
            return None;
        }
        inner
    } else if let Some(inner) = value.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')) {
        if inner.contains('\'') {
            return None;
        }
        inner
    } else {
        if value.starts_with(['"', '\'']) || value.ends_with(['"', '\'']) {
            return None;
        }
        value
    };
    let parsed = parsed.trim();
    if parsed.is_empty() || parsed.contains(['\0', '\n', '\r']) {
        None
    } else {
        Some(parsed.to_owned())
    }
}

fn validate_enablement_input(input: &SkillLibraryEnablementInput) -> Result<()> {
    if !matches!(input.action.as_str(), "enable" | "disable") {
        return validation("action");
    }
    if validate_skill_id(&input.skill_id).is_err() {
        return validation("skillId");
    }
    if input.expected_skill_revision < 1 {
        return validation("expectedSkillRevision");
    }
    Ok(())
}

/// Mirrors the domain grammar `^[a-z0-9]+(?:[._:-][a-z0-9]+)*$` so a directory
/// name the TypeScript contract would reject never reaches the snapshot.
fn validate_skill_id(value: &str) -> Result<()> {
    if value.is_empty() || utf16_len(value) > MAX_ID_LENGTH {
        return validation("skillId");
    }
    let mut previous_separator = true;
    for character in value.chars() {
        if character.is_ascii_lowercase() || character.is_ascii_digit() {
            previous_separator = false;
        } else if matches!(character, '.' | '_' | ':' | '-') && !previous_separator {
            previous_separator = true;
        } else {
            return validation("skillId");
        }
    }
    if previous_separator {
        return validation("skillId");
    }
    Ok(())
}

fn validate_bounded_text(value: &str, max_length: usize) -> Result<()> {
    if value.is_empty() || value != value.trim() || utf16_len(value) > max_length {
        return validation("manifest");
    }
    Ok(())
}

fn validate_real_directory(metadata: &Metadata) -> Result<()> {
    if !metadata.is_dir() || is_link_like(metadata) {
        return validation("skillRoot");
    }
    Ok(())
}

#[cfg(windows)]
fn is_link_like(metadata: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
    metadata.file_type().is_symlink()
        || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

#[cfg(not(windows))]
fn is_link_like(metadata: &Metadata) -> bool {
    metadata.file_type().is_symlink()
}

/// FNV-1a over the manifest bytes plus their length. The fingerprint only has
/// to detect change for app-owned files; no content, path, or parser text is
/// derived from it or persisted alongside it.
fn fingerprint(bytes: &[u8]) -> String {
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for byte in bytes.iter().chain(&bytes.len().to_le_bytes()) {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn validation<T>(field: &'static str) -> Result<T> {
    Err(ServiceError::validation(field, "Skill library input or state is invalid").into())
}

#[cfg(test)]
mod tests {
    use std::{collections::HashSet, fs, path::PathBuf};

    use anyhow::Result;
    use tempfile::TempDir;

    use super::{
        normalize_name, parse_manifest, validate_skill_id, SkillLibraryCreateInput,
        SkillLibraryDeleteInput, SkillLibraryEnablementInput, SkillLibraryItem,
        SkillLibraryPackageInput, SkillLibrarySnapshot, SkillLibraryStore,
        SkillLibraryValidationInput, MAX_MANIFEST_BYTES, MAX_SKILLS,
    };
    use crate::{db::AppDatabase, services::error::ServiceError};

    const BASE_MANIFEST: &str =
        "---\nname: Base Skill\ndescription: Provides shared context.\nenabled-by-default: true\n---\n";

    /// Persisted row projection: (skill_id, revision, fingerprint, enabled, source, installed_at, updated_at).
    type EntryRow = (String, i64, String, i64, String, String, String);

    #[test]
    fn loads_valid_entries_and_isolates_broken_manifests() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill(
            "base-skill",
            "---\nname: Base Skill\ndescription: Provides shared context.\ntags: [base, local]\nenabled-by-default: true\n---\n# Base\n",
        )?;
        fixture.write_skill(
            "dependent-skill",
            "---\nname: Dependent Skill\ndescription: Uses shared context.\ndependencies:\n  - base-skill\n---\n# Dependent\n",
        )?;
        fixture.write_skill("broken-skill", "# missing frontmatter")?;

        let snapshot = fixture.load()?;
        assert_eq!(snapshot.catalog_revision, 2);
        assert_eq!(snapshot.skills.len(), 3);
        assert_eq!(snapshot.capabilities.adapter, "tauri");
        assert_eq!(snapshot.capabilities.persistence, "config");
        assert_eq!(snapshot.capabilities.preview, "filesystem");
        assert_eq!(snapshot.capabilities.import, "filesystem");
        assert_eq!(
            snapshot.capabilities.filesystem_access,
            "app-owned-read-write"
        );
        assert_eq!(
            snapshot
                .skills
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            ["base-skill", "broken-skill", "dependent-skill"]
        );

        let base = skill(&snapshot, "base-skill");
        assert!(base.enabled);
        assert_eq!(base.health, "ready");
        assert_eq!(base.name, "Base Skill");
        assert_eq!(base.tags, ["base", "local"]);
        assert_eq!(base.version, "1.0.0");

        let dependent = skill(&snapshot, "dependent-skill");
        assert!(!dependent.enabled);
        assert_eq!(dependent.health, "ready");
        assert!(dependent.health_detail.is_none());

        let broken = skill(&snapshot, "broken-skill");
        assert_eq!(broken.health, "invalid");
        assert!(!broken.enabled);
        assert_eq!(
            broken.health_detail.as_deref(),
            Some("Skill manifest is invalid or unavailable.")
        );
        Ok(())
    }

    #[test]
    fn empty_catalog_keeps_the_seeded_revision_and_creates_the_root() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        assert_eq!(snapshot.catalog_revision, 1);
        assert!(snapshot.skills.is_empty());
        assert!(fixture.skills_dir().is_dir());
        Ok(())
    }

    #[test]
    fn skips_entries_the_domain_identifier_grammar_rejects() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("valid-skill", BASE_MANIFEST)?;
        for rejected in [
            "Base-Skill",
            "-leading",
            "trailing-",
            "double--dash",
            "space skill",
            "UPPER",
            ".dotfile",
        ] {
            fixture.write_skill(rejected, BASE_MANIFEST)?;
        }

        let snapshot = fixture.load()?;
        assert_eq!(
            snapshot
                .skills
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            ["valid-skill"]
        );
        Ok(())
    }

    #[test]
    fn identifier_grammar_matches_the_domain_regex() {
        for accepted in ["a", "base-skill", "a.b_c:d-e", "skill1", "1skill"] {
            assert!(
                validate_skill_id(accepted).is_ok(),
                "expected {accepted} to be accepted"
            );
        }
        for rejected in [
            "",
            "-a",
            "a-",
            "a--b",
            "a..b",
            "A",
            "a b",
            "a/b",
            "a\\b",
            "..",
            &"a".repeat(97),
        ] {
            assert!(
                validate_skill_id(rejected).is_err(),
                "expected {rejected} to be rejected"
            );
        }
    }

    #[test]
    fn isolates_oversized_non_utf8_and_non_file_manifests() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("good-skill", BASE_MANIFEST)?;
        fixture.write_skill(
            "oversized-skill",
            &format!("---\nname: Big\ndescription: {}\n---\n", "x".repeat(30_000)),
        )?;
        let invalid_utf8 = fixture.skills_dir().join("binary-skill");
        fs::create_dir_all(&invalid_utf8)?;
        fs::write(
            invalid_utf8.join("SKILL.md"),
            [0x2d, 0x2d, 0x2d, 0x0a, 0xff, 0xfe],
        )?;
        let directory_manifest = fixture.skills_dir().join("directory-skill");
        fs::create_dir_all(directory_manifest.join("SKILL.md"))?;
        fs::write(fixture.skills_dir().join("loose-file"), BASE_MANIFEST)?;

        let snapshot = fixture.load()?;
        assert_eq!(
            snapshot
                .skills
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            [
                "binary-skill",
                "directory-skill",
                "good-skill",
                "oversized-skill"
            ]
        );
        for broken in ["binary-skill", "directory-skill", "oversized-skill"] {
            let item = skill(&snapshot, broken);
            assert_eq!(item.health, "invalid");
            assert!(!item.enabled);
        }
        assert_eq!(skill(&snapshot, "good-skill").health, "ready");
        assert!(
            fs::metadata(fixture.skills_dir().join("oversized-skill/SKILL.md"))?.len()
                > MAX_MANIFEST_BYTES
        );
        Ok(())
    }

    #[test]
    fn rejects_linked_directories_and_manifests_without_following_them() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("good-skill", BASE_MANIFEST)?;
        let outside = fixture.root.path().join("outside");
        fs::create_dir_all(&outside)?;
        fs::write(outside.join("SKILL.md"), BASE_MANIFEST)?;

        if !link_directory(&outside, &fixture.skills_dir().join("linked-skill")) {
            eprintln!("skipping link rejection: creating links is not permitted here");
            return Ok(());
        }
        let linked_manifest = fixture.skills_dir().join("linked-manifest");
        fs::create_dir_all(&linked_manifest)?;
        assert!(link_file(
            &outside.join("SKILL.md"),
            &linked_manifest.join("SKILL.md")
        ));

        let snapshot = fixture.load()?;
        assert!(!snapshot.skills.iter().any(|item| item.id == "linked-skill"));
        let linked = skill(&snapshot, "linked-manifest");
        assert_eq!(linked.health, "invalid");
        assert!(!linked.enabled);
        assert_eq!(skill(&snapshot, "good-skill").health, "ready");
        Ok(())
    }

    #[test]
    fn bounds_the_catalog_to_the_first_hundred_entries_in_name_order() -> Result<()> {
        let fixture = Fixture::new()?;
        for index in 0..(MAX_SKILLS + 10) {
            fixture.write_skill(
                &format!("skill-{index:03}"),
                &format!("---\nname: Skill {index:03}\ndescription: Bounded entry.\n---\n"),
            )?;
        }
        let snapshot = fixture.load()?;
        assert_eq!(snapshot.skills.len(), MAX_SKILLS);
        assert_eq!(snapshot.skills[0].id, "skill-000");
        assert_eq!(snapshot.skills[MAX_SKILLS - 1].id, "skill-099");
        assert_eq!(
            snapshot.skills[MAX_SKILLS - 1].sort_order,
            MAX_SKILLS as i64
        );
        Ok(())
    }

    #[test]
    fn projects_duplicate_names_with_a_safe_unique_display_name() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill(
            "alpha-skill",
            "---\nname: Shared Name\ndescription: First entry.\n---\n",
        )?;
        fixture.write_skill(
            "beta-skill",
            "---\nname: shared name\ndescription: Second entry.\n---\n",
        )?;
        let long_name = "N".repeat(120);
        fixture.write_skill(
            "gamma-skill",
            &format!("---\nname: {long_name}\ndescription: Third entry.\n---\n"),
        )?;
        fixture.write_skill(
            "delta-skill",
            &format!("---\nname: {long_name}\ndescription: Fourth entry.\n---\n"),
        )?;

        let snapshot = fixture.load()?;
        let alpha = skill(&snapshot, "alpha-skill");
        let beta = skill(&snapshot, "beta-skill");
        assert_eq!(alpha.name, "Shared Name");
        assert_eq!(alpha.health, "ready");
        assert_eq!(beta.name, "shared name (beta-skill)");
        assert_eq!(beta.health, "invalid");
        assert_eq!(
            beta.health_detail.as_deref(),
            Some("Skill name conflicts with another catalog entry.")
        );
        assert_eq!(beta.description, "Second entry.");
        let delta = skill(&snapshot, "delta-skill");
        assert_eq!(delta.name, long_name);
        assert_eq!(delta.health, "ready");
        let gamma = skill(&snapshot, "gamma-skill");
        assert!(gamma.name.ends_with(" (gamma-skill)"));
        assert!(gamma.name.encode_utf16().count() <= 120);
        assert_eq!(gamma.health, "invalid");
        assert_eq!(
            gamma.health_detail.as_deref(),
            Some("Skill name conflicts with another catalog entry.")
        );
        Ok(())
    }

    #[test]
    fn reports_missing_invalid_disabled_and_cyclic_dependencies() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill(
            "missing-dependent",
            "---\nname: Missing Dependent\ndescription: Needs an absent Skill.\ndependencies: [absent-skill]\n---\n",
        )?;
        fixture.write_skill("broken-base", "not a manifest")?;
        fixture.write_skill(
            "invalid-dependent",
            "---\nname: Invalid Dependent\ndescription: Needs a broken Skill.\ndependencies: [broken-base]\n---\n",
        )?;
        fixture.write_skill(
            "quiet-base",
            BASE_MANIFEST
                .replace("enabled-by-default: true\n", "")
                .as_str(),
        )?;
        fixture.write_skill(
            "disabled-dependent",
            "---\nname: Disabled Dependent\ndescription: Needs a disabled Skill.\ndependencies: [quiet-base]\n---\n",
        )?;
        fixture.write_skill(
            "cycle-one",
            "---\nname: Cycle One\ndescription: Cycles into two.\ndependencies: [cycle-two]\n---\n",
        )?;
        fixture.write_skill(
            "cycle-two",
            "---\nname: Cycle Two\ndescription: Cycles into one.\ndependencies: [cycle-one]\n---\n",
        )?;

        let snapshot = fixture.load()?;
        let missing = skill(&snapshot, "missing-dependent");
        assert_eq!(missing.health, "needs-attention");
        assert_eq!(
            missing.health_detail.as_deref(),
            Some("Required Skill `absent-skill` is missing.")
        );
        assert_eq!(
            skill(&snapshot, "invalid-dependent")
                .health_detail
                .as_deref(),
            Some("Required Skill `broken-base` is invalid.")
        );
        assert_eq!(
            skill(&snapshot, "disabled-dependent")
                .health_detail
                .as_deref(),
            Some("Required Skill `quiet-base` is disabled.")
        );
        for member in ["cycle-one", "cycle-two"] {
            let item = skill(&snapshot, member);
            assert_eq!(item.health, "invalid");
            assert!(!item.enabled);
            assert_eq!(
                item.health_detail.as_deref(),
                Some("Skill dependency cycle detected.")
            );
        }
        Ok(())
    }

    #[test]
    fn enforces_dependency_guards_on_enable_and_disable() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("base-skill", BASE_MANIFEST)?;
        fixture.write_skill(
            "dependent-skill",
            "---\nname: Dependent Skill\ndescription: Uses shared context.\ndependencies: [base-skill]\n---\n",
        )?;
        fixture.write_skill(
            "orphan-skill",
            "---\nname: Orphan Skill\ndescription: Needs an absent Skill.\ndependencies: [absent-skill]\n---\n",
        )?;

        let first = fixture.load()?;
        let orphan = skill(&first, "orphan-skill");
        assert_validation(
            fixture
                .enable(&orphan.id, orphan.revision)
                .expect_err("missing dependency must block enable"),
            "dependency",
        );

        let dependent = skill(&first, "dependent-skill");
        let enabled = fixture.enable(&dependent.id, dependent.revision)?;
        assert_eq!(enabled.action, "enable");
        assert!(enabled.skill.enabled);
        assert_eq!(enabled.skill.revision, dependent.revision + 1);
        assert_eq!(enabled.catalog_revision, first.catalog_revision);
        assert_enablement_metadata_stable(dependent, &enabled.skill);

        let base = skill(&fixture.load()?, "base-skill").clone();
        assert_validation(
            fixture
                .disable(&base.id, base.revision)
                .expect_err("enabled dependent must block disable"),
            "dependency",
        );

        let after = fixture.load()?;
        let dependent_now = skill(&after, "dependent-skill").clone();
        let disabled = fixture.disable(&dependent_now.id, dependent_now.revision)?;
        assert!(!disabled.skill.enabled);
        assert_enablement_metadata_stable(&dependent_now, &disabled.skill);
        let base_now = skill(&fixture.load()?, "base-skill").clone();
        assert!(fixture.disable(&base_now.id, base_now.revision).is_ok());
        Ok(())
    }

    #[test]
    fn rejects_stale_revisions_unknown_ids_and_invalid_targets() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("base-skill", BASE_MANIFEST)?;
        fixture.write_skill("broken-skill", "not a manifest")?;
        let snapshot = fixture.load()?;
        let base = skill(&snapshot, "base-skill");

        assert_validation(
            fixture
                .disable(&base.id, base.revision + 5)
                .expect_err("stale revision must fail"),
            "expectedSkillRevision",
        );
        assert_not_found(
            fixture
                .enable("absent-skill", 1)
                .expect_err("unknown Skill must fail"),
            "skill",
        );
        assert_validation(
            fixture
                .enable("Bad Id", 1)
                .expect_err("invalid identifier must fail"),
            "skillId",
        );
        let broken = skill(&snapshot, "broken-skill");
        assert_validation(
            fixture
                .enable(&broken.id, broken.revision)
                .expect_err("invalid Skill cannot be enabled"),
            "action",
        );
        assert_validation(
            fixture
                .disable(&base.id, base.revision)
                .and_then(|_| fixture.disable(&base.id, base.revision + 1))
                .expect_err("repeating a state must fail"),
            "action",
        );
        Ok(())
    }

    #[test]
    fn reconciles_membership_content_and_holds_no_op_state_stable() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill(
            "alpha-skill",
            "---\nname: Alpha Skill\ndescription: Alpha description.\n---\n",
        )?;
        fixture.write_skill(
            "beta-skill",
            "---\nname: Beta Skill\ndescription: Beta description.\n---\n",
        )?;
        let first = fixture.load()?;
        assert_eq!(first.catalog_revision, 2);

        let stable = fixture.load()?;
        assert_eq!(first, stable);
        assert_eq!(fixture.entry_rows()?, fixture.entry_rows()?);
        let rows_before = fixture.entry_rows()?;

        fixture.write_skill(
            "alpha-skill",
            "---\nname: Alpha Skill\ndescription: Alpha updated.\n---\n",
        )?;
        let changed = fixture.load()?;
        assert_eq!(changed.catalog_revision, first.catalog_revision);
        assert_eq!(
            skill(&changed, "alpha-skill").revision,
            skill(&first, "alpha-skill").revision + 1
        );
        assert_eq!(
            skill(&changed, "beta-skill").revision,
            skill(&first, "beta-skill").revision
        );
        assert_ne!(fixture.entry_rows()?, rows_before);

        fs::remove_dir_all(fixture.skills_dir().join("beta-skill"))?;
        let removed = fixture.load()?;
        assert_eq!(removed.catalog_revision, first.catalog_revision + 1);
        assert_eq!(removed.skills.len(), 1);

        fixture.write_skill(
            "beta-skill",
            "---\nname: Beta Skill\ndescription: Beta description.\n---\n",
        )?;
        let returned = fixture.load()?;
        assert_eq!(returned.catalog_revision, removed.catalog_revision + 1);
        assert_eq!(skill(&returned, "beta-skill").revision, 1);
        Ok(())
    }

    #[test]
    fn persists_enablement_across_store_and_database_reopen() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("base-skill", BASE_MANIFEST)?;
        fixture.write_skill(
            "dependent-skill",
            "---\nname: Dependent Skill\ndescription: Uses shared context.\ndependencies: [base-skill]\n---\n",
        )?;
        let first = fixture.load()?;
        let dependent = skill(&first, "dependent-skill");
        fixture.enable(&dependent.id, dependent.revision)?;

        let data_dir = fixture.data_dir.clone();
        drop(fixture);
        let db = AppDatabase::open_at(data_dir.clone())?;
        let store = SkillLibraryStore::new(&data_dir);
        store.initialize()?;
        let reopened = store.load(&db)?;
        assert_contract_valid(&reopened);
        assert!(skill(&reopened, "dependent-skill").enabled);
        assert!(skill(&reopened, "base-skill").enabled);
        assert_eq!(
            skill(&reopened, "dependent-skill").revision,
            dependent.revision + 1
        );
        Ok(())
    }

    #[test]
    fn forces_a_broken_dependency_to_disable_its_dependent_on_reload() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("base-skill", BASE_MANIFEST)?;
        fixture.write_skill(
            "dependent-skill",
            "---\nname: Dependent Skill\ndescription: Uses shared context.\ndependencies: [base-skill]\n---\n",
        )?;
        let first = fixture.load()?;
        let dependent = skill(&first, "dependent-skill");
        fixture.enable(&dependent.id, dependent.revision)?;

        fixture.write_skill("base-skill", "no longer a manifest")?;
        let broken = fixture.load()?;
        let dependent_now = skill(&broken, "dependent-skill");
        assert!(!dependent_now.enabled);
        assert_eq!(dependent_now.health, "needs-attention");
        assert_eq!(skill(&broken, "base-skill").health, "invalid");

        let reloaded = fixture.load()?;
        assert_eq!(
            skill(&reloaded, "dependent-skill").revision,
            dependent_now.revision
        );
        Ok(())
    }

    #[test]
    fn accepts_only_the_documented_manifest_subset() {
        assert!(parse_manifest("---\nname: A\ndescription: B\n---\n").is_some());
        assert!(parse_manifest("---\nname: 'A'\ndescription: \"B\"\n---\n").is_some());
        assert!(parse_manifest("---\nname: A\ndescription: B\ntags: [x, y]\n---\n").is_some());
        assert!(
            parse_manifest("---\nname: A\ndescription: B\ntags:\n  - x\n  - y\n---\n").is_some()
        );
        assert!(parse_manifest("---\nname: A\ndescription: B\nunknown: value\n---\n").is_some());
        assert!(
            parse_manifest("---\nname: A\ndescription: B\nunknown:\n  - value\n---\n").is_some()
        );
        assert!(parse_manifest("---\r\nname: A\r\ndescription: B\r\n---\r\n").is_some());

        for rejected in [
            "name: A\ndescription: B\n",
            "---\nname: A\ndescription: B\n",
            "---\n---\n",
            "---\nname: A\n---\n",
            "---\ndescription: B\n---\n",
            "---\nname:\n  first: A\ndescription: B\n---\n",
            "---\nname: |\n  A\ndescription: B\n---\n",
            "---\nname: >\ndescription: B\n---\n",
            "---\nname: A\nname: C\ndescription: B\n---\n",
            "---\nname: A\ndescription: B\nenabled-by-default: yes\n---\n",
            "---\nname: A\ndescription: B\ndependencies: [Bad-ID]\n---\n",
            "---\nname: A\ndescription: B\ndependencies: [a, a]\n---\n",
            "---\nname: A\ndescription: B\ntags: [x, X]\n---\n",
            "---\n- orphan\nname: A\ndescription: B\n---\n",
        ] {
            assert!(
                parse_manifest(rejected).is_none(),
                "expected the parser to reject: {rejected:?}"
            );
        }

        let manifest = parse_manifest("---\nname: A\ndescription: B\n---\n")
            .expect("minimal manifest should parse");
        assert_eq!(manifest.version, "1.0.0");
        assert_eq!(manifest.tags, ["local"]);
        assert!(manifest.dependencies.is_empty());
        assert!(!manifest.enabled_by_default);
    }

    #[test]
    fn keeps_private_filesystem_details_out_of_the_snapshot() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("broken-skill", "\u{feff}not a manifest at all")?;
        fixture.write_skill(
            "missing-dependent",
            "---\nname: Missing Dependent\ndescription: Needs an absent Skill.\ndependencies: [absent-skill]\n---\n",
        )?;
        let snapshot = fixture.load()?;
        let serialized = serde_json::to_string(&snapshot)?;
        let root = fixture.root.path().to_string_lossy().replace('\\', "/");
        assert!(!serialized.replace('\\', "/").contains(root.as_str()));
        assert!(!serialized.contains("SKILL.md"));
        assert!(!serialized.contains("not a manifest"));
        assert!(!serialized.contains("skills/"));
        Ok(())
    }

    struct Fixture {
        root: TempDir,
        data_dir: PathBuf,
        db: AppDatabase,
        store: SkillLibraryStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let data_dir = root.path().join("data");
            let db = AppDatabase::open_at(data_dir.clone())?;
            let store = SkillLibraryStore::new(&data_dir);
            store.initialize()?;
            Ok(Self {
                root,
                data_dir,
                db,
                store,
            })
        }

        fn skills_dir(&self) -> PathBuf {
            self.data_dir.join("skills")
        }

        fn packages_dir(&self) -> PathBuf {
            self.data_dir.join("skill-packages")
        }

        fn write_skill(&self, id: &str, content: &str) -> Result<()> {
            let directory = self.skills_dir().join(id);
            fs::create_dir_all(&directory)?;
            fs::write(directory.join("SKILL.md"), content)?;
            Ok(())
        }

        fn load(&self) -> Result<SkillLibrarySnapshot> {
            let snapshot = self.store.load(&self.db)?;
            assert_contract_valid(&snapshot);
            Ok(snapshot)
        }

        fn enable(&self, id: &str, revision: i64) -> Result<super::SkillLibraryEnablementResult> {
            self.set_enablement("enable", id, revision)
        }

        fn disable(&self, id: &str, revision: i64) -> Result<super::SkillLibraryEnablementResult> {
            self.set_enablement("disable", id, revision)
        }

        fn set_enablement(
            &self,
            action: &str,
            id: &str,
            revision: i64,
        ) -> Result<super::SkillLibraryEnablementResult> {
            self.store.set_enablement(
                &self.db,
                SkillLibraryEnablementInput {
                    action: action.to_owned(),
                    skill_id: id.to_owned(),
                    expected_skill_revision: revision,
                },
            )
        }

        fn load_preview(&self, id: &str, revision: i64) -> Result<super::SkillLibraryPreview> {
            self.store.load_preview(
                &self.db,
                super::SkillLibraryPreviewInput {
                    skill_id: id.to_owned(),
                    expected_skill_revision: revision,
                },
            )
        }

        fn import_skill(
            &self,
            source_path: &str,
            catalog_revision: i64,
        ) -> Result<super::SkillLibraryImportResult> {
            self.store.import_skill(
                &self.db,
                super::SkillLibraryImportInput {
                    action: "import".to_owned(),
                    expected_catalog_revision: catalog_revision,
                    source_path: source_path.to_owned(),
                },
            )
        }

        fn create_skill(
            &self,
            catalog_revision: i64,
            id: &str,
            name: &str,
            description: &str,
            markdown: &str,
        ) -> Result<super::SkillLibraryCreateResult> {
            self.store.create_skill(
                &self.db,
                SkillLibraryCreateInput {
                    action: "create".to_owned(),
                    expected_catalog_revision: catalog_revision,
                    id: id.to_owned(),
                    name: name.to_owned(),
                    description: description.to_owned(),
                    version: "1.0.0".to_owned(),
                    tags: vec!["local".to_owned()],
                    markdown: markdown.to_owned(),
                },
            )
        }

        fn validate_skill(
            &self,
            id: &str,
            revision: i64,
        ) -> Result<super::SkillLibraryValidationResult> {
            self.store.validate_skill(
                &self.db,
                SkillLibraryValidationInput {
                    action: "validate".to_owned(),
                    skill_id: id.to_owned(),
                    expected_skill_revision: revision,
                },
            )
        }

        fn package_skill(&self, id: &str, revision: i64) -> Result<super::SkillPackageArtifact> {
            self.store.package_skill(
                &self.db,
                SkillLibraryPackageInput {
                    action: "package".to_owned(),
                    skill_id: id.to_owned(),
                    expected_skill_revision: revision,
                    expected_preview_revision: revision,
                },
            )
        }

        fn delete_skill(
            &self,
            id: &str,
            catalog_revision: i64,
            skill_revision: i64,
        ) -> Result<super::SkillLibraryDeleteResult> {
            self.store.delete_skill(
                &self.db,
                SkillLibraryDeleteInput {
                    action: "delete".to_owned(),
                    skill_id: id.to_owned(),
                    expected_catalog_revision: catalog_revision,
                    expected_skill_revision: skill_revision,
                },
            )
        }

        /// Inserts a `pipeline_ledger` row directly so tests can exercise the
        /// active-pipeline Stage→Skill binding check without going through
        /// the full PipelineLedger write path.
        fn seed_pipeline_ledger_row(
            &self,
            pipeline_id: &str,
            cwd: &str,
            status: &str,
            stages_snapshot_json: Option<&str>,
        ) -> Result<()> {
            self.db.with_chat_history_mut(|connection| {
                connection.execute(
                    "INSERT INTO pipeline_ledger \
                     (pipeline_id, cwd, task_summary, pipeline_status, stages_snapshot_json, \
                      created_at, finished_at) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL)",
                    rusqlite::params![
                        pipeline_id,
                        cwd,
                        "test pipeline",
                        status,
                        stages_snapshot_json,
                        "2026-08-03T00:00:00Z",
                    ],
                )?;
                Ok(())
            })
        }

        fn validation_state(
            &self,
            id: &str,
        ) -> Result<(Option<String>, Option<String>, Option<String>)> {
            self.db.with_config(|connection| {
                connection
                    .query_row(
                        "SELECT validation_fingerprint, validation_status, validation_checked_at
                         FROM skill_library_entry_state WHERE skill_id = ?1",
                        [id],
                        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                    )
                    .map_err(Into::into)
            })
        }

        fn entry_rows(&self) -> Result<Vec<EntryRow>> {
            self.db.with_config(|connection| {
                let rows = connection
                    .prepare(
                        "SELECT skill_id, revision, content_fingerprint, enabled, source, installed_at, updated_at
                         FROM skill_library_entry_state ORDER BY skill_id ASC",
                    )?
                    .query_map([], |row| {
                        Ok((
                            row.get(0)?,
                            row.get(1)?,
                            row.get(2)?,
                            row.get(3)?,
                            row.get(4)?,
                            row.get(5)?,
                            row.get(6)?,
                        ))
                    })?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                Ok(rows)
            })
        }
    }

    fn skill<'a>(snapshot: &'a SkillLibrarySnapshot, id: &str) -> &'a SkillLibraryItem {
        snapshot
            .skills
            .iter()
            .find(|item| item.id == id)
            .expect("Skill fixture must exist")
    }

    /// Mirrors `skillLibrarySnapshotValidationError` and
    /// `skillLibraryItemValidationError` from `src/domain/skillLibrary.ts`, so a
    /// snapshot the TypeScript mapper would reject fails in Rust first.
    fn assert_contract_valid(snapshot: &SkillLibrarySnapshot) {
        assert!(snapshot.catalog_revision >= 1);
        assert!(snapshot.skills.len() <= MAX_SKILLS);
        let mut ids = HashSet::new();
        let mut names = HashSet::new();
        let mut previous_order = 0;
        for item in &snapshot.skills {
            assert!(
                validate_skill_id(&item.id).is_ok(),
                "invalid id {}",
                item.id
            );
            assert!(ids.insert(item.id.clone()), "duplicate id {}", item.id);
            assert!(
                names.insert(normalize_name(&item.name)),
                "duplicate name {}",
                item.name
            );
            assert!(item.sort_order > previous_order, "order is not increasing");
            previous_order = item.sort_order;
            assert!(item.revision >= 1);
            assert_bounded(&item.name, 120);
            assert_bounded(&item.description, 600);
            assert_bounded(&item.version, 48);
            assert!(
                matches!(item.source, "local" | "imported" | "clawhub"),
                "unexpected source {}",
                item.source
            );
            assert_eq!(item.enablement_policy, "user-controlled");
            assert!(matches!(
                item.health,
                "ready" | "needs-attention" | "invalid"
            ));
            match (item.health, item.health_detail.as_deref()) {
                ("ready", None) => {}
                ("ready", Some(_)) => panic!("ready Skill must not carry a health detail"),
                (_, Some(detail)) => assert_bounded(detail, 500),
                (_, None) => panic!("non-ready Skill requires a health detail"),
            }
            if item.health == "invalid" {
                assert!(!item.enabled, "invalid Skill cannot be enabled");
            }
            assert!(!item.tags.is_empty() && item.tags.len() <= 12);
            let mut tags = HashSet::new();
            for tag in &item.tags {
                assert_bounded(tag, 60);
                assert!(tags.insert(normalize_name(tag)), "duplicate tag {tag}");
            }
            assert!(item.updated_at >= item.installed_at, "updatedAt regressed");
            assert!(item.checked_at >= item.installed_at, "checkedAt regressed");
        }
    }

    /// Mirrors `skillLibraryEnablementMetadataEqual`: everything except
    /// `enabled`, `revision`, and a forward-moving `updatedAt` must be stable.
    fn assert_enablement_metadata_stable(before: &SkillLibraryItem, after: &SkillLibraryItem) {
        assert_eq!(before.id, after.id);
        assert_eq!(before.sort_order, after.sort_order);
        assert_eq!(before.name, after.name);
        assert_eq!(before.description, after.description);
        assert_eq!(before.version, after.version);
        assert_eq!(before.source, after.source);
        assert_eq!(before.enablement_policy, after.enablement_policy);
        assert_eq!(before.health, after.health);
        assert_eq!(before.health_detail, after.health_detail);
        assert_eq!(before.installed_at, after.installed_at);
        assert_eq!(before.checked_at, after.checked_at);
        assert_eq!(before.tags, after.tags);
        assert!(after.updated_at >= before.updated_at);
        assert_eq!(after.revision, before.revision + 1);
        assert_ne!(after.enabled, before.enabled);
    }

    fn assert_bounded(value: &str, max_units: usize) {
        assert!(!value.is_empty(), "value must not be empty");
        assert_eq!(value, value.trim(), "value must be trimmed: {value}");
        assert!(
            value.encode_utf16().count() <= max_units,
            "value exceeds {max_units}: {value}"
        );
    }

    fn assert_validation(error: anyhow::Error, expected_field: &str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == expected_field
            ),
            "expected validation on {expected_field}, got {error:?}"
        );
    }

    fn assert_not_found(error: anyhow::Error, expected_resource: &str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::NotFound { resource, .. }) if *resource == expected_resource
            ),
            "expected not found on {expected_resource}, got {error:?}"
        );
    }

    #[cfg(windows)]
    fn link_directory(source: &std::path::Path, link: &std::path::Path) -> bool {
        std::os::windows::fs::symlink_dir(source, link).is_ok()
    }

    #[cfg(not(windows))]
    fn link_directory(source: &std::path::Path, link: &std::path::Path) -> bool {
        std::os::unix::fs::symlink(source, link).is_ok()
    }

    #[cfg(windows)]
    fn link_file(source: &std::path::Path, link: &std::path::Path) -> bool {
        std::os::windows::fs::symlink_file(source, link).is_ok()
    }

    #[cfg(not(windows))]
    fn link_file(source: &std::path::Path, link: &std::path::Path) -> bool {
        std::os::unix::fs::symlink(source, link).is_ok()
    }

    #[test]
    fn load_preview_returns_markdown_for_a_valid_skill() -> Result<()> {
        let fixture = Fixture::new()?;
        let manifest = "---\nname: Preview Skill\ndescription: Previewed.\nversion: 2.1.0\n---\n# Heading\nInstructions here.\n";
        fixture.write_skill("preview-skill", manifest)?;
        let snapshot = fixture.load()?;
        let skill = skill(&snapshot, "preview-skill");
        let preview = fixture.load_preview(&skill.id, skill.revision)?;
        assert_eq!(preview.skill_id, "preview-skill");
        assert_eq!(preview.skill_revision, skill.revision);
        assert_eq!(preview.name, "Preview Skill");
        assert_eq!(preview.description, "Previewed.");
        assert_eq!(preview.version, "2.1.0");
        assert_eq!(preview.markdown.as_deref(), Some(manifest));
        Ok(())
    }

    #[test]
    fn load_preview_returns_null_markdown_for_a_broken_manifest() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("broken-skill", "not a manifest")?;
        let snapshot = fixture.load()?;
        let broken = skill(&snapshot, "broken-skill");
        let preview = fixture.load_preview(&broken.id, broken.revision)?;
        assert_eq!(preview.skill_id, "broken-skill");
        assert_eq!(preview.markdown, None);
        Ok(())
    }

    #[test]
    fn load_preview_rejects_stale_revision_and_unknown_id() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("base-skill", BASE_MANIFEST)?;
        let snapshot = fixture.load()?;
        let base = skill(&snapshot, "base-skill");
        assert_validation(
            fixture
                .load_preview(&base.id, base.revision + 10)
                .expect_err("stale revision must fail"),
            "expectedSkillRevision",
        );
        assert_not_found(
            fixture
                .load_preview("absent-skill", 1)
                .expect_err("unknown Skill must fail"),
            "skill",
        );
        Ok(())
    }

    #[test]
    fn import_skill_installs_a_directory_source_as_imported() -> Result<()> {
        let fixture = Fixture::new()?;
        let source_dir = fixture.root.path().join("source-skill");
        fs::create_dir_all(&source_dir)?;
        let manifest = "---\nname: Imported Skill\ndescription: From directory.\nversion: 1.2.3\n---\n# Body\n";
        fs::write(source_dir.join("SKILL.md"), manifest)?;

        let snapshot = fixture.load()?;
        let result =
            fixture.import_skill(&source_dir.to_string_lossy(), snapshot.catalog_revision)?;
        assert_eq!(result.catalog_revision, snapshot.catalog_revision + 1);
        assert_eq!(result.skill.id, "source-skill");
        assert_eq!(result.skill.source, "imported");
        assert_eq!(result.skill.revision, 1);
        assert!(!result.skill.enabled);

        let reloaded = fixture.load()?;
        let imported = skill(&reloaded, "source-skill");
        assert_eq!(imported.source, "imported");
        assert_eq!(imported.name, "Imported Skill");
        assert!(fixture.skills_dir().join("source-skill").exists());
        assert!(fixture.skills_dir().join("source-skill/SKILL.md").exists());
        Ok(())
    }

    #[test]
    fn import_skill_installs_a_single_file_source() -> Result<()> {
        let fixture = Fixture::new()?;
        let source_file = fixture.root.path().join("file-skill.md");
        let manifest = "---\nname: File Skill\ndescription: From file.\n---\n# Body\n";
        fs::write(&source_file, manifest)?;

        let snapshot = fixture.load()?;
        let result =
            fixture.import_skill(&source_file.to_string_lossy(), snapshot.catalog_revision)?;
        assert_eq!(result.skill.id, "file-skill");
        assert_eq!(result.skill.source, "imported");
        assert!(fixture.skills_dir().join("file-skill/SKILL.md").exists());
        Ok(())
    }

    #[test]
    fn import_skill_rejects_id_and_name_collisions() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("base-skill", BASE_MANIFEST)?;
        let snapshot = fixture.load()?;

        // ID collision: the source dir leaf matches an existing skill id.
        let source_dir = fixture.root.path().join("base-skill");
        fs::create_dir_all(&source_dir)?;
        fs::write(source_dir.join("SKILL.md"), BASE_MANIFEST)?;
        assert_validation(
            fixture
                .import_skill(&source_dir.to_string_lossy(), snapshot.catalog_revision)
                .expect_err("id collision must fail"),
            "sourcePath",
        );

        // Name collision: different id but same normalized name.
        let source_dir2 = fixture.root.path().join("duplicate-name");
        fs::create_dir_all(&source_dir2)?;
        fs::write(
            source_dir2.join("SKILL.md"),
            "---\nname: Base Skill\ndescription: Duplicate name.\n---\n",
        )?;
        assert_validation(
            fixture
                .import_skill(&source_dir2.to_string_lossy(), snapshot.catalog_revision)
                .expect_err("name collision must fail"),
            "sourcePath",
        );

        // Verify no partial writes were left behind.
        assert!(!fixture.skills_dir().join("duplicate-name").exists());
        Ok(())
    }

    #[test]
    fn import_skill_rejects_invalid_manifest_and_oversized_sources() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;

        // Invalid manifest.
        let source_dir = fixture.root.path().join("bad-manifest");
        fs::create_dir_all(&source_dir)?;
        fs::write(source_dir.join("SKILL.md"), "not a manifest")?;
        assert_validation(
            fixture
                .import_skill(&source_dir.to_string_lossy(), snapshot.catalog_revision)
                .expect_err("invalid manifest must fail"),
            "manifest",
        );

        // Oversized manifest.
        let oversized_dir = fixture.root.path().join("oversized-import");
        fs::create_dir_all(&oversized_dir)?;
        let oversized_content = format!(
            "---\nname: Big\ndescription: Too large.\n---\n{}",
            "x".repeat(MAX_MANIFEST_BYTES as usize)
        );
        fs::write(oversized_dir.join("SKILL.md"), oversized_content)?;
        assert_validation(
            fixture
                .import_skill(&oversized_dir.to_string_lossy(), snapshot.catalog_revision)
                .expect_err("oversized manifest must fail"),
            "manifest",
        );

        // Invalid skill id from directory name.
        let bad_id_dir = fixture.root.path().join("Bad ID");
        fs::create_dir_all(&bad_id_dir)?;
        fs::write(bad_id_dir.join("SKILL.md"), BASE_MANIFEST)?;
        assert_validation(
            fixture
                .import_skill(&bad_id_dir.to_string_lossy(), snapshot.catalog_revision)
                .expect_err("invalid id must fail"),
            "sourcePath",
        );
        Ok(())
    }

    #[test]
    fn import_skill_rejects_self_referential_dependency() -> Result<()> {
        let fixture = Fixture::new()?;
        let source_dir = fixture.root.path().join("self-cycle");
        fs::create_dir_all(&source_dir)?;
        fs::write(
            source_dir.join("SKILL.md"),
            "---\nname: Self Cycle\ndescription: Depends on itself.\ndependencies: [self-cycle]\n---\n",
        )?;
        let snapshot = fixture.load()?;
        assert_validation(
            fixture
                .import_skill(&source_dir.to_string_lossy(), snapshot.catalog_revision)
                .expect_err("self-referential dependency must fail"),
            "manifest",
        );
        Ok(())
    }

    #[test]
    fn import_skill_preview_works_after_import() -> Result<()> {
        let fixture = Fixture::new()?;
        let source_dir = fixture.root.path().join("previewable-skill");
        fs::create_dir_all(&source_dir)?;
        let manifest =
            "---\nname: Previewable\ndescription: Can be previewed.\n---\n# Heading\nBody text.\n";
        fs::write(source_dir.join("SKILL.md"), manifest)?;

        let snapshot = fixture.load()?;
        let result =
            fixture.import_skill(&source_dir.to_string_lossy(), snapshot.catalog_revision)?;

        let preview = fixture.load_preview(&result.skill.id, result.skill.revision)?;
        assert_eq!(preview.markdown.as_deref(), Some(manifest));
        Ok(())
    }

    #[test]
    fn create_skill_publishes_canonical_manifest_but_returns_authored_body() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        let authored = "# Created Skill\nUse the supplied instructions exactly.";

        let result = fixture.create_skill(
            snapshot.catalog_revision,
            "created-skill",
            "Created Skill",
            "A locally authored Skill.",
            authored,
        )?;
        assert_eq!(result.catalog_revision, snapshot.catalog_revision + 1);
        assert_eq!(result.skill.id, "created-skill");
        assert_eq!(result.skill.revision, 1);
        assert_eq!(result.skill.source, "local");
        assert!(!result.skill.enabled);
        assert_eq!(result.preview.markdown.as_deref(), Some(authored));

        let persisted = fixture.load_preview(&result.skill.id, result.skill.revision)?;
        let canonical = persisted
            .markdown
            .expect("created manifest must be previewable");
        assert_ne!(canonical, authored);
        assert!(canonical.starts_with("---\nname: \"Created Skill\"\n"));
        assert!(canonical.contains("enabled-by-default: false\n---\n# Created Skill"));
        assert!(parse_manifest(&canonical).is_some());
        Ok(())
    }

    #[test]
    fn create_skill_rejects_stale_colliding_capacity_and_unsafe_scalars_without_publication(
    ) -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        let authored = "# Valid heading\nInstructions remain safely bounded.";
        assert_validation(
            fixture
                .create_skill(
                    snapshot.catalog_revision + 1,
                    "stale-skill",
                    "Stale Skill",
                    "Must not be created.",
                    authored,
                )
                .expect_err("stale catalog must block create"),
            "expectedCatalogRevision",
        );
        assert!(!fixture.skills_dir().join("stale-skill").exists());

        let unsafe_result = fixture.store.create_skill(
            &fixture.db,
            SkillLibraryCreateInput {
                action: "create".to_owned(),
                expected_catalog_revision: snapshot.catalog_revision,
                id: "unsafe-skill".to_owned(),
                name: "Unsafe \" Skill".to_owned(),
                description: "Cannot round-trip through strict frontmatter.".to_owned(),
                version: "1.0.0".to_owned(),
                tags: vec!["local".to_owned()],
                markdown: authored.to_owned(),
            },
        );
        assert_validation(
            unsafe_result.expect_err("unsafe scalar must be rejected"),
            "name",
        );
        assert!(!fixture.skills_dir().join("unsafe-skill").exists());

        fixture.write_skill("existing-skill", BASE_MANIFEST)?;
        let current = fixture.load()?;
        assert_validation(
            fixture
                .create_skill(
                    current.catalog_revision,
                    "existing-skill",
                    "Different Name",
                    "An identifier collision.",
                    authored,
                )
                .expect_err("identifier collision must block create"),
            "id",
        );

        for index in 0..(MAX_SKILLS - 1) {
            fixture.write_skill(
                &format!("capacity-{index:03}"),
                &format!(
                    "---\nname: Capacity {index:03}\ndescription: Capacity entry.\n---\n# Heading\nBody.\n"
                ),
            )?;
        }
        let full = fixture.load()?;
        assert_eq!(full.skills.len(), MAX_SKILLS);
        assert_validation(
            fixture
                .create_skill(
                    full.catalog_revision,
                    "overflow-skill",
                    "Overflow Skill",
                    "Must not exceed capacity.",
                    authored,
                )
                .expect_err("capacity must block create"),
            "catalog",
        );
        assert!(!fixture.skills_dir().join("overflow-skill").exists());
        Ok(())
    }

    #[test]
    fn validation_persists_invalid_state_and_clears_it_after_content_change() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        let created = fixture.create_skill(
            snapshot.catalog_revision,
            "checked-skill",
            "Checked Skill",
            "Tracks validation state.",
            "This body deliberately omits a Markdown heading and has instructions.",
        )?;
        let invalid = fixture.validate_skill(&created.skill.id, created.skill.revision)?;
        assert_eq!(invalid.catalog_revision, created.catalog_revision);
        assert_eq!(invalid.report.status, "invalid");
        assert_eq!(invalid.skill.revision, created.skill.revision + 1);
        assert_eq!(invalid.skill.health, "invalid");
        assert!(!invalid.skill.enabled);
        assert_eq!(invalid.report.checked_at, invalid.skill.checked_at);
        assert_eq!(
            invalid
                .report
                .diagnostics
                .iter()
                .map(|diagnostic| diagnostic.code.as_str())
                .collect::<Vec<_>>(),
            ["missing-heading", "missing-instructions"]
        );
        let persisted_state = fixture.validation_state("checked-skill")?;
        assert!(persisted_state.0.is_some());
        assert_eq!(persisted_state.1.as_deref(), Some("invalid"));
        assert_eq!(
            persisted_state.2.as_deref(),
            Some(invalid.report.checked_at.as_str())
        );

        let data_dir = fixture.data_dir.clone();
        drop(fixture);
        let db = AppDatabase::open_at(data_dir.clone())?;
        let store = SkillLibraryStore::new(&data_dir);
        store.initialize()?;
        let reloaded = store.load(&db)?;
        assert_contract_valid(&reloaded);
        let reloaded_skill = skill(&reloaded, "checked-skill");
        assert_eq!(reloaded_skill.health, "invalid");
        assert_eq!(reloaded_skill.revision, invalid.skill.revision);

        fs::write(
            data_dir.join("skills/checked-skill/SKILL.md"),
            "---\nname: Checked Skill\ndescription: Tracks validation state.\nversion: 1.0.0\ntags: [local]\nenabled-by-default: false\n---\n# Checked\nUse bounded instructions.\n",
        )?;
        let reset = store.load(&db)?;
        assert_contract_valid(&reset);
        let reset_skill = skill(&reset, "checked-skill");
        assert_eq!(reset_skill.health, "ready");
        assert_eq!(reset_skill.revision, invalid.skill.revision + 1);
        let cleared: (Option<String>, Option<String>, Option<String>) =
            db.with_config(|connection| {
                connection
                    .query_row(
                        "SELECT validation_fingerprint, validation_status, validation_checked_at
                     FROM skill_library_entry_state WHERE skill_id = 'checked-skill'",
                        [],
                        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                    )
                    .map_err(Into::into)
            })?;
        assert_eq!(cleared, (None, None, None));
        Ok(())
    }

    #[test]
    fn package_artifact_survives_delete_and_can_be_reimported() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        let created = fixture.create_skill(
            snapshot.catalog_revision,
            "packaged-skill",
            "Packaged Skill",
            "Can be stored as a local package.",
            "# Package Skill\nUse this self-contained package safely.",
        )?;
        let artifact = fixture.package_skill(&created.skill.id, created.skill.revision)?;
        assert_eq!(artifact.format, "local-skill-directory");
        assert_eq!(artifact.entry_count, 1);
        assert_eq!(artifact.skill_revision, created.skill.revision);
        assert_eq!(artifact.preview_revision, created.skill.revision);
        assert_eq!(artifact.checksum.len(), 16);
        let serialized = serde_json::to_string(&artifact)?;
        assert!(!serialized.contains("skill-packages"));
        assert!(!serialized.contains(fixture.data_dir.to_string_lossy().as_ref()));

        let package_source = fixture
            .packages_dir()
            .join(&artifact.artifact_id)
            .join(&artifact.skill_id);
        assert!(package_source.join("SKILL.md").is_file());
        let deleted = fixture.delete_skill(
            &created.skill.id,
            created.catalog_revision,
            created.skill.revision,
        )?;
        assert_eq!(deleted.catalog_revision, created.catalog_revision + 1);
        assert!(package_source.join("SKILL.md").is_file());
        assert!(!fixture.skills_dir().join("packaged-skill").exists());

        let imported =
            fixture.import_skill(&package_source.to_string_lossy(), deleted.catalog_revision)?;
        assert_eq!(imported.skill.id, "packaged-skill");
        assert_eq!(imported.skill.source, "imported");
        assert!(fixture
            .skills_dir()
            .join("packaged-skill/SKILL.md")
            .is_file());
        Ok(())
    }

    #[test]
    fn delete_checks_stale_revisions_real_dependencies_and_protected_source() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("base-skill", BASE_MANIFEST)?;
        fixture.write_skill(
            "dependent-skill",
            "---\nname: Dependent Skill\ndescription: References the base.\ndependencies: [base-skill]\n---\n# Dependent\nInstructions.\n",
        )?;
        let snapshot = fixture.load()?;
        let base = skill(&snapshot, "base-skill").clone();
        let dependent = skill(&snapshot, "dependent-skill").clone();
        assert_validation(
            fixture
                .delete_skill(&base.id, snapshot.catalog_revision, base.revision + 1)
                .expect_err("stale delete revision must fail"),
            "expectedSkillRevision",
        );
        assert_validation(
            fixture
                .delete_skill(&base.id, snapshot.catalog_revision, base.revision)
                .expect_err("disabled dependent still blocks deletion"),
            "dependency",
        );
        let deleted_dependent =
            fixture.delete_skill(&dependent.id, snapshot.catalog_revision, dependent.revision)?;
        let after_dependent = fixture.load()?;
        let base_after = skill(&after_dependent, "base-skill").clone();
        fixture.db.with_config_mut(|connection| {
            connection.execute(
                "UPDATE skill_library_entry_state SET source = 'builtin' WHERE skill_id = 'base-skill'",
                [],
            )?;
            Ok(())
        })?;
        assert_validation(
            fixture
                .delete_skill(
                    &base_after.id,
                    deleted_dependent.catalog_revision,
                    base_after.revision,
                )
                .expect_err("protected source must not be deleted"),
            "source",
        );
        Ok(())
    }

    #[test]
    fn delete_skill_rejects_when_active_pipeline_references_skill() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
        let snapshot = fixture.load()?;
        let target = skill(&snapshot, "deleteable-skill").clone();

        fixture.seed_pipeline_ledger_row(
            "pipeline-active-1",
            "/workspace/alpha",
            "running",
            Some(
                r#"{"revision":3,"stages":[{"id":"design","enabled":true,"required":true,"label":"Design","description":"","preferredModelId":"","skillIds":["deleteable-skill"]}]}"#,
            ),
        )?;

        let err = fixture
            .delete_skill(&target.id, snapshot.catalog_revision, target.revision)
            .expect_err("active pipeline binding must block delete");
        assert_validation(err, "skill");

        // Skill remains in catalog + on disk.
        let after = fixture.load()?;
        assert!(
            after.skills.iter().any(|s| s.id == "deleteable-skill"),
            "skill must remain in catalog after blocked delete"
        );
        assert!(
            fixture
                .skills_dir()
                .join("deleteable-skill/SKILL.md")
                .is_file(),
            "skill source file must remain untouched"
        );

        // Bindings query returns the expected reference; verify shape directly.
        let bindings = crate::services::skill_library::bindings::find_active_skill_bindings(
            &fixture.db,
            "deleteable-skill",
        )?;
        assert_eq!(bindings.len(), 1);
        let formatted = bindings[0].to_string();
        assert!(
            formatted.contains("/workspace/alpha"),
            "binding ref must mention workspace path: {formatted}"
        );
        assert!(
            formatted.contains("design"),
            "binding ref must mention stage id: {formatted}"
        );
        assert!(
            formatted.contains("Design"),
            "binding ref must mention stage label: {formatted}"
        );
        Ok(())
    }

    #[test]
    fn delete_skill_succeeds_when_only_terminal_pipeline_references_skill() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
        let snapshot = fixture.load()?;
        let target = skill(&snapshot, "deleteable-skill").clone();

        fixture.seed_pipeline_ledger_row(
            "pipeline-terminal-1",
            "/workspace/alpha",
            "completed",
            Some(
                r#"{"revision":1,"stages":[{"id":"design","enabled":true,"required":true,"label":"Design","description":"","preferredModelId":"","skillIds":["deleteable-skill"]}]}"#,
            ),
        )?;

        let deleted =
            fixture.delete_skill(&target.id, snapshot.catalog_revision, target.revision)?;
        assert_eq!(deleted.removed_skill_id, "deleteable-skill");
        assert!(
            !fixture.skills_dir().join("deleteable-skill").exists(),
            "terminal pipeline must not block delete"
        );
        Ok(())
    }

    #[test]
    fn delete_skill_lists_all_referencing_stages_across_pipelines() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
        let snapshot = fixture.load()?;
        let target = skill(&snapshot, "deleteable-skill").clone();

        fixture.seed_pipeline_ledger_row(
            "pipeline-active-A",
            "/workspace/alpha",
            "running",
            Some(
                r#"{"revision":1,"stages":[{"id":"design","label":"Design","skillIds":["deleteable-skill"]}]}"#,
            ),
        )?;
        fixture.seed_pipeline_ledger_row(
            "pipeline-active-B",
            "/workspace/beta",
            "dispatched",
            Some(
                r#"{"revision":1,"stages":[{"id":"review","label":"Review","skillIds":["deleteable-skill"]}]}"#,
            ),
        )?;

        let err = fixture
            .delete_skill(&target.id, snapshot.catalog_revision, target.revision)
            .expect_err("active bindings across pipelines must block delete");
        assert_validation(err, "skill");

        let bindings = crate::services::skill_library::bindings::find_active_skill_bindings(
            &fixture.db,
            "deleteable-skill",
        )?;
        assert_eq!(bindings.len(), 2);
        let detail =
            crate::services::skill_library::bindings::format_skill_binding_error(&bindings)
                .expect("non-empty bindings produce error detail");
        assert!(
            detail.starts_with("Skill is bound to Stage records: "),
            "prefix must match Mock parity: {detail}"
        );
        assert!(
            detail.contains("/workspace/alpha / design (Design)"),
            "alpha ref must appear: {detail}"
        );
        assert!(
            detail.contains("/workspace/beta / review (Review)"),
            "beta ref must appear: {detail}"
        );
        Ok(())
    }

    #[test]
    fn delete_skill_skips_pipeline_with_corrupt_stages_snapshot() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
        let snapshot = fixture.load()?;
        let target = skill(&snapshot, "deleteable-skill").clone();

        // Active pipeline, but corrupt JSON — must be skipped, not block delete.
        fixture.seed_pipeline_ledger_row(
            "pipeline-corrupt",
            "/workspace/alpha",
            "running",
            Some(r"{not valid json"),
        )?;

        let deleted =
            fixture.delete_skill(&target.id, snapshot.catalog_revision, target.revision)?;
        assert_eq!(deleted.removed_skill_id, "deleteable-skill");
        assert!(
            !fixture.skills_dir().join("deleteable-skill").exists(),
            "corrupt stages_snapshot_json must not block delete"
        );
        Ok(())
    }

    #[test]
    fn import_skill_rechecks_the_catalog_revision_before_publication() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        let source = fixture.root.path().join("stale-import");
        fs::create_dir_all(&source)?;
        fs::write(
            source.join("SKILL.md"),
            "---\nname: Stale Import\ndescription: Must see catalog change.\n---\n# Import\nInstructions.\n",
        )?;
        fixture.write_skill("external-change", BASE_MANIFEST)?;
        assert_validation(
            fixture
                .import_skill(&source.to_string_lossy(), snapshot.catalog_revision)
                .expect_err("import must reject a stale catalog revision"),
            "expectedCatalogRevision",
        );
        assert!(!fixture.skills_dir().join("stale-import").exists());
        Ok(())
    }

    fn registry_candidate(name: &str, version: &str) -> super::SkillLibraryRegistryCandidate {
        super::SkillLibraryRegistryCandidate {
            name: name.to_owned(),
            description: "A ClawHub-authored Skill candidate for deterministic tests.".to_owned(),
            version: version.to_owned(),
            tags: vec!["clawhub".to_owned()],
            markdown: "# ClawHub Candidate\n\nDeterministic bounded instructions for the registry mutation tests.".to_owned(),
        }
    }

    fn registry_install_request(
        catalog_revision: i64,
        generated_id: &str,
        name: &str,
        version: &str,
    ) -> super::SkillLibraryRegistryMutationRequest {
        super::SkillLibraryRegistryMutationRequest {
            action: "install".to_owned(),
            expected_catalog_revision: catalog_revision,
            skill_id: None,
            expected_skill_revision: None,
            generated_skill_id: Some(generated_id.to_owned()),
            candidate: registry_candidate(name, version),
        }
    }

    fn registry_update_request(
        action: &str,
        catalog_revision: i64,
        skill_id: &str,
        skill_revision: i64,
        name: &str,
        version: &str,
    ) -> super::SkillLibraryRegistryMutationRequest {
        super::SkillLibraryRegistryMutationRequest {
            action: action.to_owned(),
            expected_catalog_revision: catalog_revision,
            skill_id: Some(skill_id.to_owned()),
            expected_skill_revision: Some(skill_revision),
            generated_skill_id: None,
            candidate: registry_candidate(name, version),
        }
    }

    #[test]
    fn registry_install_publishes_a_disabled_clawhub_skill() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load()?;
        assert_eq!(initial.catalog_revision, 1);

        let installed = fixture.store.registry_mutation(
            &fixture.db,
            registry_install_request(1, "clawhub-test-skill", "Context Lens", "1.4.0"),
        )?;
        assert_eq!(installed.action, "install");
        assert_eq!(installed.catalog_revision, 2);
        assert_eq!(installed.skill.source, "clawhub");
        assert_eq!(installed.skill.enablement_policy, "user-controlled");
        assert!(!installed.skill.enabled);
        assert_eq!(installed.skill.health, "ready");
        assert_eq!(installed.skill.version, "1.4.0");
        assert_eq!(installed.skill.revision, 1);
        assert_eq!(installed.preview.skill_id, installed.skill.id);
        assert_eq!(
            installed.preview.markdown.as_deref(),
            Some("# ClawHub Candidate\n\nDeterministic bounded instructions for the registry mutation tests.")
        );

        let snapshot = fixture.load()?;
        assert_eq!(snapshot.catalog_revision, 2);
        let skill = skill(&snapshot, "clawhub-test-skill");
        assert_eq!(skill.source, "clawhub");
        assert!(!skill.enabled);
        assert_eq!(skill.version, "1.4.0");
        // The published manifest is readable and valid on disk.
        let preview = fixture.load_preview("clawhub-test-skill", 1)?;
        assert_eq!(preview.name, "Context Lens");
        assert!(preview.markdown.is_some());
        Ok(())
    }

    #[test]
    fn registry_update_advances_an_installed_clawhub_skill() -> Result<()> {
        let fixture = Fixture::new()?;
        let installed = fixture.store.registry_mutation(
            &fixture.db,
            registry_install_request(1, "clawhub-update-skill", "Context Lens", "1.2.0"),
        )?;
        assert_eq!(installed.catalog_revision, 2);

        let updated = fixture.store.registry_mutation(
            &fixture.db,
            registry_update_request(
                "update",
                2,
                "clawhub-update-skill",
                1,
                "Context Lens",
                "1.4.0",
            ),
        )?;
        assert_eq!(updated.action, "update");
        assert_eq!(
            updated.catalog_revision, 2,
            "update must not bump the catalog revision"
        );
        assert_eq!(updated.skill.revision, 2);
        assert_eq!(updated.skill.version, "1.4.0");
        assert_eq!(updated.skill.source, "clawhub");
        assert_eq!(updated.skill.health, "ready");

        let snapshot = fixture.load()?;
        assert_eq!(snapshot.catalog_revision, 2);
        let skill = skill(&snapshot, "clawhub-update-skill");
        assert_eq!(skill.revision, 2);
        assert_eq!(skill.version, "1.4.0");
        let preview = fixture.load_preview("clawhub-update-skill", 2)?;
        assert_eq!(preview.version, "1.4.0");
        Ok(())
    }

    #[test]
    fn registry_replace_flips_source_and_disables_a_same_named_skill() -> Result<()> {
        let fixture = Fixture::new()?;
        let created = fixture.create_skill(
            1,
            "release-notes-local",
            "Release Notes",
            "A local Skill that collides with a ClawHub entry name.",
            "# Release Notes\n\nLocal deterministic instructions for the replace test.",
        )?;
        assert_eq!(created.catalog_revision, 2);
        assert_eq!(created.skill.source, "local");

        let replaced = fixture.store.registry_mutation(
            &fixture.db,
            registry_update_request(
                "replace",
                2,
                "release-notes-local",
                1,
                "Release Notes",
                "1.2.0",
            ),
        )?;
        assert_eq!(replaced.action, "replace");
        assert_eq!(
            replaced.catalog_revision, 2,
            "replace must not bump the catalog revision"
        );
        assert_eq!(replaced.skill.source, "clawhub");
        assert!(!replaced.skill.enabled);
        assert_eq!(replaced.skill.version, "1.2.0");
        assert_eq!(replaced.skill.revision, 2);

        let snapshot = fixture.load()?;
        let skill = skill(&snapshot, "release-notes-local");
        assert_eq!(skill.source, "clawhub");
        assert!(!skill.enabled);
        assert_eq!(skill.version, "1.2.0");
        assert_eq!(skill.health, "ready");
        Ok(())
    }

    #[test]
    fn registry_mutation_rejects_stale_revisions_and_invalid_shapes() -> Result<()> {
        let fixture = Fixture::new()?;
        let installed = fixture.store.registry_mutation(
            &fixture.db,
            registry_install_request(1, "clawhub-guard-skill", "Context Lens", "1.2.0"),
        )?;

        // Stale catalog revision on install.
        assert_validation(
            fixture
                .store
                .registry_mutation(
                    &fixture.db,
                    registry_install_request(1, "clawhub-second", "Dependency Ledger", "1.3.0"),
                )
                .expect_err("install must reject a stale catalog revision"),
            "expectedCatalogRevision",
        );
        assert!(!fixture.skills_dir().join("clawhub-second").exists());

        // Update with a stale skill revision.
        assert_validation(
            fixture
                .store
                .registry_mutation(
                    &fixture.db,
                    registry_update_request(
                        "update",
                        installed.catalog_revision,
                        "clawhub-guard-skill",
                        5,
                        "Context Lens",
                        "1.4.0",
                    ),
                )
                .expect_err("update must reject a stale skill revision"),
            "expectedSkillRevision",
        );

        // Update a non-ClawHub Skill is refused.
        let created = fixture.create_skill(
            installed.catalog_revision,
            "local-guard",
            "Local Guard",
            "A local Skill that must not be updated by ClawHub.",
            "# Local Guard\n\nLocal instructions must stay local.",
        )?;
        let catalog_revision = created.catalog_revision;
        assert_validation(
            fixture
                .store
                .registry_mutation(
                    &fixture.db,
                    registry_update_request(
                        "update",
                        catalog_revision,
                        "local-guard",
                        1,
                        "Local Guard",
                        "1.1.0",
                    ),
                )
                .expect_err("update must require a clawhub source"),
            "skillId",
        );

        // Replacing an existing ClawHub Skill is refused (must use update).
        assert_validation(
            fixture
                .store
                .registry_mutation(
                    &fixture.db,
                    registry_update_request(
                        "replace",
                        catalog_revision,
                        "clawhub-guard-skill",
                        1,
                        "Context Lens",
                        "1.4.0",
                    ),
                )
                .expect_err("replace must refuse an existing clawhub source"),
            "skillId",
        );

        // Candidate/name mismatch is refused.
        assert_validation(
            fixture
                .store
                .registry_mutation(
                    &fixture.db,
                    registry_update_request(
                        "update",
                        catalog_revision,
                        "clawhub-guard-skill",
                        1,
                        "Different Name",
                        "1.4.0",
                    ),
                )
                .expect_err("update must refuse a name mismatch"),
            "candidate",
        );

        // Invalid request shapes are refused before any write.
        let invalid_action = registry_update_request(
            "install",
            1,
            "clawhub-guard-skill",
            1,
            "Context Lens",
            "1.4.0",
        );
        assert_validation(
            fixture
                .store
                .registry_mutation(&fixture.db, invalid_action)
                .expect_err("install requires a generated id shape"),
            "skillId",
        );
        Ok(())
    }

    #[test]
    fn registry_install_rejects_a_same_named_skill_and_leaves_no_directory() -> Result<()> {
        // Both the publish preflight and the final transaction re-check the
        // name graph; a same-named Skill already in the catalog must block the
        // install before any directory is published.
        let fixture = Fixture::new()?;
        let generated = "clawhub-collision";
        fixture.write_skill(
            "existing-same-name",
            "---\nname: Collision Name\ndescription: Same normalized name.\n---\n# Collision\nInstructions.\n",
        )?;
        let snapshot = fixture.load()?;
        assert_validation(
            fixture
                .store
                .registry_mutation(
                    &fixture.db,
                    registry_install_request(
                        snapshot.catalog_revision,
                        generated,
                        "Collision Name",
                        "1.0.0",
                    ),
                )
                .expect_err("same-named Skill must block registry install"),
            "skillId",
        );
        assert!(
            !fixture.skills_dir().join(generated).exists(),
            "no partial directory may remain after a rejected install"
        );
        Ok(())
    }
}
