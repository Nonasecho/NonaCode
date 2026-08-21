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
struct DiffStep {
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

fn diff_steps(old_lines: &[&str], new_lines: &[&str]) -> Vec<DiffStep> {
    const WINDOW: usize = 64;
    let mut steps = Vec::new();
    let mut i = 0usize;
    let mut j = 0usize;
    let mut old_num: i64 = 1;
    let mut new_num: i64 = 1;
    while i < old_lines.len() && j < new_lines.len() {
        if old_lines[i] == new_lines[j] {
            steps.push(DiffStep {
                kind: DiffStepKind::Equal,
                old_num,
                new_num,
                text: old_lines[i].to_string(),
            });
            i += 1;
            j += 1;
            old_num += 1;
            new_num += 1;
            continue;
        }
        let mut matched: Option<(usize, usize)> = None;
        'outer: for dj in 0..WINDOW {
            if j + dj >= new_lines.len() {
                break;
            }
            for di in 0..WINDOW {
                if i + di >= old_lines.len() {
                    break;
                }
                if old_lines[i + di] == new_lines[j + dj] {
                    matched = Some((di, dj));
                    break 'outer;
                }
            }
        }
        match matched {
            Some((di, dj)) => {
                for _ in 0..di {
                    steps.push(DiffStep {
                        kind: DiffStepKind::Delete,
                        old_num,
                        new_num: 0,
                        text: old_lines[i].to_string(),
                    });
                    i += 1;
                    old_num += 1;
                }
                for _ in 0..dj {
                    steps.push(DiffStep {
                        kind: DiffStepKind::Insert,
                        old_num: 0,
                        new_num,
                        text: new_lines[j].to_string(),
                    });
                    j += 1;
                    new_num += 1;
                }
            }
            None => {
                steps.push(DiffStep {
                    kind: DiffStepKind::Delete,
                    old_num,
                    new_num: 0,
                    text: old_lines[i].to_string(),
                });
                i += 1;
                old_num += 1;
            }
        }
    }
    while i < old_lines.len() {
        steps.push(DiffStep {
            kind: DiffStepKind::Delete,
            old_num,
            new_num: 0,
            text: old_lines[i].to_string(),
        });
        i += 1;
        old_num += 1;
    }
    while j < new_lines.len() {
        steps.push(DiffStep {
            kind: DiffStepKind::Insert,
            old_num: 0,
            new_num,
            text: new_lines[j].to_string(),
        });
        j += 1;
        new_num += 1;
    }
    steps
}

fn steps_to_hunks(steps: &[DiffStep], context: usize) -> Vec<GitDiffHunkDto> {
    let mut changed = Vec::new();
    for (index, step) in steps.iter().enumerate() {
        if step.kind != DiffStepKind::Equal {
            changed.push(index);
        }
    }
    if changed.is_empty() {
        return Vec::new();
    }

    let mut clusters: Vec<Vec<usize>> = Vec::new();
    let mut current = vec![changed[0]];
    for &index in &changed[1..] {
        let previous = *current.last().unwrap();
        let gap = index - previous - 1;
        if gap <= 2 * context {
            current.push(index);
        } else {
            clusters.push(std::mem::take(&mut current));
            current.push(index);
        }
    }
    clusters.push(current);

    let mut hunks = Vec::new();
    for cluster in clusters {
        let start = cluster[0].saturating_sub(context);
        let end = (cluster[cluster.len() - 1] + context).min(steps.len() - 1);
        let mut lines = Vec::new();
        let mut old_start: i64 = 0;
        let mut new_start: i64 = 0;
        let mut old_count: i64 = 0;
        let mut new_count: i64 = 0;
        for step in &steps[start..=end] {
            match step.kind {
                DiffStepKind::Equal => {
                    lines.push(GitDiffLineDto {
                        kind: GitDiffLineKindDto::Context,
                        old_line: Some(step.old_num),
                        new_line: Some(step.new_num),
                        text: step.text.clone(),
                    });
                    if old_start == 0 {
                        old_start = step.old_num;
                    }
                    if new_start == 0 {
                        new_start = step.new_num;
                    }
                    old_count += 1;
                    new_count += 1;
                }
                DiffStepKind::Delete => {
                    lines.push(GitDiffLineDto {
                        kind: GitDiffLineKindDto::Deletion,
                        old_line: Some(step.old_num),
                        new_line: None,
                        text: step.text.clone(),
                    });
                    if old_start == 0 {
                        old_start = step.old_num;
                    }
                    old_count += 1;
                }
                DiffStepKind::Insert => {
                    lines.push(GitDiffLineDto {
                        kind: GitDiffLineKindDto::Addition,
                        old_line: None,
                        new_line: Some(step.new_num),
                        text: step.text.clone(),
                    });
                    if new_start == 0 {
                        new_start = step.new_num;
                    }
                    new_count += 1;
                }
            }
        }
        hunks.push(GitDiffHunkDto {
            header: format!("@@ -{old_start},{old_count} +{new_start},{new_count} @@"),
            lines,
        });
    }
    hunks
}

/// Sum the addition/deletion line kinds across a hunk list.
fn count_hunk_lines(hunks: &[GitDiffHunkDto]) -> (i64, i64) {
    let mut additions = 0i64;
    let mut deletions = 0i64;
    for hunk in hunks {
        for line in &hunk.lines {
            match line.kind {
                GitDiffLineKindDto::Addition => additions += 1,
                GitDiffLineKindDto::Deletion => deletions += 1,
                GitDiffLineKindDto::Context => {}
            }
        }
    }
    (additions, deletions)
}

/// Classify a byte buffer's diffability. Returns `(binary, truncated)` flags.
fn classify(bytes_before: &[u8], bytes_after: &[u8]) -> (bool, bool) {
    let max_bytes = bytes_before.len().max(bytes_after.len());
    if max_bytes > MAX_DIFF_BYTES {
        return (false, true);
    }
    // Line count is bounded by the byte length (worst case one byte per line);
    // the explicit check keeps parity with the TS render guard.
    if bytes_before.iter().filter(|&&b| b == b'\n').count() > MAX_DIFF_LINES
        || bytes_after.iter().filter(|&&b| b == b'\n').count() > MAX_DIFF_LINES
    {
        return (false, true);
    }
    (
        is_binary_bytes(bytes_before) || is_binary_bytes(bytes_after),
        false,
    )
}

/// Render a `GitFileDiffDto` body (binary/truncated/text + counts/hunks) from
/// raw before/after blob bytes. The metadata fields (scope, path, …) are
/// filled in by the caller.
fn build_diff_body(
    bytes_before: &[u8],
    bytes_after: &[u8],
) -> (
    bool,           // binary
    bool,           // truncated
    Option<String>, // message
    i64,            // additions
    i64,            // deletions
    Vec<GitDiffHunkDto>,
) {
    // Normalize CRLF to LF on both sides so blobs stored with LF and
    // autocrlf-checkout worktree files written with CRLF diff line-by-line
    // instead of appearing as whole-file rewrites.
    let bytes_before = normalize_eol(bytes_before);
    let bytes_after = normalize_eol(bytes_after);
    let (binary, truncated) = classify(&bytes_before, &bytes_after);
    if binary {
        return (
            true,
            false,
            Some("Binary content is not diffable.".to_owned()),
            0,
            0,
            Vec::new(),
        );
    }
    if truncated {
        return (
            false,
            true,
            Some("Diff exceeds the safe render limit.".to_owned()),
            0,
            0,
            Vec::new(),
        );
    }
    let before = String::from_utf8_lossy(&bytes_before).into_owned();
    let after = String::from_utf8_lossy(&bytes_after).into_owned();
    let hunks = build_text_diff_hunks(&before, &after);
    let (additions, deletions) = count_hunk_lines(&hunks);
    (false, false, None, additions, deletions, hunks)
}

/// Strip the CR from CRLF sequences so line-based comparison ignores line
/// ending style. Lone CR bytes (legacy Mac endings, binary data) are kept.
fn normalize_eol(bytes: &[u8]) -> Vec<u8> {
    if !bytes.contains(&b'\r') {
        return bytes.to_vec();
    }
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'\r' && bytes.get(index + 1) == Some(&b'\n') {
            index += 1; // drop the CR of the CRLF pair
            continue;
        }
        out.push(bytes[index]);
        index += 1;
    }
    out
}

/// Extract the file path (relative to repo root) from a `change_id` of the form
/// `<area>:<path>`. Everything after the first colon is the path, so Windows
/// drive letters / extra colons inside the path are preserved.
fn path_from_change_id(change_id: &str) -> Option<&str> {
    change_id.split_once(':').map(|(_, path)| path)
}

/// Map a `change_id`'s leading `<area>:` prefix to its `GitChangeAreaDto`.
fn area_from_change_id(change_id: &str) -> GitChangeAreaDto {
    let (prefix, _) = change_id.split_once(':').unwrap_or((change_id, ""));
    match prefix {
        "staged" => GitChangeAreaDto::Staged,
        "unstaged" => GitChangeAreaDto::Unstaged,
        "untracked" => GitChangeAreaDto::Untracked,
        "conflicted" => GitChangeAreaDto::Conflicted,
        "commit" => GitChangeAreaDto::Commit,
        _ => GitChangeAreaDto::Staged,
    }
}

/// Read a blob within the diff byte bound. Returns `Ok(None)` when the object
/// exceeds [`MAX_DIFF_BYTES`] — the caller reports a truncated diff instead of
/// materializing an unbounded buffer. `None` id (absent side) yields empty,
/// and a tree object (a directory entry the change list collapses into one
/// row) yields empty as well: directories have no text diff of their own.
fn bounded_blob_bytes(repo: &gix::Repository, id: Option<ObjectId>) -> Result<Option<Vec<u8>>> {
    let Some(id) = id else {
        return Ok(Some(Vec::new()));
    };
    let header = repo.find_header(id)?;
    if header.kind() != gix::object::Kind::Blob {
        return Ok(Some(Vec::new()));
    }
    if header.size() > MAX_DIFF_BYTES as u64 {
        return Ok(None);
    }
    Ok(Some(repo.find_blob(id)?.data.clone()))
}

/// Read a working-tree file within the diff byte bound. A missing file yields
/// empty bytes (deleted side); `Ok(None)` means the file exceeds the bound.
fn bounded_worktree_bytes(abs: &Path) -> Result<Option<Vec<u8>>> {
    let mut file = match std::fs::File::open(abs) {
        Ok(file) => file,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Some(Vec::new())),
        Err(err) => return Err(err).context("failed to open working-tree file"),
    };
    let mut buf = Vec::new();
    Read::by_ref(&mut file)
        .take(MAX_DIFF_BYTES as u64 + 1)
        .read_to_end(&mut buf)
        .context("failed to read working-tree file")?;
    if buf.len() as u64 > MAX_DIFF_BYTES as u64 {
        return Ok(None);
    }
    Ok(Some(buf))
}

/// Build a diff body from two bounded reads: `None` on either side (the side
/// exceeded the byte bound) yields the truncated presentation.
fn diff_body_from_bounded(
    bytes_before: Option<Vec<u8>>,
    bytes_after: Option<Vec<u8>>,
) -> (
    bool,           // binary
    bool,           // truncated
    Option<String>, // message
    i64,            // additions
    i64,            // deletions
    Vec<GitDiffHunkDto>,
) {
    match (bytes_before, bytes_after) {
        (Some(before), Some(after)) => build_diff_body(&before, &after),
        _ => (
            false,
            true,
            Some("Diff exceeds the safe render limit.".to_owned()),
            0,
            0,
            Vec::new(),
        ),
    }
}

/// Resolve a single file path inside a commit's tree, returning the blob id
/// (or `None` when the path does not exist in that tree).
pub(crate) fn blob_id_in_tree(tree: &gix::Tree<'_>, path: &str) -> Result<Option<ObjectId>> {
    let entry = tree
        .lookup_entry_by_path(path)
        .context("failed to look up path in Git tree")?;
    Ok(entry.map(|e| e.object_id()))
}

/// Generate a single-file diff for a review request (working-tree or commit
/// target). Working-tree diffs use per-area bases matching `git diff`:
/// staged compares HEAD→index (`git diff --cached`), unstaged compares
/// index→worktree, untracked compares empty→worktree. Commit-mode diffs
/// `<parent>↔<commit>`.
pub(super) fn read_file_diff(
    repo: &gix::Repository,
    workspace_generation: i64,
    input: &super::GitDiffRequest,
) -> Result<GitFileDiffDto> {
    let path = path_from_change_id(&input.change_id)
        .ok_or_else(|| anyhow::anyhow!("Git change id is missing a path: {}", input.change_id))?
        .to_owned();
    let area = area_from_change_id(&input.change_id);

    let (bytes_before, bytes_after, before_present, after_present) = match input.target_kind {
        GitReviewTargetKindDto::WorkingTree => {
            // Working-tree mode: target_id is the workspace generation string.
            let gen: i64 = input.target_id.parse().map_err(|_| {
                ServiceError::validation("targetId", "Git working tree generation is stale")
            })?;
            if gen != workspace_generation {
                return Err(ServiceError::validation(
                    "targetId",
                    "Git working tree generation is stale",
                )
                .into());
            }
            let head_commit = repo
                .head_commit()
                .context("failed to resolve HEAD commit for diff")?;
            let head_tree = head_commit.tree().context("failed to read HEAD tree")?;

            if area == GitChangeAreaDto::Staged {
                // Staged: HEAD → index (`git diff --cached`).
                let before_id = blob_id_in_tree(&head_tree, &path)?;
                let before_present = before_id.is_some();
                let bytes_before = bounded_blob_bytes(repo, before_id)?;
                let index = repo.index().context("failed to open worktree index")?;
                let (after_present, bytes_after) = index_blob_bytes(repo, &index, &path);
                (bytes_before, bytes_after, before_present, after_present)
            } else {
                // Unstaged / untracked / conflicted: tracked baseline →
                // worktree (`git diff`). Untracked files have an empty
                // baseline; unstaged entries compare against the index so
                // staged edits do not leak into the unstaged diff.
                let (before_present, bytes_before) = if area == GitChangeAreaDto::Untracked {
                    (false, Some(Vec::new()))
                } else {
                    match repo.index() {
                        Ok(index) => index_blob_bytes(repo, &index, &path),
                        // Without a readable index the baseline degrades to HEAD.
                        Err(_) => {
                            let before_id = blob_id_in_tree(&head_tree, &path)?;
                            (before_id.is_some(), bounded_blob_bytes(repo, before_id)?)
                        }
                    }
                };
                // Untracked directories and links reported as single entries
                // have no text content: report an empty diff instead of a
                // read error.
                let workdir = repo
                    .workdir()
                    .ok_or_else(|| anyhow::anyhow!("repository has no work tree (bare repo)"))?;
                let abs = workdir.join(&path);
                let (after_present, bytes_after) = if abs.is_dir() {
                    (false, Some(Vec::new()))
                } else {
                    let bytes = bounded_worktree_bytes(&abs)?;
                    (abs.exists(), bytes)
                };
                (bytes_before, bytes_after, before_present, after_present)
            }
        }
        GitReviewTargetKindDto::Commit => {
            // Commit mode: target_id is the commit hash.
            let commit_id = ObjectId::from_hex(input.target_id.as_bytes())
                .context("failed to parse Git commit hash")?;
            let commit = repo
                .find_commit(commit_id)
                .with_context(|| format!("commit '{}' not found", input.target_id))?;
            let commit_tree = commit.tree().context("failed to read commit tree")?;
            // before: first parent's tree (empty for a root commit).
            let before_id = match commit.parent_ids().next() {
                Some(parent_id) => {
                    let parent = repo
                        .find_commit(parent_id)
                        .context("failed to read parent commit")?;
                    let parent_tree = parent.tree().context("failed to read parent tree")?;
                    blob_id_in_tree(&parent_tree, &path)?
                }
                None => None,
            };
            let before_present = before_id.is_some();
            let bytes_before = bounded_blob_bytes(repo, before_id)?;
            // after: the commit's own tree.
            let after_id = blob_id_in_tree(&commit_tree, &path)?;
            let after_present = after_id.is_some();
            let bytes_after = bounded_blob_bytes(repo, after_id)?;
            (bytes_before, bytes_after, before_present, after_present)
        }
    };

    let (binary, truncated, message, additions, deletions, hunks) =
        diff_body_from_bounded(bytes_before, bytes_after);

    let status = match area {
        GitChangeAreaDto::Untracked => GitChangeStatusDto::Untracked,
        GitChangeAreaDto::Conflicted => GitChangeStatusDto::Conflicted,
        _ => match (before_present, after_present) {
            (false, true) => GitChangeStatusDto::Added,
            (true, false) => GitChangeStatusDto::Deleted,
            _ => GitChangeStatusDto::Modified,
        },
    };

    Ok(GitFileDiffDto {
        workspace_path: input.workspace_path.clone(),
        branch_name: input.branch_name.clone(),
        target_kind: input.target_kind,
        target_id: input.target_id.clone(),
        change_id: input.change_id.clone(),
        status,
        area,
        old_path: None,
        path,
        binary,
        truncated,
        message,
        additions,
        deletions,
        hunks,
    })
}

/// List the files changed between a commit and its first parent (root commits
/// diff against the empty tree). Used to populate a review's `totalChanges` in
/// commit-mode. Each entry reports its real add/modify/delete status, binary
/// flag, and per-file line counts (bounded; oversized files report zero).
pub(super) fn read_commit_changes(
    repo: &gix::Repository,
    commit_hash: &str,
) -> Result<Vec<GitChangeDto>> {
    let commit_id = ObjectId::from_hex(commit_hash.as_bytes())
        .with_context(|| format!("invalid Git commit hash '{commit_hash}'"))?;
    let commit = repo
        .find_commit(commit_id)
        .with_context(|| format!("commit '{commit_hash}' not found"))?;
    let commit_tree = commit.tree().context("failed to read commit tree")?;

    // Parent tree (empty tree for a root commit) — the LHS of the diff.
    let parent_tree = match commit.parent_ids().next() {
        Some(parent_id) => {
            let parent = repo
                .find_commit(parent_id)
                .context("failed to read parent commit")?;
            parent.tree().context("failed to read parent tree")?
        }
        None => repo.empty_tree(),
    };

    let mut paths: Vec<String> = Vec::new();
    let mut platform = parent_tree
        .changes()
        .context("failed to start tree diff platform")?;
    // Track full paths so each change carries its repo-relative location, and
    // disable rewrite/copy tracking so we only get plain add/delete/modify
    // events — rename tracking would otherwise need blob access for similarity.
    platform.options(|options| {
        options.track_path();
        options.track_rewrites(None);
    });
    platform
        .for_each_to_obtain_tree(&commit_tree, |change| {
            let location = match change {
                gix::object::tree::diff::Change::Addition { location, .. }
                | gix::object::tree::diff::Change::Deletion { location, .. }
                | gix::object::tree::diff::Change::Modification { location, .. } => location,
                gix::object::tree::diff::Change::Rewrite {
                    source_location, ..
                } => source_location,
            };
            let path_str = location
                .to_str()
                .map(str::to_owned)
                .unwrap_or_else(|_| location.to_str_lossy().into_owned());
            paths.push(path_str);
            Ok::<_, ServiceError>(std::ops::ControlFlow::Continue(()))
        })
        .context("failed to walk tree diff")?;

    let mut changes = Vec::with_capacity(paths.len());
    for path in paths {
        let before_id = blob_id_in_tree(&parent_tree, &path)?;
        let after_id = blob_id_in_tree(&commit_tree, &path)?;

        // Git tracks files (and submodules), never directories themselves. A
        // tree-diff can still surface a directory entry when a whole subtree is
        // added/removed; skip those — the individual files are listed separately
        // when the diff recurses, and a bare directory has no text diff.
        if before_id.is_some_and(|id| id_is_tree(repo, id))
            || after_id.is_some_and(|id| id_is_tree(repo, id))
        {
            continue;
        }

        let (bytes_before, bytes_after) = (
            bounded_blob_bytes(repo, before_id)?,
            bounded_blob_bytes(repo, after_id)?,
        );

        // Presence is judged by blob id, not the byte buffer (absent entries
        // surface as an empty buffer).
        let status = match (before_id.is_some(), after_id.is_some()) {
            (false, true) => GitChangeStatusDto::Added,
            (true, false) => GitChangeStatusDto::Deleted,
            _ => GitChangeStatusDto::Modified,
        };
        // Git's text/binary heuristic: a NUL byte in the first 8000 bytes marks
        // the blob as binary (matches the frontend's non-editable convention).
        let binary = bytes_after
            .as_deref()
            .or(bytes_before.as_deref())
            .map(is_binary_bytes)
            .unwrap_or(false);

        let mut additions = 0;
        let mut deletions = 0;
        if let (Some(before), Some(after)) = (bytes_before, bytes_after) {
            let (_, _, _, adds, dels, _) = build_diff_body(&before, &after);
            additions = adds;
            deletions = dels;
        }

        changes.push(GitChangeDto {
            id: format!("commit:{path}"),
            node_id: Some(path.clone()),
            area: GitChangeAreaDto::Commit,
            status,
            old_path: None,
            path,
            binary,
            additions,
            deletions,
        });
    }

    Ok(changes)
}

/// Whether the object at `id` is a tree (directory) rather than a blob.
fn id_is_tree(repo: &gix::Repository, id: ObjectId) -> bool {
    repo.find_header(id)
        .map(|header| header.kind() == gix::object::Kind::Tree)
        .unwrap_or(false)
}

/// Git's binary heuristic: a NUL byte anywhere in the inspected prefix marks
/// the content as binary rather than text.
fn is_binary_bytes(bytes: &[u8]) -> bool {
    const SAMPLE: usize = 8000;
    bytes[..bytes.len().min(SAMPLE)].contains(&0)
}
