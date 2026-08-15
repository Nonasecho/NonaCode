use std::{cmp::Ordering, collections::HashSet, fs, path::Path, time::SystemTime};

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::{
    db::AppDatabase,
    services::{
        error::ServiceError,
        security::path_scope::{FsEntryKind, WorkspacePathScope},
        workspace::path::normalize_observed_path,
        workspace_files::fs_util::{
            atomic_write, classify_no_follow, create_new_dir, create_new_file, is_staging_name,
            no_follow_kind, no_follow_metadata, read_bounded_file, NoFollowKind,
        },
    },
};

/// Matches `MAX_WORKSPACE_DOCUMENT_BYTES` in `src/domain/workspaceDocument.ts`.
pub const MAX_WORKSPACE_DOCUMENT_BYTES: u64 = 1_048_576;

/// A workspace without a persisted row is at this revision; the row is written
/// by the first mutation so reading a tree never writes to the config database.
const INITIAL_REVISION: i64 = 1;

/// Bounds for one snapshot. A workspace larger than this is rejected instead of
/// scanned: the contract returns the whole tree in one response, so an unbounded
/// walk would block the command and the webview.
const MAX_FILE_TREE_DEPTH: usize = 32;
const MAX_FILE_TREE_NODES: usize = 10_000;

/// Directory names the scan always skips. These hold generated, vendored, or
/// tool-owned content — dependency trees, build outputs, caches, VCS and IDE
/// metadata — that would exhaust the bounded snapshot's node budget on any
/// real project without being navigable content. Entries under these names
/// never appear in the tree (see `fill_children`); the bounds stay in force
/// for everything else.
const SKIPPED_DIRECTORY_NAMES: &[&str] = &[
    // Dependency trees.
    "node_modules",
    // VCS metadata.
    ".git",
    ".hg",
    ".svn",
    // Build output and caches.
    "target",
    "dist",
    "build",
    "out",
    "coverage",
    ".next",
    ".vite",
    ".turbo",
    // Interpreted-language runtime state.
    "__pycache__",
    ".venv",
    "venv",
    // IDE metadata.
    ".idea",
    ".vs",
];

/// True when a directory with this name holds generated/vendored content the
/// tree never scans (see [`SKIPPED_DIRECTORY_NAMES`]). Only directories are
/// skipped: a regular file or link with such a name stays visible as a leaf.
/// Windows names compare case-insensitively, matching [`sibling_key`].
fn is_skipped_directory(name: &str) -> bool {
    SKIPPED_DIRECTORY_NAMES.iter().any(|skipped| {
        if cfg!(windows) {
            skipped.eq_ignore_ascii_case(name)
        } else {
            *skipped == name
        }
    })
}

#[cfg(windows)]
const PATH_SEPARATOR: char = '\\';
#[cfg(not(windows))]
const PATH_SEPARATOR: char = '/';

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum FileTreeNodeKind {
    Directory,
    File,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeNode {
    pub id: String,
    pub workspace_path: String,
    pub parent_path: Option<String>,
    pub path: String,
    pub name: String,
    pub kind: FileTreeNodeKind,
    pub modified_at: String,
    pub size_bytes: Option<i64>,
    pub children: Vec<FileTreeNode>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeSnapshot {
    pub workspace_path: String,
    pub separator: String,
    pub revision: i64,
    pub root: FileTreeNode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeMutationResult {
    pub workspace_path: String,
    pub snapshot: FileTreeSnapshot,
    pub selected_path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WorkspaceDocumentKind {
    Text,
    Markdown,
    Code,
    Image,
    Unsupported,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDocument {
    pub workspace_path: String,
    pub node_id: String,
    pub path: String,
    pub name: String,
    pub kind: WorkspaceDocumentKind,
    pub mime_type: String,
    pub language: Option<String>,
    pub encoding: Option<String>,
    pub editable: bool,
    pub content: Option<String>,
    /// Always `null`. Serving image bytes to the webview needs an asset protocol
    /// that does not exist yet, so image files load as `unsupported` read-only
    /// documents. The field is declared so the wire shape stays complete for the
    /// contract's `image` slot.
    pub image: Option<()>,
    pub revision: i64,
    pub modified_at: String,
    pub size_bytes: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveWorkspaceDocumentResult {
    pub workspace_path: String,
    pub document: WorkspaceDocument,
    pub snapshot: FileTreeSnapshot,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeScopeRequest {
    pub workspace_path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateFileTreeNodeRequest {
    pub workspace_path: String,
    pub parent_path: String,
    pub kind: String,
    pub name: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameFileTreeNodeRequest {
    pub workspace_path: String,
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteFileTreeNodeRequest {
    pub workspace_path: String,
    pub path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDocumentScopeRequest {
    pub workspace_path: String,
    pub node_id: String,
    pub path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveWorkspaceDocumentRequest {
    pub workspace_path: String,
    pub node_id: String,
    pub path: String,
    pub base_revision: i64,
    pub content: String,
}

/// Real-filesystem file tree and document access for the active workspace.
///
/// Every path is prevalidated with [`WorkspacePathScope`] and then bound to the
/// operation itself: existence and kind decisions use `symlink_metadata`,
/// creation uses `create_new`, and saves publish through an atomic
/// write-temp-plus-rename. Prevalidation alone is not treated as durable
/// authorization.
#[derive(Debug, Default)]
pub struct WorkspaceFileStore;

/// One authorized workspace, resolved once per operation.
#[derive(Debug)]
struct WorkspaceScope {
    /// Display path used for every DTO path, taken from the active workspace.
    workspace_path: String,
    /// Platform-normalized key shared with `workspace_project.path_key`.
    workspace_key: String,
    separator: char,
    scope: WorkspacePathScope,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct DocumentPresentation {
    kind: WorkspaceDocumentKind,
    mime_type: &'static str,
    language: Option<&'static str>,
    encoding: Option<&'static str>,
    editable: bool,
}

impl WorkspaceFileStore {
    pub fn new() -> Self {
        Self
    }

    pub fn load_tree(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        input: &FileTreeScopeRequest,
    ) -> Result<FileTreeSnapshot> {
        let scope = resolve_scope(authorized_workspace_path, &input.workspace_path)?;
        self.read_snapshot(db, &scope)
    }

    pub fn create_node(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        input: &CreateFileTreeNodeRequest,
    ) -> Result<FileTreeMutationResult> {
        let scope = resolve_scope(authorized_workspace_path, &input.workspace_path)?;
        let kind = parse_node_kind(&input.kind)?;
        let name = canonical_name(&input.name, scope.separator)?;
        let snapshot = self.read_snapshot(db, &scope)?;
        let parent = find_node(&snapshot.root, &input.parent_path).ok_or_else(|| {
            ServiceError::not_found("workspace_entry", "parent folder was not found")
        })?;
        if parent.kind != FileTreeNodeKind::Directory {
            return Err(ServiceError::validation(
                "parentPath",
                "files cannot contain child entries",
            )
            .into());
        }
        require_sibling_available(parent, &name, scope.separator, None)?;

        let parent_path = parent.path.clone();
        let target = scope.scope.resolve_new_child(&parent_path, &name)?;
        let new_revision = bump_then_mutate(db, &scope.workspace_key, || match kind {
            FileTreeNodeKind::File => create_new_file(&target),
            FileTreeNodeKind::Directory => create_new_dir(&target),
        })?;

        let selected_path = join_display_path(&parent_path, &name, scope.separator);
        let snapshot = build_snapshot(&scope, new_revision)?;
        Ok(FileTreeMutationResult {
            workspace_path: scope.workspace_path.clone(),
            snapshot,
            selected_path,
        })
    }

    pub fn rename_node(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        input: &RenameFileTreeNodeRequest,
    ) -> Result<FileTreeMutationResult> {
        let scope = resolve_scope(authorized_workspace_path, &input.workspace_path)?;
        let name = canonical_name(&input.name, scope.separator)?;
        let snapshot = self.read_snapshot(db, &scope)?;
        let node = require_node(&snapshot, &input.path)?;
        let node_id = node.id.clone();
        let node_path = node.path.clone();
        let parent_path = node
            .parent_path
            .clone()
            .ok_or_else(|| ServiceError::validation("path", "workspace root cannot be renamed"))?;
        let parent = require_node(&snapshot, &parent_path)?;
        require_sibling_available(parent, &name, scope.separator, Some(&node_id))?;

        let source = scope
            .scope
            .resolve_mutation_target(&node_path, FsEntryKind::Any)?;
        let target = scope.scope.resolve_new_child(&parent_path, &name)?;
        let new_revision = bump_then_mutate(db, &scope.workspace_key, || {
            fs::rename(&source, &target).context("rename workspace entry")
        })?;

        let selected_path = join_display_path(&parent_path, &name, scope.separator);
        let snapshot = build_snapshot(&scope, new_revision)?;
        Ok(FileTreeMutationResult {
            workspace_path: scope.workspace_path.clone(),
            snapshot,
            selected_path,
        })
    }

    pub fn delete_node(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        input: &DeleteFileTreeNodeRequest,
    ) -> Result<FileTreeMutationResult> {
        let scope = resolve_scope(authorized_workspace_path, &input.workspace_path)?;
        let snapshot = self.read_snapshot(db, &scope)?;
        let node = require_node(&snapshot, &input.path)?;
        let node_path = node.path.clone();
        let selected_path = node
            .parent_path
            .clone()
            .ok_or_else(|| ServiceError::validation("path", "workspace root cannot be deleted"))?;

        let target = scope
            .scope
            .resolve_mutation_target(&node_path, FsEntryKind::Any)?;
        // The canonical target has no link component left to follow, so
        // `remove_dir_all` only descends inside the authorized root and removes
        // nested links as links.
        let new_revision = bump_then_mutate(db, &scope.workspace_key, || {
            match no_follow_kind(&target, "workspace_entry")? {
                NoFollowKind::Directory => {
                    fs::remove_dir_all(&target).context("delete workspace directory")
                }
                NoFollowKind::File => fs::remove_file(&target).context("delete workspace file"),
                NoFollowKind::Link => Err(ServiceError::validation(
                    "path",
                    "workspace links cannot be deleted",
                )
                .into()),
            }
        })?;

        let snapshot = build_snapshot(&scope, new_revision)?;
        Ok(FileTreeMutationResult {
            workspace_path: scope.workspace_path.clone(),
            snapshot,
            selected_path,
        })
    }

    pub fn load_document(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        input: &WorkspaceDocumentScopeRequest,
    ) -> Result<WorkspaceDocument> {
        let scope = resolve_scope(authorized_workspace_path, &input.workspace_path)?;
        let snapshot = self.read_snapshot(db, &scope)?;
        let node = require_file_node(&snapshot, &input.node_id, &input.path)?;
        let target = scope
            .scope
            .resolve_existing(&node.path, FsEntryKind::File)?;
        let document = project_document(&scope, node, snapshot.revision, &target)?;
        validate_document(&document)?;
        Ok(document)
    }

    pub fn save_document(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        input: &SaveWorkspaceDocumentRequest,
    ) -> Result<SaveWorkspaceDocumentResult> {
        let scope = resolve_scope(authorized_workspace_path, &input.workspace_path)?;
        if input.base_revision < INITIAL_REVISION {
            return Err(ServiceError::validation(
                "baseRevision",
                "workspace document base revision must be a positive integer",
            )
            .into());
        }
        let content = input.content.as_bytes();
        if content.len() as u64 > MAX_WORKSPACE_DOCUMENT_BYTES {
            return Err(ServiceError::validation(
                "content",
                "workspace document exceeds the supported size",
            )
            .into());
        }

        let current_revision = read_revision(db, &scope.workspace_key)?;
        if current_revision != input.base_revision {
            return Err(ServiceError::validation(
                "baseRevision",
                "workspace document revision is stale",
            )
            .into());
        }

        let snapshot = build_snapshot(&scope, current_revision)?;
        let node = require_file_node(&snapshot, &input.node_id, &input.path)?;
        if !classify_document_name(&node.name).editable {
            return Err(ServiceError::validation("path", "workspace document is read-only").into());
        }
        let target = scope
            .scope
            .resolve_existing(&node.path, FsEntryKind::File)?;

        // Approach B (Task 4.1.1 P0 atomicity fix): CAS bump first to lock in
        // the new revision number, then `atomic_write`, then best-effort
        // compensation on write failure. This replaces the prior two-step
        // sequence (`atomic_write` → unconditional `bump_revision` + post-hoc
        // conflict check) which left the optimistic lock bypassable whenever
        // the bump failed after the write had already landed. See
        // `.trellis/tasks/08-03-workspace-document-save-atomicity/design.md`.
        let new_revision = match bump_revision_cas(db, &scope.workspace_key, input.base_revision)? {
            Some(r) => r,
            None => {
                return Err(ServiceError::conflict(
                    "workspace_document",
                    "workspace file revision advanced during the save",
                )
                .into());
            }
        };

        if let Err(write_err) = atomic_write(&target, content) {
            // Best-effort rollback of the CAS bump. If this also fails (or is
            // a no-op because a concurrent save already advanced the revision),
            // the revision ends up ahead of the file content — optimistic lock
            // integrity is preserved (stale bases fail precheck) and the next
            // successful save self-heals. See design.md residual-window table.
            let _ = compensate_revision_lower(
                db,
                &scope.workspace_key,
                new_revision,
                input.base_revision,
            );
            return Err(write_err);
        }

        let revision = new_revision;
        let snapshot = build_snapshot(&scope, revision)?;
        let node = require_file_node(&snapshot, &input.node_id, &input.path)?;
        let document = project_saved_document(&scope, node, revision, &input.content)?;
        let result = SaveWorkspaceDocumentResult {
            workspace_path: scope.workspace_path.clone(),
            document,
            snapshot,
        };
        validate_save_result(&result, input)?;
        Ok(result)
    }

    fn read_snapshot(&self, db: &AppDatabase, scope: &WorkspaceScope) -> Result<FileTreeSnapshot> {
        let revision = read_revision(db, &scope.workspace_key)?;
        build_snapshot(scope, revision)
    }
}

/// Authorizes the requested workspace against the active one and prevalidates
/// the root. Requests for any other workspace are rejected instead of silently
/// served from the active root.
fn resolve_scope(
    authorized_workspace_path: &str,
    requested_workspace_path: &str,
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
    let scope = WorkspacePathScope::new(&authorized.path)?;
    Ok(WorkspaceScope {
        workspace_path: authorized.path,
        workspace_key: authorized.path_key,
        separator: PATH_SEPARATOR,
        scope,
    })
}

fn build_snapshot(scope: &WorkspaceScope, revision: i64) -> Result<FileTreeSnapshot> {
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
fn fill_children(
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

fn project_document(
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
fn project_saved_document(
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

fn read_revision(db: &AppDatabase, workspace_key: &str) -> Result<i64> {
    db.with_config(|conn| {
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

fn bump_revision(db: &AppDatabase, workspace_key: &str) -> Result<i64> {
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
fn bump_then_mutate<F>(db: &AppDatabase, workspace_key: &str, fs_op: F) -> Result<i64>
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
fn bump_revision_cas(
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
fn compensate_revision_lower(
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

fn find_node<'a>(node: &'a FileTreeNode, path: &str) -> Option<&'a FileTreeNode> {
    if node.path == path {
        return Some(node);
    }
    node.children
        .iter()
        .find_map(|child| find_node(child, path))
}

fn require_node<'a>(snapshot: &'a FileTreeSnapshot, path: &str) -> Result<&'a FileTreeNode> {
    find_node(&snapshot.root, path).ok_or_else(|| {
        ServiceError::not_found("workspace_entry", "workspace entry was not found").into()
    })
}

fn require_file_node<'a>(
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

fn require_sibling_available(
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

fn parse_node_kind(kind: &str) -> Result<FileTreeNodeKind> {
    match kind {
        "directory" => Ok(FileTreeNodeKind::Directory),
        "file" => Ok(FileTreeNodeKind::File),
        _ => Err(ServiceError::validation("kind", "workspace entry kind is invalid").into()),
    }
}

fn canonical_name(name: &str, separator: char) -> Result<String> {
    let trimmed = name.trim();
    match file_tree_name_error(trimmed, separator) {
        Some(detail) => Err(ServiceError::validation("name", detail).into()),
        None => Ok(trimmed.to_owned()),
    }
}

/// Port of `fileTreeNameValidationError` in `src/domain/fileTree.ts`.
fn file_tree_name_error(name: &str, separator: char) -> Option<&'static str> {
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

fn has_drive_prefix(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.get(1) == Some(&b':') && bytes.first().is_some_and(u8::is_ascii_alphabetic)
}

/// Port of `joinFileTreePath`; the name is already trimmed and validated.
fn join_display_path(parent_path: &str, name: &str, separator: char) -> String {
    if parent_path.ends_with(separator) {
        format!("{parent_path}{name}")
    } else {
        format!("{parent_path}{separator}{name}")
    }
}

/// Port of `fileTreeSiblingKey`: Windows-style paths compare case-insensitively.
fn sibling_key(name: &str, separator: char) -> String {
    if separator == '\\' {
        name.to_lowercase()
    } else {
        name.to_owned()
    }
}

/// Port of `compareFileTreeNodes`: directories first, then sibling key, then id.
fn compare_nodes(left: &FileTreeNode, right: &FileTreeNode, separator: char) -> Ordering {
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
fn compare_utf16(left: &str, right: &str) -> Ordering {
    left.encode_utf16().cmp(right.encode_utf16())
}

/// FNV-1a over the workspace key and the entry's display path. Ids stay stable
/// across loads of the same entry and carry no path text; a hash collision fails
/// snapshot validation instead of merging two entries.
fn node_id(workspace_key: &str, path: &str) -> String {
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

fn root_name(workspace_path: &str) -> String {
    Path::new(workspace_path)
        .file_name()
        .and_then(|value| value.to_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| workspace_path.to_owned())
}

fn iso_timestamp(modified: Option<SystemTime>) -> String {
    DateTime::<Utc>::from(modified.unwrap_or(SystemTime::UNIX_EPOCH))
        .to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Port of `classifyWorkspaceDocumentName` in `src/domain/workspaceDocument.ts`.
fn classify_document_name(name: &str) -> DocumentPresentation {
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
fn classify_editable_document_name(name: &str) -> DocumentPresentation {
    let presentation = classify_document_name(name);
    if presentation.editable {
        presentation
    } else {
        editable_presentation(WorkspaceDocumentKind::Text, "text/plain", "plaintext")
    }
}

fn editable_presentation(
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

fn binary_presentation(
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
fn document_extension(name: &str) -> String {
    match name.rfind('.') {
        Some(index) if index > 0 && index < name.len() - 1 => name[index + 1..].to_lowercase(),
        _ => String::new(),
    }
}

/// Port of `fileTreeSnapshotValidationError`. The snapshot is built from the
/// authorized scope, so a failure here means the filesystem produced a tree the
/// contract cannot express; the load fails closed instead of shipping it.
fn validate_snapshot(snapshot: &FileTreeSnapshot) -> Result<()> {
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

fn validate_node(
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
fn validate_document(document: &WorkspaceDocument) -> Result<()> {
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
fn validate_save_result(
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

fn separator_char(separator: &str) -> Result<char> {
    let mut characters = separator.chars();
    match (characters.next(), characters.next()) {
        (Some(value @ ('/' | '\\')), None) => Ok(value),
        _ => Err(snapshot_error("file tree separator is invalid")),
    }
}

fn snapshot_error(detail: &'static str) -> anyhow::Error {
    ServiceError::validation("snapshot", detail).into()
}

fn document_error(detail: &'static str) -> anyhow::Error {
    ServiceError::validation("document", detail).into()
}

#[cfg(test)]
mod tests {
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
}
