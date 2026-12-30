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
pub(crate) struct WorkspaceScope {
    /// Display path used for every DTO path, taken from the active workspace.
    workspace_path: String,
    /// Effective root directory on disk (equals `workspace_path` in local mode,
    /// or the conversation's isolated `worktree_path` in worktree mode).
    disk_root: String,
    /// Platform-normalized key shared with `workspace_project.path_key`.
    workspace_key: String,
    separator: char,
    scope: WorkspacePathScope,
}

impl WorkspaceScope {
    pub(crate) fn to_disk_path(&self, display_path: &str) -> String {
        if self.disk_root == self.workspace_path {
            return display_path.to_owned();
        }
        if display_path == self.workspace_path {
            return self.disk_root.clone();
        }
        let prefix = format!("{}{}", self.workspace_path, self.separator);
        if let Some(rel) = display_path.strip_prefix(&prefix) {
            return join_display_path(&self.disk_root, rel, self.separator);
        }
        display_path.to_owned()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct DocumentPresentation {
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
        self.load_tree_with_inspect_root(db, authorized_workspace_path, None, input)
    }

    pub fn load_tree_with_inspect_root(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &FileTreeScopeRequest,
    ) -> Result<FileTreeSnapshot> {
        let scope =
            resolve_scope_with_inspect_root(authorized_workspace_path, &input.workspace_path, inspect_root)?;
        self.read_snapshot(db, &scope)
    }

    pub fn create_node(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        input: &CreateFileTreeNodeRequest,
    ) -> Result<FileTreeMutationResult> {
        self.create_node_with_inspect_root(db, authorized_workspace_path, None, input)
    }

    pub fn create_node_with_inspect_root(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &CreateFileTreeNodeRequest,
    ) -> Result<FileTreeMutationResult> {
        let scope =
            resolve_scope_with_inspect_root(authorized_workspace_path, &input.workspace_path, inspect_root)?;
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
        let disk_parent_path = scope.to_disk_path(&parent_path);
        let target = scope.scope.resolve_new_child(&disk_parent_path, &name)?;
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
        self.rename_node_with_inspect_root(db, authorized_workspace_path, None, input)
    }

    pub fn rename_node_with_inspect_root(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &RenameFileTreeNodeRequest,
    ) -> Result<FileTreeMutationResult> {
        let scope =
            resolve_scope_with_inspect_root(authorized_workspace_path, &input.workspace_path, inspect_root)?;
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

        let disk_node_path = scope.to_disk_path(&node_path);
        let disk_parent_path = scope.to_disk_path(&parent_path);
        let source = scope
            .scope
            .resolve_mutation_target(&disk_node_path, FsEntryKind::Any)?;
        let target = scope.scope.resolve_new_child(&disk_parent_path, &name)?;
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
        self.delete_node_with_inspect_root(db, authorized_workspace_path, None, input)
    }

    pub fn delete_node_with_inspect_root(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &DeleteFileTreeNodeRequest,
    ) -> Result<FileTreeMutationResult> {
        let scope =
            resolve_scope_with_inspect_root(authorized_workspace_path, &input.workspace_path, inspect_root)?;
        let snapshot = self.read_snapshot(db, &scope)?;
        let node = require_node(&snapshot, &input.path)?;
        let node_path = node.path.clone();
        let selected_path = node
            .parent_path
            .clone()
            .ok_or_else(|| ServiceError::validation("path", "workspace root cannot be deleted"))?;

        let disk_node_path = scope.to_disk_path(&node_path);
        let target = scope
            .scope
            .resolve_mutation_target(&disk_node_path, FsEntryKind::Any)?;
        // The canonical target has no link component left to follow, so
        // `remove_dir_all` only descends inside the authorized root and removes
        // nested links as links.
        let new_revision = bump_then_mutate(db, &scope.workspace_key, || {
            if no_follow_kind(Path::new(&disk_node_path), "workspace_entry")? == NoFollowKind::Link {
                return Err(ServiceError::validation(
                    "path",
                    "workspace links cannot be deleted",
                )
                .into());
            }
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
        self.load_document_with_inspect_root(db, authorized_workspace_path, None, input)
    }

    pub fn load_document_with_inspect_root(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &WorkspaceDocumentScopeRequest,
    ) -> Result<WorkspaceDocument> {
        let scope =
            resolve_scope_with_inspect_root(authorized_workspace_path, &input.workspace_path, inspect_root)?;
        let snapshot = self.read_snapshot(db, &scope)?;
        let node = require_file_node(&snapshot, &input.node_id, &input.path)?;
        let disk_node_path = scope.to_disk_path(&node.path);
        let target = scope
            .scope
            .resolve_existing(&disk_node_path, FsEntryKind::File)?;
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
        self.save_document_with_inspect_root(db, authorized_workspace_path, None, input)
    }

    pub fn save_document_with_inspect_root(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &SaveWorkspaceDocumentRequest,
    ) -> Result<SaveWorkspaceDocumentResult> {
        let scope =
            resolve_scope_with_inspect_root(authorized_workspace_path, &input.workspace_path, inspect_root)?;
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
        let disk_node_path = scope.to_disk_path(&node.path);
        let target = scope
            .scope
            .resolve_existing(&disk_node_path, FsEntryKind::File)?;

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

#[path = "store_tail.rs"]
mod tail;
pub(crate) use self::tail::*;

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 


