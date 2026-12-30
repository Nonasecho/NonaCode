//! GitReview store — `diff`, `review`, `set_viewed` public API.
//!
//! See [`crate::services::scm`] for the module overview. Viewed state is
//! in-memory (`GitReviewStore`); staleness for working-tree targets uses the
//! `workspace_file_state.revision` generation surfaced via `ScmStore::load`.

use std::collections::HashSet;

use anyhow::Result;

use crate::services::error::ServiceError;

use super::git_ops;
use super::store::{canonicalize_workspace, resolve_inspect_dir, validate_scope};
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
        self.diff_with_inspect_root(workspace_generation, authorized_workspace_path, None, input)
    }

    pub fn diff_with_inspect_root(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &GitDiffRequest,
    ) -> Result<GitFileDiffDto> {
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;
        let repo_root = resolve_inspect_dir(&workspace, inspect_root);

        let repo = git_ops::open_repo(&repo_root)?.ok_or_else(|| {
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
        self.review_with_inspect_root(workspace_generation, authorized_workspace_path, None, input)
    }

    pub fn review_with_inspect_root(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &GitReviewScopeRequest,
    ) -> Result<GitReviewStateDto> {
        let changes = self.resolve_target_changes(
            workspace_generation,
            authorized_workspace_path,
            inspect_root,
            input,
        )?;
        let change_ids: Vec<String> = changes.iter().map(|c| c.id.clone()).collect();
        let key = review_target_key(input);
        let viewed = self.viewed_snapshot(&key, &change_ids)?;
        let revision = self.revision_snapshot(&key)?;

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
        self.set_viewed_with_inspect_root(
            workspace_generation,
            authorized_workspace_path,
            None,
            input,
        )
    }

    pub fn set_viewed_with_inspect_root(
        &self,
        workspace_generation: i64,
        authorized_workspace_path: &str,
        inspect_root: Option<&str>,
        input: &SetGitChangeViewedRequest,
    ) -> Result<GitReviewStateDto> {
        let scope = GitReviewScopeRequest {
            workspace_path: input.workspace_path.clone(),
            branch_name: input.branch_name.clone(),
            target_kind: input.target_kind,
            target_id: input.target_id.clone(),
        };
        let changes = self.resolve_target_changes(
            workspace_generation,
            authorized_workspace_path,
            inspect_root,
            &scope,
        )?;
        let change_ids: Vec<String> = changes.iter().map(|c| c.id.clone()).collect();
        let allowed: HashSet<&str> = change_ids.iter().map(|s| s.as_str()).collect();
        if !allowed.contains(input.change_id.as_str()) {
            return Err(ServiceError::not_found("change", "git change not found in target").into());
        }

        let key = review_target_key(&scope);
        // Update viewed set. Lock poisoning degrades to an `Err` (the
        // `lock_conn` convention) instead of panicking the caller thread.
        {
            let mut viewed = self.viewed.lock().map_err(|_| {
                anyhow::anyhow!("git review viewed state lock poisoned")
            })?;
            let entry = viewed.entry(key.clone()).or_default();
            if input.viewed {
                entry.insert(input.change_id.clone());
            } else {
                entry.remove(&input.change_id);
            }
        }
        // Bump revision.
        let revision = {
            let mut revisions = self.revision.lock().map_err(|_| {
                anyhow::anyhow!("git review revision lock poisoned")
            })?;
            let entry = revisions.entry(key.clone()).or_insert(1);
            *entry += 1;
            *entry
        };

        let viewed = self.viewed_snapshot(&key, &change_ids)?;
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
        inspect_root: Option<&str>,
        input: &GitReviewScopeRequest,
    ) -> Result<Vec<GitChangeDto>> {
        let workspace = canonicalize_workspace(authorized_workspace_path)?;
        validate_scope(&workspace, &input.workspace_path)?;
        let repo_root = resolve_inspect_dir(&workspace, inspect_root);

        let repo = git_ops::open_repo(&repo_root)?.ok_or_else(|| {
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

    fn viewed_snapshot(&self, key: &str, allowed: &[String]) -> Result<Vec<String>> {
        let allowed_set: HashSet<&str> = allowed.iter().map(|s| s.as_str()).collect();
        let viewed = self
            .viewed
            .lock()
            .map_err(|_| anyhow::anyhow!("git review viewed state lock poisoned"))?;
        let mut ids: Vec<String> = viewed
            .get(key)
            .into_iter()
            .flatten()
            .filter(|id| allowed_set.contains(id.as_str()))
            .cloned()
            .collect();
        ids.sort();
        Ok(ids)
    }

    fn revision_snapshot(&self, key: &str) -> Result<i64> {
        let revision = *self
            .revision
            .lock()
            .map_err(|_| anyhow::anyhow!("git review revision lock poisoned"))?
            .get(key)
            .unwrap_or(&1);
        Ok(revision)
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
#[path = "review_store_tests.rs"] mod tests; 
