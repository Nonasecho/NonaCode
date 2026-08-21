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
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;
        let display_path = display_workspace_path(&workspace)?;

        let repo = match git_ops::open_repo(&workspace) {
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
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;
        let display_path = display_workspace_path(&workspace)?;

        let repo = git_ops::open_repo(&workspace)?.ok_or_else(|| {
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
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;
        let repo = git_ops::open_repo(&workspace)?.ok_or_else(|| {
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
        if !abs.starts_with(&workspace) {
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
                restore_worktree_entry_from_index(&workspace, path)?;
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
        run_remote_git(authorized_workspace_path, input, &["pull"])
    }

    /// `git push` the current branch to its remote. May update the remote;
    /// the command layer gates this behind confirmation.
    pub fn push_remote(
        &self,
        authorized_workspace_path: &str,
        input: &GitRemoteOpRequest,
    ) -> Result<GitRemoteOpResultDto> {
        run_remote_git(authorized_workspace_path, input, &["push"])
    }
}

/// Run a remote git operation (`pull` / `push`) against the
/// authorized workspace. The workspace path goes through
/// [`canonicalize_workspace`] + [`validate_scope`] so the command can only ever
/// touch the single workspace the command layer resolved; git runs via
/// `-C <workspace>` with a fixed argument array (never a shell), which prevents
/// path/argument injection.
fn run_remote_git(
    authorized_workspace_path: &str,
    input: &GitRemoteOpRequest,
    args: &[&str],
) -> Result<GitRemoteOpResultDto> {
    let workspace = canonicalize_workspace(authorized_workspace_path)?;
    validate_scope(&workspace, &input.workspace_path)?;

    let output = Command::new("git")
        .arg("-C")
        .arg(&workspace)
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
    use crate::services::scm::{GitChangeAreaDto, GitRepositoryStateDto, ScmStore};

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
        run_git(dir.path(), &["config", "core.autocrlf", "false"]);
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

        // The staged file (HEAD → index) is reported in the staged area, and the
        // modified committed file is unstaged — the two are distinguished.
        assert!(
            snapshot
                .changes
                .iter()
                .any(|c| c.area == GitChangeAreaDto::Staged && c.path == "staged.txt"),
            "staged.txt expected in the staged area, got {:?}",
            snapshot.changes
        );
        assert!(
            snapshot
                .changes
                .iter()
                .any(|c| c.area == GitChangeAreaDto::Unstaged && c.path == "committed.txt"),
            "committed.txt expected in the unstaged area, got {:?}",
            snapshot.changes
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

    #[test]
    fn history_with_merges_is_newest_first() -> Result<()> {
        // A merge history whose second parent is NEWER than the first parent
        // would produce a time inversion under breadth-first graph order:
        // merge(T4), B(T2), F(T3), A(T1). The committed walk must sort by
        // commit time so the frontend's newest-first invariant holds:
        // merge(T4), F(T3), B(T2), A(T1).
        let dir = fresh_repo();
        commit_at(
            dir.path(),
            "2026-01-01T00:00:00Z",
            &["commit", "-q", "-m", "A", "--allow-empty"],
        );
        run_git(dir.path(), &["checkout", "-q", "-b", "feature"]);
        commit_at(
            dir.path(),
            "2026-01-03T00:00:00Z",
            &["commit", "-q", "-m", "F", "--allow-empty"],
        );
        run_git(dir.path(), &["checkout", "-q", "main"]);
        commit_at(
            dir.path(),
            "2026-01-02T00:00:00Z",
            &["commit", "-q", "-m", "B", "--allow-empty"],
        );
        commit_at(
            dir.path(),
            "2026-01-04T00:00:00Z",
            &["merge", "--no-ff", "-q", "-m", "merge feature", "feature"],
        );

        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;
        let snapshot = store().history(
            &display,
            &GitHistoryRequest {
                workspace_path: display.clone(),
                branch_name: "main".into(),
            },
        )?;

        let subjects: Vec<&str> = snapshot
            .commits
            .iter()
            .map(|c| c.subject.as_str())
            .collect();
        assert_eq!(
            subjects,
            vec!["merge feature", "F", "B", "A"],
            "history must be newest-first across merge parents"
        );
        for window in snapshot.commits.windows(2) {
            assert!(
                window[0].authored_at >= window[1].authored_at,
                "authored times must be monotonic, got {} then {}",
                window[0].authored_at,
                window[1].authored_at,
            );
        }
        Ok(())
    }

    #[test]
    fn discard_change_restores_a_modified_file() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "one\ntwo\n");
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        std::fs::write(dir.path().join("a.txt"), "one\ntwo\nthree\n")?;

        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;
        store().discard_change(
            1,
            &display,
            &DiscardGitChangeRequest {
                workspace_path: display.clone(),
                branch_name: "main".into(),
                target_id: "1".into(),
                change_id: "unstaged:a.txt".into(),
            },
        )?;

        assert_eq!(
            std::fs::read_to_string(dir.path().join("a.txt"))?,
            "one\ntwo\n"
        );
        Ok(())
    }

    #[test]
    fn discard_change_removes_an_untracked_file() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "x\n");
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        std::fs::write(dir.path().join("new.txt"), "hello\n")?;

        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;
        store().discard_change(
            1,
            &display,
            &DiscardGitChangeRequest {
                workspace_path: display.clone(),
                branch_name: "main".into(),
                target_id: "1".into(),
                change_id: "untracked:new.txt".into(),
            },
        )?;

        assert!(
            !dir.path().join("new.txt").exists(),
            "untracked file must be removed"
        );
        Ok(())
    }

    #[test]
    fn discard_change_removes_a_deleted_file() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "x\ny\n");
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        std::fs::remove_file(dir.path().join("a.txt"))?;

        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;
        store().discard_change(
            1,
            &display,
            &DiscardGitChangeRequest {
                workspace_path: display.clone(),
                branch_name: "main".into(),
                target_id: "1".into(),
                change_id: "unstaged:a.txt".into(),
            },
        )?;

        assert_eq!(std::fs::read_to_string(dir.path().join("a.txt"))?, "x\ny\n");
        Ok(())
    }

    #[test]
    fn discard_change_rejects_forged_ids_without_touching_clean_files() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "clean.txt", "clean\n");
        run_git(dir.path(), &["add", "clean.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;

        for change_id in ["untracked:clean.txt", "unstaged:clean.txt"] {
            let error = store()
                .discard_change(
                    1,
                    &display,
                    &DiscardGitChangeRequest {
                        workspace_path: display.clone(),
                        branch_name: "main".into(),
                        target_id: "1".into(),
                        change_id: change_id.into(),
                    },
                )
                .expect_err("forged change id must be rejected");
            assert!(matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::NotFound { resource, .. }) if *resource == "change"
            ));
            assert_eq!(
                std::fs::read_to_string(dir.path().join("clean.txt"))?,
                "clean\n"
            );
        }
        Ok(())
    }

    #[test]
    fn discard_change_restores_unstaged_content_from_index_not_head() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "head\n");
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        write_file(dir.path(), "a.txt", "staged\n");
        run_git(dir.path(), &["add", "a.txt"]);
        write_file(dir.path(), "a.txt", "unstaged\n");
        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;

        store().discard_change(
            1,
            &display,
            &DiscardGitChangeRequest {
                workspace_path: display.clone(),
                branch_name: "main".into(),
                target_id: "1".into(),
                change_id: "unstaged:a.txt".into(),
            },
        )?;

        assert_eq!(
            std::fs::read_to_string(dir.path().join("a.txt"))?,
            "staged\n"
        );
        let cached = run_git(dir.path(), &["show", ":a.txt"]);
        assert_eq!(String::from_utf8(cached.stdout)?, "staged\n");
        assert!(run_git(dir.path(), &["diff", "--", "a.txt"])
            .stdout
            .is_empty());
        assert!(!run_git(dir.path(), &["diff", "--cached", "--", "a.txt"])
            .stdout
            .is_empty());
        Ok(())
    }

    #[test]
    fn discard_change_rejects_stale_generation_and_non_current_branch() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "head\n");
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        write_file(dir.path(), "a.txt", "changed\n");
        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;

        let stale = store()
            .discard_change(
                2,
                &display,
                &DiscardGitChangeRequest {
                    workspace_path: display.clone(),
                    branch_name: "main".into(),
                    target_id: "1".into(),
                    change_id: "unstaged:a.txt".into(),
                },
            )
            .expect_err("stale generation must be rejected");
        assert!(matches!(
            stale.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "targetId"
        ));

        let branch = store()
            .discard_change(
                1,
                &display,
                &DiscardGitChangeRequest {
                    workspace_path: display.clone(),
                    branch_name: "other".into(),
                    target_id: "1".into(),
                    change_id: "unstaged:a.txt".into(),
                },
            )
            .expect_err("non-current branch must be rejected");
        assert!(matches!(
            branch.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "branchName"
        ));
        assert_eq!(
            std::fs::read_to_string(dir.path().join("a.txt"))?,
            "changed\n"
        );
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn discard_untracked_symlink_removes_only_the_link() -> Result<()> {
        use std::os::unix::fs::symlink;

        let dir = fresh_repo();
        write_file(dir.path(), "clean.txt", "clean\n");
        run_git(dir.path(), &["add", "clean.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        symlink("clean.txt", dir.path().join("link.txt"))?;
        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;

        store().discard_change(
            1,
            &display,
            &DiscardGitChangeRequest {
                workspace_path: display.clone(),
                branch_name: "main".into(),
                target_id: "1".into(),
                change_id: "untracked:link.txt".into(),
            },
        )?;

        assert!(!dir.path().join("link.txt").exists());
        assert_eq!(
            std::fs::read_to_string(dir.path().join("clean.txt"))?,
            "clean\n"
        );
        Ok(())
    }

    #[test]
    fn remote_pull_push_run_git_against_a_remote() -> Result<()> {
        // A bare "origin" repo.
        let origin = tempfile::tempdir().expect("origin tempdir");
        run_git(origin.path(), &["init", "-q", "--bare", "."]);
        // A working repo with one commit, pushed to origin.
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "x\ny\n");
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        // Windows canonicalize() yields a `\\?\` verbatim prefix git chokes on;
        // strip it and reference the origin by a file:// URL.
        let origin_path = origin.path().canonicalize()?.to_string_lossy().into_owned();
        let origin_path = origin_path.trim_start_matches(r"\\?\");
        let origin_url = format!("file://{origin_path}");
        run_git(dir.path(), &["remote", "add", "origin", &origin_url]);
        run_git(dir.path(), &["push", "-q", "-u", "origin", "main"]);

        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;
        let request = GitRemoteOpRequest {
            workspace_path: display.clone(),
            branch_name: Some("main".into()),
        };

        // pull on an up-to-date branch reports no-merge.
        let pull = store().pull_remote(&display, &request)?;
        assert!(pull.success, "pull should succeed: {}", pull.message);
        // push reports up-to-date / rejected-free success.
        let push = store().push_remote(&display, &request)?;
        assert!(push.success, "push should succeed: {}", push.message);
        assert!(
            !push.message.contains("rejected"),
            "unexpected push issue: {}",
            push.message
        );
        Ok(())
    }

    #[test]
    fn remote_push_without_remote_reports_failure_with_git_output() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "x\n");
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);

        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;
        let result = store().push_remote(
            &display,
            &GitRemoteOpRequest {
                workspace_path: display.clone(),
                branch_name: Some("main".into()),
            },
        )?;
        assert!(!result.success, "push without a remote must fail");
        assert!(
            !result.message.is_empty(),
            "the failure must carry git's own output"
        );
        Ok(())
    }

    #[test]
    fn remote_op_rejects_a_workspace_that_differs_from_authorized() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "x\n");
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);

        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;
        let result = store().pull_remote(
            &display,
            &GitRemoteOpRequest {
                workspace_path: "C:/some/other/workspace".into(),
                branch_name: None,
            },
        );
        assert!(result.is_err(), "pull must reject a mismatched workspace");
        Ok(())
    }

    #[test]
    fn load_lists_local_and_remote_branches_with_kind() -> Result<()> {
        let origin = tempfile::tempdir().expect("origin tempdir");
        run_git(origin.path(), &["init", "-q", "--bare", "."]);
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "x\n");
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        let origin_url = format!(
            "file://{}",
            origin
                .path()
                .canonicalize()?
                .to_string_lossy()
                .trim_start_matches(r"\\?\")
        );
        run_git(dir.path(), &["remote", "add", "origin", &origin_url]);
        run_git(dir.path(), &["push", "-q", "-u", "origin", "main"]);
        run_git(dir.path(), &["fetch", "-q", "origin"]);

        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;
        let snapshot = store().load(
            1,
            &display,
            &ScmScopeRequest {
                workspace_path: display.clone(),
                branch_name: None,
            },
        )?;
        assert!(
            snapshot
                .branches
                .iter()
                .any(|b| b.name == "main" && b.kind == "local"),
            "local branch 'main' expected, got {:?}",
            snapshot.branches
        );
        assert!(
            snapshot
                .branches
                .iter()
                .any(|b| b.name == "origin/main" && b.kind == "remote"),
            "remote branch 'origin/main' expected, got {:?}",
            snapshot.branches
        );
        Ok(())
    }

    #[test]
    fn load_skips_symbolic_remote_head() -> Result<()> {
        let origin = tempfile::tempdir().expect("origin tempdir");
        run_git(origin.path(), &["init", "-q", "--bare", "."]);
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "x\n");
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        let origin_url = format!(
            "file://{}",
            origin
                .path()
                .canonicalize()?
                .to_string_lossy()
                .trim_start_matches(r"\\?\")
        );
        run_git(dir.path(), &["remote", "add", "origin", &origin_url]);
        run_git(dir.path(), &["push", "-q", "-u", "origin", "main"]);
        run_git(dir.path(), &["fetch", "-q", "origin"]);
        // Simulate the symbolic `refs/remotes/origin/HEAD` that `git clone`
        // leaves behind; it is not a real branch and must be skipped.
        run_git(
            dir.path(),
            &[
                "symbolic-ref",
                "refs/remotes/origin/HEAD",
                "refs/remotes/origin/main",
            ],
        );

        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;
        let snapshot = store().load(
            1,
            &display,
            &ScmScopeRequest {
                workspace_path: display.clone(),
                branch_name: None,
            },
        )?;
        assert!(
            !snapshot.branches.iter().any(|b| b.name == "origin/HEAD"),
            "symbolic origin/HEAD must be skipped, got {:?}",
            snapshot.branches
        );
        assert!(
            snapshot
                .branches
                .iter()
                .any(|b| b.name == "origin/main" && b.kind == "remote"),
            "origin/main remote branch expected, got {:?}",
            snapshot.branches
        );
        Ok(())
    }

    fn commit_at(dir: &std::path::Path, date: &str, args: &[&str]) {
        let output = std::process::Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .env("GIT_AUTHOR_NAME", "Tester")
            .env("GIT_AUTHOR_EMAIL", "tester@example.com")
            .env("GIT_COMMITTER_NAME", "Tester")
            .env("GIT_COMMITTER_EMAIL", "tester@example.com")
            .env("GIT_AUTHOR_DATE", date)
            .env("GIT_COMMITTER_DATE", date)
            .output()
            .expect("git command should run");
        if !output.status.success() {
            panic!(
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        }
    }

    #[test]
    fn load_returns_the_display_workspace_path() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "README.md", "hello\n");
        run_git(dir.path(), &["add", "README.md"]);
        run_git(dir.path(), &["commit", "-q", "-m", "initial"]);

        // The authorized/requested path is the stored display form (what the
        // frontend sends); the DTO must echo that same form, never the
        // canonicalized verbatim form (Windows `canonicalize` adds a `\\?\`
        // prefix, which the frontend compares against the stored path).
        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;

        let snapshot = store().load(
            1,
            &display,
            &ScmScopeRequest {
                workspace_path: display.clone(),
                branch_name: None,
            },
        )?;

        assert_eq!(snapshot.workspace_path, display);
        Ok(())
    }

    #[test]
    fn history_returns_the_display_workspace_path() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "a.txt", "a\n");
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "initial"]);

        let display = normalize_observed_path(&dir.path().to_string_lossy())?.path;

        let snapshot = store().history(
            &display,
            &GitHistoryRequest {
                workspace_path: display.clone(),
                branch_name: "main".into(),
            },
        )?;

        assert_eq!(snapshot.workspace_path, display);
        Ok(())
    }
}
