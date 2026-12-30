//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(crate)` here exposes these items to the parent
//! (and its test child, which imports some of them by name) without widening the public API.

use super::*;

/// Authorizes the requested workspace against the active one and prevalidates
/// the root. Requests for any other workspace are rejected instead of silently
/// served from the active root.
#[allow(dead_code)]
pub(crate) fn resolve_scope(
    authorized_workspace_path: &str,
    requested_workspace_path: &str,
) -> Result<WorkspaceScope> {
    resolve_scope_with_inspect_root(authorized_workspace_path, requested_workspace_path, None)
}

pub(crate) fn resolve_scope_with_inspect_root(
    authorized_workspace_path: &str,
    requested_workspace_path: &str,
    inspect_root: Option<&str>,
) -> Result<WorkspaceScope> {
    let authorized = normalize_observed_path(authorized_workspace_path)?;
    let requested = normalize_observed_path(requested_workspace_path)?;
    if requested.path_key != authorized.path_key {
        return Err(ServiceError::validation(
            "workspacePath",
            "requested workspace is not the active workspace",
        )
        .into());
    }
    let disk_root = inspect_root
        .map(str::trim)
        .filter(|s| !s.is_empty() && Path::new(s).is_dir())
        .and_then(|root| normalize_observed_path(root).ok().map(|obs| obs.path))
        .unwrap_or_else(|| authorized.path.clone());
    let scope = WorkspacePathScope::new(&disk_root)?;
    Ok(WorkspaceScope {
        workspace_path: authorized.path,
        disk_root,
        workspace_key: authorized.path_key,
        separator: PATH_SEPARATOR,
        scope,
    })
}

pub(crate) fn build_snapshot(scope: &WorkspaceScope, revision: i64) -> Result<FileTreeSnapshot> {
    let canonical_root = scope.scope.root().to_path_buf();
    let metadata = no_follow_metadata(&canonical_root, "workspace_directory")?;
    let mut root = FileTreeNode {
        id: node_id(&scope.workspace_key, ""),
        workspace_path: scope.workspace_path.clone(),
        parent_path: None,
        path: scope.workspace_path.clone(),
        name: root_name(&scope.workspace_path),
        kind: FileTreeNodeKind::Directory,
        modified_at: iso_timestamp(metadata.modified().ok()),
        size_bytes: None,
        children: Vec::new(),
    };
    let mut nodes = 1usize;
    fill_children(scope, &mut root, &canonical_root, 1, &mut nodes)?;

    let snapshot = FileTreeSnapshot {
        workspace_path: scope.workspace_path.clone(),
        separator: scope.separator.to_string(),
        revision,
        root,
    };
    validate_snapshot(&snapshot)?;
    Ok(snapshot)
}

/// Walks one directory without following links. Entries the file tree contract
/// cannot represent are omitted instead of failing the whole load: names that
/// are not UTF-8, names that are not canonical for the contract, staging files
/// from an interrupted save, case-insensitive sibling duplicates on
/// Windows-style paths, generated/vendored directories (see
/// [`SKIPPED_DIRECTORY_NAMES`]), and entries that disappear mid-scan. Links are
/// reported as leaves and never traversed.
pub(crate) fn fill_children(
    scope: &WorkspaceScope,
    parent: &mut FileTreeNode,
    real_parent: &Path,
    depth: usize,
    nodes: &mut usize,
) -> Result<()> {
    if depth > MAX_FILE_TREE_DEPTH {
        return Err(ServiceError::validation(
            "depth",
            "workspace tree is deeper than the supported limit",
        )
        .into());
    }

    let entries = fs::read_dir(real_parent).context("read workspace directory")?;
    let mut children = Vec::new();
    let mut sibling_keys = HashSet::new();
    for entry in entries {
        let entry = entry.context("read workspace directory entry")?;
        let Some(name) = entry.file_name().to_str().map(ToOwned::to_owned) else {
            continue;
        };
        if is_staging_name(&name) || file_tree_name_error(&name, scope.separator).is_some() {
            continue;
        }
        if !sibling_keys.insert(sibling_key(&name, scope.separator)) {
            continue;
        }
        // `DirEntry::metadata` does not traverse links, so a link is measured as
        // a link rather than as its target.
        let Ok(metadata) = entry.metadata() else {
            continue;
        };

        // Generated/vendored directories never enter the tree or consume the
        // node budget; a regular file or link with such a name stays a leaf.
        if classify_no_follow(&metadata) == NoFollowKind::Directory && is_skipped_directory(&name) {
            continue;
        }

        *nodes += 1;
        if *nodes > MAX_FILE_TREE_NODES {
            return Err(ServiceError::validation(
                "nodeCount",
                "workspace tree has more entries than the supported limit",
            )
            .into());
        }

        let path = join_display_path(&parent.path, &name, scope.separator);
        let real_path = real_parent.join(&name);
        let mut child = FileTreeNode {
            id: node_id(&scope.workspace_key, &path),
            workspace_path: scope.workspace_path.clone(),
            parent_path: Some(parent.path.clone()),
            path,
            name,
            kind: FileTreeNodeKind::File,
            modified_at: iso_timestamp(metadata.modified().ok()),
            size_bytes: Some(i64::try_from(metadata.len()).unwrap_or(i64::MAX)),
            children: Vec::new(),
        };
        if classify_no_follow(&metadata) == NoFollowKind::Directory {
            child.kind = FileTreeNodeKind::Directory;
            child.size_bytes = None;
            fill_children(scope, &mut child, &real_path, depth + 1, nodes)?;
        }
        children.push(child);
    }

    children.sort_by(|left, right| compare_nodes(left, right, scope.separator));
    parent.children = children;
    Ok(())
}

pub(crate) fn project_document(
    scope: &WorkspaceScope,
    node: &FileTreeNode,
    revision: i64,
    target: &Path,
) -> Result<WorkspaceDocument> {
    let presentation = classify_document_name(&node.name);
    let mut document = WorkspaceDocument {
        workspace_path: scope.workspace_path.clone(),
        node_id: node.id.clone(),
        path: node.path.clone(),
        name: node.name.clone(),
        kind: presentation.kind,
        mime_type: presentation.mime_type.to_owned(),
        language: presentation.language.map(ToOwned::to_owned),
        encoding: presentation.encoding.map(ToOwned::to_owned),
        editable: presentation.editable,
        content: None,
        image: None,
        revision,
        modified_at: node.modified_at.clone(),
        size_bytes: node.size_bytes.unwrap_or_default(),
    };
    if !presentation.editable {
        // Image and binary documents are read-only until an asset protocol can
        // serve their bytes; the classified MIME type is still reported.
        document.kind = WorkspaceDocumentKind::Unsupported;
        document.language = None;
        document.encoding = None;
        return Ok(document);
    }

    let bytes = read_bounded_file(target, MAX_WORKSPACE_DOCUMENT_BYTES)?;
    let content = String::from_utf8(bytes).map_err(|_| {
        ServiceError::validation("content", "workspace document is not valid UTF-8")
    })?;
    document.size_bytes = i64::try_from(content.len()).unwrap_or(i64::MAX);
    document.content = Some(content);
    Ok(document)
}

/// Projects the document a save just published. Size and modified time come from
/// the re-scanned tree node so the returned document and file tree agree.
pub(crate) fn project_saved_document(
    scope: &WorkspaceScope,
    node: &FileTreeNode,
    revision: i64,
    content: &str,
) -> Result<WorkspaceDocument> {
    let presentation = classify_editable_document_name(&node.name);
    let size_bytes = node.size_bytes.unwrap_or_default();
    if size_bytes != i64::try_from(content.len()).unwrap_or(i64::MAX) {
        return Err(ServiceError::conflict(
            "workspace_document",
            "workspace document changed during the save",
        )
        .into());
    }
    Ok(WorkspaceDocument {
        workspace_path: scope.workspace_path.clone(),
        node_id: node.id.clone(),
        path: node.path.clone(),
        name: node.name.clone(),
        kind: presentation.kind,
        mime_type: presentation.mime_type.to_owned(),
        language: presentation.language.map(ToOwned::to_owned),
        encoding: presentation.encoding.map(ToOwned::to_owned),
        editable: presentation.editable,
        content: Some(content.to_owned()),
        image: None,
        revision,
        modified_at: node.modified_at.clone(),
        size_bytes,
    })
}

pub(crate) fn read_revision(db: &AppDatabase, workspace_key: &str) -> Result<i64> {
    db.with_config_read(|conn| {
        let revision = conn
            .query_row(
                "SELECT revision FROM workspace_file_state WHERE workspace_path_key = ?1",
                params![workspace_key],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .context("failed to query workspace file revision")?;
        Ok(revision.unwrap_or(INITIAL_REVISION))
    })
}

pub(crate) fn bump_revision(db: &AppDatabase, workspace_key: &str) -> Result<i64> {
    db.with_config_mut(|conn| {
        let tx = conn
            .transaction()
            .context("failed to start workspace file revision transaction")?;
        tx.execute(
            "INSERT INTO workspace_file_state (workspace_path_key, revision)
             VALUES (?1, ?2)
             ON CONFLICT(workspace_path_key) DO UPDATE SET
                revision = workspace_file_state.revision + 1",
            params![workspace_key, INITIAL_REVISION + 1],
        )
        .context("failed to bump workspace file revision")?;
        let revision = tx
            .query_row(
                "SELECT revision FROM workspace_file_state WHERE workspace_path_key = ?1",
                params![workspace_key],
                |row| row.get::<_, i64>(0),
            )
            .context("failed to read workspace file revision")?;
        tx.commit()
            .context("failed to commit workspace file revision transaction")?;
        Ok(revision)
    })
}

/// Bumps the workspace file revision, then runs `fs_op`. If `fs_op` fails,
/// rolls the bump back via `compensate_revision_lower` (best-effort; errors
/// logged + swallowed) so the revision counter stays aligned with on-disk
/// state. Returns the new revision on success, or the original `fs_op`
/// error on failure.
///
/// Mirrors the Approach B pattern from `save_document` (P0 #2), but without
/// CAS — mutations are not optimistic-lock ops; the bump is purely a cache
/// invalidation signal, so a stale expected value is impossible by
/// construction (we just bumped it).
pub(crate) fn bump_then_mutate<F>(db: &AppDatabase, workspace_key: &str, fs_op: F) -> Result<i64>
where
    F: FnOnce() -> Result<()>,
{
    let new_revision = bump_revision(db, workspace_key)?;
    if let Err(fs_err) = fs_op() {
        if let Err(compensate_err) =
            compensate_revision_lower(db, workspace_key, new_revision, new_revision - 1)
        {
            tracing::warn!(
                target: "workspace_files",
                workspace_key,
                new_revision,
                error = %compensate_err,
                "compensation failed after fs-op failure; revision may be ahead of disk",
            );
        }
        return Err(fs_err);
    }
    Ok(new_revision)
}

/// CAS-guarded revision bump used by `save_document`. Atomically increments
/// the revision only if the current value matches `expected_revision`. Returns
/// `Some(new_revision)` on success, or `None` if a concurrent save bumped
/// first (caller surfaces Conflict).
///
/// The Rust guard `r == expected_revision + 1` is defense-in-depth: the
/// precheck in `save_document` already rejects any state where the CAS could
/// succeed with a surprising revision (e.g. missing row with high base), so
/// the guard should never trip in normal use. It ensures we still fail safely
/// if a future caller bypasses the precheck.
pub(crate) fn bump_revision_cas(
    db: &AppDatabase,
    workspace_key: &str,
    expected_revision: i64,
) -> Result<Option<i64>> {
    db.with_config_mut(|conn| {
        let tx = conn
            .transaction()
            .context("start workspace save revision transaction")?;
        let row: Option<i64> = tx
            .query_row(
                "INSERT INTO workspace_file_state (workspace_path_key, revision)
                 VALUES (?1, ?2)
                 ON CONFLICT(workspace_path_key) DO UPDATE SET
                     revision = workspace_file_state.revision + 1
                 WHERE workspace_file_state.revision = ?3
                 RETURNING revision",
                params![workspace_key, INITIAL_REVISION + 1, expected_revision],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .context("bump workspace file revision (CAS)")?;
        let new_revision = match row {
            Some(r) if r == expected_revision + 1 => Some(r),
            _ => None,
        };
        tx.commit()
            .context("commit workspace save revision transaction")?;
        Ok(new_revision)
    })
}

/// Best-effort CAS decrement used to roll back a successful `bump_revision_cas`
/// when the subsequent `atomic_write` fails. The compensation targets
/// `expected_current` (the value we bumped to) and resets to `target` (the
/// original base). If a concurrent save has already advanced the revision
/// past `expected_current`, the WHERE clause filters out and the compensation
/// is a no-op (logged as a warning).
///
/// Always returns `Ok(())` — this is best-effort and must not mask the
/// original `atomic_write` error. See design.md "残余窗口" for the rare case
/// where compensation is a no-op or fails.
pub(crate) fn compensate_revision_lower(
    db: &AppDatabase,
    workspace_key: &str,
    expected_current: i64,
    target: i64,
) -> Result<()> {
    db.with_config_mut(|conn| {
        let affected = conn
            .execute(
                "UPDATE workspace_file_state
                 SET revision = ?1
                 WHERE workspace_path_key = ?2 AND revision = ?3",
                params![target, workspace_key, expected_current],
            )
            .context("compensate workspace file revision")?;
        if affected == 0 {
            tracing::warn!(
                target: "workspace_files",
                workspace_key,
                expected_current,
                target,
                "compensate_revision_lower was a no-op; a concurrent save likely advanced the \
                 revision. The revision is now ahead of the file content; see design.md.",
            );
        }
        Ok(())
    })
}

pub(crate) fn find_node<'a>(node: &'a FileTreeNode, path: &str) -> Option<&'a FileTreeNode> {
    if node.path == path {
        return Some(node);
    }
    node.children
        .iter()
        .find_map(|child| find_node(child, path))
}

pub(crate) fn require_node<'a>(snapshot: &'a FileTreeSnapshot, path: &str) -> Result<&'a FileTreeNode> {
    find_node(&snapshot.root, path).ok_or_else(|| {
        ServiceError::not_found("workspace_entry", "workspace entry was not found").into()
    })
}

pub(crate) fn require_file_node<'a>(
    snapshot: &'a FileTreeSnapshot,
    node_id: &str,
    path: &str,
) -> Result<&'a FileTreeNode> {
    let node = find_node(&snapshot.root, path).ok_or_else(|| {
        ServiceError::not_found("workspace_document", "workspace document was not found")
    })?;
    if node.id != node_id {
        return Err(ServiceError::not_found(
            "workspace_document",
            "workspace document identity does not match the request",
        )
        .into());
    }
    if node.kind != FileTreeNodeKind::File {
        return Err(ServiceError::validation(
            "path",
            "workspace documents cannot target directories",
        )
        .into());
    }
    Ok(node)
}

pub(crate) fn require_sibling_available(
    parent: &FileTreeNode,
    name: &str,
    separator: char,
    excluded_node_id: Option<&str>,
) -> Result<()> {
    let key = sibling_key(name, separator);
    let taken = parent.children.iter().any(|child| {
        Some(child.id.as_str()) != excluded_node_id && sibling_key(&child.name, separator) == key
    });
    if taken {
        return Err(ServiceError::conflict(
            "workspace_entry",
            "a sibling entry with that name already exists",
        )
        .into());
    }
    Ok(())
}

pub(crate) fn parse_node_kind(kind: &str) -> Result<FileTreeNodeKind> {
    match kind {
        "directory" => Ok(FileTreeNodeKind::Directory),
        "file" => Ok(FileTreeNodeKind::File),
        _ => Err(ServiceError::validation("kind", "workspace entry kind is invalid").into()),
    }
}

pub(crate) fn canonical_name(name: &str, separator: char) -> Result<String> {
    let trimmed = name.trim();
    match file_tree_name_error(trimmed, separator) {
        Some(detail) => Err(ServiceError::validation("name", detail).into()),
        None => Ok(trimmed.to_owned()),
    }
}

/// Port of `fileTreeNameValidationError` in `src/domain/fileTree.ts`.
pub(crate) fn file_tree_name_error(name: &str, separator: char) -> Option<&'static str> {
    let trimmed = name.trim();
    if name != trimmed {
        return Some("File tree node name must be canonical");
    }
    if trimmed.is_empty() {
        return Some("File name is required");
    }
    if trimmed == "." || trimmed == ".." {
        return Some("File name cannot be a traversal segment");
    }
    if trimmed.contains('/') || trimmed.contains('\\') {
        return Some("File name must be one path segment");
    }
    if separator == '\\' && has_drive_prefix(trimmed) {
        return Some("File name cannot be an absolute drive path");
    }
    None
}

pub(crate) fn has_drive_prefix(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.get(1) == Some(&b':') && bytes.first().is_some_and(u8::is_ascii_alphabetic)
}

/// Port of `joinFileTreePath`; the name is already trimmed and validated.
pub(crate) fn join_display_path(parent_path: &str, name: &str, separator: char) -> String {
    if parent_path.ends_with(separator) {
        format!("{parent_path}{name}")
    } else {
        format!("{parent_path}{separator}{name}")
    }
}

/// Port of `fileTreeSiblingKey`: Windows-style paths compare case-insensitively.
pub(crate) fn sibling_key(name: &str, separator: char) -> String {
    if separator == '\\' {
        name.to_lowercase()
    } else {
        name.to_owned()
    }
}

/// Port of `compareFileTreeNodes`: directories first, then sibling key, then id.
pub(crate) fn compare_nodes(left: &FileTreeNode, right: &FileTreeNode, separator: char) -> Ordering {
    if left.kind != right.kind {
        return if left.kind == FileTreeNodeKind::Directory {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }
    compare_utf16(
        &sibling_key(&left.name, separator),
        &sibling_key(&right.name, separator),
    )
    .then_with(|| compare_utf16(&left.id, &right.id))
}

/// JavaScript orders strings by UTF-16 code unit. Rust's byte ordering differs
/// above the BMP, so parity uses code units or the TypeScript snapshot validator
/// would reject an otherwise correct child order.
pub(crate) fn compare_utf16(left: &str, right: &str) -> Ordering {
    left.encode_utf16().cmp(right.encode_utf16())
}

/// FNV-1a over the workspace key and the entry's display path. Ids stay stable
/// across loads of the same entry and carry no path text; a hash collision fails
/// snapshot validation instead of merging two entries.
pub(crate) fn node_id(workspace_key: &str, path: &str) -> String {
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for byte in workspace_key
        .as_bytes()
        .iter()
        .chain(b"\0".iter())
        .chain(path.as_bytes())
    {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100_0000_01b3);
    }
    format!("file-{hash:016x}")
}

pub(crate) fn root_name(workspace_path: &str) -> String {
    Path::new(workspace_path)
        .file_name()
        .and_then(|value| value.to_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| workspace_path.to_owned())
}

pub(crate) fn iso_timestamp(modified: Option<SystemTime>) -> String {
    DateTime::<Utc>::from(modified.unwrap_or(SystemTime::UNIX_EPOCH))
        .to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Port of `classifyWorkspaceDocumentName` in `src/domain/workspaceDocument.ts`.
pub(crate) fn classify_document_name(name: &str) -> DocumentPresentation {
    match document_extension(name).as_str() {
        "md" | "mdown" | "markdown" => {
            editable_presentation(WorkspaceDocumentKind::Markdown, "text/markdown", "markdown")
        }
        "css" => editable_presentation(WorkspaceDocumentKind::Code, "text/css", "css"),
        "html" => editable_presentation(WorkspaceDocumentKind::Code, "text/html", "html"),
        "js" => editable_presentation(WorkspaceDocumentKind::Code, "text/javascript", "javascript"),
        "json" => editable_presentation(WorkspaceDocumentKind::Code, "application/json", "json"),
        "jsx" => editable_presentation(
            WorkspaceDocumentKind::Code,
            "text/javascript",
            "javascriptreact",
        ),
        "py" => editable_presentation(WorkspaceDocumentKind::Code, "text/x-python", "python"),
        "rs" => editable_presentation(WorkspaceDocumentKind::Code, "text/x-rust", "rust"),
        "toml" => editable_presentation(WorkspaceDocumentKind::Code, "application/toml", "toml"),
        "ts" => editable_presentation(WorkspaceDocumentKind::Code, "text/typescript", "typescript"),
        "tsx" => editable_presentation(
            WorkspaceDocumentKind::Code,
            "text/typescript",
            "typescriptreact",
        ),
        "yaml" | "yml" => {
            editable_presentation(WorkspaceDocumentKind::Code, "application/yaml", "yaml")
        }
        "csv" => editable_presentation(WorkspaceDocumentKind::Text, "text/csv", "plaintext"),
        "log" | "txt" => {
            editable_presentation(WorkspaceDocumentKind::Text, "text/plain", "plaintext")
        }
        "gif" => binary_presentation(WorkspaceDocumentKind::Image, "image/gif"),
        "jpeg" | "jpg" => binary_presentation(WorkspaceDocumentKind::Image, "image/jpeg"),
        "png" => binary_presentation(WorkspaceDocumentKind::Image, "image/png"),
        "webp" => binary_presentation(WorkspaceDocumentKind::Image, "image/webp"),
        _ => binary_presentation(
            WorkspaceDocumentKind::Unsupported,
            "application/octet-stream",
        ),
    }
}

/// Port of `classifyEditableWorkspaceDocumentName`.
pub(crate) fn classify_editable_document_name(name: &str) -> DocumentPresentation {
    let presentation = classify_document_name(name);
    if presentation.editable {
        presentation
    } else {
        editable_presentation(WorkspaceDocumentKind::Text, "text/plain", "plaintext")
    }
}

pub(crate) fn editable_presentation(
    kind: WorkspaceDocumentKind,
    mime_type: &'static str,
    language: &'static str,
) -> DocumentPresentation {
    DocumentPresentation {
        kind,
        mime_type,
        language: Some(language),
        encoding: Some("utf-8"),
        editable: true,
    }
}

pub(crate) fn binary_presentation(
    kind: WorkspaceDocumentKind,
    mime_type: &'static str,
) -> DocumentPresentation {
    DocumentPresentation {
        kind,
        mime_type,
        language: None,
        encoding: None,
        editable: false,
    }
}

/// Port of `workspaceDocumentExtension`.
pub(crate) fn document_extension(name: &str) -> String {
    match name.rfind('.') {
        Some(index) if index > 0 && index < name.len() - 1 => name[index + 1..].to_lowercase(),
        _ => String::new(),
    }
}

/// Port of `fileTreeSnapshotValidationError`. The snapshot is built from the
/// authorized scope, so a failure here means the filesystem produced a tree the
/// contract cannot express; the load fails closed instead of shipping it.
pub(crate) fn validate_snapshot(snapshot: &FileTreeSnapshot) -> Result<()> {
    if snapshot.workspace_path.is_empty() {
        return Err(snapshot_error("file tree workspace path is required"));
    }
    if snapshot.revision < 1 {
        return Err(snapshot_error(
            "file tree revision must be a positive integer",
        ));
    }
    if snapshot.root.workspace_path != snapshot.workspace_path
        || snapshot.root.path != snapshot.workspace_path
    {
        return Err(snapshot_error(
            "file tree root must match the workspace path",
        ));
    }
    if snapshot.root.parent_path.is_some()
        || snapshot.root.kind != FileTreeNodeKind::Directory
        || snapshot.root.size_bytes.is_some()
    {
        return Err(snapshot_error(
            "file tree root must be an immutable directory",
        ));
    }

    let separator = separator_char(&snapshot.separator)?;
    let mut ids = HashSet::new();
    let mut paths = HashSet::new();
    validate_node(
        &snapshot.root,
        None,
        snapshot,
        separator,
        &mut ids,
        &mut paths,
    )
}

pub(crate) fn validate_node(
    node: &FileTreeNode,
    parent: Option<&FileTreeNode>,
    snapshot: &FileTreeSnapshot,
    separator: char,
    ids: &mut HashSet<String>,
    paths: &mut HashSet<String>,
) -> Result<()> {
    if node.id.is_empty() || !ids.insert(node.id.clone()) {
        return Err(snapshot_error(
            "file tree node ids must be unique and non-empty",
        ));
    }
    if node.path.is_empty() || !paths.insert(node.path.clone()) {
        return Err(snapshot_error(
            "file tree node paths must be unique and non-empty",
        ));
    }
    if node.workspace_path != snapshot.workspace_path {
        return Err(snapshot_error(
            "file tree node belongs to another workspace",
        ));
    }
    if node.name.trim().is_empty() || node.name != node.name.trim() {
        return Err(snapshot_error("file tree node name must be canonical"));
    }
    if node.modified_at.is_empty() {
        return Err(snapshot_error("file tree node modified time is required"));
    }

    if let Some(parent) = parent {
        if file_tree_name_error(&node.name, separator).is_some() {
            return Err(snapshot_error("file tree node name is invalid"));
        }
        if node.parent_path.as_deref() != Some(parent.path.as_str()) {
            return Err(snapshot_error("file tree node parent path is invalid"));
        }
        if node.path != join_display_path(&parent.path, &node.name, separator) {
            return Err(snapshot_error(
                "file tree node path does not match its parent and name",
            ));
        }
    }

    if node.kind == FileTreeNodeKind::File {
        if !node.children.is_empty() {
            return Err(snapshot_error("file nodes cannot have children"));
        }
        if node.size_bytes.unwrap_or(-1) < 0 {
            return Err(snapshot_error("file size must be a non-negative integer"));
        }
        return Ok(());
    }

    if node.size_bytes.is_some() {
        return Err(snapshot_error("directory size must be null"));
    }
    let mut sibling_keys = HashSet::new();
    for window in node.children.windows(2) {
        if compare_nodes(&window[0], &window[1], separator) == Ordering::Greater {
            return Err(snapshot_error(
                "directory children must use deterministic directory-first ordering",
            ));
        }
    }
    for child in &node.children {
        if !sibling_keys.insert(sibling_key(&child.name, separator)) {
            return Err(snapshot_error(
                "sibling names must be unique for the path style",
            ));
        }
        validate_node(child, Some(node), snapshot, separator, ids, paths)?;
    }
    Ok(())
}

/// Port of `workspaceDocumentValidationError`.
pub(crate) fn validate_document(document: &WorkspaceDocument) -> Result<()> {
    if document.workspace_path.is_empty() || document.node_id.is_empty() || document.path.is_empty()
    {
        return Err(document_error("workspace document identity is incomplete"));
    }
    if document.name.trim().is_empty() || document.name != document.name.trim() {
        return Err(document_error("workspace document name must be canonical"));
    }
    if document.mime_type.is_empty() || document.modified_at.is_empty() {
        return Err(document_error(
            "workspace document MIME type and modified time are required",
        ));
    }
    if document.revision < 1 {
        return Err(document_error(
            "workspace document revision must be a positive integer",
        ));
    }
    if document.size_bytes < 0 {
        return Err(document_error(
            "workspace document size must be a non-negative integer",
        ));
    }

    match document.kind {
        WorkspaceDocumentKind::Text
        | WorkspaceDocumentKind::Markdown
        | WorkspaceDocumentKind::Code => {
            let presentation = classify_editable_document_name(&document.name);
            let Some(content) = document.content.as_deref() else {
                return Err(document_error(
                    "editable workspace documents require UTF-8 string content",
                ));
            };
            if !document.editable || document.encoding.as_deref() != Some("utf-8") {
                return Err(document_error(
                    "editable workspace documents require UTF-8 string content",
                ));
            }
            if document.image.is_some() {
                return Err(document_error(
                    "editable workspace documents cannot include image metadata",
                ));
            }
            if document.kind != presentation.kind
                || document.mime_type != presentation.mime_type
                || document.language.as_deref() != presentation.language
            {
                return Err(document_error(
                    "editable workspace document presentation does not match its name",
                ));
            }
            if i64::try_from(content.len()).unwrap_or(i64::MAX) != document.size_bytes {
                return Err(document_error(
                    "workspace document size does not match its UTF-8 content",
                ));
            }
            Ok(())
        }
        WorkspaceDocumentKind::Image => Err(document_error(
            "image workspace documents are not served by the desktop backend",
        )),
        WorkspaceDocumentKind::Unsupported => {
            if document.editable
                || document.encoding.is_some()
                || document.content.is_some()
                || document.language.is_some()
                || document.image.is_some()
            {
                return Err(document_error(
                    "binary workspace documents must be read-only",
                ));
            }
            Ok(())
        }
    }
}

/// Port of `saveWorkspaceDocumentResultValidationError`.
pub(crate) fn validate_save_result(
    result: &SaveWorkspaceDocumentResult,
    input: &SaveWorkspaceDocumentRequest,
) -> Result<()> {
    validate_document(&result.document)?;
    if result.document.node_id != input.node_id || result.document.path != input.path {
        return Err(document_error(
            "workspace document save returned another document",
        ));
    }
    if !result.document.editable || result.document.content.as_deref() != Some(&input.content) {
        return Err(document_error(
            "workspace document save returned different content",
        ));
    }
    if result.document.revision != input.base_revision + 1 {
        return Err(document_error(
            "workspace document save returned an invalid revision",
        ));
    }
    validate_snapshot(&result.snapshot)?;
    let node = find_node(&result.snapshot.root, &input.path).ok_or_else(|| {
        document_error("workspace document save returned an invalid file tree node")
    })?;
    if node.id != input.node_id || node.kind != FileTreeNodeKind::File {
        return Err(document_error(
            "workspace document save returned an invalid file tree node",
        ));
    }
    if node.size_bytes != Some(result.document.size_bytes)
        || node.modified_at != result.document.modified_at
        || node.name != result.document.name
    {
        return Err(ServiceError::conflict(
            "workspace_document",
            "workspace document save did not atomically update file metadata",
        )
        .into());
    }
    Ok(())
}

pub(crate) fn separator_char(separator: &str) -> Result<char> {
    let mut characters = separator.chars();
    match (characters.next(), characters.next()) {
        (Some(value @ ('/' | '\\')), None) => Ok(value),
        _ => Err(snapshot_error("file tree separator is invalid")),
    }
}

pub(crate) fn snapshot_error(detail: &'static str) -> anyhow::Error {
    ServiceError::validation("snapshot", detail).into()
}

pub(crate) fn document_error(detail: &'static str) -> anyhow::Error {
    ServiceError::validation("document", detail).into()
}

