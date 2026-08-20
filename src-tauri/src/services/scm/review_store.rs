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
    GitChangeDto, GitDiffRequest, GitFileDiffDto, GitReviewScopeRequest, GitReviewStateDto,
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

        git_ops::read_file_diff(&repo, workspace_generation, input)
    }

    /// Project the review state (changes + viewed/total/revision) for a target.
    pub fn review(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        input: &GitReviewScopeRequest,
    ) -> Result<GitReviewStateDto> {
        let changes =
            self.resolve_target_changes(workspace_generation, authorized_workspace_path, input)?;
        let change_ids: Vec<String> = changes.iter().map(|c| c.id.clone()).collect();
        let key = review_target_key(input);
        let viewed = self.viewed_snapshot(&key, &change_ids);
        let revision = self.revision_snapshot(&key);

        Ok(GitReviewStateDto {
            workspace_path: input.workspace_path.clone(),
            branch_name: input.branch_name.clone(),
            target_kind: input.target_kind,
            target_id: input.target_id.clone(),
            changes,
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
        let changes =
            self.resolve_target_changes(workspace_generation, authorized_workspace_path, &scope)?;
        let change_ids: Vec<String> = changes.iter().map(|c| c.id.clone()).collect();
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
            changes,
            viewed_change_ids: viewed,
            viewed_changes,
            total_changes: change_ids.len() as i64,
            revision,
        })
    }

    /// Resolve the change list for a review target (working-tree or commit).
    /// For working-tree, validates staleness via `workspace_generation`.
    fn resolve_target_changes(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        input: &GitReviewScopeRequest,
    ) -> Result<Vec<GitChangeDto>> {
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
                let projection = git_ops::project_working_tree(&repo)?;
                Ok(projection.changes)
            }
            GitReviewTargetKindDto::Commit => git_ops::read_commit_changes(&repo, &input.target_id),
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

    #[test]
    fn diff_normalizes_crlf_line_endings() -> Result<()> {
        let dir = fresh_repo();
        // Baseline committed with LF line endings.
        std::fs::write(dir.path().join("notes.txt"), "one\ntwo\nthree\n")?;
        run_git(dir.path(), &["add", "notes.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        // Worktree rewritten with CRLF (autocrlf checkout) and one changed line.
        std::fs::write(dir.path().join("notes.txt"), "one\r\ntwo\r\nTHREE\r\n")?;

        let workspace = workspace_path(&dir);
        let store = GitReviewStore::new();
        let diff = store.diff(
            1,
            &workspace,
            &GitDiffRequest {
                workspace_path: workspace.clone(),
                branch_name: "main".into(),
                target_kind: GitReviewTargetKindDto::WorkingTree,
                target_id: "1".into(),
                change_id: "unstaged:notes.txt".into(),
            },
        )?;

        assert_eq!(
            diff.additions, 1,
            "only the changed line is an addition, not the whole CRLF file"
        );
        assert_eq!(
            diff.deletions, 1,
            "only the changed line is a deletion, not the whole LF file"
        );
        Ok(())
    }

    #[test]
    fn working_tree_changes_report_line_counts() -> Result<()> {
        let dir = fresh_repo();
        std::fs::write(dir.path().join("committed.txt"), "one\ntwo\n")?;
        run_git(dir.path(), &["add", "committed.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        // Unstaged modification (+1 line) and an untracked new file.
        std::fs::write(dir.path().join("committed.txt"), "one\ntwo\nthree\n")?;
        std::fs::write(dir.path().join("new.txt"), "hello\n")?;

        let workspace = workspace_path(&dir);
        let repo = super::git_ops::open_repo(std::path::Path::new(&workspace))?
            .expect("workspace must be a git repository");
        let projection = super::git_ops::project_working_tree(&repo)?;

        let committed = projection
            .changes
            .iter()
            .find(|change| change.path == "committed.txt")
            .expect("committed.txt change present");
        assert_eq!((committed.additions, committed.deletions), (1, 0));

        let untracked = projection
            .changes
            .iter()
            .find(|change| change.path == "new.txt")
            .expect("untracked change present");
        // "hello\n" splits into two lines (the trailing newline yields a
        // trailing empty line), matching the TS splitGitLines semantics.
        assert_eq!((untracked.additions, untracked.deletions), (2, 0));
        Ok(())
    }

    #[test]
    fn commit_review_carries_the_commit_file_list_with_counts() -> Result<()> {
        let dir = fresh_repo();
        std::fs::write(dir.path().join("a.txt"), "x\ny\n")?;
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "first"]);
        std::fs::write(dir.path().join("a.txt"), "x\ny\nz\n")?;
        run_git(dir.path(), &["add", "a.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "second"]);

        let workspace = workspace_path(&dir);
        let repo = super::git_ops::open_repo(std::path::Path::new(&workspace))?.expect("repo");
        let head_hash = repo.head_commit()?.id.to_hex().to_string();
        let store = GitReviewStore::new();
        let state = store.review(
            1,
            &workspace,
            &GitReviewScopeRequest {
                workspace_path: workspace.clone(),
                branch_name: "main".into(),
                target_kind: GitReviewTargetKindDto::Commit,
                target_id: head_hash,
            },
        )?;

        assert_eq!(state.total_changes, 1);
        assert_eq!(state.changes.len(), state.total_changes as usize);
        let change = state
            .changes
            .iter()
            .find(|c| c.path == "a.txt")
            .expect("a.txt listed");
        assert_eq!((change.additions, change.deletions), (1, 0));
        Ok(())
    }

    #[test]
    fn commit_review_lists_files_but_never_directory_entries() -> Result<()> {
        let dir = fresh_repo();
        // A commit that adds a whole subtree must list its blobs, not the
        // directory itself (Git does not track directories as changes).
        write_file(dir.path(), "src/app/main.rs", "fn main() {}\n");
        write_file(dir.path(), "src/app/lib.rs", "pub fn lib() {}\n");
        run_git(dir.path(), &["add", "."]);
        run_git(dir.path(), &["commit", "-q", "-m", "add subtree"]);

        let workspace = workspace_path(&dir);
        let repo = super::git_ops::open_repo(std::path::Path::new(&workspace))?.expect("repo");
        let head_hash = repo.head_commit()?.id.to_hex().to_string();
        let store = GitReviewStore::new();
        let state = store.review(
            1,
            &workspace,
            &GitReviewScopeRequest {
                workspace_path: workspace.clone(),
                branch_name: "main".into(),
                target_kind: GitReviewTargetKindDto::Commit,
                target_id: head_hash,
            },
        )?;

        let paths: Vec<&str> = state.changes.iter().map(|c| c.path.as_str()).collect();
        assert!(
            paths.contains(&"src/app/main.rs"),
            "main.rs listed: {paths:?}"
        );
        assert!(
            paths.contains(&"src/app/lib.rs"),
            "lib.rs listed: {paths:?}"
        );
        assert!(
            !paths
                .iter()
                .any(|p| p.ends_with('/') || *p == "src" || *p == "src/app"),
            "no directory entries: {paths:?}"
        );
        Ok(())
    }

    #[test]
    fn diff_splits_separated_edits_into_multiple_hunks() -> Result<()> {
        let dir = fresh_repo();
        // 20 lines; edit line 2 and line 13 so the unchanged run between them
        // exceeds 2 * context (6) and splits into two hunks.
        let baseline: Vec<String> = (1..=20).map(|n| format!("line {n}")).collect();
        std::fs::write(dir.path().join("f.txt"), baseline.join("\n") + "\n")?;
        run_git(dir.path(), &["add", "f.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);

        let mut edited = baseline.clone();
        edited[1] = "L2 changed".to_string();
        edited[12] = "L13 changed".to_string();
        std::fs::write(dir.path().join("f.txt"), edited.join("\n") + "\n")?;

        let workspace = workspace_path(&dir);
        let store = GitReviewStore::new();
        let diff = store.diff(
            1,
            &workspace,
            &GitDiffRequest {
                workspace_path: workspace.clone(),
                branch_name: "main".into(),
                target_kind: GitReviewTargetKindDto::WorkingTree,
                target_id: "1".into(),
                change_id: "unstaged:f.txt".into(),
            },
        )?;

        assert_eq!(
            diff.hunks.len(),
            2,
            "two separated edits must produce two hunks"
        );
        assert_eq!(diff.additions, 2);
        assert_eq!(diff.deletions, 2);
        Ok(())
    }

    #[test]
    fn staged_and_unstaged_diffs_use_their_own_bases() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "f.txt", "one\n");
        run_git(dir.path(), &["add", "f.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        // Stage one edit, then edit the worktree again without staging.
        write_file(dir.path(), "f.txt", "one\ntwo\n");
        run_git(dir.path(), &["add", "f.txt"]);
        write_file(dir.path(), "f.txt", "one\ntwo\nthree\n");

        let workspace = workspace_path(&dir);
        let store = GitReviewStore::new();

        // Staged diff = HEAD → index: only the staged "two" line.
        let staged = store.diff(
            1,
            &workspace,
            &GitDiffRequest {
                workspace_path: workspace.clone(),
                branch_name: "main".into(),
                target_kind: GitReviewTargetKindDto::WorkingTree,
                target_id: "1".into(),
                change_id: "staged:f.txt".into(),
            },
        )?;
        assert_eq!(
            (staged.additions, staged.deletions),
            (1, 0),
            "staged diff must compare HEAD to the index"
        );

        // Unstaged diff = index → worktree: only the unstaged "three" line.
        let unstaged = store.diff(
            1,
            &workspace,
            &GitDiffRequest {
                workspace_path: workspace.clone(),
                branch_name: "main".into(),
                target_kind: GitReviewTargetKindDto::WorkingTree,
                target_id: "1".into(),
                change_id: "unstaged:f.txt".into(),
            },
        )?;
        assert_eq!(
            (unstaged.additions, unstaged.deletions),
            (1, 0),
            "unstaged diff must compare the index to the worktree"
        );

        // The change-list line counts follow the same bases.
        let repo = super::git_ops::open_repo(std::path::Path::new(&workspace))?.expect("repo");
        let projection = super::git_ops::project_working_tree(&repo)?;
        let staged_change = projection
            .changes
            .iter()
            .find(|change| change.id == "staged:f.txt")
            .expect("staged change listed");
        assert_eq!((staged_change.additions, staged_change.deletions), (1, 0));
        let unstaged_change = projection
            .changes
            .iter()
            .find(|change| change.id == "unstaged:f.txt")
            .expect("unstaged change listed");
        assert_eq!(
            (unstaged_change.additions, unstaged_change.deletions),
            (1, 0)
        );
        Ok(())
    }

    #[test]
    fn unstaged_deleted_file_reports_deleted_status() -> Result<()> {
        let dir = fresh_repo();
        write_file(dir.path(), "gone.txt", "a\nb\n");
        run_git(dir.path(), &["add", "gone.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        std::fs::remove_file(dir.path().join("gone.txt"))?;

        let workspace = workspace_path(&dir);
        let store = GitReviewStore::new();
        let diff = store.diff(
            1,
            &workspace,
            &GitDiffRequest {
                workspace_path: workspace.clone(),
                branch_name: "main".into(),
                target_kind: GitReviewTargetKindDto::WorkingTree,
                target_id: "1".into(),
                change_id: "unstaged:gone.txt".into(),
            },
        )?;
        assert_eq!(
            diff.status,
            crate::services::scm::GitChangeStatusDto::Deleted,
            "a missing worktree file is a deletion, not a modification"
        );
        assert!(diff.deletions > 0);
        Ok(())
    }

    #[test]
    fn untracked_directory_diff_is_empty_not_an_error() -> Result<()> {
        let dir = fresh_repo();
        std::fs::write(dir.path().join("keep.txt"), "keep\n")?;
        run_git(dir.path(), &["add", "keep.txt"]);
        run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
        // An untracked directory (reported as a single entry when it is a link
        // or the dirwalk collapses it) has no text content.
        std::fs::create_dir(dir.path().join("subdir"))?;
        std::fs::write(dir.path().join("subdir/inner.txt"), "inner\n")?;

        let workspace = workspace_path(&dir);
        let store = GitReviewStore::new();
        let diff = store.diff(
            1,
            &workspace,
            &GitDiffRequest {
                workspace_path: workspace.clone(),
                branch_name: "main".into(),
                target_kind: GitReviewTargetKindDto::WorkingTree,
                target_id: "1".into(),
                change_id: "untracked:subdir".into(),
            },
        )?;

        assert!(!diff.binary && !diff.truncated);
        assert!(diff.message.is_none(), "empty dir diff carries no message");
        assert_eq!(diff.additions, 0);
        assert_eq!(diff.deletions, 0);
        assert!(diff.hunks.is_empty());
        Ok(())
    }
}
