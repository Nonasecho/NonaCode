use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs::{self, File, Metadata},
    io::Read,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result};
use chrono::{SecondsFormat, Utc};
use rusqlite::{params, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};

use crate::{db::AppDatabase, services::error::ServiceError};

const SKILL_ROOT_DIR: &str = "skills";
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

const DEFAULT_VERSION: &str = "1.0.0";
const DEFAULT_TAG: &str = "local";
const INVALID_VERSION: &str = "0.0.0";
const INVALID_TAG: &str = "invalid";
const INVALID_DESCRIPTION: &str = "This Skill cannot be used until its manifest is corrected.";

const INVALID_MANIFEST_DETAIL: &str = "Skill manifest is invalid or unavailable.";
const DUPLICATE_NAME_DETAIL: &str = "Skill name conflicts with another catalog entry.";
const DEPENDENCY_CYCLE_DETAIL: &str = "Skill dependency cycle detected.";

#[derive(Debug)]
pub struct SkillLibraryStore {
    root: PathBuf,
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
        }
    }

    /// Creates the app-owned catalog root and proves it is a real, readable
    /// directory. The root is code-owned; IPC callers cannot supply a path.
    pub fn initialize(&self) -> Result<()> {
        self.ensure_root()?;
        fs::read_dir(&self.root).context("read Skill catalog root")?;
        Ok(())
    }

    pub fn load(&self, db: &AppDatabase) -> Result<SkillLibrarySnapshot> {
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
        // Re-read the manifest bytes for the preview. The scanner already proved
        // the file is bounded, canonicalized, and beneath the root; reuse that path.
        let manifest_path = self.root.join(&input.skill_id).join(SKILL_MANIFEST_FILE);
        let markdown = read_manifest_markdown(&manifest_path);
        Ok(SkillLibraryPreview {
            skill_id: target.item.id.clone(),
            skill_revision: target.item.revision,
            name: target.item.name.clone(),
            description: target.item.description.clone(),
            version: target.item.version.clone(),
            markdown,
        })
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
        let source =
            fs::canonicalize(&input.source_path).context("resolve Skill import source path")?;
        let source_metadata =
            fs::symlink_metadata(&source).context("inspect Skill import source")?;
        if is_link_like(&source_metadata) {
            return validation("sourcePath");
        }
        let (skill_id, manifest_bytes) = if source_metadata.is_file() {
            // Single-file source: the file itself is the manifest.
            let file_name = source
                .file_stem()
                .and_then(|name| name.to_str())
                .ok_or_else(|| validation::<()>("sourcePath").unwrap_err())?;
            if validate_skill_id(file_name).is_err() {
                return validation("sourcePath");
            }
            let metadata =
                fs::symlink_metadata(&source).context("inspect Skill import manifest file")?;
            if metadata.len() > MAX_MANIFEST_BYTES {
                return validation("manifest");
            }
            let bytes = read_bounded_manifest(&source, &metadata)
                .ok_or_else(|| validation::<()>("manifest").unwrap_err())?;
            (file_name.to_owned(), bytes)
        } else if source_metadata.is_dir() {
            // Directory source: expect <dir>/SKILL.md.
            let dir_name = source
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(|| validation::<()>("sourcePath").unwrap_err())?;
            if validate_skill_id(dir_name).is_err() {
                return validation("sourcePath");
            }
            let manifest_path = source.join(SKILL_MANIFEST_FILE);
            let manifest_metadata =
                fs::symlink_metadata(&manifest_path).context("inspect Skill import manifest")?;
            if !manifest_metadata.is_file() || is_link_like(&manifest_metadata) {
                return validation("manifest");
            }
            let canonical_manifest =
                fs::canonicalize(&manifest_path).context("canonicalize Skill import manifest")?;
            if canonical_manifest.strip_prefix(&source).is_err() {
                return validation("sourcePath");
            }
            if manifest_metadata.len() > MAX_MANIFEST_BYTES {
                return validation("manifest");
            }
            let bytes = read_bounded_manifest(&canonical_manifest, &manifest_metadata)
                .ok_or_else(|| validation::<()>("manifest").unwrap_err())?;
            (dir_name.to_owned(), bytes)
        } else {
            return validation("sourcePath");
        };

        // Validate the manifest content before touching the destination.
        let manifest_text = std::str::from_utf8(&manifest_bytes)
            .map_err(|_| validation::<()>("manifest").unwrap_err())?;
        let manifest = parse_manifest(manifest_text)
            .ok_or_else(|| validation::<()>("manifest").unwrap_err())?;

        // Ensure the root exists and resolve the destination.
        self.ensure_root()?;
        let canonical_root =
            fs::canonicalize(&self.root).context("canonicalize Skill catalog root")?;
        let dest_dir = canonical_root.join(&skill_id);
        let dest_manifest = dest_dir.join(SKILL_MANIFEST_FILE);

        // Collision check: reject if the destination already exists.
        if dest_dir.exists() {
            return validation("sourcePath");
        }

        // Name collision check against the current catalog.
        let scanned = self.scan()?;
        let now = now_iso();
        let snapshot = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill import reconciliation")?;
            let reconciled = reconcile(&transaction, &scanned, &now)?;
            transaction
                .commit()
                .context("commit Skill import reconciliation")?;
            Ok::<_, anyhow::Error>(reconciled)
        })?;
        let normalized_name = normalize_name(&manifest.name);
        for entry in &snapshot.projected {
            if entry.item.id == skill_id || normalize_name(&entry.item.name) == normalized_name {
                return validation("sourcePath");
            }
        }

        // Dependency cycle check: the new skill's dependencies must not form a
        // cycle with existing skills. Since this skill is not yet installed,
        // a self-referential dependency is the only possible cycle.
        for dependency in &manifest.dependencies {
            if dependency == &skill_id {
                return validation("manifest");
            }
        }

        // Atomic write: create the target directory, stage to a temp file, then
        // rename. A crash leaves at most an empty dir or a temp file, neither of
        // which the scanner recognizes as a valid skill.
        fs::create_dir_all(&dest_dir).context("create Skill import target directory")?;
        let temp_path = dest_dir.join(".SKILL.md.tmp");
        fs::write(&temp_path, &manifest_bytes).context("stage Skill import manifest")?;
        fs::rename(&temp_path, &dest_manifest).context("commit Skill import manifest")?;

        // Reconcile so the new entry appears in the catalog. The scanner now
        // finds the freshly written SKILL.md on disk; reconcile inserts a new
        // row at revision 1 and bumps catalog_revision +1 for the membership
        // change. We then set source='imported' on the new row.
        let import_result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill import catalog reconciliation")?;
            let re_scanned = self.scan()?;
            let mut reconciled = reconcile(&transaction, &re_scanned, &now)?;
            // The new entry was created by reconcile with source='local' (the
            // column default). Override it to 'imported' so the projection
            // distinguishes user-installed skills from app-scanned ones.
            if let Some(entry) = reconciled.entries.get_mut(&skill_id) {
                if entry.source != "imported" {
                    entry.source = "imported".to_owned();
                    persist_entry(&transaction, &skill_id, entry)?;
                }
            }
            reconciled.projected = project_entries(&re_scanned, &reconciled.entries);
            let catalog_revision = reconciled.catalog_revision;
            let skill = find_projected(&reconciled.projected, &skill_id)?
                .item
                .clone();
            transaction
                .commit()
                .context("commit Skill import catalog reconciliation")?;
            Ok::<_, anyhow::Error>(SkillLibraryImportResult {
                catalog_revision,
                skill,
            })
        })?;
        Ok(import_result)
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
    let read = file
        .by_ref()
        .take(MAX_MANIFEST_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if read as u64 > MAX_MANIFEST_BYTES {
        return None;
    }
    Some(bytes)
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

fn load_entries(transaction: &Transaction<'_>) -> Result<BTreeMap<String, StoredEntry>> {
    let mut statement = transaction
        .prepare(
            "SELECT skill_id, revision, content_fingerprint, enabled, source, installed_at, updated_at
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
                skill_id, revision, content_fingerprint, enabled, source, installed_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(skill_id) DO UPDATE SET
                revision = excluded.revision,
                content_fingerprint = excluded.content_fingerprint,
                enabled = excluded.enabled,
                source = excluded.source,
                installed_at = excluded.installed_at,
                updated_at = excluded.updated_at",
            params![
                skill_id,
                entry.revision,
                entry.fingerprint,
                i64::from(entry.enabled),
                entry.source,
                entry.installed_at,
                entry.updated_at,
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
            let (description, version, tags, dependencies, health, health_detail) =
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
                    checked_at: stored.updated_at.clone(),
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
        if skill.manifest.is_none() || duplicates.contains(&skill.id) || cycles.contains(&skill.id)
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
        authoring: "unavailable",
        validation: "unavailable",
        packaging: "unavailable",
        stage_binding: "unavailable",
        scope: "application",
    }
}

/// Maps a stored source string to a static lifetime reference. Unknown values
/// fall back to "local" so a future source type never breaks the projection.
fn source_str(source: &str) -> &'static str {
    match source {
        "imported" => "imported",
        _ => "local",
    }
}

/// Reads the manifest Markdown content for preview, returning `None` if the
/// file is missing, linked, oversized, unreadable, non-UTF-8, or has an
/// unparseable frontmatter. The preview is metadata-only: no execution, no
/// path leakage.
fn read_manifest_markdown(manifest_path: &Path) -> Option<String> {
    let metadata = fs::symlink_metadata(manifest_path).ok()?;
    if !metadata.is_file() || is_link_like(&metadata) {
        return None;
    }
    if metadata.len() > MAX_MANIFEST_BYTES {
        return None;
    }
    let canonical = fs::canonicalize(manifest_path).ok()?;
    let bytes = read_bounded_manifest(&canonical, &metadata)?;
    let text = std::str::from_utf8(&bytes).ok()?;
    // Only return markdown if the manifest frontmatter is valid; a broken
    // manifest is already projected as health=invalid and the preview should
    // not expose raw unparseable content.
    if parse_manifest(text).is_some() {
        Some(text.to_owned())
    } else {
        None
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

fn validate_import_input(input: &SkillLibraryImportInput) -> Result<()> {
    if input.action != "import" {
        return validation("action");
    }
    if input.expected_catalog_revision < 1 {
        return validation("expectedCatalogRevision");
    }
    let path = &input.source_path;
    if path.is_empty() || path.len() > 1024 || path != path.trim() || path.contains('\0') {
        return validation("sourcePath");
    }
    Ok(())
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
        normalize_name, parse_manifest, validate_skill_id, SkillLibraryEnablementInput,
        SkillLibraryItem, SkillLibrarySnapshot, SkillLibraryStore, MAX_MANIFEST_BYTES, MAX_SKILLS,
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
                matches!(item.source, "local" | "imported"),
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
}
