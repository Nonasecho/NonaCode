//! `gix` (gitoxide) wrapper layer for the SCM vertical slice.
//!
//! All blocking `gix` calls live here so they can be offloaded via
//! `spawn_blocking` by the command layer. The functions return domain DTOs
//! defined in [`super`]; errors are `anyhow` and classified upstream.

use std::io::Read;
use std::path::Path;

use anyhow::{Context, Result};
use gix::bstr::ByteSlice;
use gix::hash::ObjectId;
use gix::status::{index_worktree, UntrackedFiles};

use super::{
    GitBranchDto, GitChangeAreaDto, GitChangeDto, GitChangeStatusDto, GitCommitDto, GitDiffHunkDto,
    GitDiffLineDto, GitDiffLineKindDto, GitFileDiffDto, GitRepositoryStateDto,
    GitReviewTargetKindDto, MAX_DIFF_BYTES, MAX_DIFF_LINES, MAX_HISTORY_COMMITS,
    MAX_WORKING_TREE_CHANGES,
};
use crate::services::error::ServiceError;

pub(crate) use super::*;

#[path = "git_ops_ops.rs"]
mod ops;
pub(crate) use self::ops::*;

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

pub(super) fn project_working_tree(repo: &gix::Repository) -> Result<WorkingTreeProjection> {
    let head_commit = repo
        .head_commit()
        .context("failed to resolve HEAD commit")?;
    let head_hex = head_commit.id.to_hex().to_string();

    let branches = read_branches(repo)?;
    let current_branch = current_branch_from(&branches)?;

    // Working-tree status. The platform reports index→worktree (unstaged),
    // untracked and conflicted entries as one stream; staged (HEAD→index)
    // entries come from the separate tree↔index diff below.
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

    // Staged changes (HEAD → index). gix's index→worktree status iterator only
    // reports unstaged/untracked/conflicted entries; the staged set needs a
    // separate tree↔index diff. Failures here are non-fatal: staged detection
    // degrades to an empty staged list rather than failing the whole snapshot.
    if let Ok(staged) = read_staged_changes(repo, &head_commit) {
        changes.extend(staged);
    }

    // Per-change line counts (bounded). A count failure never fails the
    // snapshot: oversized or unreadable entries simply report zero. The index
    // is opened once and shared across all per-change diffs.
    if let Ok(head_tree) = head_commit.tree() {
        let index = repo.index().ok();
        for change in &mut changes {
            let (additions, deletions) =
                change_line_counts(repo, &head_tree, index.as_ref(), change);
            change.additions = additions;
            change.deletions = deletions;
        }
    }

    Ok(WorkingTreeProjection {
        branches,
        current_branch,
        head_commit: head_hex,
        changes,
    })
}

pub(super) fn current_branch(repo: &gix::Repository) -> Result<String> {
    current_branch_from(&read_branches(repo)?)
}

fn current_branch_from(branches: &[GitBranchDto]) -> Result<String> {
    branches
        .iter()
        .find(|branch| branch.current)
        .map(|branch| branch.name.clone())
        .ok_or_else(|| anyhow::anyhow!("repository has no current branch"))
}

/// Line counts for one working-tree change, using the same per-area diff
/// bases as [`read_file_diff`]: staged compares HEAD→index, unstaged compares
/// index→worktree, untracked compares empty→worktree. Unreadable, oversized,
/// conflicted, or directory-like entries report zero instead of failing the
/// snapshot.
fn change_line_counts(
    repo: &gix::Repository,
    head_tree: &gix::Tree<'_>,
    index: Option<&gix::worktree::Index>,
    change: &GitChangeDto,
) -> (i64, i64) {
    let sides = match change.area {
        GitChangeAreaDto::Staged => {
            let before = blob_id_in_tree(head_tree, &change.path)
                .ok()
                .and_then(|id| bounded_blob_bytes(repo, id).ok())
                .flatten();
            let after = index.and_then(|index| index_blob_bytes(repo, index, &change.path).1);
            before.zip(after)
        }
        GitChangeAreaDto::Unstaged | GitChangeAreaDto::Untracked => {
            let workdir = match repo.workdir() {
                Some(dir) => dir,
                None => return (0, 0),
            };
            let abs = workdir.join(&change.path);
            // Untracked directories (and untracked links reported as single
            // entries) have no text content; never treat them as a read error.
            if abs.is_dir() {
                return (0, 0);
            }
            let before = if change.area == GitChangeAreaDto::Untracked {
                Some(Vec::new())
            } else {
                match index {
                    Some(index) => index_blob_bytes(repo, index, &change.path).1,
                    // Without an index the tracked baseline degrades to HEAD.
                    None => blob_id_in_tree(head_tree, &change.path)
                        .ok()
                        .and_then(|id| bounded_blob_bytes(repo, id).ok())
                        .flatten(),
                }
            };
            let after = bounded_worktree_bytes(&abs).ok().flatten();
            before.zip(after)
        }
        // Conflicted entries have no single meaningful pairwise count, and
        // commit-area changes never appear in a working-tree snapshot.
        GitChangeAreaDto::Conflicted | GitChangeAreaDto::Commit => None,
    };
    match sides {
        Some((before, after)) => {
            let (_, _, _, additions, deletions, _) = build_diff_body(&before, &after);
            (additions, deletions)
        }
        None => (0, 0),
    }
}

/// Presence and bounded bytes of `path` in the worktree index. Absent entries
/// report `(false, Some(empty))`; oversized blobs report `(true, None)`.
fn index_blob_bytes(
    repo: &gix::Repository,
    index: &gix::worktree::Index,
    path: &str,
) -> (bool, Option<Vec<u8>>) {
    match index.entry_by_path(path.into()) {
        Some(entry) => (
            true,
            bounded_blob_bytes(repo, Some(entry.id)).ok().flatten(),
        ),
        None => (false, Some(Vec::new())),
    }
}

fn read_branches(repo: &gix::Repository) -> Result<Vec<GitBranchDto>> {
    let head_name = repo.head_name().ok().flatten();
    let mut branches = Vec::new();
    let platform = repo
        .references()
        .context("failed to enumerate references")?;
    let local = platform
        .local_branches()
        .context("failed to start local-branch iteration")?;
    for reference in local {
        let reference = match reference {
            Ok(r) => r,
            Err(err) => {
                tracing::warn!(target: "scm", error = %err, "skipping unreadable local branch");
                continue;
            }
        };
        let name = reference.name();
        let short = branch_short_name(name);
        let is_current = head_name
            .as_ref()
            .map(|hn| hn.as_bstr() == name.as_bstr())
            .unwrap_or(false);
        branches.push(branch_dto("local", short, is_current, &reference));
    }
    let remote = platform
        .remote_branches()
        .context("failed to start remote-branch iteration")?;
    for reference in remote {
        let reference = match reference {
            Ok(r) => r,
            Err(err) => {
                tracing::warn!(target: "scm", error = %err, "skipping unreadable remote branch");
                continue;
            }
        };
        // `refs/remotes/origin/HEAD` is a symbolic ref with no direct object id;
        // it is not a real branch and must not appear in the list (ideals mirror
        // `git branch -r`, which omits it). `id()` panics on symbolic refs, so
        // skip any entry that has no peeled object id.
        if reference.try_id().is_none() {
            continue;
        }
        let short = branch_short_name(reference.name());
        branches.push(branch_dto("remote", short, false, &reference));
    }
    Ok(branches)
}

fn branch_short_name(name: &gix::refs::FullNameRef) -> String {
    name.shorten()
        .to_str()
        .map(str::to_owned)
        .unwrap_or_default()
}

fn branch_dto(
    kind: &str,
    name: String,
    current: bool,
    reference: &gix::Reference<'_>,
) -> GitBranchDto {
    GitBranchDto {
        name,
        kind: kind.to_owned(),
        current,
        upstream: None,
        ahead: 0,
        behind: 0,
        head_commit: reference.id().detach().to_hex().to_string(),
    }
}

/// Read the staged (HEAD → index) change set, mirroring `git diff --cached`.
///
/// gix's `Repository::tree_index_status` diffs the HEAD tree against the
/// persistent `.git/index`, which is exactly the staged set. Rename tracking
/// is disabled for parity with the tree diff used for commit history (plain
/// add/modify/delete only); a rename is reported as delete + add.
fn read_staged_changes(
    repo: &gix::Repository,
    head_commit: &gix::Commit<'_>,
) -> Result<Vec<GitChangeDto>> {
    let head_tree_id = head_commit.tree_id()?;
    let index = repo.index().context("failed to open worktree index")?;

    let mut changes = Vec::new();
    repo.tree_index_status(
        &head_tree_id,
        &index,
        None,
        gix::status::tree_index::TrackRenames::Disabled,
        |change, _tree_index, _worktree_index| {
            let location = change.location();
            let path = location
                .to_str()
                .map(str::to_owned)
                .unwrap_or_else(|_| location.to_str_lossy().into_owned());
            let status = match change {
                gix::diff::index::ChangeRef::Addition { .. } => GitChangeStatusDto::Added,
                gix::diff::index::ChangeRef::Deletion { .. } => GitChangeStatusDto::Deleted,
                gix::diff::index::ChangeRef::Modification { .. } => GitChangeStatusDto::Modified,
                // Rename tracking is disabled; if a rewrite ever surfaces,
                // report it as a modification — a `Renamed` without an
                // `old_path` would fail the frontend contract validator.
                gix::diff::index::ChangeRef::Rewrite { .. } => GitChangeStatusDto::Modified,
            };
            changes.push(GitChangeDto {
                id: format!("staged:{path}"),
                node_id: Some(path.clone()),
                area: GitChangeAreaDto::Staged,
                status,
                old_path: None,
                path,
                binary: false,
                additions: 0,
                deletions: 0,
            });
            Ok::<_, std::convert::Infallible>(gix::diff::index::Action::Continue(()))
        },
    )
    .context("failed to diff HEAD against the index")?;

    Ok(changes)
}

/// Map a single gix status [`Item`](index_worktree::Item) into a
/// `GitChangeDto`, classifying it into the unstaged / untracked / conflicted
/// areas. Returns `None` for entries that are not representable (e.g. a plain
/// directory entry that is not untracked, or `NeedsUpdate` bookkeeping).
fn map_status_item(item: &index_worktree::Item) -> Option<GitChangeDto> {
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
            // Rename tracking is off by default; if a rename/copy summary
            // ever surfaces, report a modification — a `Renamed` without an
            // `old_path` would fail the frontend contract validator.
            (GitChangeAreaDto::Unstaged, GitChangeStatusDto::Modified)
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
        GitChangeAreaDto::Commit => "commit",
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

pub(super) fn resolve_discard_change(
    repo: &gix::Repository,
    change_id: &str,
) -> Result<GitChangeDto> {
    let status_iter = repo
        .status(gix::progress::Discard)
        .context("failed to prepare repository status for discard")?
        .untracked_files(UntrackedFiles::Files)
        .into_index_worktree_iter(std::iter::empty())
        .context("failed to compute repository status for discard")?;

    for item in status_iter {
        let item = item.context("failed to read repository status for discard")?;
        let rewrite = matches!(
            item.summary(),
            Some(index_worktree::iter::Summary::Renamed | index_worktree::iter::Summary::Copied)
        );
        let Some(change) = map_status_item(&item) else {
            continue;
        };
        if change.id == change_id {
            if rewrite {
                return Err(ServiceError::validation(
                    "changeId",
                    "renamed or copied changes cannot be discarded safely",
                )
                .into());
            }
            return match change.area {
                GitChangeAreaDto::Unstaged | GitChangeAreaDto::Untracked => Ok(change),
                _ => Err(ServiceError::validation(
                    "changeId",
                    "only unstaged or untracked changes can be discarded",
                )
                .into()),
            };
        }
    }
    Err(ServiceError::not_found("change", "git change is no longer present").into())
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
        // Default ancestry order is breadth-first (graph order), which is not
        // time-monotonic once merges are involved. The frontend validates
        // newest-first ordering, so sort by commit time descending — the same
        // order `git log` presents.
        .sorting(gix::revision::walk::Sorting::ByCommitTime(
            gix::traverse::commit::simple::CommitTimeOrder::NewestFirst,
        ))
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
        // `SignatureRef::time` is the raw `<unix-seconds> <offset>` string;
        // parse it into a structured `Time` for ISO formatting.
        let authored_at = format_iso_time(signature.time().unwrap_or_default())?;
        let parent_ids: Vec<String> = commit
            .parent_ids()
            .map(|id| id.to_hex().to_string())
            .collect();
        let hash = commit.id.to_hex().to_string();
        let short_hash: String = hash.chars().take(7).collect();
        // Commit file lists are heavy (one tree diff + bounded blob reads per
        // commit), so the history walk stays light: the selected commit's
        // changes arrive via `GitReviewStore::review` (which carries the full
        // change list) when the user inspects it.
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
        GitChangeAreaDto::Commit => 3,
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
            // Commit-owned changes never contribute to a working-tree count.
            GitChangeAreaDto::Commit => {}
        }
        counts.total += 1;
    }
    counts
}

/// Split text content into lines exactly like the TS reference
/// (`splitGitLines`): empty content → `[]`, otherwise split on `\n`. A trailing
/// `\n` therefore yields a trailing empty line, mirroring the frontend so the
/// rendered diff matches the validator's expectations.
fn split_lines(content: &str) -> Vec<&str> {
    if content.is_empty() {
        Vec::new()
    } else {
        content.split('\n').collect()
    }
}

/// One diff step: a line equal in both sides, deleted, or inserted.
pub(crate) struct DiffStep {
    kind: DiffStepKind,
    old_num: i64,
    new_num: i64,
    text: String,
}

#[derive(Clone, Copy, PartialEq)]
enum DiffStepKind {
    Equal,
    Delete,
    Insert,
}

/// Build the text diff hunks from old/new content, mirroring
/// `buildGitTextDiffHunks` in `src/domain/workspaceGit.ts`: a forward windowed
/// line diff grouped into hunks separated by more than `2 * context` unchanged
/// lines. Returns `None` when the contents are identical.
fn build_text_diff_hunks(old: &str, new: &str) -> Vec<GitDiffHunkDto> {
    if old == new {
        return Vec::new();
    }
    let old_lines = split_lines(old);
    let new_lines = split_lines(new);
    const CONTEXT: usize = 3;
    let steps = diff_steps(&old_lines, &new_lines);
    steps_to_hunks(&steps, CONTEXT)
}




