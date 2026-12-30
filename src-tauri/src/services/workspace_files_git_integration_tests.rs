//! Workspace Files And Git integration gate (Task 4.4.1).
//!
//! Verifies that `WorkspaceFileStore` (FileTree + Document), `ScmStore` and
//! `GitReviewStore` cooperate on the same workspace root and the shared
//! `workspace_file_state.revision` generation counter. No production code is
//! modified by this gate.

use std::fs;

use anyhow::Result;

use crate::db::AppDatabase;
use crate::services::scm::store::read_workspace_generation;
use crate::services::scm::{
    GitDiffRequest, GitReviewScopeRequest, GitReviewStore, GitReviewTargetKindDto, ScmScopeRequest,
    ScmStore, SetGitChangeViewedRequest,
};
use crate::services::workspace::path::normalize_observed_path;
use crate::services::workspace_files::store::{
    FileTreeNode, FileTreeScopeRequest, SaveWorkspaceDocumentRequest, WorkspaceFileStore,
};

/// Recursively find a tree node whose `name` equals `target`.
fn find_node_by_name<'a>(nodes: &'a [FileTreeNode], target: &str) -> Option<&'a FileTreeNode> {
    for node in nodes {
        if node.name == target {
            return Some(node);
        }
        if let Some(found) = find_node_by_name(&node.children, target) {
            return Some(found);
        }
    }
    None
}

fn run_git(dir: &std::path::Path, args: &[&str]) {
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
}

/// Build a temp dir containing an initialized git repo with one baseline commit.
fn fresh_repo_with_baseline() -> (tempfile::TempDir, String) {
    let dir = tempfile::tempdir().expect("tempdir");
    run_git(dir.path(), &["init", "-q", "-b", "main"]);
    run_git(dir.path(), &["config", "user.name", "Tester"]);
    run_git(dir.path(), &["config", "user.email", "tester@example.com"]);
    // baseline committed file
    let baseline = dir.path().join("committed.txt");
    fs::write(&baseline, "line1\n").unwrap();
    run_git(dir.path(), &["add", "committed.txt"]);
    run_git(dir.path(), &["commit", "-q", "-m", "baseline"]);
    let workspace = dir
        .path()
        .canonicalize()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    (dir, workspace)
}

/// Open a migrated AppDatabase in a temp dir (independent of the workspace repo).
fn migrated_db() -> AppDatabase {
    let data_dir = tempfile::tempdir().expect("tempdir for db");
    AppDatabase::open_at(data_dir.path().to_path_buf()).expect("migrated AppDatabase")
}

#[test]
fn edit_refresh_scm_diff_viewed_shares_one_workspace() -> Result<()> {
    let (_repo_guard, workspace) = fresh_repo_with_baseline();
    let db = migrated_db();
    let identity = normalize_observed_path(&workspace)?;
    let authorized = identity.path.clone();

    let file_store = WorkspaceFileStore::new();
    let scm_store = ScmStore::new();
    let review_store = GitReviewStore::new();

    // --- edit: modify committed.txt via WorkspaceFileStore ---
    // First load the tree to obtain the real node id (derived from workspace key).
    let initial = file_store.load_tree(
        &db,
        &authorized,
        &FileTreeScopeRequest {
            workspace_path: authorized.clone(),
        },
    )?;
    let nodes = [initial.root.clone()];
    let target_node = find_node_by_name(&nodes, "committed.txt")
        .expect("committed.txt should exist in the file tree");
    let save = file_store.save_document(
        &db,
        &authorized,
        &SaveWorkspaceDocumentRequest {
            workspace_path: authorized.clone(),
            node_id: target_node.id.clone(),
            path: target_node.path.clone(),
            base_revision: 1,
            content: "line1\nline2\n".into(),
        },
    )?;
    assert_eq!(
        save.snapshot.revision, 2,
        "save_document must bump the workspace file revision"
    );

    // --- refresh: load_tree sees the updated node ---
    let refreshed = file_store.load_tree(
        &db,
        &authorized,
        &FileTreeScopeRequest {
            workspace_path: authorized.clone(),
        },
    )?;
    assert_eq!(refreshed.revision, 2);

    // --- generation coherence: the config DB row matches ---
    let generation = read_workspace_generation(&db, &authorized)?;
    assert_eq!(generation, 2);

    // --- SCM load: sees the unstaged working-tree change ---
    let snapshot = scm_store.load(
        generation,
        &authorized,
        &ScmScopeRequest {
            workspace_path: authorized.clone(),
            branch_name: None,
        },
    )?;
    assert_eq!(
        snapshot.generation, generation,
        "SCM generation must equal the workspace file revision"
    );
    assert!(
        snapshot.counts.unstaged >= 1,
        "expected at least one unstaged change"
    );
    let change_id = snapshot
        .changes
        .iter()
        .find(|c| c.path == "committed.txt")
        .map(|c| c.id.clone())
        .expect("committed.txt should appear in SCM changes");

    // --- GitReview review: reports the same change set ---
    let target_id = generation.to_string();
    let scope = GitReviewScopeRequest {
        workspace_path: authorized.clone(),
        branch_name: snapshot
            .current_branch
            .clone()
            .expect("current branch present"),
        target_kind: GitReviewTargetKindDto::WorkingTree,
        target_id: target_id.clone(),
    };
    let review_state = review_store.review(generation, &authorized, &scope)?;
    assert!(review_state.total_changes >= 1);
    assert_eq!(review_state.viewed_changes, 0);

    // --- GitReview diff: returns text hunks ---
    let diff = review_store.diff(
        generation,
        &authorized,
        &GitDiffRequest {
            workspace_path: authorized.clone(),
            branch_name: scope.branch_name.clone(),
            target_kind: GitReviewTargetKindDto::WorkingTree,
            target_id: target_id.clone(),
            change_id: change_id.clone(),
        },
    )?;
    assert!(!diff.binary, "text file diff must not be binary");
    assert!(
        diff.additions + diff.deletions > 0,
        "text diff must have nonzero line changes"
    );

    // --- GitReview setViewed: marks the change ---
    let after_view = review_store.set_viewed(
        generation,
        &authorized,
        &SetGitChangeViewedRequest {
            workspace_path: authorized.clone(),
            branch_name: scope.branch_name.clone(),
            target_kind: GitReviewTargetKindDto::WorkingTree,
            target_id: target_id.clone(),
            change_id: change_id.clone(),
            viewed: true,
        },
    )?;
    assert_eq!(after_view.viewed_changes, 1);
    assert_eq!(
        after_view.revision, 2,
        "setViewed must bump the review revision"
    );
    assert!(after_view.viewed_change_ids.contains(&change_id));

    // --- staleness: a stale target_id is rejected ---
    let stale = review_store.review(
        generation + 1,
        &authorized,
        &GitReviewScopeRequest {
            workspace_path: authorized.clone(),
            branch_name: scope.branch_name.clone(),
            target_kind: GitReviewTargetKindDto::WorkingTree,
            target_id,
        },
    );
    assert!(
        stale.is_err(),
        "stale working-tree generation must be rejected"
    );

    Ok(())
}

#[test]
fn scm_rejects_mismatched_workspace_like_file_tree() -> Result<()> {
    let (_repo_guard, workspace) = fresh_repo_with_baseline();
    let db = migrated_db();
    let identity = normalize_observed_path(&workspace)?;
    let authorized = identity.path.clone();

    let file_store = WorkspaceFileStore::new();
    let scm_store = ScmStore::new();

    // Both stores succeed on the authorized workspace.
    file_store.load_tree(
        &db,
        &authorized,
        &FileTreeScopeRequest {
            workspace_path: authorized.clone(),
        },
    )?;
    let generation = read_workspace_generation(&db, &authorized)?;
    scm_store.load(
        generation,
        &authorized,
        &ScmScopeRequest {
            workspace_path: authorized.clone(),
            branch_name: None,
        },
    )?;

    // SCM rejects a request naming a different workspace (mirrors FileTree scope guard).
    let other_dir = tempfile::tempdir()?;
    let other_workspace = other_dir
        .path()
        .canonicalize()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    let rejected = scm_store.load(
        generation,
        &authorized,
        &ScmScopeRequest {
            workspace_path: other_workspace,
            branch_name: None,
        },
    );
    assert!(
        rejected.is_err(),
        "SCM must reject a mismatched workspace path"
    );

    Ok(())
}

#[test]
fn inspect_root_routes_file_tree_document_scm_diff_and_discard_to_linked_worktree() -> Result<()> {
    let (repo_guard, workspace) = fresh_repo_with_baseline();
    let db = migrated_db();
    let identity = normalize_observed_path(&workspace)?;
    let authorized = identity.path.clone();

    let wt_guard = tempfile::tempdir()?;
    let wt_dir = wt_guard.path().join("nona-wt");
    let wt_str = wt_dir.to_string_lossy().into_owned();
    run_git(
        repo_guard.path(),
        &["worktree", "add", "-b", "nona/isolated-session", &wt_str],
    );
    fs::write(wt_dir.join("worktree_only.rs"), "pub fn isolated() {}\n")?;

    let file_store = WorkspaceFileStore::new();
    let scm_store = ScmStore::new();
    let review_store = GitReviewStore::new();

    // 1. FileTree loads the linked worktree contents while keeping DTO workspace_path anchored to `authorized`.
    let tree = file_store.load_tree_with_inspect_root(
        &db,
        &authorized,
        Some(&wt_str),
        &FileTreeScopeRequest {
            workspace_path: authorized.clone(),
        },
    )?;
    assert_eq!(tree.workspace_path, authorized);
    let nodes = [tree.root.clone()];
    let wt_node = find_node_by_name(&nodes, "worktree_only.rs")
        .expect("worktree_only.rs should appear in worktree-scoped file tree");
    assert!(wt_node.path.starts_with(&authorized));

    // Main checkout does NOT contain worktree_only.rs.
    assert!(!repo_guard.path().join("worktree_only.rs").exists());

    // 2. Document load & save operate on the linked worktree file.
    let saved = file_store.save_document_with_inspect_root(
        &db,
        &authorized,
        Some(&wt_str),
        &SaveWorkspaceDocumentRequest {
            workspace_path: authorized.clone(),
            node_id: wt_node.id.clone(),
            path: wt_node.path.clone(),
            base_revision: tree.revision,
            content: "pub fn isolated() -> usize { 7 }\n".into(),
        },
    )?;
    assert_eq!(saved.workspace_path, authorized);
    assert_eq!(
        fs::read_to_string(wt_dir.join("worktree_only.rs"))?,
        "pub fn isolated() -> usize { 7 }\n"
    );

    // 3. SCM load & GitReview diff project the linked worktree branch & diff.
    let generation = read_workspace_generation(&db, &authorized)?;
    let snapshot = scm_store.load_with_inspect_root(
        generation,
        &authorized,
        Some(&wt_str),
        &ScmScopeRequest {
            workspace_path: authorized.clone(),
            branch_name: None,
        },
    )?;
    assert_eq!(snapshot.workspace_path, authorized);
    assert_eq!(
        snapshot.current_branch.as_deref(),
        Some("nona/isolated-session")
    );
    let wt_change = snapshot
        .changes
        .iter()
        .find(|c| c.path == "worktree_only.rs")
        .expect("worktree_only.rs should appear in worktree SCM snapshot");

    let diff = review_store.diff_with_inspect_root(
        generation,
        &authorized,
        Some(&wt_str),
        &GitDiffRequest {
            workspace_path: authorized.clone(),
            branch_name: "nona/isolated-session".into(),
            target_kind: GitReviewTargetKindDto::WorkingTree,
            target_id: generation.to_string(),
            change_id: wt_change.id.clone(),
        },
    )?;
    assert!(diff.additions >= 1);

    // 4. Discarding the untracked file inside the linked worktree removes it cleanly.
    scm_store.discard_change_with_inspect_root(
        generation,
        &authorized,
        Some(&wt_str),
        &crate::services::scm::DiscardGitChangeRequest {
            workspace_path: authorized.clone(),
            branch_name: "nona/isolated-session".into(),
            target_id: generation.to_string(),
            change_id: wt_change.id.clone(),
        },
    )?;
    assert!(!wt_dir.join("worktree_only.rs").exists());

    Ok(())
}

