//! SCM (Source Code Management) vertical slice — read-only Git access via `gix`.
//!
//! This module implements the `ScmService` contract (`src/contracts/ScmService.ts`)
//! against a real local Git repository. It exposes two operations:
//!
//! - [`ScmStore::load`] — project the working-tree snapshot (branches + staged /
//!   unstaged / untracked / conflicted changes + counts) for the active workspace.
//! - [`ScmStore::history`] — list the commit history of a branch, newest first.
//!
//! All `gix` calls are synchronous and blocking; callers (`commands::scm`) must
//! offload them via `tokio::task::spawn_blocking`. The store itself is stateless
//! and cheap to construct.
//!
//! # Security boundary
//!
//! Repository discovery is scoped to the authorized workspace via
//! [`crate::services::security::path_scope::WorkspacePathScope`]; a repository
//! whose `.git` root lies outside the workspace is rejected. The store performs
//! no write operations.

use serde::{Deserialize, Serialize};

pub mod git_ops;
pub mod review_store;
pub mod store;

/// Maximum number of working-tree changes returned by [`ScmStore::load`].
/// Larger working trees are truncated and a warning is logged; this bounds
/// memory and payload size for the optimistic-lock UI consumer.
pub(crate) const MAX_WORKING_TREE_CHANGES: usize = 5_000;

/// Maximum number of commits returned by [`ScmStore::history`]. Long histories
/// are truncated to the newest entries.
pub(crate) const MAX_HISTORY_COMMITS: usize = 500;

/// Maximum file size (in bytes) for which diffs and line-level
/// additions/deletions are computed. Larger (or binary) files report a
/// truncated presentation with zero counts. Sized for desktop editor
/// expectations; intentionally larger than the Mock's
/// `MAX_GIT_DIFF_RENDER_BYTES` (256 KiB) in `src/domain/workspaceGit.ts`.
pub(crate) const MAX_DIFF_BYTES: usize = 5_242_880; // 5 MiB

/// Maximum number of diffed lines above which the diff is reported as
/// truncated. Intentionally larger than the Mock's
/// `MAX_GIT_DIFF_RENDER_LINES` (10 000) in `src/domain/workspaceGit.ts`.
pub(crate) const MAX_DIFF_LINES: usize = 50_000;

// --- Wire DTOs (camelCase, aligned with src/domain/workspaceGit.ts) ---

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GitRepositoryStateDto {
    Ready,
    Clean,
    NoRepository,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GitChangeAreaDto {
    Staged,
    Unstaged,
    Untracked,
    Conflicted,
    /// Commit-owned changes (history/review mode) are not a working-tree area;
    /// carrying this variant lets the mapper emit the domain `area='commit'`
    /// directly instead of marking them `staged` and re-normalizing on the UI.
    Commit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GitChangeStatusDto {
    Added,
    Modified,
    Deleted,
    Renamed,
    Untracked,
    Conflicted,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchDto {
    pub name: String,
    /// `local` for a `refs/heads/*` branch, `remote` for a `refs/remotes/*` one.
    pub kind: String,
    pub current: bool,
    pub upstream: Option<String>,
    pub ahead: i64,
    pub behind: i64,
    pub head_commit: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChangeDto {
    pub id: String,
    pub node_id: Option<String>,
    pub area: GitChangeAreaDto,
    pub status: GitChangeStatusDto,
    pub old_path: Option<String>,
    pub path: String,
    pub binary: bool,
    pub additions: i64,
    pub deletions: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChangeCountsDto {
    pub staged: i64,
    pub unstaged: i64,
    pub untracked: i64,
    pub conflicted: i64,
    pub total: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScmWorkspaceSnapshotDto {
    pub workspace_path: String,
    pub repository_state: GitRepositoryStateDto,
    pub current_branch: Option<String>,
    pub inspected_branch: Option<String>,
    pub branches: Vec<GitBranchDto>,
    pub head_commit: Option<String>,
    pub changes: Vec<GitChangeDto>,
    pub counts: GitChangeCountsDto,
    /// Monotonic generation counter. The Tauri backend reports `0` for
    /// `no-repository` and the count of working-tree changes otherwise (a
    /// best-effort staleness signal; the optimistic-lock check lives in
    /// GitReview, Task 4.3.1).
    pub generation: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitDto {
    pub hash: String,
    pub short_hash: String,
    pub parent_hashes: Vec<String>,
    pub branch_name: String,
    pub author_name: String,
    pub authored_at: String,
    pub subject: String,
    pub additions: i64,
    pub deletions: i64,
    /// Per-file changes introduced by this commit (area = staged). Empty if the
    /// diff was elided (e.g. merge commit against second parent only, or
    /// truncated history).
    pub changes: Vec<GitChangeDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHistorySnapshotDto {
    pub workspace_path: String,
    pub branch_name: String,
    pub commits: Vec<GitCommitDto>,
    pub generation: i64,
}

// --- Request DTOs ---

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScmScopeRequest {
    pub workspace_path: String,
    pub branch_name: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHistoryRequest {
    pub workspace_path: String,
    pub branch_name: String,
}

/// Input for a read-write remote operation (`pull` / `push`). The
/// operation runs against the single authorized workspace the command layer
/// resolves; `branch_name` is advisory (pull/push may act on the current branch).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRemoteOpRequest {
    pub workspace_path: String,
    pub branch_name: Option<String>,
}

/// Result of a remote operation: a human-readable summary from git's output.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRemoteOpResultDto {
    /// Whether the git command exited successfully. A failed pull/push is a
    /// normal outcome (auth, non-fast-forward, no upstream) and is reported
    /// here with git's own output instead of through the generic error
    /// envelope, which intentionally strips details.
    pub success: bool,
    /// Concatenated stdout+stderr emitted by the git command (trimmed).
    pub message: String,
}

/// Stateless read-only SCM store. Construct cheaply via [`ScmStore::new`]; the
/// heavy lifting happens in [`git_ops`] on each call.
#[derive(Debug, Default, Clone, Copy)]
pub struct ScmStore;

impl ScmStore {
    pub fn new() -> Self {
        Self
    }
}

// --- GitReview DTOs (Task 4.3.1) ---

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GitReviewTargetKindDto {
    WorkingTree,
    Commit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GitDiffLineKindDto {
    Context,
    Addition,
    Deletion,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffLineDto {
    pub kind: GitDiffLineKindDto,
    pub old_line: Option<i64>,
    pub new_line: Option<i64>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffHunkDto {
    pub header: String,
    pub lines: Vec<GitDiffLineDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileDiffDto {
    pub workspace_path: String,
    pub branch_name: String,
    pub target_kind: GitReviewTargetKindDto,
    pub target_id: String,
    pub change_id: String,
    pub status: GitChangeStatusDto,
    pub area: GitChangeAreaDto,
    pub old_path: Option<String>,
    pub path: String,
    pub binary: bool,
    pub truncated: bool,
    pub message: Option<String>,
    pub additions: i64,
    pub deletions: i64,
    pub hunks: Vec<GitDiffHunkDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitReviewStateDto {
    pub workspace_path: String,
    pub branch_name: String,
    pub target_kind: GitReviewTargetKindDto,
    pub target_id: String,
    /// The full target change list (paths, counts). For commit targets this is
    /// how the client obtains the commit's file list without walking history;
    /// the viewed fields reference these ids.
    pub changes: Vec<GitChangeDto>,
    pub viewed_change_ids: Vec<String>,
    pub viewed_changes: i64,
    pub total_changes: i64,
    pub revision: i64,
}

// --- GitReview request DTOs ---

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitReviewScopeRequest {
    pub workspace_path: String,
    pub branch_name: String,
    pub target_kind: GitReviewTargetKindDto,
    pub target_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffRequest {
    pub workspace_path: String,
    pub branch_name: String,
    pub target_kind: GitReviewTargetKindDto,
    pub target_id: String,
    pub change_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetGitChangeViewedRequest {
    pub workspace_path: String,
    pub branch_name: String,
    pub target_kind: GitReviewTargetKindDto,
    pub target_id: String,
    pub change_id: String,
    pub viewed: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscardGitChangeRequest {
    pub workspace_path: String,
    pub branch_name: String,
    pub target_id: String,
    pub change_id: String,
}

/// In-memory viewed-state store for GitReview. State is lost on restart by
/// design (parity with `MockGitRepositoryStore`); persistence can be added
/// later behind a dedicated task.
#[derive(Debug, Default, Clone)]
pub struct GitReviewStore {
    viewed: std::sync::Arc<
        std::sync::Mutex<std::collections::HashMap<String, std::collections::HashSet<String>>>,
    >,
    revision: std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, i64>>>,
}

impl GitReviewStore {
    pub fn new() -> Self {
        Self::default()
    }
}
