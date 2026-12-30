//! Public API of the SCM store. See [`crate::services::scm`] for the module
//! overview and security boundary.

use std::path::{Component, Path};
use std::process::Command;

use anyhow::{Context, Result};
use rusqlite::OptionalExtension;

use crate::db::AppDatabase;
use crate::services::error::ServiceError;
use crate::services::workspace::path::normalize_observed_path;

use super::git_ops;
use super::{
    DiscardGitChangeRequest, GitChangeCountsDto, GitHistoryRequest, GitHistorySnapshotDto,
    GitRemoteOpRequest, GitRemoteOpResultDto, GitRepositoryStateDto, ScmScopeRequest,
    ScmWorkspaceSnapshotDto,
};

impl super::ScmStore {
    /// Project the working-tree snapshot for the authorized workspace.
    ///
    /// When the workspace is not a Git repository, returns a `no-repository`
    /// sentinel (all repository fields empty). When it is, returns branches,
    /// HEAD commit and the working-tree changes across the four areas, sorted
    /// and counted to satisfy `scmWorkspaceSnapshotValidationError`.
    pub fn load(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        input: &ScmScopeRequest,
    ) -> Result<ScmWorkspaceSnapshotDto> {
        self.load_with_inspect_root(workspace_generation, authorized_workspace_path, None, input)
    }

    pub fn load_with_inspect_root(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &ScmScopeRequest,
    ) -> Result<ScmWorkspaceSnapshotDto> {
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;
        let display_path = display_workspace_path(&workspace)?;
        let repo_root = resolve_inspect_dir(&workspace, inspect_root);

        let repo = match git_ops::open_repo(&repo_root) {
            Ok(Some(repo)) => repo,
            Ok(None) => return Ok(no_repository_snapshot(&display_path)),
            Err(err) => return Err(err),
        };

        let projection = git_ops::project_working_tree(&repo)?;

        // The inspected branch is what the caller asked for (if any), else the
        // current branch. Changes are still computed against the checked-out
        // HEAD because a single worktree cannot checkout a foreign branch.
        let inspected_branch = input
            .branch_name
            .clone()
            .unwrap_or_else(|| projection.current_branch.clone());
        if !projection
            .branches
            .iter()
            .any(|b| b.name == inspected_branch)
        {
            return Err(ServiceError::not_found("branch", "branch does not exist").into());
        }

        let mut changes = projection.changes;
        changes.sort_by(git_ops::compare_changes);
        let counts = git_ops::count_changes(&changes);
        let repository_state = git_ops::repository_state(&changes);

        let generation = workspace_generation;

        Ok(ScmWorkspaceSnapshotDto {
            workspace_path: display_path,
            repository_state,
            current_branch: Some(projection.current_branch),
            inspected_branch: Some(inspected_branch),
            branches: projection.branches,
            head_commit: Some(projection.head_commit),
            changes,
            counts,
            generation,
        })
    }

    /// Read the commit history of `branch`, newest first.
    pub fn history(
        &self,
        authorized_workspace_path: &str,
        input: &GitHistoryRequest,
    ) -> Result<GitHistorySnapshotDto> {
        self.history_with_inspect_root(authorized_workspace_path, None, input)
    }

    pub fn history_with_inspect_root(
        &self,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &GitHistoryRequest,
    ) -> Result<GitHistorySnapshotDto> {
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;
        let display_path = display_workspace_path(&workspace)?;
        let repo_root = resolve_inspect_dir(&workspace, inspect_root);

        let repo = git_ops::open_repo(&repo_root)?.ok_or_else(|| {
            ServiceError::not_found("repository", "workspace is not a git repository")
        })?;

        let commits = git_ops::read_history(&repo, &input.branch_name)?;
        let generation = commits.len() as i64;

        Ok(GitHistorySnapshotDto {
            workspace_path: display_path,
            branch_name: input.branch_name.clone(),
            commits,
            generation,
        })
    }

    /// Discard one working-tree change: restore a modified/deleted entry to its
    /// HEAD content, or remove an untracked entry. Only `unstaged`/`untracked`
    /// changes are supported (commit targets have no working copy to reset
    /// from here). Mutates the working tree; the SCM/review reload reflects it
    /// on the next scan.
    pub fn discard_change(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        input: &DiscardGitChangeRequest,
    ) -> Result<()> {
        self.discard_change_with_inspect_root(
            workspace_generation,
            authorized_workspace_path,
            None,
            input,
        )
    }

    pub fn discard_change_with_inspect_root(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &DiscardGitChangeRequest,
    ) -> Result<()> {
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;
        let repo_root = resolve_inspect_dir(&workspace, inspect_root);
        let repo = git_ops::open_repo(&repo_root)?.ok_or_else(|| {
            ServiceError::not_found("repository", "workspace is not a git repository")
        })?;
        let expected_generation = input.target_id.parse::<i64>().unwrap_or(-1);
        if expected_generation != workspace_generation {
            return Err(ServiceError::validation(
                "targetId",
                "Git working tree generation is stale",
            )
            .into());
        }
        if input.branch_name != git_ops::current_branch(&repo)? {
            return Err(ServiceError::validation(
                "branchName",
                "Git changes can only be discarded from the current branch",
            )
            .into());
        }
        let change = git_ops::resolve_discard_change(&repo, &input.change_id)?;
        let path = change.path.as_str();
        validate_change_path(path)?;
        let workdir = repo
            .workdir()
            .ok_or_else(|| anyhow::anyhow!("repository has no work tree (bare repo)"))?;
        let canonical_workdir = workdir
            .canonicalize()
            .context("canonicalize Git work tree")?;
        let abs = canonical_workdir.join(path);
        if !abs.starts_with(&repo_root) {
            return Err(ServiceError::validation(
                "changeId",
                "git change path escapes the workspace",
            )
            .into());
        }
        match change.area {
            super::GitChangeAreaDto::Unstaged => {
                if std::fs::symlink_metadata(&abs).is_ok_and(|metadata| metadata.is_dir()) {
                    return Err(ServiceError::validation(
                        "changeId",
                        "directories cannot be discarded",
                    )
                    .into());
                }
                restore_worktree_entry_from_index(&repo_root, path)?;
            }
            super::GitChangeAreaDto::Untracked => {
                if std::fs::symlink_metadata(&abs).is_ok_and(|metadata| metadata.is_dir()) {
                    return Err(ServiceError::validation(
                        "changeId",
                        "untracked directories cannot be discarded",
                    )
                    .into());
                }
                remove_untracked_leaf(&abs)?;
            }
            _ => {
                return Err(ServiceError::validation(
                    "changeId",
                    "only unstaged or untracked changes can be discarded",
                )
                .into());
            }
        }
        Ok(())
    }

    /// `git pull` the current branch (fetch + merge). May update the local
    /// worktree and index; the command layer gates this behind confirmation.
    pub fn pull_remote(
        &self,
        authorized_workspace_path: &str,
        input: &GitRemoteOpRequest,
    ) -> Result<GitRemoteOpResultDto> {
        self.pull_remote_with_inspect_root(authorized_workspace_path, None, input)
    }

    pub fn pull_remote_with_inspect_root(
        &self,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &GitRemoteOpRequest,
    ) -> Result<GitRemoteOpResultDto> {
        run_remote_git(authorized_workspace_path, inspect_root, input, &["pull"])
    }

    /// `git push` the current branch to its remote. May update the remote;
    /// the command layer gates this behind confirmation.
    pub fn push_remote(
        &self,
        authorized_workspace_path: &str,
        input: &GitRemoteOpRequest,
    ) -> Result<GitRemoteOpResultDto> {
        self.push_remote_with_inspect_root(authorized_workspace_path, None, input)
    }

    pub fn push_remote_with_inspect_root(
        &self,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &GitRemoteOpRequest,
    ) -> Result<GitRemoteOpResultDto> {
        run_remote_git(authorized_workspace_path, inspect_root, input, &["push"])
    }
}

pub(super) fn resolve_inspect_dir(
    canonical_workspace: &Path,
    inspect_root: Option<&str>,
) -> std::path::PathBuf {
    inspect_root
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|root| canonicalize_workspace(root).ok())
        .unwrap_or_else(|| canonical_workspace.to_path_buf())
}

/// Run a remote git operation (`pull` / `push`) against the
/// authorized workspace (or its bound worktree). The workspace path goes through
/// [`canonicalize_workspace`] + [`validate_scope`] so the command can only ever
/// touch the single workspace the command layer resolved; git runs via
/// `-C <repo_root>` with a fixed argument array (never a shell), which prevents
/// path/argument injection.
fn run_remote_git(
    authorized_workspace_path: &str,
    inspect_root: Option<&str>,
    input: &GitRemoteOpRequest,
    args: &[&str],
) -> Result<GitRemoteOpResultDto> {
    let workspace = canonicalize_workspace(authorized_workspace_path)?;
    validate_scope(&workspace, &input.workspace_path)?;
    let repo_root = resolve_inspect_dir(&workspace, inspect_root);

    let output = Command::new("git")
        .arg("-C")
        .arg(&repo_root)
        .args(args)
        .output()
        .map_err(|error| {
            ServiceError::unavailable(
                "git",
                format!("could not run git: {error} (is git installed and on PATH?)"),
            )
        })?;

    let mut message = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !message.is_empty() && !stderr.is_empty() {
        message.push('\n');
    }
    message.push_str(&stderr);
    let message = message.trim().to_owned();

    // A failed pull/push is a normal, user-visible outcome (auth failure,
    // non-fast-forward, missing upstream, …). Report git's own output through
    // the success channel — the generic error envelope intentionally strips
    // details and would hide the reason.
    if !output.status.success() {
        let code = output.status.code().unwrap_or(-1);
        let message = if message.is_empty() {
            format!("git {} failed (exit {code})", args.join(" "))
        } else {
            message
        };
        return Ok(GitRemoteOpResultDto {
            success: false,
            message,
        });
    }

    Ok(GitRemoteOpResultDto {
        success: true,
        message,
    })
}

fn validate_change_path(path: &str) -> Result<()> {
    let mut saw_normal = false;
    for component in Path::new(path).components() {
        match component {
            Component::Normal(_) => saw_normal = true,
            Component::Prefix(_)
            | Component::RootDir
            | Component::ParentDir
            | Component::CurDir => {
                return Err(ServiceError::validation(
                    "changeId",
                    "git change path is not workspace-relative",
                )
                .into());
            }
        }
    }
    if !saw_normal {
        return Err(ServiceError::validation("changeId", "git change path is empty").into());
    }
    Ok(())
}

fn restore_worktree_entry_from_index(workspace: &Path, path: &str) -> Result<()> {
    let output = Command::new("git")
        .arg("-C")
        .arg(workspace)
        .args(["restore", "--worktree", "--", path])
        .output()
        .context("restore working-tree entry from the index")?;
    if output.status.success() {
        return Ok(());
    }
    Err(ServiceError::unavailable(
        "git_restore",
        "Git could not restore the working-tree entry from the index",
    )
    .into())
}

fn remove_untracked_leaf(abs: &Path) -> Result<()> {
    match std::fs::symlink_metadata(abs) {
        Ok(metadata) if metadata.is_dir() => Err(ServiceError::validation(
            "changeId",
            "untracked directories cannot be discarded",
        )
        .into()),
        Ok(_) => std::fs::remove_file(abs).context("remove workspace file"),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Err(ServiceError::not_found("change", "git change is no longer present").into())
        }
        Err(error) => Err(error).context("inspect workspace entry"),
    }
}

pub(crate) fn bump_workspace_generation(db: &AppDatabase, workspace_path: &str) -> Result<i64> {
    let path_key = normalize_observed_path(workspace_path)?.path_key;
    db.with_config_mut(|conn| {
        conn.execute(
            "INSERT INTO workspace_file_state (workspace_path_key, revision)
             VALUES (?1, 2)
             ON CONFLICT(workspace_path_key) DO UPDATE SET
                revision = workspace_file_state.revision + 1",
            rusqlite::params![path_key],
        )
        .context("failed to bump workspace generation after Git discard")?;
        conn.query_row(
            "SELECT revision FROM workspace_file_state WHERE workspace_path_key = ?1",
            rusqlite::params![path_key],
            |row| row.get(0),
        )
        .context("failed to read workspace generation after Git discard")
    })
}

/// Display form of the canonical workspace path for DTOs. Rust's
/// `canonicalize` returns the Windows verbatim (`\\?\`-prefixed) form; the
/// frontend compares the DTO path against the stored workspace path, which is
/// the normalized display form (see `workspace::path::normalize_observed_path`),
/// so the wire value must match that form.
fn display_workspace_path(canonical_workspace: &Path) -> Result<String> {
    Ok(normalize_observed_path(&canonical_workspace.to_string_lossy())?.path)
}

/// Build the `no-repository` sentinel for a workspace that has no Git data.
fn no_repository_snapshot(display_workspace_path: &str) -> ScmWorkspaceSnapshotDto {
    ScmWorkspaceSnapshotDto {
        workspace_path: display_workspace_path.to_owned(),
        repository_state: GitRepositoryStateDto::NoRepository,
        current_branch: None,
        inspected_branch: None,
        branches: Vec::new(),
        head_commit: None,
        changes: Vec::new(),
        counts: GitChangeCountsDto::default(),
        generation: 0,
    }
}

/// Canonicalize the authorized workspace path (must exist + be a directory).
pub(super) fn canonicalize_workspace(
    authorized_workspace_path: &str,
) -> Result<std::path::PathBuf> {
    let path = std::path::PathBuf::from(authorized_workspace_path);
    let canonical = path.canonicalize().with_context(|| {
        format!("workspace path is not accessible: {authorized_workspace_path}")
    })?;
    if !canonical.is_dir() {
        return Err(anyhow::anyhow!(
            "workspace path is not a directory: {authorized_workspace_path}"
        ));
    }
    Ok(canonical)
}

/// Ensure the request's workspace matches the authorized workspace. Both sides
/// are canonicalized before comparison so differing path separators or `.`/`..`
/// segments cannot escape the authorized scope.
pub(super) fn validate_scope(canonical_workspace: &Path, requested_workspace: &str) -> Result<()> {
    let requested = std::path::PathBuf::from(requested_workspace);
    let canonical_requested = requested
        .canonicalize()
        .with_context(|| format!("requested workspace is not accessible: {requested_workspace}"))?;
    if canonical_workspace != canonical_requested {
        return Err(ServiceError::validation(
            "workspacePath",
            "SCM request workspace does not match the active workspace",
        )
        .into());
    }
    Ok(())
}

/// Read the workspace file-tree revision counter from the config DB. This is
/// the monotonic generation GitReview's working-tree staleness check compares
/// against. Returns `1` (the initial revision) when the workspace has no row
/// yet, matching `workspace_files::store::INITIAL_REVISION`.
pub(crate) fn read_workspace_generation(
    db: &AppDatabase,
    authorized_workspace_path: &str,
) -> Result<i64> {
    let path_key = normalize_observed_path(authorized_workspace_path)?.path_key;
    db.with_config_read(|conn| {
        let revision = conn
            .query_row(
                "SELECT revision FROM workspace_file_state WHERE workspace_path_key = ?1",
                rusqlite::params![path_key],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .context("failed to query workspace file revision")?;
        Ok(revision.unwrap_or(1))
    })
}

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 
