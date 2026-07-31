use std::{
    fs::{self, File, Metadata, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};

use anyhow::{Context, Result};
use uuid::Uuid;

use crate::services::error::ServiceError;

/// Bounded number of attempts to reserve an unused temporary name before the
/// atomic write reports a conflict instead of looping.
const MAX_TEMP_ATTEMPTS: usize = 16;
const TEMP_PREFIX: &str = ".nonacode-workspace-";
const TEMP_SUFFIX: &str = ".tmp";

/// A filesystem entry classified without following links.
///
/// `Link` covers symlinks, junctions, and any other reparse point so callers
/// never traverse, open, or replace a target outside the authorized root.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoFollowKind {
    File,
    Directory,
    Link,
}

/// Reads an entry's own metadata. `fs::metadata` follows links and would report
/// the target, so every existence/kind decision in this module uses this.
pub fn no_follow_metadata(path: &Path, resource: &'static str) -> Result<Metadata> {
    fs::symlink_metadata(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            ServiceError::not_found(resource, "requested workspace entry was not found").into()
        } else {
            anyhow::Error::new(error).context("inspect workspace entry")
        }
    })
}

pub fn no_follow_kind(path: &Path, resource: &'static str) -> Result<NoFollowKind> {
    Ok(classify_no_follow(&no_follow_metadata(path, resource)?))
}

pub fn classify_no_follow(metadata: &Metadata) -> NoFollowKind {
    if is_link_like(metadata) {
        NoFollowKind::Link
    } else if metadata.is_dir() {
        NoFollowKind::Directory
    } else {
        NoFollowKind::File
    }
}

#[cfg(windows)]
pub fn is_link_like(metadata: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
    metadata.file_type().is_symlink()
        || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

#[cfg(not(windows))]
pub fn is_link_like(metadata: &Metadata) -> bool {
    metadata.file_type().is_symlink()
}

/// Creates an empty file at an authorized target. `create_new` fails instead of
/// truncating an entry that appeared after prevalidation, and it never follows a
/// link at the final component.
pub fn create_new_file(path: &Path) -> Result<()> {
    match OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(file) => file.sync_all().context("create workspace file"),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            Err(ServiceError::conflict("workspace_entry", "workspace entry already exists").into())
        }
        Err(error) => Err(anyhow::Error::new(error).context("create workspace file")),
    }
}

/// Creates a directory at an authorized target. `create_dir` fails when the
/// final component already exists, so an entry created after prevalidation is
/// reported as a conflict rather than adopted.
pub fn create_new_dir(path: &Path) -> Result<()> {
    match fs::create_dir(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            Err(ServiceError::conflict("workspace_entry", "workspace entry already exists").into())
        }
        Err(error) => Err(anyhow::Error::new(error).context("create workspace directory")),
    }
}

/// Reads an authorized file through one open handle, bounded independently of
/// the size the directory entry reported. The handle is revalidated after open
/// so a path swapped between prevalidation and open cannot be read as a file,
/// and a file growing during the read still cannot exceed the bound.
pub fn read_bounded_file(path: &Path, max_bytes: u64) -> Result<Vec<u8>> {
    let observed = no_follow_metadata(path, "workspace_document")?;
    if classify_no_follow(&observed) != NoFollowKind::File {
        return Err(
            ServiceError::validation("path", "workspace entry must be a regular file").into(),
        );
    }
    if observed.len() > max_bytes {
        return Err(ServiceError::validation(
            "sizeBytes",
            "workspace document exceeds the supported size",
        )
        .into());
    }

    let mut file = File::open(path).context("open workspace document")?;
    let opened = file
        .metadata()
        .context("inspect opened workspace document")?;
    if !opened.is_file() {
        return Err(
            ServiceError::validation("path", "workspace entry must be a regular file").into(),
        );
    }
    let mut bytes = Vec::new();
    let read = Read::by_ref(&mut file)
        .take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .context("read workspace document")?;
    if read as u64 > max_bytes {
        return Err(ServiceError::validation(
            "sizeBytes",
            "workspace document exceeds the supported size",
        )
        .into());
    }
    Ok(bytes)
}

/// Replaces an authorized file's contents without ever exposing a partially
/// written document: the bytes are written to a fresh sibling temporary file and
/// renamed over the target, which is atomic on one filesystem. Any failure
/// removes the temporary file and leaves the original bytes in place.
pub fn atomic_write(target: &Path, content: &[u8]) -> Result<()> {
    atomic_write_with_failpoint(target, content, false)
}

/// `fail_before_rename` is exercised only by the atomic-write failure test; it
/// injects a failure after the temporary file exists and before publication.
pub fn atomic_write_with_failpoint(
    target: &Path,
    content: &[u8],
    fail_before_rename: bool,
) -> Result<()> {
    let parent = target
        .parent()
        .ok_or_else(|| ServiceError::validation("path", "workspace document has no parent"))?;
    // Revalidate immediately before the write: the target must still be a real
    // file, not a directory or link that replaced it after prevalidation.
    let observed = require_real_file(target)?;
    let temp = reserve_temp_path(parent)?;
    let outcome = write_new_file(&temp, content)
        .and_then(|()| {
            // Keep the original file mode (for example the Unix executable bit).
            // A read-only original is left alone so cleanup can always remove the
            // temporary file; the rename then fails with the platform's error.
            if !observed.permissions().readonly() {
                fs::set_permissions(&temp, observed.permissions())
                    .context("apply workspace document permissions")?;
            }
            if fail_before_rename {
                anyhow::bail!("atomic write failpoint before publication");
            }
            require_real_file(target)?;
            fs::rename(&temp, target).context("publish workspace document")
        })
        .with_context(|| "write workspace document".to_string());
    if outcome.is_err() {
        let _ = fs::remove_file(&temp);
    }
    outcome
}

fn require_real_file(path: &Path) -> Result<Metadata> {
    let metadata = no_follow_metadata(path, "workspace_document")?;
    if classify_no_follow(&metadata) != NoFollowKind::File {
        return Err(
            ServiceError::validation("path", "workspace entry must be a regular file").into(),
        );
    }
    Ok(metadata)
}

fn reserve_temp_path(parent: &Path) -> Result<PathBuf> {
    for _ in 0..MAX_TEMP_ATTEMPTS {
        let candidate = parent.join(format!(
            "{TEMP_PREFIX}{}{TEMP_SUFFIX}",
            Uuid::new_v4().simple()
        ));
        match fs::symlink_metadata(&candidate) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(candidate),
            Ok(_) => continue,
            Err(error) => {
                return Err(anyhow::Error::new(error).context("inspect workspace document staging"))
            }
        }
    }
    Err(ServiceError::conflict(
        "workspace_document",
        "unable to reserve a workspace document staging file",
    )
    .into())
}

fn write_new_file(path: &Path, content: &[u8]) -> Result<()> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .context("create workspace document staging file")?;
    file.write_all(content)
        .context("write workspace document staging file")?;
    file.sync_all()
        .context("sync workspace document staging file")
}

/// True when `name` is a staging file created by [`atomic_write`]. A leftover
/// staging file from a crashed write is app-owned noise, not user content.
pub fn is_staging_name(name: &str) -> bool {
    name.starts_with(TEMP_PREFIX) && name.ends_with(TEMP_SUFFIX)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::{
        atomic_write, atomic_write_with_failpoint, create_new_dir, create_new_file, is_link_like,
        is_staging_name, no_follow_kind, read_bounded_file, NoFollowKind,
    };
    use crate::services::error::ServiceError;

    #[test]
    fn classifies_entries_without_following_links() -> anyhow::Result<()> {
        let root = tempdir()?;
        let file = root.path().join("file.txt");
        let directory = root.path().join("directory");
        fs::write(&file, "content")?;
        fs::create_dir(&directory)?;

        assert_eq!(
            no_follow_kind(&file, "workspace_entry")?,
            NoFollowKind::File
        );
        assert_eq!(
            no_follow_kind(&directory, "workspace_entry")?,
            NoFollowKind::Directory
        );
        let missing = no_follow_kind(&root.path().join("absent"), "workspace_entry")
            .expect_err("absent entry must be reported as not found");
        assert!(matches!(
            missing.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "workspace_entry"
        ));
        Ok(())
    }

    #[test]
    fn create_new_helpers_never_replace_an_existing_entry() -> anyhow::Result<()> {
        let root = tempdir()?;
        let file = root.path().join("file.txt");
        let directory = root.path().join("directory");
        create_new_file(&file)?;
        create_new_dir(&directory)?;
        fs::write(&file, "original")?;

        for error in [
            create_new_file(&file).expect_err("existing file must conflict"),
            create_new_dir(&directory).expect_err("existing directory must conflict"),
        ] {
            assert!(matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Conflict { resource, .. }) if *resource == "workspace_entry"
            ));
        }
        assert_eq!(fs::read_to_string(&file)?, "original");
        Ok(())
    }

    #[test]
    fn bounded_read_rejects_oversized_and_non_file_targets() -> anyhow::Result<()> {
        let root = tempdir()?;
        let file = root.path().join("file.txt");
        fs::write(&file, "0123456789")?;

        assert_eq!(read_bounded_file(&file, 16)?, b"0123456789");
        for error in [
            read_bounded_file(&file, 4).expect_err("oversized read must be rejected"),
            read_bounded_file(root.path(), 16).expect_err("directory read must be rejected"),
        ] {
            assert!(matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { .. })
            ));
        }
        Ok(())
    }

    #[test]
    fn atomic_write_replaces_content_and_leaves_no_staging_file() -> anyhow::Result<()> {
        let root = tempdir()?;
        let file = root.path().join("notes.txt");
        fs::write(&file, "original")?;

        atomic_write(&file, b"replaced")?;

        assert_eq!(fs::read_to_string(&file)?, "replaced");
        assert!(!staging_files_remain(root.path())?);
        Ok(())
    }

    #[test]
    fn atomic_write_failure_preserves_the_original_and_cleans_staging() -> anyhow::Result<()> {
        let root = tempdir()?;
        let file = root.path().join("notes.txt");
        fs::write(&file, "original")?;

        let error = atomic_write_with_failpoint(&file, b"replaced", true)
            .expect_err("failpoint must abort the write");

        assert!(!error.to_string().is_empty());
        assert_eq!(fs::read_to_string(&file)?, "original");
        assert!(!staging_files_remain(root.path())?);
        Ok(())
    }

    #[test]
    fn atomic_write_rejects_a_directory_target() -> anyhow::Result<()> {
        let root = tempdir()?;
        let directory = root.path().join("directory");
        fs::create_dir(&directory)?;

        let error =
            atomic_write(&directory, b"content").expect_err("directory target must be rejected");

        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { .. })
        ));
        assert!(!staging_files_remain(root.path())?);
        Ok(())
    }

    #[test]
    fn staging_names_are_recognized() {
        assert!(is_staging_name(".nonacode-workspace-abc.tmp"));
        assert!(!is_staging_name("notes.txt"));
        assert!(!is_staging_name(".nonacode-workspace-abc"));
    }

    #[cfg(unix)]
    #[test]
    fn detects_unix_symlinks_as_links() -> anyhow::Result<()> {
        use std::os::unix::fs::symlink;

        let root = tempdir()?;
        let target = root.path().join("target.txt");
        let link = root.path().join("link.txt");
        fs::write(&target, "content")?;
        symlink(&target, &link)?;

        assert_eq!(
            no_follow_kind(&link, "workspace_entry")?,
            NoFollowKind::Link
        );
        assert!(is_link_like(&fs::symlink_metadata(&link)?));
        assert!(!is_link_like(&fs::symlink_metadata(&target)?));
        Ok(())
    }

    #[cfg(windows)]
    #[test]
    fn detects_windows_symlinks_as_links() -> anyhow::Result<()> {
        use std::os::windows::fs::symlink_file;

        let root = tempdir()?;
        let target = root.path().join("target.txt");
        let link = root.path().join("link.txt");
        fs::write(&target, "content")?;
        match symlink_file(&target, &link) {
            Ok(()) => {}
            Err(error) if error.raw_os_error() == Some(1314) => return Ok(()),
            Err(error) => return Err(error.into()),
        }

        assert_eq!(
            no_follow_kind(&link, "workspace_entry")?,
            NoFollowKind::Link
        );
        assert!(is_link_like(&fs::symlink_metadata(&link)?));
        assert!(!is_link_like(&fs::symlink_metadata(&target)?));
        Ok(())
    }

    fn staging_files_remain(directory: &std::path::Path) -> anyhow::Result<bool> {
        for entry in fs::read_dir(directory)? {
            let name = entry?.file_name();
            if name.to_str().is_some_and(is_staging_name) {
                return Ok(true);
            }
        }
        Ok(false)
    }
}
