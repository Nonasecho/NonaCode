//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use std::fs;

    use anyhow::Context;
    use tempfile::TempDir;

    use super::{
        CreateFileTreeNodeRequest, DeleteFileTreeNodeRequest, FileTreeNodeKind,
        FileTreeScopeRequest, RenameFileTreeNodeRequest, SaveWorkspaceDocumentRequest,
        WorkspaceDocumentKind, WorkspaceDocumentScopeRequest, WorkspaceFileStore, INITIAL_REVISION,
        MAX_WORKSPACE_DOCUMENT_BYTES,
    };
    use crate::{
        db::AppDatabase,
        services::{error::ServiceError, workspace::path::normalize_observed_path},
    };

    /// One authorized workspace on a real temp filesystem plus a migrated config
    /// database holding the per-workspace revision counter.
    struct Harness {
        store: WorkspaceFileStore,
        db: AppDatabase,
        workspace_path: String,
        separator: char,
        // Kept alive so the workspace and its database outlive the test.
        _workspace: TempDir,
        _data: TempDir,
    }

    impl Harness {
        fn child_path(&self, name: &str) -> String {
            super::join_display_path(&self.workspace_path, name, self.separator)
        }

        fn load(&self) -> anyhow::Result<super::FileTreeSnapshot> {
            self.store.load_tree(
                &self.db,
                &self.workspace_path,
                &FileTreeScopeRequest {
                    workspace_path: self.workspace_path.clone(),
                },
            )
        }
    }

    fn empty_harness() -> anyhow::Result<Harness> {
        let workspace = tempfile::tempdir()?;
        let data = tempfile::tempdir()?;
        let db = AppDatabase::open_at(data.path().to_path_buf())?;
        // Use the same display-path normalization the store applies so node
        // paths produced in tests match the snapshot exactly (Windows
        // canonicalize adds a `\\?\` prefix that the store strips).
        let canonical = fs::canonicalize(workspace.path())?;
        let workspace_path = normalize_observed_path(
            canonical
                .to_str()
                .ok_or_else(|| anyhow::anyhow!("workspace path is not UTF-8"))?,
        )?
        .path;
        let separator = super::PATH_SEPARATOR;
        Ok(Harness {
            store: WorkspaceFileStore::new(),
            db,
            workspace_path,
            separator,
            _workspace: workspace,
            _data: data,
        })
    }

    /// Writes one file relative to the workspace root. `relative` uses the host
    /// separator and may contain subdirectories, which are created first.
    fn write_file(harness: &Harness, relative: &str, content: &str) -> anyhow::Result<()> {
        let path = std::path::Path::new(&harness.workspace_path).join(relative);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&path, content)?;
        Ok(())
    }

    fn assert_validation(error: anyhow::Error, field: &str) {
        match error.downcast_ref::<ServiceError>() {
            Some(ServiceError::Validation { field: actual, .. }) if *actual == field => {}
            other => panic!("expected Validation({field}), got {other:?}"),
        }
    }

    fn assert_conflict(error: anyhow::Error, resource: &str) {
        match error.downcast_ref::<ServiceError>() {
            Some(ServiceError::Conflict {
                resource: actual, ..
            }) if *actual == resource => {}
            other => panic!("expected Conflict({resource}), got {other:?}"),
        }
    }

    fn assert_not_found(error: anyhow::Error, resource: &str) {
        match error.downcast_ref::<ServiceError>() {
            Some(ServiceError::NotFound {
                resource: actual, ..
            }) if *actual == resource => {}
            other => panic!("expected NotFound({resource}), got {other:?}"),
        }
    }

    fn create_request(
        harness: &Harness,
        parent_path: &str,
        kind: &str,
        name: &str,
    ) -> CreateFileTreeNodeRequest {
        CreateFileTreeNodeRequest {
            workspace_path: harness.workspace_path.clone(),
            parent_path: parent_path.to_owned(),
            kind: kind.to_owned(),
            name: name.to_owned(),
        }
    }

    fn rename_request(harness: &Harness, path: &str, name: &str) -> RenameFileTreeNodeRequest {
        RenameFileTreeNodeRequest {
            workspace_path: harness.workspace_path.clone(),
            path: path.to_owned(),
            name: name.to_owned(),
        }
    }

    fn delete_request(harness: &Harness, path: &str) -> DeleteFileTreeNodeRequest {
        DeleteFileTreeNodeRequest {
            workspace_path: harness.workspace_path.clone(),
            path: path.to_owned(),
        }
    }

    fn load_document_request(
        harness: &Harness,
        node_id: &str,
        path: &str,
    ) -> WorkspaceDocumentScopeRequest {
        WorkspaceDocumentScopeRequest {
            workspace_path: harness.workspace_path.clone(),
            node_id: node_id.to_owned(),
            path: path.to_owned(),
        }
    }

    fn save_request(
        harness: &Harness,
        node_id: &str,
        path: &str,
        base_revision: i64,
        content: &str,
    ) -> SaveWorkspaceDocumentRequest {
        SaveWorkspaceDocumentRequest {
            workspace_path: harness.workspace_path.clone(),
            node_id: node_id.to_owned(),
            path: path.to_owned(),
            base_revision,
            content: content.to_owned(),
        }
    }

    fn node_id_at(snapshot: &super::FileTreeSnapshot, path: &str) -> anyhow::Result<String> {
        let node = super::find_node(&snapshot.root, path)
            .ok_or_else(|| anyhow::anyhow!("node {path} not in snapshot"))?;
        Ok(node.id.clone())
    }

    #[test]
    fn load_builds_a_snapshot_with_directory_first_order_and_sizes() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        write_file(&harness, "b.txt", "bb")?;
        write_file(&harness, "c.md", "ccc")?;
        fs::create_dir_all(std::path::Path::new(&harness.workspace_path).join("a-dir"))?;

        let snapshot = harness.load()?;

        assert_eq!(snapshot.workspace_path, harness.workspace_path);
        assert_eq!(snapshot.revision, INITIAL_REVISION);
        let names: Vec<&str> = snapshot
            .root
            .children
            .iter()
            .map(|c| c.name.as_str())
            .collect();
        // Directories sort before files, then by sibling key.
        assert_eq!(names, vec!["a-dir", "b.txt", "c.md"]);
        assert_eq!(snapshot.root.children[0].kind, FileTreeNodeKind::Directory);
        assert_eq!(snapshot.root.children[1].kind, FileTreeNodeKind::File);
        assert_eq!(snapshot.root.children[1].size_bytes, Some(2));
        assert_eq!(
            snapshot.root.children[1].parent_path,
            Some(harness.workspace_path.clone())
        );
        Ok(())
    }

    #[test]
    fn load_omits_generated_directories() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        write_file(&harness, "src/main.rs", "fn main() {}")?;
        // Generated/vendored content must never enter the tree, even when it
        // exists on disk alongside real project content.
        for name in [
            "node_modules",
            ".git",
            "target",
            "dist",
            "build",
            ".next",
            "__pycache__",
        ] {
            write_file(&harness, &format!("{name}/generated.txt"), "generated")?;
        }

        let snapshot = harness.load()?;

        let names: Vec<&str> = snapshot
            .root
            .children
            .iter()
            .map(|c| c.name.as_str())
            .collect();
        assert_eq!(names, vec!["src"]);
        Ok(())
    }

    #[test]
    fn load_keeps_regular_files_named_like_generated_directories() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        // The skip rule applies to directories only; a regular file with a
        // skipped name is still user content and stays visible as a leaf.
        fs::write(
            std::path::Path::new(&harness.workspace_path).join("dist"),
            "a file, not a directory",
        )?;

        let snapshot = harness.load()?;

        assert_eq!(snapshot.root.children.len(), 1);
        assert_eq!(snapshot.root.children[0].name, "dist");
        assert_eq!(snapshot.root.children[0].kind, FileTreeNodeKind::File);
        Ok(())
    }

    #[test]
    fn load_rejects_excessive_depth_for_visible_entries() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        // Build a visible directory chain one level past the depth bound.
        let mut current = std::path::Path::new(&harness.workspace_path).to_path_buf();
        for index in 0..=super::MAX_FILE_TREE_DEPTH {
            current = current.join(format!("d{index}"));
            fs::create_dir(&current)?;
        }
        fs::write(current.join("leaf.txt"), "x")?;

        let error = harness
            .load()
            .expect_err("a tree deeper than the bound must be rejected");

        assert_validation(error, "depth");
        Ok(())
    }

    #[test]
    fn load_rejects_excessive_entry_counts() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        // One more visible file than the node budget: the walk must fail
        // closed instead of shipping an unbounded snapshot.
        let root = std::path::Path::new(&harness.workspace_path).to_path_buf();
        for index in 0..=super::MAX_FILE_TREE_NODES {
            fs::write(root.join(format!("f{index}.txt")), "x")?;
        }

        let error = harness
            .load()
            .expect_err("a tree over the entry bound must be rejected");

        assert_validation(error, "nodeCount");
        Ok(())
    }

    #[test]
    fn create_adds_a_file_and_bumps_revision() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let before = harness.load()?;
        assert_eq!(before.revision, INITIAL_REVISION);

        let result = harness.store.create_node(
            &harness.db,
            &harness.workspace_path,
            &create_request(&harness, &harness.workspace_path, "file", "new.txt"),
        )?;

        assert_eq!(result.snapshot.revision, INITIAL_REVISION + 1);
        assert_eq!(result.selected_path, harness.child_path("new.txt"));
        assert!(super::find_node(&result.snapshot.root, &result.selected_path).is_some());

        let after = harness.load()?;
        assert_eq!(after.revision, INITIAL_REVISION + 1);
        assert!(super::find_node(&after.root, &harness.child_path("new.txt")).is_some());
        assert!(std::path::Path::new(&harness.workspace_path)
            .join("new.txt")
            .is_file());
        Ok(())
    }

    #[test]
    fn create_rejects_a_sibling_conflict() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        write_file(&harness, "exists.txt", "x")?;

        let error = harness
            .store
            .create_node(
                &harness.db,
                &harness.workspace_path,
                &create_request(&harness, &harness.workspace_path, "file", "exists.txt"),
            )
            .expect_err("a conflicting sibling must be rejected");

        assert_conflict(error, "workspace_entry");
        Ok(())
    }

    #[test]
    fn create_rejects_an_empty_name() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let error = harness
            .store
            .create_node(
                &harness.db,
                &harness.workspace_path,
                &create_request(&harness, &harness.workspace_path, "file", "  "),
            )
            .expect_err("an empty name must be rejected");
        assert_validation(error, "name");
        Ok(())
    }

    #[test]
    fn create_rejects_a_missing_parent() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let missing_parent = harness.child_path("no-such-folder");
        let error = harness
            .store
            .create_node(
                &harness.db,
                &harness.workspace_path,
                &create_request(&harness, &missing_parent, "file", "child.txt"),
            )
            .expect_err("a missing parent must be rejected");
        assert_not_found(error, "workspace_entry");
        Ok(())
    }

    #[test]
    fn rename_moves_a_node_and_bumps_revision() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        write_file(&harness, "old.txt", "content")?;
        let before = harness.load()?;
        let old_path = harness.child_path("old.txt");

        let result = harness.store.rename_node(
            &harness.db,
            &harness.workspace_path,
            &rename_request(&harness, &old_path, "renamed.txt"),
        )?;

        assert_eq!(before.revision, INITIAL_REVISION);
        assert_eq!(result.snapshot.revision, INITIAL_REVISION + 1);
        assert_eq!(result.selected_path, harness.child_path("renamed.txt"));
        assert!(super::find_node(&result.snapshot.root, &old_path).is_none());
        assert!(super::find_node(&result.snapshot.root, &result.selected_path).is_some());
        assert_eq!(
            fs::read_to_string(std::path::Path::new(&harness.workspace_path).join("renamed.txt"))?,
            "content"
        );
        Ok(())
    }

    #[test]
    fn rename_rejects_root_mutation() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let error = harness
            .store
            .rename_node(
                &harness.db,
                &harness.workspace_path,
                &rename_request(&harness, &harness.workspace_path, "renamed-root"),
            )
            .expect_err("renaming the root must be rejected");
        assert_validation(error, "path");
        Ok(())
    }

    #[test]
    fn delete_removes_a_node_and_bumps_revision() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        write_file(&harness, "doomed.txt", "x")?;
        let before = harness.load()?;
        let target = harness.child_path("doomed.txt");

        let result = harness.store.delete_node(
            &harness.db,
            &harness.workspace_path,
            &delete_request(&harness, &target),
        )?;

        assert_eq!(before.revision, INITIAL_REVISION);
        assert_eq!(result.snapshot.revision, INITIAL_REVISION + 1);
        assert_eq!(result.selected_path, harness.workspace_path);
        assert!(super::find_node(&result.snapshot.root, &target).is_none());
        assert!(!std::path::Path::new(&target).exists());
        Ok(())
    }

    #[test]
    fn delete_rejects_root_mutation() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let error = harness
            .store
            .delete_node(
                &harness.db,
                &harness.workspace_path,
                &delete_request(&harness, &harness.workspace_path),
            )
            .expect_err("deleting the root must be rejected");
        assert_validation(error, "path");
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn create_compensates_revision_when_fs_op_fails() -> anyhow::Result<()> {
        use std::os::unix::fs::PermissionsExt;

        let harness = empty_harness()?;
        let snapshot = harness.load()?;
        assert_eq!(snapshot.revision, INITIAL_REVISION);

        // Read-only workspace prevents create_new_file from opening the
        // target. Under Approach B, the bump runs first; the failure
        // therefore triggers `compensate_revision_lower`, which must roll
        // the revision back so it stays aligned with the unchanged tree.
        let workspace_dir = std::path::Path::new(&harness.workspace_path).to_path_buf();
        let original_mode = fs::metadata(&workspace_dir)?.permissions().mode();
        fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(0o555))?;

        let result = harness.store.create_node(
            &harness.db,
            &harness.workspace_path,
            &create_request(&harness, &harness.workspace_path, "file", "blocked.txt"),
        );
        // Restore writability for TempDir cleanup regardless of outcome.
        fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(original_mode))?;

        let _error = result.expect_err("a blocked create must fail");
        assert_eq!(
            super::read_revision(&harness.db, &workspace_key(&harness)?)?,
            snapshot.revision,
            "compensation must roll the revision back when create fs-op fails",
        );
        assert!(
            !std::path::Path::new(&harness.workspace_path)
                .join("blocked.txt")
                .exists(),
            "no file should have been created",
        );
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn rename_compensates_revision_when_fs_op_fails() -> anyhow::Result<()> {
        use std::os::unix::fs::PermissionsExt;

        let harness = empty_harness()?;
        write_file(&harness, "old.txt", "content")?;
        let snapshot = harness.load()?;
        let old_path = harness.child_path("old.txt");

        let workspace_dir = std::path::Path::new(&harness.workspace_path).to_path_buf();
        let original_mode = fs::metadata(&workspace_dir)?.permissions().mode();
        fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(0o555))?;

        let result = harness.store.rename_node(
            &harness.db,
            &harness.workspace_path,
            &rename_request(&harness, &old_path, "renamed.txt"),
        );
        fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(original_mode))?;

        let _error = result.expect_err("a blocked rename must fail");
        assert_eq!(
            super::read_revision(&harness.db, &workspace_key(&harness)?)?,
            snapshot.revision,
            "compensation must roll the revision back when rename fs-op fails",
        );
        assert!(
            std::path::Path::new(&harness.workspace_path)
                .join("old.txt")
                .is_file(),
            "original file must survive a failed rename",
        );
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn delete_compensates_revision_when_fs_op_fails() -> anyhow::Result<()> {
        use std::os::unix::fs::PermissionsExt;

        let harness = empty_harness()?;
        write_file(&harness, "victim.txt", "going nowhere")?;
        let snapshot = harness.load()?;
        let victim_path = harness.child_path("victim.txt");

        let workspace_dir = std::path::Path::new(&harness.workspace_path).to_path_buf();
        let original_mode = fs::metadata(&workspace_dir)?.permissions().mode();
        fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(0o555))?;

        let result = harness.store.delete_node(
            &harness.db,
            &harness.workspace_path,
            &delete_request(&harness, &victim_path),
        );
        fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(original_mode))?;

        let _error = result.expect_err("a blocked delete must fail");
        assert_eq!(
            super::read_revision(&harness.db, &workspace_key(&harness)?)?,
            snapshot.revision,
            "compensation must roll the revision back when delete fs-op fails",
        );
        assert!(
            std::path::Path::new(&harness.workspace_path)
                .join("victim.txt")
                .is_file(),
            "victim file must survive a failed delete",
        );
        Ok(())
    }

    #[test]
    fn document_load_reads_text_as_utf8() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        write_file(&harness, "notes.txt", "hello")?;
        let snapshot = harness.load()?;
        let path = harness.child_path("notes.txt");
        let node_id = node_id_at(&snapshot, &path)?;

        let document = harness.store.load_document(
            &harness.db,
            &harness.workspace_path,
            &load_document_request(&harness, &node_id, &path),
        )?;

        assert_eq!(document.kind, WorkspaceDocumentKind::Text);
        assert_eq!(document.content.as_deref(), Some("hello"));
        assert_eq!(document.encoding.as_deref(), Some("utf-8"));
        assert!(document.editable);
        assert_eq!(document.size_bytes, 5);
        Ok(())
    }

    #[test]
    fn document_load_classifies_markdown_and_code() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        write_file(&harness, "doc.md", "# title")?;
        write_file(&harness, "main.rs", "fn main() {}")?;
        let snapshot = harness.load()?;

        for (name, expected_kind, expected_language) in [
            ("doc.md", WorkspaceDocumentKind::Markdown, "markdown"),
            ("main.rs", WorkspaceDocumentKind::Code, "rust"),
        ] {
            let path = harness.child_path(name);
            let node_id = node_id_at(&snapshot, &path)?;
            let document = harness.store.load_document(
                &harness.db,
                &harness.workspace_path,
                &load_document_request(&harness, &node_id, &path),
            )?;
            assert_eq!(document.kind, expected_kind, "{name}");
            assert_eq!(
                document.language.as_deref(),
                Some(expected_language),
                "{name}"
            );
            assert!(document.editable, "{name}");
        }
        Ok(())
    }

    #[test]
    fn document_load_reports_binary_as_unsupported_read_only() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let bytes = [0u8, 1, 2, 3];
        let path = std::path::Path::new(&harness.workspace_path).join("image.png");
        fs::write(&path, bytes)?;
        let snapshot = harness.load()?;
        let display_path = harness.child_path("image.png");
        let node_id = node_id_at(&snapshot, &display_path)?;

        let document = harness.store.load_document(
            &harness.db,
            &harness.workspace_path,
            &load_document_request(&harness, &node_id, &display_path),
        )?;

        assert_eq!(document.kind, WorkspaceDocumentKind::Unsupported);
        assert!(document.content.is_none());
        assert!(!document.editable);
        Ok(())
    }

    #[test]
    fn document_load_rejects_oversized_files() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let oversize = vec![b'.'; usize::try_from(MAX_WORKSPACE_DOCUMENT_BYTES).unwrap() + 1];
        write_file(&harness, "huge.txt", "")?;
        fs::write(
            std::path::Path::new(&harness.workspace_path).join("huge.txt"),
            oversize,
        )?;
        let snapshot = harness.load()?;
        let path = harness.child_path("huge.txt");
        let node_id = node_id_at(&snapshot, &path)?;

        let error = harness
            .store
            .load_document(
                &harness.db,
                &harness.workspace_path,
                &load_document_request(&harness, &node_id, &path),
            )
            .expect_err("an oversized document must be rejected");

        assert_validation(error, "sizeBytes");
        Ok(())
    }

    #[test]
    fn document_save_replaces_content_atomically_and_bumps_revision() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        write_file(&harness, "draft.txt", "original")?;
        let snapshot = harness.load()?;
        let path = harness.child_path("draft.txt");
        let node_id = node_id_at(&snapshot, &path)?;

        let result = harness.store.save_document(
            &harness.db,
            &harness.workspace_path,
            &save_request(&harness, &node_id, &path, snapshot.revision, "replaced"),
        )?;

        assert_eq!(result.document.revision, snapshot.revision + 1);
        assert_eq!(result.document.content.as_deref(), Some("replaced"));
        assert_eq!(result.document.size_bytes, 8);
        assert_eq!(result.snapshot.revision, snapshot.revision + 1);
        assert_eq!(fs::read_to_string(std::path::Path::new(&path))?, "replaced");
        Ok(())
    }

    #[test]
    fn document_save_rejects_stale_base_revision() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        write_file(&harness, "draft.txt", "original")?;
        let snapshot = harness.load()?;
        let path = harness.child_path("draft.txt");
        let node_id = node_id_at(&snapshot, &path)?;

        // A first save advances the revision to snapshot.revision + 1.
        harness.store.save_document(
            &harness.db,
            &harness.workspace_path,
            &save_request(&harness, &node_id, &path, snapshot.revision, "first"),
        )?;

        // A second save carrying the now-stale base revision must be rejected.
        let error = harness
            .store
            .save_document(
                &harness.db,
                &harness.workspace_path,
                &save_request(&harness, &node_id, &path, snapshot.revision, "second"),
            )
            .expect_err("a stale base revision must be rejected");

        assert_validation(error, "baseRevision");
        // The first save's content survives the rejected second attempt.
        assert_eq!(fs::read_to_string(std::path::Path::new(&path))?, "first");
        Ok(())
    }

    #[test]
    fn document_save_enforces_the_size_bound() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        write_file(&harness, "draft.txt", "x")?;
        let snapshot = harness.load()?;
        let path = harness.child_path("draft.txt");
        let node_id = node_id_at(&snapshot, &path)?;
        let oversize = "a".repeat(usize::try_from(MAX_WORKSPACE_DOCUMENT_BYTES).unwrap() + 1);

        let error = harness
            .store
            .save_document(
                &harness.db,
                &harness.workspace_path,
                &save_request(&harness, &node_id, &path, snapshot.revision, &oversize),
            )
            .expect_err("an oversized save must be rejected");

        assert_validation(error, "content");
        Ok(())
    }

    #[test]
    fn document_save_rejects_read_only_documents() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let bytes = [0u8, 1, 2];
        fs::write(
            std::path::Path::new(&harness.workspace_path).join("locked.png"),
            bytes,
        )?;
        let snapshot = harness.load()?;
        let path = harness.child_path("locked.png");
        let node_id = node_id_at(&snapshot, &path)?;

        let error = harness
            .store
            .save_document(
                &harness.db,
                &harness.workspace_path,
                &save_request(&harness, &node_id, &path, snapshot.revision, "new"),
            )
            .expect_err("saving a read-only document must be rejected");

        assert_validation(error, "path");
        Ok(())
    }

    #[test]
    fn bump_revision_cas_inserts_for_fresh_workspace() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let key = workspace_key(&harness)?;

        // No row present initially; CAS with expected=INITIAL_REVISION inserts.
        let result = super::bump_revision_cas(&harness.db, &key, INITIAL_REVISION)?;
        assert_eq!(result, Some(INITIAL_REVISION + 1));
        assert_eq!(
            super::read_revision(&harness.db, &key)?,
            INITIAL_REVISION + 1
        );
        Ok(())
    }

    #[test]
    fn bump_revision_cas_advances_matching_revision() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let key = workspace_key(&harness)?;
        seed_revision(&harness, 3)?;

        let result = super::bump_revision_cas(&harness.db, &key, 3)?;
        assert_eq!(result, Some(4));
        assert_eq!(super::read_revision(&harness.db, &key)?, 4);
        Ok(())
    }

    #[test]
    fn bump_revision_cas_rejects_stale_expected() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let key = workspace_key(&harness)?;
        seed_revision(&harness, 3)?;

        // A concurrent save has already advanced the revision to 3; a CAS
        // bump carrying expected=2 must not increment and must return None.
        let result = super::bump_revision_cas(&harness.db, &key, 2)?;
        assert!(result.is_none());
        assert_eq!(super::read_revision(&harness.db, &key)?, 3);
        Ok(())
    }

    #[test]
    fn document_save_rejects_when_revision_advanced_before_save() -> anyhow::Result<()> {
        // The precheck (read_revision != base_revision) catches the
        // "concurrent overwrite" case in a single thread by simulating the
        // advanced revision directly. The CAS miss path itself is exercised
        // by `bump_revision_cas_rejects_stale_expected` above.
        let harness = empty_harness()?;
        write_file(&harness, "draft.txt", "original")?;
        let snapshot = harness.load()?;
        let path = harness.child_path("draft.txt");
        let node_id = node_id_at(&snapshot, &path)?;

        // Simulate a concurrent save that already bumped the revision.
        seed_revision(&harness, snapshot.revision + 1)?;

        let error = harness
            .store
            .save_document(
                &harness.db,
                &harness.workspace_path,
                &save_request(&harness, &node_id, &path, snapshot.revision, "loses"),
            )
            .expect_err("an advanced revision must reject the save");

        assert_validation(error, "baseRevision");
        // The original bytes survive; the CAS bump never ran.
        assert_eq!(fs::read_to_string(std::path::Path::new(&path))?, "original");
        assert_eq!(
            super::read_revision(&harness.db, &workspace_key(&harness)?)?,
            snapshot.revision + 1,
        );
        Ok(())
    }

    fn workspace_key(harness: &Harness) -> anyhow::Result<String> {
        Ok(normalize_observed_path(&harness.workspace_path)?.path_key)
    }

    /// Forces a specific revision value into `workspace_file_state` for the
    /// harness workspace, simulating a prior save or a concurrent writer.
    fn seed_revision(harness: &Harness, revision: i64) -> anyhow::Result<()> {
        let key = workspace_key(harness)?;
        harness.db.with_config_mut(|conn| {
            conn.execute(
                "INSERT INTO workspace_file_state (workspace_path_key, revision)
                 VALUES (?1, ?2)
                 ON CONFLICT(workspace_path_key)
                 DO UPDATE SET revision = excluded.revision",
                rusqlite::params![key, revision],
            )
            .context("seed workspace_file_state")?;
            Ok(())
        })?;
        Ok(())
    }

    #[test]
    fn rejects_outside_workspace() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        // A request naming a different workspace than the authorized active one
        // is rejected before any file is touched.
        let other = tempfile::tempdir()?;
        let other_path = fs::canonicalize(other.path())?
            .to_str()
            .ok_or_else(|| anyhow::anyhow!("other workspace path is not UTF-8"))?
            .to_owned();

        let error = harness
            .store
            .load_tree(
                &harness.db,
                &harness.workspace_path,
                &FileTreeScopeRequest {
                    workspace_path: other_path,
                },
            )
            .expect_err("a request for another workspace must be rejected");

        assert_validation(error, "workspacePath");
        Ok(())
    }

    #[test]
    fn rejects_traversal() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        // A traversal segment as a name is rejected before any path is built.
        let error = harness
            .store
            .create_node(
                &harness.db,
                &harness.workspace_path,
                &create_request(&harness, &harness.workspace_path, "file", ".."),
            )
            .expect_err("a traversal name must be rejected");

        assert_validation(error, "name");
        Ok(())
    }

    #[test]
    fn rejects_symlink_escape() -> anyhow::Result<()> {
        let harness = empty_harness()?;
        let outside = tempfile::tempdir()?;
        let outside_file = outside.path().join("secret.txt");
        fs::write(&outside_file, "private")?;
        let link_path = std::path::Path::new(&harness.workspace_path).join("escape.txt");
        if !symlink_to(&outside_file, &link_path)? {
            // Symlink creation needs a privilege this host does not grant; the
            // escape vector cannot be exercised here, so the test passes.
            return Ok(());
        }

        let snapshot = harness.load()?;
        let display_path = harness.child_path("escape.txt");
        // The link is a leaf in the tree; loading its document must reject the
        // target that escapes the authorized root rather than follow it.
        let Some(node) = super::find_node(&snapshot.root, &display_path) else {
            return Err(anyhow::anyhow!("symlink leaf was not present in the tree"));
        };
        let node_id = node.id.clone();

        let error = harness
            .store
            .load_document(
                &harness.db,
                &harness.workspace_path,
                &load_document_request(&harness, &node_id, &display_path),
            )
            .expect_err("an escaping symlink must be rejected");

        assert_validation(error, "path");
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn delete_rejects_symlink_node() -> anyhow::Result<()> {
        // The NoFollowKind::Link branch in delete_node rejects symlink removal
        // with validation("path", "workspace links cannot be deleted"). Cover
        // it by deleting an in-workspace symlink that points at a real file
        // inside the workspace (so escape/traversal rules don't fire first).
        // Unix-gated: on Windows, even when symlink creation succeeds, the
        // resulting reparse point is not reliably classified as Link by the
        // host's metadata layer, so the test would fall through to File.
        //
        // The Link branch runs inside `bump_then_mutate`, so the unconditional
        // bump must be compensated when the branch rejects — assert the
        // revision rolls back to the pre-delete snapshot value.
        let harness = empty_harness()?;
        write_file(&harness, "real.txt", "payload")?;
        let link_path = std::path::Path::new(&harness.workspace_path).join("link.txt");
        let target_path = std::path::Path::new(&harness.workspace_path).join("real.txt");
        if !symlink_to(&target_path, &link_path)? {
            return Ok(());
        }

        let snapshot = harness.load()?;
        let display_path = harness.child_path("link.txt");
        let _ = node_id_at(&snapshot, &display_path)?; // sanity: link is in the tree

        let error = harness
            .store
            .delete_node(
                &harness.db,
                &harness.workspace_path,
                &delete_request(&harness, &display_path),
            )
            .expect_err("deleting a symlink must be rejected");

        assert_validation(error, "path");
        assert_eq!(
            super::read_revision(&harness.db, &workspace_key(&harness)?)?,
            snapshot.revision,
            "compensation must roll the revision back when the Link branch rejects",
        );
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn preserves_original_on_atomic_write_failure() -> anyhow::Result<()> {
        use std::os::unix::fs::PermissionsExt;

        let harness = empty_harness()?;
        write_file(&harness, "draft.txt", "original")?;
        let snapshot = harness.load()?;
        let path = harness.child_path("draft.txt");
        let node_id = node_id_at(&snapshot, &path)?;

        // A read-only workspace directory lets the temp staging file fail to
        // open, so the atomic write aborts before publication and the original
        // bytes survive. The fs_util unit test covers the cross-platform
        // rename-failure mechanism directly via its failpoint.
        //
        // Under Approach B, the CAS bump runs before atomic_write; the failure
        // therefore triggers `compensate_revision_lower`, which must roll the
        // revision back so the optimistic lock stays aligned with the
        // unchanged file content.
        let workspace_dir = std::path::Path::new(&harness.workspace_path).to_path_buf();
        let original_mode = fs::metadata(&workspace_dir)?.permissions().mode();
        fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(0o555))?;

        let result = harness.store.save_document(
            &harness.db,
            &harness.workspace_path,
            &save_request(&harness, &node_id, &path, snapshot.revision, "replaced"),
        );
        // Restore writability for the TempDir cleanup regardless of outcome.
        fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(original_mode))?;

        let error = result.expect_err("a blocked atomic write must fail");
        assert!(
            error.downcast_ref::<ServiceError>().is_some(),
            "expected a ServiceError, got {error:#}"
        );
        assert_eq!(fs::read_to_string(std::path::Path::new(&path))?, "original");
        // Compensation must have rolled the revision back to its pre-save value.
        assert_eq!(
            super::read_revision(&harness.db, &workspace_key(&harness)?)?,
            snapshot.revision,
            "compensation must roll the revision back when atomic_write fails",
        );
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn document_save_compensates_revision_when_atomic_write_fails() -> anyhow::Result<()> {
        use std::os::unix::fs::PermissionsExt;

        let harness = empty_harness()?;
        write_file(&harness, "draft.txt", "first")?;
        let snapshot = harness.load()?;
        let path = harness.child_path("draft.txt");
        let node_id = node_id_at(&snapshot, &path)?;

        // Land one successful save so the workspace_file_state row exists with
        // a real revision (avoids special-casing the initial INSERT path).
        let first = harness.store.save_document(
            &harness.db,
            &harness.workspace_path,
            &save_request(&harness, &node_id, &path, snapshot.revision, "first"),
        )?;
        assert_eq!(first.snapshot.revision, snapshot.revision + 1);
        let key = workspace_key(&harness)?;
        assert_eq!(
            super::read_revision(&harness.db, &key)?,
            snapshot.revision + 1
        );

        // Block atomic_write via a read-only workspace directory. The CAS bump
        // for this second save must succeed first (revision advances to
        // snapshot.revision + 2), then atomic_write fails, then compensation
        // rolls the revision back to snapshot.revision + 1.
        let workspace_dir = std::path::Path::new(&harness.workspace_path).to_path_buf();
        let original_mode = fs::metadata(&workspace_dir)?.permissions().mode();
        fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(0o555))?;

        let result = harness.store.save_document(
            &harness.db,
            &harness.workspace_path,
            &save_request(&harness, &node_id, &path, snapshot.revision + 1, "second"),
        );
        fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(original_mode))?;

        let error = result.expect_err("a blocked atomic write must fail");
        assert!(
            error.downcast_ref::<ServiceError>().is_some(),
            "expected a ServiceError, got {error:#}"
        );
        // File content is whatever the first (successful) save wrote.
        assert_eq!(fs::read_to_string(std::path::Path::new(&path))?, "first");
        // Compensation must have rolled the revision back to the value the
        // first save established.
        assert_eq!(
            super::read_revision(&harness.db, &key)?,
            snapshot.revision + 1,
            "compensation must roll the CAS bump back when atomic_write fails",
        );
        Ok(())
    }

    #[cfg(not(unix))]
    #[test]
    fn document_save_compensates_revision_when_atomic_write_fails() -> anyhow::Result<()> {
        // See `preserves_original_on_atomic_write_failure` (non-unix) for the
        // rationale: no portable filesystem knob lets us abort atomic_write
        // after the CAS bump without also rejecting prevalidation. The
        // unix-only variant above covers the path on a real platform, and the
        // fs_util failpoint test covers the rename-failure mechanism
        // cross-platform.
        Ok(())
    }

    #[cfg(not(unix))]
    #[test]
    fn preserves_original_on_atomic_write_failure() -> anyhow::Result<()> {
        // On non-Unix platforms there is no portable filesystem knob that
        // aborts the atomic write after staging without also rejecting the
        // prevalidation that precedes it. The fs_util unit test
        // `atomic_write_failure_preserves_the_original_and_cleans_staging`
        // exercises the publish-step failure and original-preservation
        // invariant directly through the failpoint, so the behavior is covered
        // cross-platform even though this store-level entry point cannot be
        // driven into the same failure mode portably.
        Ok(())
    }

    #[cfg(unix)]
    fn symlink_to(target: &std::path::Path, link: &std::path::Path) -> anyhow::Result<bool> {
        std::os::unix::fs::symlink(target, link)?;
        Ok(true)
    }

    #[cfg(windows)]
    fn symlink_to(target: &std::path::Path, link: &std::path::Path) -> anyhow::Result<bool> {
        use std::os::windows::fs::symlink_file;
        match symlink_file(target, link) {
            Ok(()) => Ok(true),
            // Symlink creation needs the Developer Mode / admin privilege on
            // Windows; signal a skip when the host will not grant it.
            Err(error) if error.raw_os_error() == Some(1314) => {
                eprintln!("skipping symlink test: symlink privilege unavailable");
                Ok(false)
            }
            Err(error) => Err(error.into()),
        }
    }

    #[cfg(not(any(unix, windows)))]
    fn symlink_to(_target: &std::path::Path, _link: &std::path::Path) -> anyhow::Result<bool> {
        Ok(false)
    }
