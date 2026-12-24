//! Real workspace-scoped tool executor for the chat streaming agent loop.
//!
//! Replaces the earlier deterministic fixture stub with bounded, symlink-safe
//! implementations backed by `WorkspacePathScope`, `workspace_files::fs_util`,
//! `gix`, and cancellable `tokio::process::Command`.
//!
//! Every failure returns a structured JSON `{"error": "..."}` body so the
//! streaming loop can record a `PersistedToolResultKind::Error` and return an
//! actionable tool result to the model without panicking or tearing down the
//! session.

use std::{
    collections::{BTreeMap, VecDeque},
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

use gix::{bstr::ByteSlice, status::UntrackedFiles};
use serde_json::{json, Map, Value};
use tokio::{io::AsyncReadExt, process::Command, sync::watch};

use crate::services::{
    provider_api::ProviderToolCall,
    security::path_scope::WorkspacePathScope,
    workspace_files::fs_util::{
        classify_no_follow, create_new_dir, create_new_file, is_link_like, is_staging_name,
        no_follow_metadata, NoFollowKind, atomic_write,
    },
};

const DEFAULT_INSPECT_MAX_DEPTH: usize = 3;
const MAX_INSPECT_DEPTH: usize = 6;
const DEFAULT_INSPECT_MAX_ENTRIES: usize = 100;
const MAX_INSPECT_ENTRIES: usize = 300;

const DEFAULT_READ_MAX_BYTES: usize = 64 * 1024;
const MAX_READ_BYTES: usize = 256 * 1024;
const MAX_WRITE_BYTES: usize = 1024 * 1024;

const MAX_REPO_CHANGED_FILES: usize = 50;

const DEFAULT_EXEC_TIMEOUT_MS: u64 = 30_000;
const MIN_EXEC_TIMEOUT_MS: u64 = 1_000;
const MAX_EXEC_TIMEOUT_MS: u64 = 120_000;
const MAX_EXEC_STREAM_BYTES: usize = 32 * 1024;
const EXEC_DRAIN_GRACE_MS: u64 = 500;

const SKIPPED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".turbo",
    "__pycache__",
    ".venv",
];

/// Execute one model tool call inside `workspace_path`, respecting cooperative
/// cancellation via `cancel_rx`.
pub(crate) async fn execute_tool(
    workspace_path: &str,
    call: &ProviderToolCall,
    cancel_rx: watch::Receiver<bool>,
) -> String {
    let args = match parse_arguments(&call.arguments) {
        Ok(map) => map,
        Err(message) => return error_json(&message),
    };

    let body = match call.name.as_str() {
        "workspace.inspect" => {
            let workspace = workspace_path.to_string();
            run_blocking(move || run_workspace_inspect(&workspace, &args)).await
        }
        "filesystem.read" => {
            let workspace = workspace_path.to_string();
            run_blocking(move || run_filesystem_read(&workspace, &args)).await
        }
        "filesystem.write" => {
            let workspace = workspace_path.to_string();
            run_blocking(move || run_filesystem_write(&workspace, &args)).await
        }
        "repository.inspect" => {
            let workspace = workspace_path.to_string();
            run_blocking(move || run_repository_inspect(&workspace, &args)).await
        }
        "terminal.exec" => run_terminal_exec(workspace_path, &args, cancel_rx).await,
        "network.request" => {
            json!({ "error": "network.request backend executor is not enabled in this build" })
        }
        "mcp.call" => {
            json!({ "error": "mcp.call live transport executor is not enabled in this build" })
        }
        other => json!({
            "error": format!("tool is not implemented by the executor: {other}"),
        }),
    };

    serde_json::to_string(&body)
        .unwrap_or_else(|_| r#"{"error":"result serialization failed"}"#.to_string())
}

async fn run_blocking<F>(task: F) -> Value
where
    F: FnOnce() -> Result<Value, String> + Send + 'static,
{
    match tokio::task::spawn_blocking(task).await {
        Ok(Ok(value)) => value,
        Ok(Err(message)) => json!({ "error": message }),
        Err(_) => json!({ "error": "tool execution worker terminated unexpectedly" }),
    }
}

fn error_json(message: &str) -> String {
    serde_json::to_string(&json!({ "error": message }))
        .unwrap_or_else(|_| r#"{"error":"tool execution failed"}"#.to_string())
}

fn parse_arguments(raw: &str) -> Result<Map<String, Value>, String> {
    if raw.trim().is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str::<Value>(raw) {
        Ok(Value::Object(map)) => Ok(map),
        Ok(_) => Err("tool arguments must be a JSON object".to_string()),
        Err(err) => Err(format!("invalid tool arguments JSON: {err}")),
    }
}

fn open_scope(workspace_path: &str) -> Result<WorkspacePathScope, String> {
    WorkspacePathScope::new(workspace_path).map_err(|err| format!("invalid workspace path: {err}"))
}

/// Normalize a caller-supplied relative (or workspace-prefixed absolute) path
/// into safe path segments, rejecting `..`, NUL bytes, Windows drive prefixes,
/// and absolute paths outside the workspace.
fn parse_workspace_segments(
    scope: &WorkspacePathScope,
    raw_workspace: &str,
    raw_path: &str,
) -> Result<Vec<String>, String> {
    let trimmed = raw_path.trim();
    if trimmed.contains('\0') {
        return Err("path must not contain NUL bytes".to_string());
    }
    if trimmed.is_empty() || trimmed == "." {
        return Ok(Vec::new());
    }

    let candidate_rel: String = if Path::new(trimmed).is_absolute() {
        let candidate = Path::new(trimmed);
        if let Ok(stripped) = candidate.strip_prefix(scope.root()) {
            stripped.to_string_lossy().into_owned()
        } else if !raw_workspace.trim().is_empty() {
            if let Ok(stripped) = candidate.strip_prefix(Path::new(raw_workspace)) {
                stripped.to_string_lossy().into_owned()
            } else {
                return Err("path must be inside the workspace".to_string());
            }
        } else {
            return Err("path must be inside the workspace".to_string());
        }
    } else {
        let bytes = trimmed.as_bytes();
        if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
            return Err("path must be relative to the workspace".to_string());
        }
        trimmed.to_string()
    };

    let mut segments = Vec::new();
    for piece in candidate_rel.split(['/', '\\']) {
        if piece.is_empty() || piece == "." {
            continue;
        }
        if piece == ".." {
            return Err("parent traversal ('..') is not allowed".to_string());
        }
        let bytes = piece.as_bytes();
        if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
            return Err("drive-qualified path segments are not allowed".to_string());
        }
        segments.push(piece.to_string());
    }
    Ok(segments)
}

/// Resolve an existing path under `scope.root()` segment by segment without
/// following symlinks, then verify canonical containment as defense in depth.
fn resolve_existing_no_follow(
    scope: &WorkspacePathScope,
    segments: &[String],
) -> Result<PathBuf, String> {
    let mut current = scope.root().to_path_buf();
    for segment in segments {
        current.push(segment);
        let meta = no_follow_metadata(&current, "workspace_entry")
            .map_err(|_| format!("path not found: {}", segments.join("/")))?;
        if is_link_like(&meta) {
            return Err("symlinks are not permitted in workspace tool paths".to_string());
        }
    }
    let canonical = fs::canonicalize(&current)
        .map_err(|err| format!("failed to canonicalize path: {err}"))?;
    if canonical.strip_prefix(scope.root()).is_err() {
        return Err("resolved path escapes the workspace root".to_string());
    }
    Ok(current)
}

fn run_workspace_inspect(workspace_path: &str, args: &Map<String, Value>) -> Result<Value, String> {
    let scope = open_scope(workspace_path)?;
    let raw_subpath = args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or(".");
    let segments = parse_workspace_segments(&scope, workspace_path, raw_subpath)?;
    let inspect_root = resolve_existing_no_follow(&scope, &segments)?;
    let root_meta = no_follow_metadata(&inspect_root, "workspace_entry")
        .map_err(|err| format!("failed to inspect directory: {err}"))?;
    if classify_no_follow(&root_meta) != NoFollowKind::Directory {
        return Err("workspace.inspect target must be a directory".to_string());
    }

    let max_depth = args
        .get("maxDepth")
        .and_then(Value::as_u64)
        .map(|v| (v as usize).clamp(1, MAX_INSPECT_DEPTH))
        .unwrap_or(DEFAULT_INSPECT_MAX_DEPTH);
    let max_entries = args
        .get("maxEntries")
        .and_then(Value::as_u64)
        .map(|v| (v as usize).clamp(1, MAX_INSPECT_ENTRIES))
        .unwrap_or(DEFAULT_INSPECT_MAX_ENTRIES);

    let mut entries = Vec::new();
    let mut extensions: BTreeMap<String, usize> = BTreeMap::new();
    let mut file_count = 0usize;
    let mut dir_count = 0usize;
    let mut truncated = false;

    let mut queue: VecDeque<(PathBuf, String, usize)> = VecDeque::new();
    let base_prefix = segments.join("/");
    queue.push_back((inspect_root, base_prefix.clone(), 0));

    while let Some((dir_path, rel_prefix, depth)) = queue.pop_front() {
        if depth >= max_depth {
            continue;
        }
        let read_dir = match fs::read_dir(&dir_path) {
            Ok(iter) => iter,
            Err(_) => continue,
        };
        let mut children: Vec<(String, PathBuf)> = read_dir
            .filter_map(|entry| entry.ok())
            .filter_map(|entry| {
                let name = entry.file_name().to_str()?.to_string();
                Some((name, entry.path()))
            })
            .collect();
        children.sort_by(|a, b| a.0.cmp(&b.0));

        for (name, child_path) in children {
            if is_staging_name(&name) {
                continue;
            }
            let Ok(meta) = fs::symlink_metadata(&child_path) else {
                continue;
            };
            if is_link_like(&meta) {
                continue;
            }
            let is_dir = meta.is_dir();
            if is_dir && SKIPPED_DIRS.contains(&name.as_str()) {
                continue;
            }
            if entries.len() >= max_entries {
                truncated = true;
                break;
            }
            let rel_path = if rel_prefix.is_empty() {
                name.clone()
            } else {
                format!("{rel_prefix}/{name}")
            };
            if is_dir {
                dir_count += 1;
                entries.push(json!({
                    "path": rel_path,
                    "kind": "dir",
                }));
                if depth + 1 < max_depth {
                    queue.push_back((child_path, rel_path, depth + 1));
                }
            } else {
                file_count += 1;
                if let Some(ext) = Path::new(&name).extension().and_then(|e| e.to_str()) {
                    *extensions.entry(ext.to_ascii_lowercase()).or_insert(0) += 1;
                }
                entries.push(json!({
                    "path": rel_path,
                    "kind": "file",
                    "sizeBytes": meta.len(),
                }));
            }
        }
        if truncated {
            break;
        }
    }

    let is_git_repository = gix::discover(scope.root()).is_ok();
    Ok(json!({
        "workspacePath": scope.root().to_string_lossy(),
        "inspectedPath": if base_prefix.is_empty() { "." } else { &base_prefix },
        "isGitRepository": is_git_repository,
        "fileCount": file_count,
        "dirCount": dir_count,
        "truncated": truncated,
        "extensions": extensions,
        "entries": entries,
    }))
}

fn run_filesystem_read(workspace_path: &str, args: &Map<String, Value>) -> Result<Value, String> {
    let scope = open_scope(workspace_path)?;
    let raw_path = args
        .get("path")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "filesystem.read requires a non-empty 'path' argument".to_string())?;
    let segments = parse_workspace_segments(&scope, workspace_path, raw_path)?;
    if segments.is_empty() {
        return Err("filesystem.read path must target a file, not the workspace root".to_string());
    }
    let target = resolve_existing_no_follow(&scope, &segments)?;
    let meta = no_follow_metadata(&target, "workspace_document")
        .map_err(|_| format!("file not found: {}", segments.join("/")))?;
    if classify_no_follow(&meta) != NoFollowKind::File {
        return Err("filesystem.read target must be a regular file".to_string());
    }

    let max_bytes = args
        .get("maxBytes")
        .and_then(Value::as_u64)
        .map(|v| (v as usize).clamp(1, MAX_READ_BYTES))
        .unwrap_or(DEFAULT_READ_MAX_BYTES);

    let mut file = File::open(&target).map_err(|err| format!("failed to open file: {err}"))?;
    let opened = file
        .metadata()
        .map_err(|err| format!("failed to inspect opened file: {err}"))?;
    if !opened.is_file() {
        return Err("filesystem.read target must be a regular file".to_string());
    }
    let total_bytes = opened.len();

    let mut buffer = Vec::new();
    Read::by_ref(&mut file)
        .take((max_bytes + 1) as u64)
        .read_to_end(&mut buffer)
        .map_err(|err| format!("failed to read file: {err}"))?;

    let truncated = buffer.len() > max_bytes;
    if truncated {
        buffer.truncate(max_bytes);
        trim_incomplete_utf8_tail(&mut buffer);
    }
    if buffer.contains(&0) {
        return Err("binary file cannot be read as UTF-8 text".to_string());
    }
    let content = String::from_utf8(buffer)
        .map_err(|_| "file is not valid UTF-8 text".to_string())?;

    Ok(json!({
        "path": segments.join("/"),
        "bytesRead": content.len(),
        "totalBytes": total_bytes,
        "truncated": truncated,
        "content": content,
    }))
}

fn trim_incomplete_utf8_tail(bytes: &mut Vec<u8>) {
    // At most 3 trailing bytes can belong to a truncated multi-byte UTF-8 char.
    for cut in 0..=3usize.min(bytes.len()) {
        let candidate = &bytes[..bytes.len() - cut];
        if std::str::from_utf8(candidate).is_ok() {
            bytes.truncate(candidate.len());
            return;
        }
    }
}

fn run_filesystem_write(workspace_path: &str, args: &Map<String, Value>) -> Result<Value, String> {
    let scope = open_scope(workspace_path)?;
    let raw_path = args
        .get("path")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "filesystem.write requires a non-empty 'path' argument".to_string())?;
    let content = args
        .get("content")
        .and_then(Value::as_str)
        .ok_or_else(|| "filesystem.write requires a string 'content' argument".to_string())?;
    if content.len() > MAX_WRITE_BYTES {
        return Err(format!(
            "content exceeds maximum write size of {MAX_WRITE_BYTES} bytes"
        ));
    }
    let create_directories = args
        .get("createDirectories")
        .and_then(Value::as_bool)
        .unwrap_or(true);

    let segments = parse_workspace_segments(&scope, workspace_path, raw_path)?;
    if segments.is_empty() {
        return Err("filesystem.write cannot overwrite the workspace root".to_string());
    }

    let (file_name, parent_segments) = segments
        .split_last()
        .ok_or_else(|| "filesystem.write requires a target file path".to_string())?;
    if is_staging_name(file_name) {
        return Err("cannot write to an internal staging filename".to_string());
    }

    let mut current = scope.root().to_path_buf();
    for segment in parent_segments {
        current.push(segment);
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                if is_link_like(&meta) {
                    return Err("symlinks are not permitted in workspace tool paths".to_string());
                }
                if !meta.is_dir() {
                    return Err(format!(
                        "parent path component '{segment}' is not a directory"
                    ));
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                if !create_directories {
                    return Err(format!("parent directory does not exist: {segment}"));
                }
                create_new_dir(&current)
                    .map_err(|e| format!("failed to create parent directory: {e}"))?;
            }
            Err(err) => return Err(format!("failed to inspect parent directory: {err}")),
        }
    }

    let target = current.join(file_name);
    let created = match fs::symlink_metadata(&target) {
        Ok(meta) => {
            if classify_no_follow(&meta) != NoFollowKind::File {
                return Err(
                    "target path exists and is not a regular file (directories and symlinks cannot be overwritten)".to_string(),
                );
            }
            false
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            create_new_file(&target)
                .map_err(|e| format!("failed to create workspace file: {e}"))?;
            true
        }
        Err(err) => return Err(format!("failed to inspect target path: {err}")),
    };

    atomic_write(&target, content.as_bytes())
        .map_err(|err| format!("failed to write workspace file: {err}"))?;

    Ok(json!({
        "path": segments.join("/"),
        "bytesWritten": content.len(),
        "created": created,
        "status": "written",
    }))
}

fn run_repository_inspect(
    workspace_path: &str,
    args: &Map<String, Value>,
) -> Result<Value, String> {
    let scope = open_scope(workspace_path)?;
    let raw_subpath = args.get("path").and_then(Value::as_str).unwrap_or(".");
    let segments = parse_workspace_segments(&scope, workspace_path, raw_subpath)?;
    let inspect_path = resolve_existing_no_follow(&scope, &segments)?;

    let repo = match gix::discover(&inspect_path) {
        Ok(repo) => repo,
        Err(_) => {
            return Ok(json!({
                "workspacePath": scope.root().to_string_lossy(),
                "isGitRepository": false,
                "branch": Value::Null,
                "headCommit": Value::Null,
                "changedFiles": [],
                "truncated": false,
            }));
        }
    };

    let branch = repo
        .head_name()
        .ok()
        .flatten()
        .map(|name| name.shorten().to_str_lossy().into_owned())
        .unwrap_or_else(|| "HEAD".to_string());
    let head_commit = repo
        .head_commit()
        .ok()
        .map(|commit| commit.id.to_hex().to_string());

    let mut changed_files: Vec<Value> = Vec::new();
    let mut truncated = false;

    if let Ok(platform) = repo.status(gix::progress::Discard) {
        if let Ok(iter) = platform
            .untracked_files(UntrackedFiles::Files)
            .into_index_worktree_iter(std::iter::empty())
        {
            for item in iter {
                let Ok(item) = item else {
                    continue;
                };
                if changed_files.len() >= MAX_REPO_CHANGED_FILES {
                    truncated = true;
                    break;
                }
                let (rel_path, status_label) = match item {
                    gix::status::index_worktree::Item::Modification {
                        rela_path, status, ..
                    } => {
                        let label = match status {
                            gix::status::plumbing::index_as_worktree::EntryStatus::Conflict { .. } => {
                                "conflicted"
                            }
                            gix::status::plumbing::index_as_worktree::EntryStatus::Change(
                                gix::status::plumbing::index_as_worktree::Change::Removed,
                            ) => "deleted",
                            _ => "modified",
                        };
                        (rela_path.to_str_lossy().into_owned(), label)
                    }
                    gix::status::index_worktree::Item::DirectoryContents { entry, .. } => {
                        (entry.rela_path.to_str_lossy().into_owned(), "untracked")
                    }
                    gix::status::index_worktree::Item::Rewrite { dirwalk_entry, .. } => {
                        (dirwalk_entry.rela_path.to_str_lossy().into_owned(), "renamed")
                    }
                };
                changed_files.push(json!({
                    "path": rel_path,
                    "status": status_label,
                }));
            }
        }
    }

    Ok(json!({
        "workspacePath": scope.root().to_string_lossy(),
        "isGitRepository": true,
        "branch": branch,
        "headCommit": head_commit,
        "changedFiles": changed_files,
        "truncated": truncated,
    }))
}

async fn run_terminal_exec(
    workspace_path: &str,
    args: &Map<String, Value>,
    mut cancel_rx: watch::Receiver<bool>,
) -> Value {
    let command = match args
        .get("command")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(cmd) => cmd.to_string(),
        None => return json!({ "error": "terminal.exec requires a non-empty 'command' argument" }),
    };

    let scope = match open_scope(workspace_path) {
        Ok(scope) => scope,
        Err(message) => return json!({ "error": message }),
    };

    let exec_cwd = match args.get("cwd").and_then(Value::as_str) {
        Some(raw_cwd) if !raw_cwd.trim().is_empty() => {
            let segments = match parse_workspace_segments(&scope, workspace_path, raw_cwd) {
                Ok(segments) => segments,
                Err(message) => return json!({ "error": message }),
            };
            let resolved = match resolve_existing_no_follow(&scope, &segments) {
                Ok(path) => path,
                Err(message) => return json!({ "error": message }),
            };
            match no_follow_metadata(&resolved, "workspace_entry") {
                Ok(meta) if classify_no_follow(&meta) == NoFollowKind::Directory => resolved,
                _ => return json!({ "error": "terminal.exec cwd must be an existing directory" }),
            }
        }
        _ => scope.root().to_path_buf(),
    };

    let timeout_ms = args
        .get("timeoutMs")
        .and_then(Value::as_u64)
        .map(|v| v.clamp(MIN_EXEC_TIMEOUT_MS, MAX_EXEC_TIMEOUT_MS))
        .unwrap_or(DEFAULT_EXEC_TIMEOUT_MS);

    if *cancel_rx.borrow() {
        return json!({
            "command": command,
            "exitCode": Value::Null,
            "stdout": "",
            "stderr": "",
            "timedOut": false,
            "cancelled": true,
            "truncated": false,
            "error": "command cancelled",
        });
    }

    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(&command);
        c
    } else {
        let mut c = Command::new("sh");
        c.arg("-c").arg(&command);
        c
    };
    cmd.current_dir(&exec_cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(err) => {
            return json!({
                "command": command,
                "error": format!("failed to start command: {err}"),
            });
        }
    };

    let stdout_handle = child
        .stdout
        .take()
        .map(|pipe| tokio::spawn(read_bounded_pipe(pipe, MAX_EXEC_STREAM_BYTES)));
    let stderr_handle = child
        .stderr
        .take()
        .map(|pipe| tokio::spawn(read_bounded_pipe(pipe, MAX_EXEC_STREAM_BYTES)));

    let mut timed_out = false;
    let mut cancelled = false;
    let mut exit_code: Option<i32> = None;

    let sleep = tokio::time::sleep(Duration::from_millis(timeout_ms));
    tokio::pin!(sleep);

    tokio::select! {
        status = child.wait() => {
            if let Ok(status) = status {
                exit_code = status.code();
            }
        }
        _ = &mut sleep => {
            timed_out = true;
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
        _ = wait_cancelled(&mut cancel_rx) => {
            cancelled = true;
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
    }

    let (stdout, stdout_truncated) = join_pipe_reader(stdout_handle).await;
    let (stderr, stderr_truncated) = join_pipe_reader(stderr_handle).await;
    let truncated = stdout_truncated || stderr_truncated;

    let mut payload = json!({
        "command": command,
        "exitCode": exit_code,
        "stdout": stdout,
        "stderr": stderr,
        "timedOut": timed_out,
        "cancelled": cancelled,
        "truncated": truncated,
    });
    if cancelled {
        payload["error"] = json!("command cancelled");
    } else if timed_out {
        payload["error"] = json!(format!("command timed out after {timeout_ms}ms"));
    }
    payload
}

async fn wait_cancelled(cancel_rx: &mut watch::Receiver<bool>) {
    loop {
        if *cancel_rx.borrow_and_update() {
            return;
        }
        if cancel_rx.changed().await.is_err() {
            // Sender dropped without setting true; park forever rather than
            // spuriously treating sender drop as cancellation.
            std::future::pending::<()>().await;
        }
    }
}

async fn read_bounded_pipe<R: tokio::io::AsyncRead + Unpin>(
    mut reader: R,
    limit: usize,
) -> (String, bool) {
    let mut collected = Vec::new();
    let mut truncated = false;
    let mut chunk = [0u8; 4096];
    loop {
        match reader.read(&mut chunk).await {
            Ok(0) => break,
            Ok(n) => {
                if collected.len() < limit {
                    let remaining = limit - collected.len();
                    let take = remaining.min(n);
                    collected.extend_from_slice(&chunk[..take]);
                    if take < n {
                        truncated = true;
                    }
                } else {
                    truncated = true;
                }
            }
            Err(_) => break,
        }
    }
    if truncated {
        trim_incomplete_utf8_tail(&mut collected);
    }
    (String::from_utf8_lossy(&collected).into_owned(), truncated)
}

async fn join_pipe_reader(
    handle: Option<tokio::task::JoinHandle<(String, bool)>>,
) -> (String, bool) {
    let Some(handle) = handle else {
        return (String::new(), false);
    };
    match tokio::time::timeout(Duration::from_millis(EXEC_DRAIN_GRACE_MS), handle).await {
        Ok(Ok(result)) => result,
        _ => (String::new(), false),
    }
}
