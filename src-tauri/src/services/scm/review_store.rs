//! GitReview store — `diff`, `review`, `set_viewed` public API.
//!
//! See [`crate::services::scm`] for the module overview. Viewed state is
//! in-memory (`GitReviewStore`); staleness for working-tree targets uses the
//! `workspace_file_state.revision` generation surfaced via `ScmStore::load`.

use std::collections::HashSet;

use anyhow::Result;

use crate::services::error::ServiceError;

use super::git_ops;
use super::store::{canonicalize_workspace, validate_scope};
use super::{
    GitDiffRequest, GitFileDiffDto, GitReviewScopeRequest, GitReviewStateDto,
    GitReviewTargetKindDto, SetGitChangeViewedRequest,
};

impl super::GitReviewStore {
    /// Project the per-file diff for a single change in a review target.
    pub fn diff(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        input: &GitDiffRequest,
    ) -> Result<GitFileDiffDto> {
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;

        let repo = git_ops::open_repo(&workspace)?.ok_or_else(|| {
            ServiceError::not_found("repository", "workspace is not a git repository")
        })?;

        git_ops::read_file_diff(&repo, &workspace, workspace_generation, input)
    }

    /// Project the review state (viewed/total/revision) for a target.
    pub fn review(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        input: &GitReviewScopeRequest,
    ) -> Result<GitReviewStateDto> {
        let change_ids =
            self.resolve_target_changes(workspace_generation, authorized_workspace_path, input)?;
        let key = review_target_key(input);
        let viewed = self.viewed_snapshot(&key, &change_ids);
        let revision = self.revision_snapshot(&key);

        Ok(GitReviewStateDto {
            workspace_path: input.workspace_path.clone(),
            branch_name: input.branch_name.clone(),
            target_kind: input.target_kind,
            target_id: input.target_id.clone(),
            viewed_change_ids: viewed.clone(),
            viewed_changes: viewed.len() as i64,
            total_changes: change_ids.len() as i64,
            revision,
        })
    }

    /// Mark a change as viewed (or unviewed) and return the new review state.
    pub fn set_viewed(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        input: &SetGitChangeViewedRequest,
    ) -> Result<GitReviewStateDto> {
        let scope = GitReviewScopeRequest {
            workspace_path: input.workspace_path.clone(),
            branch_name: input.branch_name.clone(),
            target_kind: input.target_kind,
            target_id: input.target_id.clone(),
        };
        let change_ids =
            self.resolve_target_changes(workspace_generation, authorized_workspace_path, &scope)?;
        let allowed: HashSet<&str> = change_ids.iter().map(|s| s.as_str()).collect();
        if !allowed.contains(input.change_id.as_str()) {
            return Err(ServiceError::not_found("change", "git change not found in target").into());
        }

        let key = review_target_key(&scope);
        // Update viewed set.
        {
            let mut viewed = self.viewed.lock().expect("viewed state lock poisoned");
            let entry = viewed.entry(key.clone()).or_default();
            if input.viewed {
                entry.insert(input.change_id.clone());
            } else {
                entry.remove(&input.change_id);
            }
        }
        // Bump revision.
        let revision = {
            let mut revisions = self.revision.lock().expect("revision lock poisoned");
            let entry = revisions.entry(key.clone()).or_insert(1);
            *entry += 1;
            *entry
        };

        let viewed = self.viewed_snapshot(&key, &change_ids);
        let viewed_changes = viewed.len() as i64;
        Ok(GitReviewStateDto {
            workspace_path: input.workspace_path.clone(),
            branch_name: input.branch_name.clone(),
            target_kind: input.target_kind,
            target_id: input.target_id.clone(),
            viewed_change_ids: viewed,
            viewed_changes,
            total_changes: change_ids.len() as i64,
            revision,
        })
    }

    /// Resolve the change-id list for a review target (working-tree or commit).
    /// For working-tree, validates staleness via `workspace_generation`.
    fn resolve_target_changes(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        input: &GitReviewScopeRequest,
    ) -> Result<Vec<String>> {
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;

        let repo = git_ops::open_repo(&workspace)?.ok_or_else(|| {
            ServiceError::not_found("repository", "workspace is not a git repository")
        })?;

        match input.target_kind {
            GitReviewTargetKindDto::WorkingTree => {
                // Staleness check: targetId must equal the current workspace
                // generation (mirrors MockGitRepositoryStore).
                let expected = input.target_id.parse::<i64>().unwrap_or(-1);
                if expected != workspace_generation {
                    return Err(ServiceError::validation(
                        "targetId",
                        "Git working tree generation is stale",
                    )
                    .into());
                }
                let projection = git_ops::project_working_tree(&repo, Some(&input.branch_name))?;
                Ok(projection.changes.into_iter().map(|c| c.id).collect())
            }
            GitReviewTargetKindDto::Commit => {
                let changes = git_ops::read_commit_changes(&repo, &input.target_id)?;
                Ok(changes.into_iter().map(|c| c.id).collect())
            }
        }
    }

    fn viewed_snapshot(&self, key: &str, allowed: &[String]) -> Vec<String> {
        let allowed_set: HashSet<&str> = allowed.iter().map(|s| s.as_str()).collect();
        let viewed = self.viewed.lock().expect("viewed state lock poisoned");
        let mut ids: Vec<String> = viewed
            .get(key)
            .into_iter()
            .flatten()
            .filter(|id| allowed_set.contains(id.as_str()))
            .cloned()
            .collect();
        ids.sort();
        ids
    }

    fn revision_snapshot(&self, key: &str) -> i64 {
        *self
            .revision
            .lock()
            .expect("revision lock poisoned")
            .get(key)
            .unwrap_or(&1)
    }
}

/// Stable key for per-target viewed/revision state. Mirrors the Mock's
/// `reviewTargetKey` join with `\u0000`.
fn review_target_key(input: &GitReviewScopeRequest) -> String {
    format!(
        "{}\u{0}{}\u{0}{}\u{0}{}",
        input.workspace_path,
        input.branch_name,
        target_kind_str(input.target_kind),
        input.target_id
    )
}

fn target_kind_str(kind: GitReviewTargetKindDto) -> &'static str {
    match kind {
        GitReviewTargetKindDto::WorkingTree => "working-tree",
        GitReviewTargetKindDto::Commit => "commit",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::scm::{GitDiffLineKindDto, GitReviewStore, GitReviewTargetKindDto};

    /// Run a `git` command inside `dir` with a fixed identity/timestamp and
    /// panic on failure. Mirrors the helper in `store::tests` (Rust test mods
    /// do not share items).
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

    /// Create a fresh git repo on branch `main` in a temp dir.
    fn fresh_repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("tempdir");
        run_git(dir.path(), &["init", "-q", "-b", "main"]);
        run_git(dir.path(), &["config", "user.name", "Tester"]);
        run_git(dir.path(), &["config", "user.email", "tester@example.com"]);
        dir
    }

    /// Write `content` to `dir/name`, creating parent dirs as needed.
    fn write_file(dir: &std::path::Path, name: &str, content: &str) {
        let path = dir.join(name);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(path, content).unwrap();
    }

    /// Canonicalized workspace path string for a temp dir.
    fn workspace_path(dir: &tempfile::TempDir) -> String {
        dir.path()
            .canonicalize()
            .expect("canonicalize workspace")
            .to_string_lossy()
            .into_owned()
    }

    /// Build a working-tree review scope request for `branch`/`target_id`.
    fn working_tree_scope(workspace_path: &str, target_id: &str) -> GitReviewScopeRequest {
        GitReviewScopeRequest {
            workspace_path: workspace_path.to_string(),
            branch_name: "main".to_string(),
            target_kind: GitReviewTargetKindDto::WorkingTree,
            target_id: target_id.to_string(),
        }
    }

    #[test]
    fn review_returns_empty_state_for_fresh_working_tree() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "README.md", "hello\n");
        run_git(dir.path(), &["add", "README.md"]);
        run_git(dir.path(), &["commit", "-q", "-m", "initial"]);

        let workspace = workspace_path(&dir);
        let store = GitReviewStore::new();
        let state = store.review(1, &workspace, &working_tree_scope(&workspace, "1"))?;

        assert_eq!(state.viewed_changes, 0, "no changes viewed yet");
        assert_eq!(state.total_changes, 0, "clean working tree has no changes");
        assert_eq!(state.revision, 1, "fresh target starts at revision 1");
        assert_eq!(state.target_kind, GitReviewTargetKindDto::WorkingTree);
        Ok(())
    }

    #[test]
    fn review_reports_changes_when_working_tree_is_dirty() -> Result<()> {
        let dir = fresh_repo();
        // baseline
        write_file(dir.path(), "committed.txt", "1\n");
        run_git(dir.path(), &["add", "committed.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        // unstaged modification of a tracked file
        write_file(dir.path(), "committed.txt", "1\n2\n");
        // untracked file
        write_file(dir.path(), "untracked.txt", "u\n");

        let workspace = workspace_path(&dir);
        let store = GitReviewStore::new();
        let state = store.review(1, &workspace, &working_tree_scope(&workspace, "1"))?;

        assert!(
            state.total_changes >= 1,
            "dirty working tree should report changes, got {}",
            state.total_changes
        );
        assert_eq!(state.viewed_changes, 0);
        assert_eq!(state.revision, 1);
        Ok(())
    }

    #[test]
    fn set_viewed_marks_and_reflects_in_review() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "committed.txt", "1\n");
        run_git(dir.path(), &["add", "committed.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        // unstaged modification + untracked file → at least 2 changes
        write_file(dir.path(), "committed.txt", "1\n2\n");
        write_file(dir.path(), "untracked.txt", "u\n");

        let workspace = workspace_path(&dir);
        let store = GitReviewStore::new();
        let scope = working_tree_scope(&workspace, "1");

        let before = store.review(1, &workspace, &scope)?;
        assert!(before.total_changes >= 1, "expected changes to mark");
        // The change_id format is `<area>:<path>`; for the unstaged modify of
        // `committed.txt` the id is `unstaged:committed.txt`.
        let change_id = "unstaged:committed.txt".to_string();

        let set_input = SetGitChangeViewedRequest {
            workspace_path: workspace.clone(),
            branch_name: "main".to_string(),
            target_kind: GitReviewTargetKindDto::WorkingTree,
            target_id: "1".to_string(),
            change_id: change_id.to_string(),
            viewed: true,
        };
        let after_set = store.set_viewed(1, &workspace, &set_input)?;
        assert_eq!(after_set.viewed_changes, 1, "one change should be viewed");
        assert_eq!(after_set.revision, 2, "set_viewed must bump the revision");
        assert!(
            after_set
                .viewed_change_ids
                .iter()
                .any(|id| id == &change_id),
            "viewed list should contain the marked change"
        );

        // A subsequent plain review reflects the same viewed state + revision.
        let re_review = store.review(1, &workspace, &scope)?;
        assert_eq!(re_review.viewed_changes, 1);
        assert_eq!(re_review.revision, 2);
        Ok(())
    }

    #[test]
    fn review_rejects_stale_working_tree_generation() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "README.md", "hello\n");
        run_git(dir.path(), &["add", "README.md"]);
        run_git(dir.path(), &["commit", "-q", "-m", "initial"]);

        let workspace = workspace_path(&dir);
        let store = GitReviewStore::new();
        // target_id "1" but generation 999 → mismatch → staleness rejection.
        let result = store.review(999, &workspace, &working_tree_scope(&workspace, "1"));
        assert!(
            result.is_err(),
            "stale working-tree generation must be rejected"
        );
        Ok(())
    }

    #[test]
    fn diff_returns_text_hunks_for_modified_text_file() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "text.txt", "line1\n");
        run_git(dir.path(), &["add", "text.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        // unstaged modification: append a line
        write_file(dir.path(), "text.txt", "line1\nline2\n");

        let workspace = workspace_path(&dir);
        let store = GitReviewStore::new();

        // Confirm the change shows up in review and grab its change_id.
        let state = store.review(1, &workspace, &working_tree_scope(&workspace, "1"))?;
        assert!(state.total_changes >= 1, "expected the unstaged modify");

        let change_id = "unstaged:text.txt".to_string();
        let diff_input = GitDiffRequest {
            workspace_path: workspace.clone(),
            branch_name: "main".to_string(),
            target_kind: GitReviewTargetKindDto::WorkingTree,
            target_id: "1".to_string(),
            change_id: change_id.clone(),
        };
        let diff = store.diff(1, &workspace, &diff_input)?;

        assert!(!diff.binary, "text file diff must not be binary");
        assert!(
            !diff.hunks.is_empty(),
            "text modification must produce at least one hunk"
        );
        assert!(
            diff.additions + diff.deletions > 0,
            "expected some addition/deletion lines"
        );

        // Consistency: reported additions/deletions equal the hunk line counts.
        let mut add_lines = 0i64;
        let mut del_lines = 0i64;
        for hunk in &diff.hunks {
            for line in &hunk.lines {
                match line.kind {
                    GitDiffLineKindDto::Addition => add_lines += 1,
                    GitDiffLineKindDto::Deletion => del_lines += 1,
                    GitDiffLineKindDto::Context => {}
                }
            }
        }
        assert_eq!(
            diff.additions, add_lines,
            "additions must match hunk addition-line count"
        );
        assert_eq!(
            diff.deletions, del_lines,
            "deletions must match hunk deletion-line count"
        );
        Ok(())
    }

    #[test]
    fn diff_returns_binary_message_for_binary_file() -> Result<()> {
        let dir = fresh_repo();
        // baseline: a file containing a NUL byte is treated as binary by git.
        let bin_before: Vec<u8> = vec![0x00, 0x01, 0x02];
        let bin_path = dir.path().join("blob.bin");
        std::fs::write(&bin_path, &bin_before)?;
        run_git(dir.path(), &["add", "blob.bin"]);
        run_git(dir.path(), &["commit", "-q", "-m", "binary baseline"]);
        // unstaged modification: different binary content (still has NUL byte).
        let bin_after: Vec<u8> = vec![0x00, 0x03, 0x04, 0x05];
        std::fs::write(&bin_path, &bin_after)?;

        let workspace = workspace_path(&dir);
        let store = GitReviewStore::new();

        let change_id = "unstaged:blob.bin".to_string();
        let diff_input = GitDiffRequest {
            workspace_path: workspace.clone(),
            branch_name: "main".to_string(),
            target_kind: GitReviewTargetKindDto::WorkingTree,
            target_id: "1".to_string(),
            change_id: change_id.clone(),
        };
        let diff = store.diff(1, &workspace, &diff_input)?;

        assert!(diff.binary, "binary file diff must report binary=true");
        assert!(diff.hunks.is_empty(), "binary diff must not produce hunks");
        assert!(
            diff.message.is_some(),
            "binary diff must carry an explanatory message"
        );
        assert_eq!(diff.additions, 0);
        assert_eq!(diff.deletions, 0);
        Ok(())
    }
}
