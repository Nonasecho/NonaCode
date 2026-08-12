//! Public API of the SCM store. See [`crate::services::scm`] for the module
//! overview and security boundary.

use std::path::Path;

use anyhow::{Context, Result};
use rusqlite::OptionalExtension;

use crate::db::AppDatabase;
use crate::services::error::ServiceError;
use crate::services::workspace::path::normalize_observed_path;

use super::git_ops;
use super::{
    GitChangeCountsDto, GitHistoryRequest, GitHistorySnapshotDto, GitRepositoryStateDto,
    ScmScopeRequest, ScmWorkspaceSnapshotDto,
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
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;

        let repo = match git_ops::open_repo(&workspace) {
            Ok(Some(repo)) => repo,
            Ok(None) => return Ok(no_repository_snapshot(&workspace)),
            Err(err) => return Err(err),
        };

        let projection = git_ops::project_working_tree(&repo, input.branch_name.as_deref())?;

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
            workspace_path: workspace.to_string_lossy().into_owned(),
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
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;

        let repo = git_ops::open_repo(&workspace)?.ok_or_else(|| {
            ServiceError::not_found("repository", "workspace is not a git repository")
        })?;

        let commits = git_ops::read_history(&repo, &input.branch_name)?;
        let generation = commits.len() as i64;

        Ok(GitHistorySnapshotDto {
            workspace_path: workspace.to_string_lossy().into_owned(),
            branch_name: input.branch_name.clone(),
            commits,
            generation,
        })
    }
}

/// Build the `no-repository` sentinel for a workspace that has no Git data.
fn no_repository_snapshot(workspace: &Path) -> ScmWorkspaceSnapshotDto {
    ScmWorkspaceSnapshotDto {
        workspace_path: workspace.to_string_lossy().into_owned(),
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
    db.with_config(|conn| {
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
mod tests {
    use super::*;
    use crate::services::scm::{GitRepositoryStateDto, ScmStore};

    fn store() -> ScmStore {
        ScmStore::new()
    }

    fn run_git(dir: &std::path::Path, args: &[&str]) -> std::process::Output {
        let output = std::process::Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .env("GIT_AUTHOR_NAME", "Tester")
            .env("GIT_AUTHOR_EMAIL", "tester@example.com")
            .env("GIT_COMMITTER_NAME", "Tester")
            .env("GIT_COMMITTER_EMAIL", "tester@example.com")
            .env("GIT_AUTHOR_DATE", "2026-01-01T00:00:00Z")
            .env("GIT_COMMITTER_DATE", "2026-01-01T00:00:00Z")
            .output()
            .expect("git command should run");
        if !output.status.success() {
            panic!(
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        }
        output
    }

    fn fresh_repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("tempdir");
        run_git(dir.path(), &["init", "-q", "-b", "main"]);
        run_git(dir.path(), &["config", "user.name", "Tester"]);
        run_git(dir.path(), &["config", "user.email", "tester@example.com"]);
        dir
    }

    fn write_file(dir: &std::path::Path, name: &str, content: &str) {
        let path = dir.join(name);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(path, content).unwrap();
    }

    #[test]
    fn load_reports_no_repository_outside_a_git_worktree() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().canonicalize()?.to_string_lossy().into_owned();
        let snapshot = store().load(
            1,
            &path,
            &ScmScopeRequest {
                workspace_path: path.clone(),
                branch_name: None,
            },
        )?;
        assert_eq!(
            snapshot.repository_state,
            GitRepositoryStateDto::NoRepository
        );
        assert_eq!(snapshot.current_branch, None);
        assert_eq!(snapshot.changes.len(), 0);
        assert_eq!(snapshot.counts.total, 0);
        Ok(())
    }

    #[test]
    fn load_reports_clean_for_a_fresh_repo_with_committed_files() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "README.md", "hello\n");
        run_git(dir.path(), &["add", "README.md"]);
        run_git(dir.path(), &["commit", "-q", "-m", "initial"]);
        let path = dir.path().canonicalize()?.to_string_lossy().into_owned();
        let snapshot = store().load(
            1,
            &path,
            &ScmScopeRequest {
                workspace_path: path.clone(),
                branch_name: None,
            },
        )?;
        assert_eq!(snapshot.repository_state, GitRepositoryStateDto::Clean);
        assert_eq!(snapshot.counts.total, 0);
        assert_eq!(snapshot.current_branch.as_deref(), Some("main"));
        assert!(snapshot.head_commit.is_some());
        Ok(())
    }

    #[test]
    fn load_detects_staged_unstaged_and_untracked_changes() -> Result<()> {
        let dir = fresh_repo();
        // baseline commit
        write_file(dir.path(), "committed.txt", "1\n");
        run_git(dir.path(), &["add", "committed.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);

        // staged change
        write_file(dir.path(), "staged.txt", "staged\n");
        run_git(dir.path(), &["add", "staged.txt"]);
        // unstaged change (modify committed file after baseline)
        write_file(dir.path(), "committed.txt", "1\n2\n");
        // untracked change
        write_file(dir.path(), "untracked.txt", "u\n");

        let path = dir.path().canonicalize()?.to_string_lossy().into_owned();
        let snapshot = store().load(
            1,
            &path,
            &ScmScopeRequest {
                workspace_path: path.clone(),
                branch_name: None,
            },
        )?;
        assert_eq!(
            snapshot.repository_state,
            GitRepositoryStateDto::Ready,
            "ready when there are changes"
        );

        // Verify counts self-consistency (mirrors domain validator).
        assert_eq!(snapshot.counts.total, snapshot.changes.len() as i64);
        assert!(
            snapshot.counts.untracked >= 1,
            "untracked change expected, got {:?}",
            snapshot.counts
        );

        // Verify deterministic ordering: area, then path, then id.
        for window in snapshot.changes.windows(2) {
            assert!(
                git_ops::compare_changes(&window[0], &window[1]) != std::cmp::Ordering::Greater,
                "changes must be deterministically ordered, got {:?}",
                snapshot.changes
            );
        }
        Ok(())
    }

    #[test]
    fn load_rejects_request_workspace_that_differs_from_active() {
        let dir = fresh_repo();
        let authorized = dir
            .path()
            .canonicalize()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let other = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let result = store().load(
            1,
            &authorized,
            &ScmScopeRequest {
                workspace_path: other,
                branch_name: None,
            },
        );
        assert!(result.is_err(), "mismatched workspace must be rejected");
    }

    #[test]
    fn history_lists_commits_newest_first() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "a\n");
        run_git(dir.path(), &["add", "a.txt"]);
        // first commit (default date 2026-01-01 from run_git)
        run_git(dir.path(), &["commit", "-q", "-m", "first"]);
        // second commit with a distinct (later) timestamp to verify newest-first ordering
        std::process::Command::new("git")
            .arg("-C")
            .arg(dir.path())
            .args(["commit", "-q", "-m", "second", "--allow-empty"])
            .env("GIT_AUTHOR_DATE", "2026-06-01T00:00:00Z")
            .env("GIT_COMMITTER_DATE", "2026-06-01T00:00:00Z")
            .env("GIT_AUTHOR_NAME", "Tester")
            .env("GIT_AUTHOR_EMAIL", "tester@example.com")
            .env("GIT_COMMITTER_NAME", "Tester")
            .env("GIT_COMMITTER_EMAIL", "tester@example.com")
            .status()?;
        let path = dir.path().canonicalize()?.to_string_lossy().into_owned();
        let snapshot = store().history(
            &path.clone(),
            &GitHistoryRequest {
                workspace_path: path,
                branch_name: "main".into(),
            },
        )?;
        assert!(
            snapshot.commits.len() >= 2,
            "expected at least 2 commits, got {}",
            snapshot.commits.len()
        );
        for window in snapshot.commits.windows(2) {
            assert!(
                window[0].authored_at >= window[1].authored_at,
                "commits must be newest first, got {} then {}",
                window[0].authored_at,
                window[1].authored_at
            );
        }
        Ok(())
    }

    #[test]
    fn history_rejects_unknown_branch() -> Result<()> {
        let dir = fresh_repo();
        let path = dir.path().canonicalize()?.to_string_lossy().into_owned();
        let result = store().history(
            &path.clone(),
            &GitHistoryRequest {
                workspace_path: path,
                branch_name: "no-such-branch".into(),
            },
        );
        assert!(result.is_err(), "unknown branch must be rejected");
        Ok(())
    }
}
