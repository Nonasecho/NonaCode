//! Unit tests for `fs_util.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module. //! The body is copied verbatim: re-indenting a module body also re-indents raw string //! literal contents and silently changes fixture data.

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
