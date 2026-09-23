//! Filesystem layer for the Skill library `SKILL.md` manifests (item #11).
//!
//! Owns the app-owned-directory guards, the bounded manifest read/write, the
//! per-directory manifest scan, and the staging / rollback helpers used to
//! publish, delete, and restore Skill directories. Split out of `store.rs`
//! without behaviour change: the inherent `impl` block below stays on
//! [`SkillLibraryStore`], so every call site in `store.rs` is unchanged.

use std::{
    fs::{self, File, Metadata},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::Ordering,
};

use anyhow::{Context, Result};

use super::store::{
    fingerprint, is_link_like, parse_manifest, validate_real_directory, validate_skill_id,
    validation, ScannedSkill, SkillLibraryStore, MAX_MANIFEST_BYTES, SKILL_MANIFEST_FILE,
};
use crate::services::error::ServiceError;

/// Bounded retry budget for reserving a unique staging or artifact child name.
const MAX_STAGING_ATTEMPTS: usize = 128;

impl SkillLibraryStore {
    pub(super) fn create_staging_directory(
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

    pub(super) fn next_available_child_path(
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

    pub(super) fn next_artifact_id(&self, canonical_package_root: &Path) -> Result<String> {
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

    pub(super) fn owned_skill_directory(
        &self,
        canonical_root: &Path,
        skill_id: &str,
    ) -> Result<PathBuf> {
        validate_skill_id(skill_id)?;
        let directory = canonical_root.join(skill_id);
        validate_existing_direct_child(canonical_root, &directory, "skill")?;
        Ok(directory)
    }

    pub(super) fn read_owned_manifest(
        &self,
        canonical_root: &Path,
        skill_id: &str,
    ) -> Result<Vec<u8>> {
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

    pub(super) fn publish_staged_directory(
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

    pub(super) fn cleanup_owned_directory(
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

    pub(super) fn restore_deleted_directory(
        &self,
        canonical_root: &Path,
        staging: &Path,
        destination: &Path,
    ) {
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
}

pub(super) fn ensure_child_absent(path: &Path, field: &'static str) -> Result<()> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Ok(_) => validation(field),
        Err(error) => Err(anyhow::Error::new(error).context("inspect Skill child target")),
    }
}

/// Checks that an existing candidate is a real direct child of a canonical,
/// app-owned root. This prevents cleanup/rename paths from ever targeting the
/// root itself, a nested directory, or a reparse point.
pub(super) fn validate_existing_direct_child(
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
pub(super) fn remove_owned_directory(
    root: &Path,
    directory: &Path,
    field: &'static str,
) -> Result<()> {
    validate_existing_direct_child(root, directory, field)?;
    fs::remove_dir_all(directory).context("remove app-owned Skill directory")
}

/// Projects one candidate directory into a scanned entry. Every failure mode
/// yields an entry without a manifest so a single broken Skill stays isolated;
/// the synthetic fingerprint keeps its persisted revision stable until the
/// failure mode or the file content actually changes.
pub(super) fn scan_manifest(id: &str, canonical_root: &Path, directory: &Path) -> ScannedSkill {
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
pub(super) fn read_bounded_manifest(path: &Path, observed: &Metadata) -> Option<Vec<u8>> {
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

pub(super) fn write_new_manifest(directory: &Path, bytes: &[u8]) -> Result<()> {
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

/// Writes a new file with `create_new` semantics at an explicit path (used for
/// staged registry manifests inside an owned Skill directory).
pub(super) fn write_new_file(path: &Path, bytes: &[u8]) -> Result<()> {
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
pub(super) fn replace_manifest_bytes(directory: &Path, bytes: &[u8]) -> Result<()> {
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
