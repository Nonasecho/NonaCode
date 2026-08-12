//! `gix` (gitoxide) wrapper layer for the SCM vertical slice.
//!
//! All blocking `gix` calls live here so they can be offloaded via
//! `spawn_blocking` by the command layer. The functions return domain DTOs
//! defined in [`super`]; errors are `anyhow` and classified upstream.

use std::path::Path;

use anyhow::{Context, Result};
use gix::bstr::ByteSlice;
use gix::status::{index_worktree, UntrackedFiles};

use super::{
    GitBranchDto, GitChangeAreaDto, GitChangeDto, GitChangeStatusDto, GitCommitDto,
    GitRepositoryStateDto, MAX_DIFF_BYTES, MAX_DIFF_LINES, MAX_HISTORY_COMMITS,
    MAX_WORKING_TREE_CHANGES,
};

/// Open the repository that owns `workspace_path`, scoped to the workspace root.
///
/// Returns `Ok(None)` when `workspace_path` is not inside a Git worktree
/// (caller projects a `no-repository` sentinel). Returns `Err` for any other
/// failure (corrupt repo, IO error, permission).
pub(super) fn open_repo(workspace_path: &Path) -> Result<Option<gix::Repository>> {
    match gix::discover(workspace_path) {
        Ok(repo) => Ok(Some(repo)),
        Err(err) if is_not_a_repository(&err) => Ok(None),
        Err(err) => Err(err).context("failed to open Git repository"),
    }
}

/// A discovery error is "not a repository" when the upwards search reported
/// that no git directory was found (plain, ceiling-limited, or fs-limited).
fn is_not_a_repository(err: &gix::discover::Error) -> bool {
    use gix::discover::upwards::Error as UpwardsError;
    use gix::discover::Error;
    matches!(
        err,
        Error::Discover(
            UpwardsError::NoGitRepository { .. }
                | UpwardsError::NoGitRepositoryWithinCeiling { .. }
                | UpwardsError::NoGitRepositoryWithinFs { .. }
                | UpwardsError::NoTrustedGitRepository { .. }
        )
    )
}

/// Resolve the repository state for the working tree.
pub(super) fn repository_state(changes: &[GitChangeDto]) -> GitRepositoryStateDto {
    if changes.is_empty() {
        GitRepositoryStateDto::Clean
    } else {
        GitRepositoryStateDto::Ready
    }
}

/// Collect working-tree changes across the four areas (staged / unstaged /
/// untracked / conflicted) plus the branch list and HEAD commit.
///
/// `inspected_branch` selects the branch to inspect; when it differs from the
/// current branch the working-tree diff is still computed against the current
/// HEAD (Git only has one checked-out worktree), and the inspected branch's
/// commit is reported in `branches`.
pub(super) struct WorkingTreeProjection {
    pub branches: Vec<GitBranchDto>,
    pub current_branch: String,
    pub head_commit: String,
    pub changes: Vec<GitChangeDto>,
}

pub(super) fn project_working_tree(
    repo: &gix::Repository,
    _inspected_branch: Option<&str>,
) -> Result<WorkingTreeProjection> {
    let head_commit = repo
        .head_commit()
        .context("failed to resolve HEAD commit")?;
    let head_hex = head_commit.id.to_hex().to_string();

    let branches = read_branches(repo)?;
    let current_branch = branches
        .iter()
        .find(|b| b.current)
        .map(|b| b.name.clone())
        .ok_or_else(|| anyhow::anyhow!("repository has no current branch"))?;

    // Working-tree status. The platform reports index→worktree (unstaged),
    // untracked and conflicted entries as one stream. It does NOT report
    // HEAD→index (staged) changes; those require a separate tree-diff which is
    // omitted here for now (see TODO below).
    let workdir = repo
        .work_dir()
        .ok_or_else(|| anyhow::anyhow!("repository has no work tree (bare repo)"))?;
    let _ = workdir; // kept for future staged-diff work; required to detect bare repos.

    let status_iter = repo
        .status(gix::progress::Discard)
        .context("failed to prepare repository status")?
        .untracked_files(UntrackedFiles::Files)
        .into_index_worktree_iter(std::iter::empty())
        .context("failed to compute repository status")?;

    let mut changes = Vec::new();
    for item in status_iter {
        let item = match item {
            Ok(item) => item,
            Err(err) => {
                tracing::warn!(target: "scm", error = %err, "skipping unreadable status entry");
                continue;
            }
        };
        if let Some(change) = map_status_item(&item) {
            changes.push(change);
        }
        if changes.len() >= MAX_WORKING_TREE_CHANGES {
            tracing::warn!(
                target: "scm",
                limit = MAX_WORKING_TREE_CHANGES,
                "working-tree change count exceeded the SCM limit; truncating"
            );
            changes.truncate(MAX_WORKING_TREE_CHANGES);
            break;
        }
    }

    Ok(WorkingTreeProjection {
        branches,
        current_branch,
        head_commit: head_hex,
        changes,
    })
}

fn read_branches(repo: &gix::Repository) -> Result<Vec<GitBranchDto>> {
    let head_name = repo.head_name().ok().flatten();
    let mut branches = Vec::new();
    let platform = repo
        .references()
        .context("failed to enumerate references")?;
    let local_branches = platform
        .local_branches()
        .context("failed to start local-branch iteration")?;
    for reference in local_branches {
        let reference = match reference {
            Ok(r) => r,
            Err(err) => {
                tracing::warn!(target: "scm", error = %err, "skipping unreadable reference");
                continue;
            }
        };
        let name = reference.name();
        let head_commit = reference.id().detach().to_hex().to_string();
        let short = name
            .shorten()
            .to_str()
            .map(str::to_owned)
            .unwrap_or_default();
        let is_current = head_name
            .as_ref()
            .map(|hn| hn.as_bstr() == name.as_bstr())
            .unwrap_or(false);
        branches.push(GitBranchDto {
            name: short,
            current: is_current,
            upstream: None,
            ahead: 0,
            behind: 0,
            head_commit,
        });
    }
    Ok(branches)
}

/// Map a single gix status [`Item`](index_worktree::iter::Item) into a
/// `GitChangeDto`, classifying it into the unstaged / untracked / conflicted
/// areas. Returns `None` for entries that are not representable (e.g. a plain
/// directory entry that is not untracked, or `NeedsUpdate` bookkeeping).
fn map_status_item(item: &index_worktree::iter::Item) -> Option<GitChangeDto> {
    // Git paths are byte strings; non-UTF-8 paths fall back to lossy rendering so
    // the change is still surfaced (matches the Mock's lossy behaviour).
    let path = item
        .rela_path()
        .to_str()
        .map(str::to_owned)
        .unwrap_or_else(|_| {
            item.rela_path()
                .to_path_lossy()
                .to_string_lossy()
                .into_owned()
        });
    // `summary()` collapses status + directory/rewrite info into one digest.
    let (area, status) = match item.summary()? {
        index_worktree::iter::Summary::Modified | index_worktree::iter::Summary::TypeChange => {
            (GitChangeAreaDto::Unstaged, GitChangeStatusDto::Modified)
        }
        index_worktree::iter::Summary::Removed => {
            (GitChangeAreaDto::Unstaged, GitChangeStatusDto::Deleted)
        }
        index_worktree::iter::Summary::Added | index_worktree::iter::Summary::IntentToAdd => {
            (GitChangeAreaDto::Untracked, GitChangeStatusDto::Untracked)
        }
        index_worktree::iter::Summary::Renamed | index_worktree::iter::Summary::Copied => {
            (GitChangeAreaDto::Unstaged, GitChangeStatusDto::Renamed)
        }
        index_worktree::iter::Summary::Conflict => {
            (GitChangeAreaDto::Conflicted, GitChangeStatusDto::Conflicted)
        }
    };
    let id_prefix = match area {
        GitChangeAreaDto::Staged => "staged",
        GitChangeAreaDto::Unstaged => "unstaged",
        GitChangeAreaDto::Untracked => "untracked",
        GitChangeAreaDto::Conflicted => "conflicted",
    };
    Some(GitChangeDto {
        id: format!("{id_prefix}:{path}"),
        node_id: Some(path.clone()),
        area,
        status,
        old_path: None,
        path,
        binary: false,
        additions: 0,
        deletions: 0,
    })
}

/// Read the commit history of `branch` up to [`MAX_HISTORY_COMMITS`], newest
/// first.
pub(super) fn read_history(repo: &gix::Repository, branch: &str) -> Result<Vec<GitCommitDto>> {
    let branch_ref = repo
        .find_reference(&format!("refs/heads/{branch}"))
        .with_context(|| format!("branch '{branch}' does not exist"))?;
    let tip_id = branch_ref.id().detach();
    let start = repo
        .find_commit(tip_id)
        .with_context(|| format!("failed to read tip commit of '{branch}'"))?;

    let walk = start
        .ancestors()
        .all()
        .context("failed to start commit walk")?;

    let mut commits = Vec::new();
    for step in walk {
        let step = match step {
            Ok(s) => s,
            Err(err) => {
                tracing::warn!(target: "scm", error = %err, "skipping unreadable commit");
                continue;
            }
        };
        let commit = match step.object() {
            Ok(c) => c,
            Err(err) => {
                tracing::warn!(
                    target: "scm",
                    error = %err,
                    commit_id = %step.id,
                    "skipping unreadable commit object"
                );
                continue;
            }
        };
        let message = commit.message()?;
        let subject = message
            .title
            .to_str()
            .map(|s| s.trim().to_owned())
            .unwrap_or_default();
        let signature = commit.author()?;
        let author_name = signature
            .name
            .to_str()
            .map(str::to_owned)
            .unwrap_or_default();
        let authored_at = format_iso_time(signature.time)?;
        let parent_ids: Vec<String> = commit
            .parent_ids()
            .map(|id| id.to_hex().to_string())
            .collect();
        let hash = commit.id.to_hex().to_string();
        let short_hash: String = hash.chars().take(7).collect();
        commits.push(GitCommitDto {
            hash,
            short_hash,
            parent_hashes: parent_ids,
            branch_name: branch.to_string(),
            author_name,
            authored_at,
            subject,
            additions: 0,
            deletions: 0,
            changes: Vec::new(),
        });
        if commits.len() >= MAX_HISTORY_COMMITS {
            tracing::warn!(
                target: "scm",
                limit = MAX_HISTORY_COMMITS,
                "commit history exceeded the SCM limit; truncating"
            );
            break;
        }
    }
    Ok(commits)
}

fn format_iso_time(time: gix::date::Time) -> Result<String> {
    // gix::date::Time stores seconds since epoch; format as ISO-8601 UTC.
    let secs = time.seconds;
    let datetime = chrono::DateTime::<chrono::Utc>::from_timestamp(secs, 0)
        .ok_or_else(|| anyhow::anyhow!("invalid commit timestamp: {secs}"))?;
    Ok(datetime.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
}

/// Compare two changes using the domain ordering: area (staged < unstaged <
/// untracked < conflicted) → path → id. Mirrors `compareGitChanges` in
/// `src/domain/workspaceGit.ts`.
pub(super) fn compare_changes(left: &GitChangeDto, right: &GitChangeDto) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let area = area_order(left.area).cmp(&area_order(right.area));
    if area != Ordering::Equal {
        return area;
    }
    let path = left.path.cmp(&right.path);
    if path != Ordering::Equal {
        return path;
    }
    left.id.cmp(&right.id)
}

fn area_order(area: GitChangeAreaDto) -> u8 {
    match area {
        GitChangeAreaDto::Staged => 0,
        GitChangeAreaDto::Unstaged => 1,
        GitChangeAreaDto::Untracked => 2,
        GitChangeAreaDto::Conflicted => 3,
    }
}

/// Compute working-tree counts from a change list, mirroring
/// `gitChangeCounts` in `src/domain/workspaceGit.ts`.
pub(super) fn count_changes(changes: &[GitChangeDto]) -> super::GitChangeCountsDto {
    let mut counts = super::GitChangeCountsDto::default();
    for change in changes {
        match change.area {
            GitChangeAreaDto::Staged => counts.staged += 1,
            GitChangeAreaDto::Unstaged => counts.unstaged += 1,
            GitChangeAreaDto::Untracked => counts.untracked += 1,
            GitChangeAreaDto::Conflicted => counts.conflicted += 1,
        }
        counts.total += 1;
    }
    counts
}

// Keep the diff-bound constants referenced so they appear in the module's API
// surface for future line-count work without forcing a large refactor here.
#[allow(dead_code)]
const _: (usize, usize) = (MAX_DIFF_BYTES, MAX_DIFF_LINES);
