//! Helpers split out of `git_ops.rs` (#11).
//!
//! Child of `git_ops`; pub(crate) keeps the parent glob re-export legal.

use super::*;

pub(crate) fn diff_steps(old_lines: &[&str], new_lines: &[&str]) -> Vec<DiffStep> {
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

pub(crate) fn steps_to_hunks(steps: &[DiffStep], context: usize) -> Vec<GitDiffHunkDto> {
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
        let previous = match current.last() {
            Some(last) => *last,
            // `current` starts with one element and is only emptied by the
            // `std::mem::take` below, which immediately pushes `index` back,
            // so `last()` is never absent at this point.
            None => unreachable!("cluster is emptied and refilled in one step"),
        };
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
pub(crate) fn count_hunk_lines(hunks: &[GitDiffHunkDto]) -> (i64, i64) {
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
pub(crate) fn classify(bytes_before: &[u8], bytes_after: &[u8]) -> (bool, bool) {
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
pub(crate) fn build_diff_body(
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
pub(crate) fn normalize_eol(bytes: &[u8]) -> Vec<u8> {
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
pub(crate) fn path_from_change_id(change_id: &str) -> Option<&str> {
    change_id.split_once(':').map(|(_, path)| path)
}

/// Map a `change_id`'s leading `<area>:` prefix to its `GitChangeAreaDto`.
pub(crate) fn area_from_change_id(change_id: &str) -> GitChangeAreaDto {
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
pub(crate) fn bounded_blob_bytes(repo: &gix::Repository, id: Option<ObjectId>) -> Result<Option<Vec<u8>>> {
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
pub(crate) fn bounded_worktree_bytes(abs: &Path) -> Result<Option<Vec<u8>>> {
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
pub(crate) fn diff_body_from_bounded(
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
pub(crate) fn read_file_diff(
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
pub(crate) fn read_commit_changes(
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
pub(crate) fn id_is_tree(repo: &gix::Repository, id: ObjectId) -> bool {
    repo.find_header(id)
        .map(|header| header.kind() == gix::object::Kind::Tree)
        .unwrap_or(false)
}

/// Git's binary heuristic: a NUL byte anywhere in the inspected prefix marks
/// the content as binary rather than text.
pub(crate) fn is_binary_bytes(bytes: &[u8]) -> bool {
    const SAMPLE: usize = 8000;
    bytes[..bytes.len().min(SAMPLE)].contains(&0)
}

