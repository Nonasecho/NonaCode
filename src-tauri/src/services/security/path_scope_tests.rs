//! Unit tests for `path_scope.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module. //! The body is copied verbatim: re-indenting a module body also re-indents raw string //! literal contents and silently changes fixture data.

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
