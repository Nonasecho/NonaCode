//! Dual-mode Session <-> Git binding (`local` checkout vs isolated `worktree`).
//!
//! By default every conversation runs directly in the workspace's local
//! checkout (`mode = "local"`), requiring zero extra disk space or setup.
//! On demand, a user can provision an isolated Git worktree for a conversation
//! (`mode = "worktree"`), allowing multiple Claude Code / Codex sessions to
//! edit and build concurrently on separate branches without colliding.

use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};

use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use crate::services::{
    conversation::store::{ensure_conversation_exists, ConversationCatalogStore},
    error::ServiceError,
    workspace::path::workspace_path_key,
};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConversationGitBindingDto {
    pub conversation_id: String,
    pub workspace_path: String,
    pub git_available: bool,
    /// `"local"` or `"worktree"`.
    pub mode: String,
    /// Effective working directory for CLI / composer turns.
    pub active_path: String,
    pub worktree_path: Option<String>,
    pub branch_name: Option<String>,
    pub base_branch: Option<String>,
    pub dirty_count: usize,
    pub exists_on_disk: bool,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone)]
struct StoredBindingRow {
    mode: String,
    worktree_path: Option<String>,
    branch_name: Option<String>,
    base_branch: Option<String>,
    updated_at: String,
}

impl ConversationCatalogStore {
    pub(crate) fn worktrees_root(&self) -> PathBuf {
        self.database_path()
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(std::env::temp_dir)
            .join("worktrees")
    }

    pub fn get_git_binding(
        &self,
        conn: &Connection,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<ConversationGitBindingDto> {
        let workspace_path = require_non_empty(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id =
            require_non_empty(conversation_id, "conversation_id", "conversation ID")?;
        let cwd_key = workspace_path_key(workspace_path)?;
        ensure_conversation_exists(conn, &cwd_key, conversation_id)?;

        project_binding_dto(conn, workspace_path, conversation_id)
    }

    pub fn reset_cli_session(
        &self,
        conn: &Connection,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<()> {
        let workspace_path = require_non_empty(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id =
            require_non_empty(conversation_id, "conversation_id", "conversation ID")?;
        let cwd_key = workspace_path_key(workspace_path)?;
        ensure_conversation_exists(conn, &cwd_key, conversation_id)?;

        let segment_row: Option<(String, i64)> = conn
            .query_row(
                "SELECT messages_json, message_count
                 FROM chatHistorySegment
                 WHERE conversation_id = ?1 AND segment_index = 0",
                params![conversation_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .context("failed to read segment 0 for CLI session reset watermark")?;

        let watermark = match segment_row {
            Some((ref json_text, count)) => serde_json::from_str::<Vec<serde_json::Value>>(json_text)
                .ok()
                .and_then(|arr| {
                    arr.iter()
                        .filter_map(|item| item.get("sequence").and_then(serde_json::Value::as_i64))
                        .max()
                })
                .unwrap_or(count)
                .max(0),
            None => 0,
        };

        crate::services::cli_harness::reset_cli_sessions(conn, conversation_id, watermark)
    }

    pub fn provision_worktree(
        &self,
        conn: &mut Connection,
        workspace_path: &str,
        conversation_id: &str,
        requested_branch: Option<&str>,
    ) -> Result<ConversationGitBindingDto> {
        let workspace_path = require_non_empty(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id =
            require_non_empty(conversation_id, "conversation_id", "conversation ID")?;
        let cwd_key = workspace_path_key(workspace_path)?;
        ensure_conversation_exists(conn, &cwd_key, conversation_id)?;

        let ws_dir = Path::new(workspace_path);
        if !is_git_worktree(ws_dir) {
            return Err(ServiceError::unavailable(
                "git",
                "Current workspace is not a Git repository; isolated worktree cannot be created",
            )
            .into());
        }

        // If an active worktree already exists on disk for this conversation, return it idempotently.
        if let Some(existing) = load_binding_row(conn, conversation_id)? {
            if existing.mode == "worktree" {
                if let Some(wt) = existing.worktree_path.as_deref() {
                    if Path::new(wt).is_dir() {
                        return project_binding_dto(conn, workspace_path, conversation_id);
                    }
                }
            }
        }

        let title: String = conn
            .query_row(
                "SELECT title FROM chatHistory WHERE id = ?1",
                params![conversation_id],
                |row| row.get(0),
            )
            .optional()
            .context("failed to read conversation title for worktree branch")?
            .unwrap_or_default();

        let branch_name = sanitize_worktree_branch_name(requested_branch, &title, conversation_id)?;
        let base_branch = git_current_branch(ws_dir);

        let target_dir = managed_worktree_dir(&self.worktrees_root(), workspace_path, conversation_id)?;
        if let Some(parent) = target_dir.parent() {
            fs::create_dir_all(parent)
                .context("failed to create managed worktree parent directory")?;
        }

        // Prune stale git worktree administrative entries first.
        let _ = run_git(ws_dir, &["worktree", "prune"]);

        if target_dir.exists() {
            // Clean up leftover directory if a previous worktree entry was pruned.
            if is_under_root(&self.worktrees_root(), &target_dir) {
                let _ = fs::remove_dir_all(&target_dir);
            }
        }

        let target_str = target_dir.to_string_lossy().into_owned();
        let branch_exists = git_local_branch_exists(ws_dir, &branch_name);
        let add_output = if branch_exists {
            run_git(ws_dir, &["worktree", "add", &target_str, &branch_name])?
        } else {
            run_git(ws_dir, &["worktree", "add", "-b", &branch_name, &target_str])?
        };

        if !add_output.status.success() {
            let stderr = String::from_utf8_lossy(&add_output.stderr).trim().to_string();
            let detail = if stderr.is_empty() {
                format!("git worktree add failed with status {}", add_output.status)
            } else {
                format!("git worktree add failed: {stderr}")
            };
            return Err(ServiceError::unavailable("git_worktree", detail).into());
        }

        // Best-effort sync of untracked environment/config files opted-in via `.worktreeinclude`.
        copy_worktreeinclude_files(ws_dir, &target_dir);

        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO conversation_git_binding (
                conversation_id, workspace_path, mode, worktree_path,
                branch_name, base_branch, created_at, updated_at
             ) VALUES (?1, ?2, 'worktree', ?3, ?4, ?5, ?6, ?6)
             ON CONFLICT(conversation_id) DO UPDATE SET
                workspace_path = excluded.workspace_path,
                mode = 'worktree',
                worktree_path = excluded.worktree_path,
                branch_name = excluded.branch_name,
                base_branch = excluded.base_branch,
                updated_at = excluded.updated_at",
            params![
                conversation_id,
                workspace_path,
                target_str,
                branch_name,
                base_branch,
                now
            ],
        )
        .context("failed to persist conversation worktree binding")?;

        project_binding_dto(conn, workspace_path, conversation_id)
    }

    pub fn release_worktree(
        &self,
        conn: &mut Connection,
        workspace_path: &str,
        conversation_id: &str,
        force: bool,
    ) -> Result<ConversationGitBindingDto> {
        let workspace_path = require_non_empty(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id =
            require_non_empty(conversation_id, "conversation_id", "conversation ID")?;
        let cwd_key = workspace_path_key(workspace_path)?;
        ensure_conversation_exists(conn, &cwd_key, conversation_id)?;

        if let Some(existing) = load_binding_row(conn, conversation_id)? {
            if let Some(wt_str) = existing.worktree_path.as_deref() {
                let wt_path = Path::new(wt_str);
                if wt_path.is_dir() {
                    let dirty = git_dirty_count(wt_path);
                    if dirty > 0 && !force {
                        return Err(ServiceError::conflict(
                            "worktree_dirty",
                            format!(
                                "WORKTREE_DIRTY: Worktree has {dirty} uncommitted change(s); confirm force release or commit first"
                            ),
                        )
                        .into());
                    }

                    let ws_dir = Path::new(workspace_path);
                    if is_under_root(&self.worktrees_root(), wt_path) {
                        let args: Vec<&str> = if force {
                            vec!["worktree", "remove", "--force", wt_str]
                        } else {
                            vec!["worktree", "remove", wt_str]
                        };
                        if let Ok(output) = run_git(ws_dir, &args) {
                            if !output.status.success() && force {
                                let _ = fs::remove_dir_all(wt_path);
                            }
                        }
                        let _ = run_git(ws_dir, &["worktree", "prune"]);
                    }
                }
            }
        }

        conn.execute(
            "DELETE FROM conversation_git_binding WHERE conversation_id = ?1",
            params![conversation_id],
        )
        .context("failed to delete conversation worktree binding")?;

        project_binding_dto(conn, workspace_path, conversation_id)
    }

    /// Merges the conversation's isolated worktree branch back into the main
    /// workspace checkout (`base_branch` or current branch), auto-committing
    /// pending agent edits in the worktree first and releasing the worktree on
    /// a clean merge. On merge conflict, aborts the merge cleanly in the main
    /// workspace and leaves the worktree intact so zero work is lost.
    pub fn merge_worktree(
        &self,
        conn: &mut Connection,
        workspace_path: &str,
        conversation_id: &str,
    ) -> Result<ConversationGitBindingDto> {
        let workspace_path = require_non_empty(workspace_path, "workspace_path", "workspace path")?;
        let conversation_id =
            require_non_empty(conversation_id, "conversation_id", "conversation ID")?;
        let cwd_key = workspace_path_key(workspace_path)?;
        ensure_conversation_exists(conn, &cwd_key, conversation_id)?;

        let ws_dir = Path::new(workspace_path);
        if !is_git_worktree(ws_dir) {
            return Err(ServiceError::unavailable(
                "git",
                "Current workspace is not a Git repository",
            )
            .into());
        }

        let existing = load_binding_row(conn, conversation_id)?.ok_or_else(|| {
            ServiceError::validation(
                "mode",
                "Conversation is not bound to an active isolated worktree",
            )
        })?;
        if existing.mode != "worktree" {
            return Err(ServiceError::validation(
                "mode",
                "Conversation is not bound to an active isolated worktree",
            )
            .into());
        }
        let wt_str = existing.worktree_path.as_deref().ok_or_else(|| {
            ServiceError::not_found("worktree", "Isolated worktree path is missing")
        })?;
        let wt_path = Path::new(wt_str);
        if !wt_path.is_dir() {
            return Err(ServiceError::not_found(
                "worktree",
                "Isolated worktree directory no longer exists on disk",
            )
            .into());
        }

        let wt_branch = git_current_branch(wt_path)
            .or(existing.branch_name.clone())
            .filter(|b| !b.trim().is_empty())
            .ok_or_else(|| {
                ServiceError::unavailable("git", "Could not resolve isolated worktree branch")
            })?;

        let main_dirty = git_dirty_count(ws_dir);
        if main_dirty > 0 {
            return Err(ServiceError::conflict(
                "workspace_dirty",
                format!(
                    "LOCAL_CHECKOUT_DIRTY: Main workspace has {main_dirty} uncommitted change(s); commit or stash them before merging worktree"
                ),
            )
            .into());
        }

        // Ensure main checkout is on `base_branch` if one was recorded and exists locally.
        if let Some(base) = existing.base_branch.as_deref().filter(|b| !b.is_empty()) {
            let current_main = git_current_branch(ws_dir);
            if current_main.as_deref() != Some(base) && git_local_branch_exists(ws_dir, base) {
                let checkout = run_git(ws_dir, &["checkout", base])?;
                if !checkout.status.success() {
                    let stderr = String::from_utf8_lossy(&checkout.stderr).trim().to_string();
                    return Err(ServiceError::conflict(
                        "base_branch_checkout",
                        format!("Could not switch main workspace to base branch {base}: {stderr}"),
                    )
                    .into());
                }
            }
        }

        if git_current_branch(ws_dir).as_deref() == Some(wt_branch.as_str()) {
            return Err(ServiceError::conflict(
                "same_branch",
                "Main workspace is already checked out on the worktree branch",
            )
            .into());
        }

        // Auto-commit any uncommitted edits inside the isolated worktree so CLI edits are included.
        if git_dirty_count(wt_path) > 0 {
            let add_out = run_git(wt_path, &["add", "-A"])?;
            if !add_out.status.success() {
                let stderr = String::from_utf8_lossy(&add_out.stderr).trim().to_string();
                return Err(ServiceError::unavailable(
                    "git_commit",
                    format!("Failed to stage worktree changes: {stderr}"),
                )
                .into());
            }
            let msg = format!("chore(worktree): finalize changes from {wt_branch}");
            let mut commit_out = run_git(wt_path, &["commit", "-m", &msg])?;
            if !commit_out.status.success() {
                // Retry once with fallback author identity on machines without global git user.email.
                commit_out = run_git(
                    wt_path,
                    &[
                        "-c",
                        "user.name=NonaCode Agent",
                        "-c",
                        "user.email=agent@nonacode.local",
                        "commit",
                        "-m",
                        &msg,
                    ],
                )?;
            }
            if !commit_out.status.success() && git_dirty_count(wt_path) > 0 {
                let stderr = String::from_utf8_lossy(&commit_out.stderr).trim().to_string();
                return Err(ServiceError::unavailable(
                    "git_commit",
                    format!("Failed to commit worktree changes: {stderr}"),
                )
                .into());
            }
        }

        let merge_out = run_git(ws_dir, &["merge", "--no-edit", &wt_branch])?;
        if !merge_out.status.success() {
            let _ = run_git(ws_dir, &["merge", "--abort"]);
            let stderr = String::from_utf8_lossy(&merge_out.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&merge_out.stdout).trim().to_string();
            let detail = if !stderr.is_empty() {
                stderr
            } else if !stdout.is_empty() {
                stdout
            } else {
                format!("git merge exited with {}", merge_out.status)
            };
            return Err(ServiceError::conflict(
                "merge_conflict",
                format!("MERGE_CONFLICT: {detail}"),
            )
            .into());
        }

        // Merge succeeded cleanly — tear down the isolated worktree and return to `local` mode.
        self.release_worktree(conn, workspace_path, conversation_id, true)
    }
}

/// Fast SQLite lookup used by `chat_composer` and `cli_stream` to determine
/// whether a conversation is currently bound to a live isolated Git worktree.
pub fn resolve_effective_conversation_cwd(
    conn: &Connection,
    workspace_path: &str,
    conversation_id: &str,
) -> Option<(String, Option<String>)> {
    let row = load_binding_row(conn, conversation_id).ok().flatten()?;
    if row.mode != "worktree" {
        return None;
    }
    let wt = row.worktree_path?;
    let wt_trimmed = wt.trim();
    if wt_trimmed.is_empty() || wt_trimmed == workspace_path.trim() {
        return None;
    }
    if Path::new(wt_trimmed).is_dir() {
        Some((wt_trimmed.to_string(), row.branch_name))
    } else {
        None
    }
}

/// Resolves the on-disk root directory that SCM (`Diff`) and Workspace Files
/// (`文件`) inspectors should project for `authorized_workspace_path`: if the
/// active conversation in that workspace is bound to a live isolated Git
/// worktree, returns `Some(worktree_path)`, else `None`.
pub fn resolve_active_workspace_inspect_root(
    db: &crate::db::AppDatabase,
    authorized_workspace_path: &str,
) -> Option<String> {
    let cwd_key = workspace_path_key(authorized_workspace_path).ok()?;
    db.with_chat_history_read(|conn| {
        let active_id: Option<String> = conn
            .query_row(
                "SELECT conversation_id FROM chatHistoryActiveConversation WHERE cwd_key = ?1",
                params![cwd_key],
                |row| row.get(0),
            )
            .optional()
            .unwrap_or(None);
        let Some(conv_id) = active_id else {
            return Ok(None);
        };
        Ok(
            resolve_effective_conversation_cwd(conn, authorized_workspace_path, &conv_id)
                .map(|(wt_path, _)| wt_path),
        )
    })
    .ok()
    .flatten()
}

/// Best-effort cleanup invoked after a conversation is deleted: removes clean
/// managed worktrees automatically while leaving dirty worktrees untouched on
/// disk so uncommitted user work is never silently destroyed.
pub(crate) fn cleanup_worktree_on_conversation_delete(
    worktrees_root: &Path,
    workspace_path: &Path,
    worktree_path: &Path,
) {
    if !worktree_path.is_dir() || !is_under_root(worktrees_root, worktree_path) {
        return;
    }
    if git_dirty_count(worktree_path) > 0 {
        return;
    }
    if let Some(wt_str) = worktree_path.to_str() {
        let _ = run_git(workspace_path, &["worktree", "remove", wt_str]);
        let _ = run_git(workspace_path, &["worktree", "prune"]);
    }
}

pub(crate) fn query_bound_worktree_path(
    conn: &Connection,
    conversation_id: &str,
) -> Option<String> {
    load_binding_row(conn, conversation_id)
        .ok()
        .flatten()
        .filter(|row| row.mode == "worktree")
        .and_then(|row| row.worktree_path)
}

pub fn sanitize_worktree_branch_name(
    requested: Option<&str>,
    title: &str,
    conversation_id: &str,
) -> Result<String> {
    if let Some(raw) = requested.map(str::trim).filter(|s| !s.is_empty()) {
        validate_explicit_branch_name(raw)?;
        return Ok(raw.to_string());
    }

    let slug = ascii_slug(title, 24);
    let short_id: String = conversation_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(6)
        .collect::<String>()
        .to_ascii_lowercase();
    let suffix = if short_id.is_empty() {
        format!("{:06x}", fnv1a_64(conversation_id.as_bytes()) & 0xffffff)
    } else {
        short_id
    };

    if slug.is_empty() {
        Ok(format!("nona/session-{suffix}"))
    } else {
        Ok(format!("nona/{slug}-{suffix}"))
    }
}

fn validate_explicit_branch_name(branch: &str) -> Result<()> {
    if branch.starts_with('-')
        || branch.starts_with('/')
        || branch.ends_with('/')
        || branch.ends_with('.')
        || branch.ends_with(".lock")
        || branch.contains("..")
        || branch.contains("@{")
        || branch.contains("//")
        || branch.chars().any(|c| {
            c.is_control()
                || c.is_whitespace()
                || matches!(c, '~' | '^' | ':' | '?' | '*' | '[' | '\\')
        })
    {
        return Err(ServiceError::validation(
            "branchName",
            format!("Invalid Git branch name: {branch}"),
        )
        .into());
    }
    Ok(())
}

fn project_binding_dto(
    conn: &Connection,
    workspace_path: &str,
    conversation_id: &str,
) -> Result<ConversationGitBindingDto> {
    let ws_dir = Path::new(workspace_path);
    let git_available = is_git_worktree(ws_dir);
    let row = load_binding_row(conn, conversation_id)?;

    match row {
        Some(stored) if stored.mode == "worktree" => {
            let wt_opt = stored.worktree_path.clone();
            let exists = wt_opt
                .as_deref()
                .map(|p| Path::new(p).is_dir())
                .unwrap_or(false);
            let active_path = match wt_opt.as_deref() {
                Some(wt) if exists => wt.to_string(),
                _ => workspace_path.to_string(),
            };
            let dirty_count = wt_opt
                .as_deref()
                .filter(|_| exists)
                .map(|p| git_dirty_count(Path::new(p)))
                .unwrap_or(0);
            let branch_name = wt_opt
                .as_deref()
                .filter(|_| exists)
                .and_then(|p| git_current_branch(Path::new(p)))
                .or(stored.branch_name);

            Ok(ConversationGitBindingDto {
                conversation_id: conversation_id.to_string(),
                workspace_path: workspace_path.to_string(),
                git_available,
                mode: if exists {
                    "worktree".to_string()
                } else {
                    "local".to_string()
                },
                active_path,
                worktree_path: wt_opt,
                branch_name,
                base_branch: stored.base_branch,
                dirty_count,
                exists_on_disk: exists,
                updated_at: Some(stored.updated_at),
            })
        }
        _ => {
            let branch_name = git_available.then(|| git_current_branch(ws_dir)).flatten();
            let dirty_count = if git_available {
                git_dirty_count(ws_dir)
            } else {
                0
            };
            Ok(ConversationGitBindingDto {
                conversation_id: conversation_id.to_string(),
                workspace_path: workspace_path.to_string(),
                git_available,
                mode: "local".to_string(),
                active_path: workspace_path.to_string(),
                worktree_path: None,
                branch_name,
                base_branch: None,
                dirty_count,
                exists_on_disk: ws_dir.is_dir(),
                updated_at: None,
            })
        }
    }
}

fn load_binding_row(
    conn: &Connection,
    conversation_id: &str,
) -> Result<Option<StoredBindingRow>> {
    conn.query_row(
        "SELECT mode, worktree_path, branch_name, base_branch, updated_at
         FROM conversation_git_binding
         WHERE conversation_id = ?1",
        params![conversation_id],
        |row| {
            Ok(StoredBindingRow {
                mode: row.get(0)?,
                worktree_path: row.get(1)?,
                branch_name: row.get(2)?,
                base_branch: row.get(3)?,
                updated_at: row.get(4)?,
            })
        },
    )
    .optional()
    .context("failed to load conversation git binding")
}

fn managed_worktree_dir(
    worktrees_root: &Path,
    workspace_path: &str,
    conversation_id: &str,
) -> Result<PathBuf> {
    let ws_key = workspace_path_key(workspace_path)?;
    let ws_name = Path::new(workspace_path)
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| ascii_slug(s, 20))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "repo".to_string());
    let ws_hash = format!("{:012x}", fnv1a_64(ws_key.as_bytes()) & 0xffff_ffff_ffff);
    let conv_prefix = ascii_slug(conversation_id, 12);
    let conv_hash = format!("{:08x}", fnv1a_64(conversation_id.as_bytes()) & 0xffff_ffff);
    let conv_dir = if conv_prefix.is_empty() {
        format!("wt-{conv_hash}")
    } else {
        format!("{conv_prefix}-{conv_hash}")
    };
    Ok(worktrees_root
        .join(format!("{ws_name}-{ws_hash}"))
        .join(conv_dir))
}

fn is_under_root(root: &Path, candidate: &Path) -> bool {
    let root_norm = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let cand_norm = fs::canonicalize(candidate).unwrap_or_else(|_| candidate.to_path_buf());
    cand_norm != root_norm && cand_norm.starts_with(&root_norm)
}

fn ascii_slug(input: &str, max_len: usize) -> String {
    let mut out = String::new();
    let mut prev_dash = true;
    for ch in input.chars() {
        if out.len() >= max_len {
            break;
        }
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    out
}

fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

fn require_non_empty<'a>(
    value: &'a str,
    field: &'static str,
    label: &'static str,
) -> Result<&'a str> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(ServiceError::validation(field, format!("{label} is required")).into());
    }
    Ok(trimmed)
}

fn run_git(cwd: &Path, args: &[&str]) -> Result<Output> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(cwd)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.output().map_err(|err| {
        ServiceError::unavailable("git", format!("failed to execute git binary: {err}")).into()
    })
}

fn is_git_worktree(cwd: &Path) -> bool {
    if !cwd.is_dir() {
        return false;
    }
    run_git(cwd, &["rev-parse", "--is-inside-work-tree"])
        .map(|out| {
            out.status.success() && String::from_utf8_lossy(&out.stdout).trim() == "true"
        })
        .unwrap_or(false)
}

fn git_current_branch(cwd: &Path) -> Option<String> {
    let out = run_git(cwd, &["symbolic-ref", "--quiet", "--short", "HEAD"]).ok()?;
    if out.status.success() {
        let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !name.is_empty() {
            return Some(name);
        }
    }
    let rev = run_git(cwd, &["rev-parse", "--short", "HEAD"]).ok()?;
    rev.status
        .success()
        .then(|| String::from_utf8_lossy(&rev.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
}

fn git_local_branch_exists(cwd: &Path, branch: &str) -> bool {
    let ref_name = format!("refs/heads/{branch}");
    run_git(cwd, &["show-ref", "--verify", "--quiet", &ref_name])
        .map(|out| out.status.success())
        .unwrap_or(false)
}

fn git_dirty_count(cwd: &Path) -> usize {
    let Ok(out) = run_git(cwd, &["status", "--porcelain", "-uall"]) else {
        return 0;
    };
    if !out.status.success() {
        return 0;
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|line| !line.trim().is_empty())
        .count()
}

const MAX_WORKTREEINCLUDE_FILE_BYTES: u64 = 5 * 1024 * 1024;
const MAX_WORKTREEINCLUDE_COPIED_FILES: usize = 32;
const WORKTREEINCLUDE_SKIPPED_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", "build"];

/// Copies untracked local configuration files (e.g. `.env`, `.env.*`,
/// `config/*.local.json`) declared in `<ws_dir>/.worktreeinclude` into the
/// newly created `target_dir` worktree. Symlinks, parent traversals (`..`),
/// oversized files (> 5 MiB), and files that already exist in `target_dir`
/// are strictly skipped.
fn copy_worktreeinclude_files(ws_dir: &Path, target_dir: &Path) {
    let include_path = ws_dir.join(".worktreeinclude");
    let Ok(meta) = fs::symlink_metadata(&include_path) else {
        return;
    };
    if !meta.file_type().is_file() || meta.len() > 64 * 1024 {
        return;
    }
    let Ok(raw) = fs::read_to_string(&include_path) else {
        return;
    };
    let Ok(canon_ws) = fs::canonicalize(ws_dir) else {
        return;
    };

    let mut copied = 0usize;
    for raw_line in raw.lines() {
        if copied >= MAX_WORKTREEINCLUDE_COPIED_FILES {
            break;
        }
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with('!') {
            continue;
        }
        let normalized = trimmed.replace('\\', "/");
        let rel = normalized.strip_prefix("./").unwrap_or(&normalized).trim_matches('/');
        if rel.is_empty() || rel.starts_with('/') {
            continue;
        }
        let segments: Vec<&str> = rel.split('/').filter(|s| !s.is_empty()).collect();
        if segments.is_empty()
            || segments.len() > 8
            || segments.iter().any(|seg| {
                *seg == "."
                    || *seg == ".."
                    || WORKTREEINCLUDE_SKIPPED_DIRS
                        .iter()
                        .any(|skip| skip.eq_ignore_ascii_case(seg))
            })
        {
            continue;
        }

        let mut matches = Vec::new();
        collect_worktreeinclude_matches(ws_dir, &segments, 0, PathBuf::new(), &mut matches);
        for rel_match in matches {
            if copied >= MAX_WORKTREEINCLUDE_COPIED_FILES {
                break;
            }
            let src = ws_dir.join(&rel_match);
            let dst = target_dir.join(&rel_match);
            if dst.exists() {
                continue;
            }
            let Ok(src_meta) = fs::symlink_metadata(&src) else {
                continue;
            };
            if !src_meta.file_type().is_file() || src_meta.len() > MAX_WORKTREEINCLUDE_FILE_BYTES {
                continue;
            }
            let Ok(canon_src) = fs::canonicalize(&src) else {
                continue;
            };
            if !canon_src.starts_with(&canon_ws) {
                continue;
            }
            if let Some(parent) = dst.parent() {
                if fs::create_dir_all(parent).is_err() {
                    continue;
                }
            }
            if fs::copy(&src, &dst).is_ok() {
                copied += 1;
            }
        }
    }
}

fn collect_worktreeinclude_matches(
    current_dir: &Path,
    segments: &[&str],
    idx: usize,
    rel_prefix: PathBuf,
    out: &mut Vec<PathBuf>,
) {
    if idx >= segments.len() || out.len() >= MAX_WORKTREEINCLUDE_COPIED_FILES {
        return;
    }
    let seg = segments[idx];
    let is_last = idx + 1 == segments.len();
    let has_glob = seg.contains('*') || seg.contains('?');

    if !has_glob {
        let next_rel = rel_prefix.join(seg);
        let candidate = current_dir.join(seg);
        let Ok(meta) = fs::symlink_metadata(&candidate) else {
            return;
        };
        if meta.file_type().is_symlink() {
            return;
        }
        if is_last {
            if meta.file_type().is_file() {
                out.push(next_rel);
            }
        } else if meta.file_type().is_dir() {
            collect_worktreeinclude_matches(&candidate, segments, idx + 1, next_rel, out);
        }
        return;
    }

    let Ok(entries) = fs::read_dir(current_dir) else {
        return;
    };
    let mut matched_names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|name| {
            !WORKTREEINCLUDE_SKIPPED_DIRS
                .iter()
                .any(|skip| skip.eq_ignore_ascii_case(name))
                && wildcard_segment_match(seg, name)
        })
        .collect();
    matched_names.sort();

    for name in matched_names {
        if out.len() >= MAX_WORKTREEINCLUDE_COPIED_FILES {
            break;
        }
        let candidate = current_dir.join(&name);
        let Ok(meta) = fs::symlink_metadata(&candidate) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        let next_rel = rel_prefix.join(&name);
        if is_last {
            if meta.file_type().is_file() {
                out.push(next_rel);
            }
        } else if meta.file_type().is_dir() {
            collect_worktreeinclude_matches(&candidate, segments, idx + 1, next_rel, out);
        }
    }
}

fn wildcard_segment_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star_pi, mut star_ti) = (None::<usize>, 0usize);

    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_pi = Some(pi);
            star_ti = ti;
            pi += 1;
        } else if let Some(sp) = star_pi {
            pi = sp + 1;
            star_ti += 1;
            ti = star_ti;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::AppDatabase;
    use tempfile::TempDir;

    fn init_git_repo(dir: &Path) {
        fs::create_dir_all(dir).expect("create repo dir");
        let run = |args: &[&str]| {
            let out = run_git(dir, args).expect("git exec");
            assert!(
                out.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&out.stderr)
            );
        };
        run(&["init", "-b", "main"]);
        run(&["config", "user.email", "test@nonacode.local"]);
        run(&["config", "user.name", "NonaCode Test"]);
        fs::write(dir.join("README.md"), "# Test Repo\n").expect("seed readme");
        run(&["add", "README.md"]);
        run(&["commit", "-m", "initial commit"]);
    }

    #[test]
    fn sanitize_branch_name_generates_slug_and_rejects_unsafe_names() {
        let generated =
            sanitize_worktree_branch_name(None, "Fix Auth Token Refresh!", "9f8e7d6c-1111")
                .expect("generated branch");
        assert_eq!(generated, "nona/fix-auth-token-refresh-9f8e7d");

        let cjk_fallback =
            sanitize_worktree_branch_name(None, "重构登录逻辑", "abcdef12-3456")
                .expect("cjk fallback");
        assert_eq!(cjk_fallback, "nona/session-abcdef");

        let explicit =
            sanitize_worktree_branch_name(Some("feat/isolated-agent"), "Title", "123456")
                .expect("explicit branch");
        assert_eq!(explicit, "feat/isolated-agent");

        assert!(sanitize_worktree_branch_name(Some("--upload-pack=evil"), "T", "1").is_err());
        assert!(sanitize_worktree_branch_name(Some("bad..branch"), "T", "1").is_err());
        assert!(sanitize_worktree_branch_name(Some("bad branch"), "T", "1").is_err());
    }

    #[test]
    fn worktree_lifecycle_provisions_isolates_guards_dirty_and_cleans_up_on_delete() {
        let tmp = TempDir::new().expect("tempdir");
        let data_dir = tmp.path().join("data");
        let repo_dir = tmp.path().join("repo");
        init_git_repo(&repo_dir);
        let ws_str = repo_dir.to_string_lossy().into_owned();

        let db = AppDatabase::open_at(data_dir).expect("open db");
        let store = ConversationCatalogStore::new(db.chat_history_path());

        let created = db
            .with_chat_history_mut(|conn| store.create(conn, &ws_str, Some("Refactor Parser")))
            .expect("create conversation");

        // 1. Default mode is lightweight `local` checkout.
        let initial = db
            .with_chat_history_read(|conn| store.get_git_binding(conn, &ws_str, &created.id))
            .expect("get initial binding");
        assert_eq!(initial.mode, "local");
        assert!(initial.git_available);
        assert_eq!(initial.active_path, ws_str);
        assert_eq!(initial.branch_name.as_deref(), Some("main"));

        // 2. Provision isolated Git worktree.
        let provisioned = db
            .with_chat_history_mut(|conn| {
                store.provision_worktree(conn, &ws_str, &created.id, None)
            })
            .expect("provision worktree");
        assert_eq!(provisioned.mode, "worktree");
        assert!(provisioned.exists_on_disk);
        let wt_path = PathBuf::from(provisioned.worktree_path.as_ref().expect("wt path"));
        assert!(wt_path.is_dir());
        assert!(wt_path.join("README.md").is_file());
        assert!(provisioned
            .branch_name
            .as_deref()
            .unwrap_or_default()
            .starts_with("nona/refactor-parser-"));

        // Effective CWD & active workspace inspect root resolve to the isolated worktree.
        let resolved = db
            .with_chat_history_read(|conn| {
                Ok(resolve_effective_conversation_cwd(conn, &ws_str, &created.id))
            })
            .expect("resolve effective cwd");
        assert_eq!(
            resolved.map(|(p, _)| p),
            Some(wt_path.to_string_lossy().into_owned())
        );
        assert_eq!(
            resolve_active_workspace_inspect_root(&db, &ws_str),
            Some(wt_path.to_string_lossy().into_owned())
        );

        // 3. Modify file inside worktree -> main workspace stays clean, release(force=false) rejects.
        fs::write(wt_path.join("agent_edit.rs"), "pub fn run() {}\n").expect("write dirty file");
        assert!(!repo_dir.join("agent_edit.rs").exists());

        let dirty_err = db
            .with_chat_history_mut(|conn| {
                store.release_worktree(conn, &ws_str, &created.id, false)
            })
            .expect_err("dirty worktree should require force");
        assert!(dirty_err.to_string().contains("WORKTREE_DIRTY"));

        // 4. Force release removes worktree and switches back to `local`.
        let released = db
            .with_chat_history_mut(|conn| store.release_worktree(conn, &ws_str, &created.id, true))
            .expect("force release worktree");
        assert_eq!(released.mode, "local");
        assert_eq!(released.active_path, ws_str);
        assert!(!wt_path.exists());
        assert_eq!(resolve_active_workspace_inspect_root(&db, &ws_str), None);

        // 5. Provision again and delete conversation -> clean managed worktree is auto-removed.
        let reprovisioned = db
            .with_chat_history_mut(|conn| {
                store.provision_worktree(conn, &ws_str, &created.id, Some("nona/auto-clean"))
            })
            .expect("reprovision");
        let wt2 = PathBuf::from(reprovisioned.worktree_path.expect("wt2"));
        assert!(wt2.is_dir());

        db.with_chat_history_mut(|conn| store.delete(conn, &ws_str, &created.id))
            .expect("delete conversation");
        assert!(!wt2.exists());
    }

    #[test]
    fn worktreeinclude_syncs_opted_in_env_globs_and_merge_worktree_lands_or_aborts_on_conflict() {
        let tmp = TempDir::new().expect("tempdir");
        let data_dir = tmp.path().join("data");
        let repo_dir = tmp.path().join("repo");
        init_git_repo(&repo_dir);

        // Commit `.gitignore` + `.worktreeinclude`, then add untracked `.env` files.
        fs::write(
            repo_dir.join(".gitignore"),
            ".env\n.env.*\nconfig/*.local.json\n",
        )
        .expect("write gitignore");
        fs::write(
            repo_dir.join(".worktreeinclude"),
            "# Copy local secrets into isolated agent worktrees\n.env\n.env.*\nconfig/*.local.json\n../outside.txt\n",
        )
        .expect("write worktreeinclude");
        assert!(run_git(&repo_dir, &["add", ".gitignore", ".worktreeinclude"])
            .unwrap()
            .status
            .success());
        assert!(run_git(&repo_dir, &["commit", "-m", "chore: add worktreeinclude"])
            .unwrap()
            .status
            .success());

        fs::write(repo_dir.join(".env"), "API_URL=http://127.0.0.1:8787\n").expect("write .env");
        fs::write(repo_dir.join(".env.local"), "FEATURE_X=1\n").expect("write .env.local");
        fs::create_dir_all(repo_dir.join("config")).expect("create config dir");
        fs::write(repo_dir.join("config/dev.local.json"), "{\"port\":3000}\n")
            .expect("write nested local json");
        fs::write(tmp.path().join("outside.txt"), "secret\n").expect("write outside");

        let ws_str = repo_dir.to_string_lossy().into_owned();
        let db = AppDatabase::open_at(data_dir).expect("open db");
        let store = ConversationCatalogStore::new(db.chat_history_path());
        let conv = db
            .with_chat_history_mut(|conn| store.create(conn, &ws_str, Some("Feature Merge")))
            .expect("create conv");

        let provisioned = db
            .with_chat_history_mut(|conn| store.provision_worktree(conn, &ws_str, &conv.id, None))
            .expect("provision");
        let wt_path = PathBuf::from(provisioned.worktree_path.expect("wt path"));

        // `.worktreeinclude` files are copied, traversal is blocked, and tracked files are untouched.
        assert_eq!(
            fs::read_to_string(wt_path.join(".env")).expect("copied .env"),
            "API_URL=http://127.0.0.1:8787\n"
        );
        assert_eq!(
            fs::read_to_string(wt_path.join(".env.local")).expect("copied .env.local"),
            "FEATURE_X=1\n"
        );
        assert_eq!(
            fs::read_to_string(wt_path.join("config/dev.local.json")).expect("copied nested"),
            "{\"port\":3000}\n"
        );

        // Agent edits an untracked + tracked file inside worktree (leaving gitignored .env untracked/ignored).
        fs::write(wt_path.join("feature.rs"), "pub fn answer() -> i32 { 42 }\n")
            .expect("write feature.rs");
        fs::write(repo_dir.join("dirty_local.txt"), "uncommitted main edit\n")
            .expect("dirty main");

        // Dirty main workspace blocks merge safely.
        let dirty_main_err = db
            .with_chat_history_mut(|conn| store.merge_worktree(conn, &ws_str, &conv.id))
            .expect_err("dirty main workspace must reject merge");
        assert!(dirty_main_err.to_string().contains("LOCAL_CHECKOUT_DIRTY"));
        fs::remove_file(repo_dir.join("dirty_local.txt")).expect("clean main");

        // Clean merge auto-commits worktree edits, merges into `main`, and releases the worktree!
        let merged = db
            .with_chat_history_mut(|conn| store.merge_worktree(conn, &ws_str, &conv.id))
            .expect("clean merge");
        assert_eq!(merged.mode, "local");
        assert_eq!(merged.branch_name.as_deref(), Some("main"));
        assert!(!wt_path.exists());
        assert_eq!(
            fs::read_to_string(repo_dir.join("feature.rs")).expect("merged feature.rs on main"),
            "pub fn answer() -> i32 { 42 }\n"
        );

        // Conflict test: conflicting edits on `README.md` abort cleanly without destroying worktree.
        let conv2 = db
            .with_chat_history_mut(|conn| store.create(conn, &ws_str, Some("Conflict Session")))
            .expect("create conv2");
        let wt2_dto = db
            .with_chat_history_mut(|conn| store.provision_worktree(conn, &ws_str, &conv2.id, None))
            .expect("provision conv2");
        let wt2_path = PathBuf::from(wt2_dto.worktree_path.expect("wt2 path"));

        fs::write(repo_dir.join("README.md"), "# Main Diverged\n").expect("edit main readme");
        assert!(run_git(&repo_dir, &["add", "README.md"]).unwrap().status.success());
        assert!(run_git(&repo_dir, &["commit", "-m", "main diverge"])
            .unwrap()
            .status
            .success());

        fs::write(wt2_path.join("README.md"), "# Worktree Diverged\n").expect("edit wt2 readme");
        let conflict_err = db
            .with_chat_history_mut(|conn| store.merge_worktree(conn, &ws_str, &conv2.id))
            .expect_err("conflicting edits should return MERGE_CONFLICT");
        assert!(conflict_err.to_string().contains("MERGE_CONFLICT"));
        // Main workspace was rolled back via `merge --abort` and worktree remains intact!
        assert_eq!(git_dirty_count(&repo_dir), 0);
        assert!(wt2_path.is_dir());
    }
}
