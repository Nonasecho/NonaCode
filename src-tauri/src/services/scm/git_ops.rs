//! `gix` (gitoxide) wrapper layer for the SCM vertical slice.
//!
//! All blocking `gix` calls live here so they can be offloaded via
//! `spawn_blocking` by the command layer. The functions return domain DTOs
//! defined in [`super`]; errors are `anyhow` and classified upstream.

use std::path::Path;

use anyhow::{Context, Result};
use gix::bstr::ByteSlice;
use gix::hash::ObjectId;
use gix::object::tree::diff::Action;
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

/// Build a single diff hunk from old/new text using a common-prefix + common-
/// suffix algorithm, mirroring `buildGitTextDiffHunks` in
/// `src/domain/workspaceGit.ts` (with a fixed 3-line context window). Returns
/// `None` when old and new are identical (no diff to render).
fn build_text_diff_hunk(old: &str, new: &str) -> Option<GitDiffHunkDto> {
    if old == new {
        return None;
    }
    let old_lines = split_lines(old);
    let new_lines = split_lines(new);

    let mut prefix = 0;
    while prefix < old_lines.len()
        && prefix < new_lines.len()
        && old_lines[prefix] == new_lines[prefix]
    {
        prefix += 1;
    }
    let mut suffix = 0;
    while suffix < old_lines.len() - prefix
        && suffix < new_lines.len() - prefix
        && old_lines[old_lines.len() - 1 - suffix] == new_lines[new_lines.len() - 1 - suffix]
    {
        suffix += 1;
    }

    const CONTEXT: usize = 3;
    let context_start = prefix.saturating_sub(CONTEXT);
    let suffix_context = CONTEXT.min(suffix);
    let old_change_end = old_lines.len() - suffix;
    let new_change_end = new_lines.len() - suffix;

    let mut lines: Vec<GitDiffLineDto> = Vec::new();
    let mut old_line = (context_start + 1) as i64;
    let mut new_line = (context_start + 1) as i64;

    for text in &old_lines[context_start..prefix] {
        lines.push(GitDiffLineDto {
            kind: GitDiffLineKindDto::Context,
            old_line: Some(old_line),
            new_line: Some(new_line),
            text: (*text).to_string(),
        });
        old_line += 1;
        new_line += 1;
    }
    for text in &old_lines[prefix..old_change_end] {
        lines.push(GitDiffLineDto {
            kind: GitDiffLineKindDto::Deletion,
            old_line: Some(old_line),
            new_line: None,
            text: (*text).to_string(),
        });
        old_line += 1;
    }
    for text in &new_lines[prefix..new_change_end] {
        lines.push(GitDiffLineDto {
            kind: GitDiffLineKindDto::Addition,
            old_line: None,
            new_line: Some(new_line),
            text: (*text).to_string(),
        });
        new_line += 1;
    }
    for text in &old_lines[old_change_end..old_change_end + suffix_context] {
        lines.push(GitDiffLineDto {
            kind: GitDiffLineKindDto::Context,
            old_line: Some(old_line),
            new_line: Some(new_line),
            text: (*text).to_string(),
        });
        old_line += 1;
        new_line += 1;
    }

    let old_start = if old_lines.is_empty() {
        0
    } else {
        context_start + 1
    };
    let new_start = if new_lines.is_empty() {
        0
    } else {
        context_start + 1
    };
    let old_count = (prefix - context_start) + (old_change_end - prefix) + suffix_context;
    let new_count = (prefix - context_start) + (new_change_end - prefix) + suffix_context;
    let header = format!("@@ -{old_start},{old_count} +{new_start},{new_count} @@");
    Some(GitDiffHunkDto { header, lines })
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

/// `true` when the byte slice contains a NUL byte, matching Git's binary
/// detection heuristic.
fn is_binary(bytes: &[u8]) -> bool {
    bytes.contains(&0u8)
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
    (is_binary(bytes_before) || is_binary(bytes_after), false)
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
    let (binary, truncated) = classify(bytes_before, bytes_after);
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
    let before = String::from_utf8_lossy(bytes_before).into_owned();
    let after = String::from_utf8_lossy(bytes_after).into_owned();
    let mut hunks: Vec<GitDiffHunkDto> = Vec::new();
    if let Some(hunk) = build_text_diff_hunk(&before, &after) {
        hunks.push(hunk);
    }
    let (additions, deletions) = count_hunk_lines(&hunks);
    (false, false, None, additions, deletions, hunks)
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
        // `commit:<path>` (review commit-mode) is reported in the staged area.
        _ => GitChangeAreaDto::Staged,
    }
}

/// Read a blob from the object database by id, returning its bytes. An empty
/// slice is returned for `None` (file absent on that side of the diff).
fn blob_bytes(repo: &gix::Repository, id: Option<ObjectId>) -> Result<Vec<u8>> {
    match id {
        Some(id) => {
            let blob = repo.find_blob(id).context("failed to read Git blob")?;
            Ok(blob.data.clone())
        }
        None => Ok(Vec::new()),
    }
}

/// Resolve a single file path inside a commit's tree, returning the blob id
/// (or `None` when the path does not exist in that tree).
fn blob_id_in_tree(tree: &gix::Tree<'_>, path: &str) -> Result<Option<ObjectId>> {
    let mut buf = Vec::new();
    let entry = tree
        .lookup_entry_by_path(path, &mut buf)
        .context("failed to look up path in Git tree")?;
    Ok(entry.map(|e| e.object_id()))
}

/// Generate a single-file diff for a review request (working-tree or commit
/// target). See the module-level spec: working-tree diffs HEAD↔worktree,
/// commit-mode diffs `<parent>↔<commit>`.
#[allow(dead_code)]
pub(super) fn read_file_diff(
    repo: &gix::Repository,
    _workspace_path: &Path,
    workspace_generation: i64,
    input: &super::GitDiffRequest,
) -> Result<GitFileDiffDto> {
    let path = path_from_change_id(&input.change_id)
        .ok_or_else(|| anyhow::anyhow!("Git change id is missing a path: {}", input.change_id))?
        .to_owned();

    let (bytes_before, bytes_after) = match input.target_kind {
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
            // before: HEAD version of the file (empty when untracked).
            let head_commit = repo
                .head_commit()
                .context("failed to resolve HEAD commit for diff")?;
            let head_tree = head_commit.tree().context("failed to read HEAD tree")?;
            let before_id = blob_id_in_tree(&head_tree, &path)?;
            let bytes_before = blob_bytes(repo, before_id)?;
            // after: worktree file contents (empty when deleted).
            let workdir = repo
                .work_dir()
                .ok_or_else(|| anyhow::anyhow!("repository has no work tree (bare repo)"))?;
            let abs = workdir.join(&path);
            let bytes_after = match std::fs::read(&abs) {
                Ok(data) => data,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => Vec::new(),
                Err(err) => {
                    return Err(err)
                        .with_context(|| format!("failed to read working-tree file '{}'", path));
                }
            };
            (bytes_before, bytes_after)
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
            let bytes_before = blob_bytes(repo, before_id)?;
            // after: the commit's own tree.
            let after_id = blob_id_in_tree(&commit_tree, &path)?;
            let bytes_after = blob_bytes(repo, after_id)?;
            (bytes_before, bytes_after)
        }
    };

    let (binary, truncated, message, additions, deletions, hunks) =
        build_diff_body(&bytes_before, &bytes_after);

    let status = match area_from_change_id(&input.change_id) {
        GitChangeAreaDto::Untracked => GitChangeStatusDto::Untracked,
        _ => GitChangeStatusDto::Modified,
    };

    Ok(GitFileDiffDto {
        workspace_path: input.workspace_path.clone(),
        branch_name: input.branch_name.clone(),
        target_kind: input.target_kind,
        target_id: input.target_id.clone(),
        change_id: input.change_id.clone(),
        status,
        area: area_from_change_id(&input.change_id),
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

/// List the file paths changed between a commit and its first parent (root
/// commits diff against the empty tree). Used to populate a review's
/// `totalChanges` in commit-mode.
#[allow(dead_code)]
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
    platform.track_path();
    // Disable rewrite/copy tracking so we only get plain add/delete/modify
    // events — rename tracking would otherwise need blob access for similarity.
    platform.track_rewrites(None);
    platform
        .for_each_to_obtain_tree(&commit_tree, |change| {
            let path_str = change
                .location
                .to_str()
                .map(str::to_owned)
                .unwrap_or_else(|_| {
                    change
                        .location
                        .to_path_lossy()
                        .to_string_lossy()
                        .into_owned()
                });
            paths.push(path_str);
            Ok::<_, ServiceError>(Action::Continue)
        })
        .context("failed to walk tree diff")?;

    let mut changes = Vec::with_capacity(paths.len());
    for path in paths {
        changes.push(GitChangeDto {
            id: format!("commit:{path}"),
            node_id: Some(path.clone()),
            area: GitChangeAreaDto::Staged,
            status: GitChangeStatusDto::Modified,
            old_path: None,
            path,
            binary: false,
            additions: 0,
            deletions: 0,
        });
    }
    Ok(changes)
}
