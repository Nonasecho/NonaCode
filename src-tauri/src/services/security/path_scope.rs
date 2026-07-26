use std::{
    fs,
    path::{Component, Path, PathBuf},
};

use anyhow::{Context, Result};

use crate::services::error::ServiceError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FsEntryKind {
    Any,
    File,
    Directory,
}

/// Canonical path prevalidation for workspace-scoped operations.
///
/// Consumers must still bind authorization to the filesystem operation with
/// no-follow/create-new semantics or revalidation after opening the target.
#[derive(Debug, Clone)]
pub struct WorkspacePathScope {
    root: PathBuf,
}

impl WorkspacePathScope {
    pub fn new(raw_root: impl AsRef<Path>) -> Result<Self> {
        let raw_root = require_absolute_utf8_path(raw_root.as_ref())?;
        let metadata = metadata_or_not_found(raw_root, "workspace_directory")?;
        if !metadata.is_dir() {
            return Err(
                ServiceError::validation("path", "workspace root must be a directory").into(),
            );
        }
        fs::read_dir(raw_root).context("workspace root cannot be read")?;
        let root = fs::canonicalize(raw_root).context("failed to canonicalize workspace root")?;
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn resolve_existing(
        &self,
        raw_path: impl AsRef<Path>,
        expected_kind: FsEntryKind,
    ) -> Result<PathBuf> {
        let raw_path = require_absolute_utf8_path(raw_path.as_ref())?;
        if raw_path
            .components()
            .any(|component| component == Component::ParentDir)
        {
            return Err(ServiceError::validation("path", "parent traversal is not allowed").into());
        }
        metadata_or_not_found(raw_path, "workspace_entry")?;
        let canonical =
            fs::canonicalize(raw_path).context("failed to canonicalize workspace entry")?;
        self.require_contained(&canonical)?;
        let metadata = fs::metadata(&canonical).context("failed to inspect workspace entry")?;
        match expected_kind {
            FsEntryKind::Any => {}
            FsEntryKind::File if !metadata.is_file() => {
                return Err(
                    ServiceError::validation("path", "workspace entry must be a file").into(),
                );
            }
            FsEntryKind::Directory if !metadata.is_dir() => {
                return Err(ServiceError::validation(
                    "path",
                    "workspace entry must be a directory",
                )
                .into());
            }
            FsEntryKind::File | FsEntryKind::Directory => {}
        }
        Ok(canonical)
    }

    pub fn resolve_mutation_target(
        &self,
        raw_path: impl AsRef<Path>,
        expected_kind: FsEntryKind,
    ) -> Result<PathBuf> {
        let canonical = self.resolve_existing(raw_path, expected_kind)?;
        if canonical == self.root {
            return Err(
                ServiceError::validation("path", "workspace root cannot be mutated").into(),
            );
        }
        Ok(canonical)
    }

    pub fn resolve_new_child(&self, raw_parent: impl AsRef<Path>, name: &str) -> Result<PathBuf> {
        validate_child_name(name)?;
        let parent = self.resolve_existing(raw_parent, FsEntryKind::Directory)?;
        let child = parent.join(name);
        match fs::symlink_metadata(&child) {
            Ok(_) => Err(ServiceError::conflict(
                "workspace_entry",
                "workspace entry already exists",
            )
            .into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(child),
            Err(error) => {
                Err(anyhow::Error::new(error).context("failed to inspect new workspace entry"))
            }
        }
    }

    fn require_contained(&self, canonical: &Path) -> Result<()> {
        canonical.strip_prefix(&self.root).map(|_| ()).map_err(|_| {
            ServiceError::validation("path", "workspace entry is outside the authorized root")
                .into()
        })
    }
}

fn require_absolute_utf8_path(path: &Path) -> Result<&Path> {
    if path.as_os_str().is_empty() {
        return Err(ServiceError::validation("path", "path must not be empty").into());
    }
    if path.to_str().is_none() {
        return Err(ServiceError::validation("path", "path must be valid UTF-8").into());
    }
    if !path.is_absolute() {
        return Err(ServiceError::validation("path", "path must be absolute").into());
    }
    Ok(path)
}

fn metadata_or_not_found(path: &Path, resource: &'static str) -> Result<fs::Metadata> {
    fs::metadata(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            ServiceError::not_found(resource, "requested filesystem resource was not found").into()
        } else {
            anyhow::Error::new(error).context("failed to inspect filesystem resource")
        }
    })
}

fn validate_child_name(name: &str) -> Result<()> {
    let trimmed = name.trim();
    let has_drive_prefix = trimmed.as_bytes().get(1) == Some(&b':')
        && trimmed
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphabetic);
    if name != trimmed
        || trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains('\0')
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || has_drive_prefix
        || Path::new(trimmed).is_absolute()
        || invalid_windows_child_name(trimmed)
    {
        return Err(ServiceError::validation(
            "name",
            "workspace entry name must be one path segment",
        )
        .into());
    }
    Ok(())
}

#[cfg(windows)]
fn invalid_windows_child_name(name: &str) -> bool {
    if name
        .chars()
        .any(|value| matches!(value, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
        || name.ends_with('.')
        || name.ends_with(' ')
    {
        return true;
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || stem
            .strip_prefix("COM")
            .is_some_and(is_reserved_device_number)
        || stem
            .strip_prefix("LPT")
            .is_some_and(is_reserved_device_number)
}

#[cfg(windows)]
fn is_reserved_device_number(value: &str) -> bool {
    matches!(value, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
}

#[cfg(not(windows))]
fn invalid_windows_child_name(_name: &str) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::{FsEntryKind, WorkspacePathScope};
    use crate::services::error::ServiceError;

    #[test]
    fn resolves_canonical_entries_and_new_children() -> anyhow::Result<()> {
        let root = tempdir()?;
        let directory = root.path().join("src");
        fs::create_dir(&directory)?;
        let file = directory.join("main.rs");
        fs::write(&file, "fn main() {}")?;
        let scope = WorkspacePathScope::new(root.path())?;

        assert_eq!(
            scope.resolve_existing(&file, FsEntryKind::File)?,
            fs::canonicalize(&file)?,
        );
        assert_eq!(
            scope.resolve_new_child(&directory, "lib.rs")?,
            fs::canonicalize(&directory)?.join("lib.rs")
        );
        Ok(())
    }

    #[test]
    fn rejects_relative_outside_and_parent_traversal_paths() -> anyhow::Result<()> {
        let root = tempdir()?;
        let outside = tempdir()?;
        let outside_file = outside.path().join("outside.txt");
        fs::write(&outside_file, "private")?;
        let inside_file = root.path().join("inside.txt");
        fs::write(&inside_file, "inside")?;
        let scope = WorkspacePathScope::new(root.path())?;

        assert_validation(scope.resolve_existing("inside.txt", FsEntryKind::File));
        assert_validation(scope.resolve_existing(&outside_file, FsEntryKind::File));
        assert_validation(
            scope.resolve_existing(root.path().join("child/../inside.txt"), FsEntryKind::File),
        );
        Ok(())
    }

    #[test]
    fn rejects_workspace_root_mutation_and_wrong_entry_kind() -> anyhow::Result<()> {
        let root = tempdir()?;
        let file = root.path().join("file.txt");
        fs::write(&file, "content")?;
        let scope = WorkspacePathScope::new(root.path())?;

        assert_validation(scope.resolve_mutation_target(root.path(), FsEntryKind::Directory));
        assert_validation(scope.resolve_existing(&file, FsEntryKind::Directory));
        Ok(())
    }

    #[test]
    fn rejects_invalid_or_conflicting_child_names() -> anyhow::Result<()> {
        let root = tempdir()?;
        fs::write(root.path().join("exists.txt"), "content")?;
        let scope = WorkspacePathScope::new(root.path())?;

        for name in [
            "",
            "  ",
            " leading",
            "trailing ",
            ".",
            "..",
            "../escape",
            "src\\main.rs",
            "D:temp",
        ] {
            assert_validation(scope.resolve_new_child(root.path(), name));
        }
        let error = scope
            .resolve_new_child(root.path(), "exists.txt")
            .expect_err("existing target must conflict");
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Conflict { resource, .. }) if *resource == "workspace_entry"
        ));
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_escape() -> anyhow::Result<()> {
        use std::os::unix::fs::symlink;

        let root = tempdir()?;
        let outside = tempdir()?;
        let outside_file = outside.path().join("private.txt");
        fs::write(&outside_file, "private")?;
        let link = root.path().join("link.txt");
        symlink(&outside_file, &link)?;
        let scope = WorkspacePathScope::new(root.path())?;

        assert_validation(scope.resolve_existing(&link, FsEntryKind::File));
        Ok(())
    }

    #[cfg(windows)]
    #[test]
    fn rejects_windows_symlink_escape_when_supported() -> anyhow::Result<()> {
        use std::os::windows::fs::symlink_file;

        let root = tempdir()?;
        let outside = tempdir()?;
        let outside_file = outside.path().join("private.txt");
        fs::write(&outside_file, "private")?;
        let link = root.path().join("link.txt");
        match symlink_file(&outside_file, &link) {
            Ok(()) => {}
            Err(error) if error.raw_os_error() == Some(1314) => return Ok(()),
            Err(error) => return Err(error.into()),
        }
        let scope = WorkspacePathScope::new(root.path())?;

        assert_validation(scope.resolve_existing(&link, FsEntryKind::File));
        Ok(())
    }

    #[cfg(windows)]
    #[test]
    fn rejects_windows_reserved_child_names() -> anyhow::Result<()> {
        let root = tempdir()?;
        let scope = WorkspacePathScope::new(root.path())?;

        for name in [
            "CON",
            "prn.txt",
            "COM1.log",
            "LPT9",
            "bad?.txt",
            "stream:name",
        ] {
            assert_validation(scope.resolve_new_child(root.path(), name));
        }
        Ok(())
    }

    fn assert_validation(result: anyhow::Result<std::path::PathBuf>) {
        let error = result.expect_err("path must be rejected");
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { .. })
        ));
    }
}
