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
    collections::{BTreeMap, HashMap, VecDeque},
    fs::{self, File},
    io::Read,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

use futures_util::StreamExt;
use gix::{bstr::ByteSlice, status::UntrackedFiles};
use serde_json::{json, Map, Value};
use tokio::{io::AsyncReadExt, process::Command, sync::watch};
use url::Url;

use crate::services::{
    mcp_server::stdio_client::{call_stdio_tool, McpStdioServerSpec},
    provider_api::ProviderToolCall,
    security::path_scope::WorkspacePathScope,
    workspace_files::fs_util::{
        atomic_write, classify_no_follow, create_new_dir, create_new_file, is_link_like,
        is_staging_name, no_follow_metadata, NoFollowKind,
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

const DEFAULT_NET_TIMEOUT_MS: u64 = 15_000;
const MAX_NET_TIMEOUT_MS: u64 = 30_000;
const MAX_NET_BODY_BYTES: usize = 64 * 1024;
const MAX_NET_REDIRECTS: usize = 3;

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

/// Frozen per-run snapshot of running stdio MCP servers and tool-to-server
/// routes discovered from `ToolCatalogStore`.
#[derive(Debug, Clone, Default)]
pub(crate) struct McpExecutionContext {
    pub(crate) stdio_servers: HashMap<String, McpStdioServerSpec>,
    pub(crate) tool_routes: HashMap<String, String>,
}

/// Execute one model tool call inside `workspace_path` with an empty MCP
/// context (convenience wrapper used by isolated unit tests).
#[cfg(test)]
pub(crate) async fn execute_tool(
    workspace_path: &str,
    call: &ProviderToolCall,
    cancel_rx: watch::Receiver<bool>,
) -> String {
    execute_tool_with_context(workspace_path, call, &McpExecutionContext::default(), cancel_rx)
        .await
}

/// Execute one model tool call inside `workspace_path`, using `mcp_context`
/// for live stdio MCP invocations and respecting cooperative cancellation via
/// `cancel_rx`.
pub(crate) async fn execute_tool_with_context(
    workspace_path: &str,
    call: &ProviderToolCall,
    mcp_context: &McpExecutionContext,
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
        "network.request" => run_network_request(&args, cancel_rx).await,
        "mcp.call" => run_mcp_call(workspace_path, &args, mcp_context, cancel_rx).await,
        other => {
            if let Some(server_id) = mcp_context.tool_routes.get(other) {
                run_mcp_server_tool(
                    workspace_path,
                    server_id,
                    other,
                    Value::Object(args),
                    mcp_context,
                    cancel_rx,
                )
                .await
            } else {
                json!({
                    "error": format!("tool is not implemented by the executor: {other}"),
                })
            }
        }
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

const DEFAULT_GREP_MAX_MATCHES: usize = 50;
const MAX_GREP_MATCHES: usize = 200;
const MAX_GREP_FILE_BYTES: u64 = 512 * 1024;
const MAX_GREP_FILES_SCANNED: usize = 1_000;
const MAX_GREP_PREVIEW_CHARS: usize = 240;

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

    let glob_pattern = args
        .get("glob")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty());

    let default_depth = if query.is_some() || glob_pattern.is_some() {
        MAX_INSPECT_DEPTH
    } else {
        DEFAULT_INSPECT_MAX_DEPTH
    };
    let max_depth = args
        .get("maxDepth")
        .and_then(Value::as_u64)
        .map(|v| (v as usize).clamp(1, MAX_INSPECT_DEPTH))
        .unwrap_or(default_depth);
    let base_prefix = segments.join("/");

    if let Some(query_text) = query {
        let case_sensitive = args
            .get("caseSensitive")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let max_matches = args
            .get("maxMatches")
            .and_then(Value::as_u64)
            .map(|v| (v as usize).clamp(1, MAX_GREP_MATCHES))
            .unwrap_or(DEFAULT_GREP_MAX_MATCHES);
        return run_workspace_grep(
            &scope,
            &inspect_root,
            &base_prefix,
            query_text,
            glob_pattern,
            case_sensitive,
            max_depth,
            max_matches,
        );
    }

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
            let rel_path = if rel_prefix.is_empty() {
                name.clone()
            } else {
                format!("{rel_prefix}/{name}")
            };
            if is_dir {
                if glob_pattern.is_none() {
                    if entries.len() >= max_entries {
                        truncated = true;
                        break;
                    }
                    dir_count += 1;
                    entries.push(json!({
                        "path": rel_path,
                        "kind": "dir",
                    }));
                }
                if depth + 1 < max_depth {
                    queue.push_back((child_path, rel_path, depth + 1));
                }
            } else {
                if let Some(pattern) = glob_pattern {
                    if !matches_glob_filter(pattern, &rel_path, &name) {
                        continue;
                    }
                }
                if entries.len() >= max_entries {
                    truncated = true;
                    break;
                }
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

#[allow(clippy::too_many_arguments)]
fn run_workspace_grep(
    scope: &WorkspacePathScope,
    inspect_root: &Path,
    base_prefix: &str,
    query: &str,
    glob_pattern: Option<&str>,
    case_sensitive: bool,
    max_depth: usize,
    max_matches: usize,
) -> Result<Value, String> {
    let needle = if case_sensitive {
        query.to_string()
    } else {
        query.to_lowercase()
    };
    let mut matches = Vec::new();
    let mut files_searched = 0usize;
    let mut truncated = false;

    let mut queue: VecDeque<(PathBuf, String, usize)> = VecDeque::new();
    queue.push_back((inspect_root.to_path_buf(), base_prefix.to_string(), 0));

    while let Some((dir_path, rel_prefix, depth)) = queue.pop_front() {
        if depth >= max_depth || truncated {
            continue;
        }
        let Ok(read_dir) = fs::read_dir(&dir_path) else {
            continue;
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
            let rel_path = if rel_prefix.is_empty() {
                name.clone()
            } else {
                format!("{rel_prefix}/{name}")
            };
            if meta.is_dir() {
                if SKIPPED_DIRS.contains(&name.as_str()) {
                    continue;
                }
                if depth + 1 < max_depth {
                    queue.push_back((child_path, rel_path, depth + 1));
                }
                continue;
            }
            if !meta.is_file() || meta.len() > MAX_GREP_FILE_BYTES {
                continue;
            }
            if let Some(pattern) = glob_pattern {
                if !matches_glob_filter(pattern, &rel_path, &name) {
                    continue;
                }
            }
            if files_searched >= MAX_GREP_FILES_SCANNED {
                truncated = true;
                break;
            }
            let Ok(mut file) = File::open(&child_path) else {
                continue;
            };
            let mut bytes = Vec::new();
            if Read::by_ref(&mut file)
                .take(MAX_GREP_FILE_BYTES)
                .read_to_end(&mut bytes)
                .is_err()
            {
                continue;
            }
            if bytes.contains(&0) {
                continue;
            }
            let Ok(text) = String::from_utf8(bytes) else {
                continue;
            };
            files_searched += 1;
            for (index, line) in text.lines().enumerate() {
                let hit = if case_sensitive {
                    line.contains(&needle)
                } else {
                    line.to_lowercase().contains(&needle)
                };
                if hit {
                    if matches.len() >= max_matches {
                        truncated = true;
                        break;
                    }
                    let preview: String = if line.chars().count() > MAX_GREP_PREVIEW_CHARS {
                        let mut sliced: String = line.chars().take(MAX_GREP_PREVIEW_CHARS).collect();
                        sliced.push('…');
                        sliced
                    } else {
                        line.to_string()
                    };
                    matches.push(json!({
                        "path": rel_path,
                        "line": index + 1,
                        "preview": preview,
                    }));
                }
            }
            if truncated {
                break;
            }
        }
    }

    Ok(json!({
        "workspacePath": scope.root().to_string_lossy(),
        "inspectedPath": if base_prefix.is_empty() { "." } else { base_prefix },
        "mode": "grep",
        "query": query,
        "caseSensitive": case_sensitive,
        "filesSearched": files_searched,
        "matchCount": matches.len(),
        "truncated": truncated,
        "matches": matches,
    }))
}

fn matches_glob_filter(pattern: &str, rel_path: &str, file_name: &str) -> bool {
    if pattern.contains('/') {
        wildcard_match(pattern, rel_path)
    } else {
        wildcard_match(pattern, file_name) || wildcard_match(pattern, rel_path)
    }
}

/// Linear-space wildcard matcher supporting `*` and `?` (safe against ReDoS).
fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star_idx, mut match_idx) = (None::<usize>, 0usize);

    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_idx = Some(pi);
            match_idx = ti;
            pi += 1;
        } else if let Some(si) = star_idx {
            pi = si + 1;
            match_idx += 1;
            ti = match_idx;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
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
    let start_line = args
        .get("startLine")
        .and_then(Value::as_u64)
        .map(|v| v as usize);
    let end_line = args
        .get("endLine")
        .and_then(Value::as_u64)
        .map(|v| v as usize);
    let line_numbers = args
        .get("lineNumbers")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if matches!(start_line, Some(0)) || matches!(end_line, Some(0)) {
        return Err("startLine and endLine must be 1-indexed positive integers".to_string());
    }
    if let (Some(s), Some(e)) = (start_line, end_line) {
        if e < s {
            return Err("endLine must be greater than or equal to startLine".to_string());
        }
    }

    let mut file = File::open(&target).map_err(|err| format!("failed to open file: {err}"))?;
    let opened = file
        .metadata()
        .map_err(|err| format!("failed to inspect opened file: {err}"))?;
    if !opened.is_file() {
        return Err("filesystem.read target must be a regular file".to_string());
    }
    let total_bytes = opened.len();

    let read_limit = if start_line.is_some() || end_line.is_some() {
        MAX_WRITE_BYTES
    } else {
        max_bytes
    };
    let mut buffer = Vec::new();
    Read::by_ref(&mut file)
        .take((read_limit + 1) as u64)
        .read_to_end(&mut buffer)
        .map_err(|err| format!("failed to read file: {err}"))?;

    let mut truncated = buffer.len() > read_limit;
    if truncated {
        buffer.truncate(read_limit);
        trim_incomplete_utf8_tail(&mut buffer);
    }
    if buffer.contains(&0) {
        return Err("binary file cannot be read as UTF-8 text".to_string());
    }
    let raw_text = String::from_utf8(buffer)
        .map_err(|_| "file is not valid UTF-8 text".to_string())?;

    let all_lines: Vec<&str> = raw_text.lines().collect();
    let total_lines = all_lines.len();
    let (resolved_start, resolved_end, mut content) = if start_line.is_some() || end_line.is_some() || line_numbers {
        let s = start_line.unwrap_or(1);
        let e = end_line.unwrap_or(total_lines.max(1)).min(total_lines);
        if total_lines == 0 || s > total_lines {
            (s, e, String::new())
        } else {
            let slice = &all_lines[(s - 1)..e];
            let rendered = if line_numbers {
                slice
                    .iter()
                    .enumerate()
                    .map(|(offset, line)| format!("{}: {line}", s + offset))
                    .collect::<Vec<_>>()
                    .join("\n")
            } else {
                slice.join("\n")
            };
            (s, e, rendered)
        }
    } else {
        (1, total_lines, raw_text)
    };

    if content.len() > max_bytes {
        let mut bytes = content.into_bytes();
        bytes.truncate(max_bytes);
        trim_incomplete_utf8_tail(&mut bytes);
        content = String::from_utf8(bytes).unwrap_or_default();
        truncated = true;
    }

    Ok(json!({
        "path": segments.join("/"),
        "startLine": resolved_start,
        "endLine": resolved_end,
        "totalLines": total_lines,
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

    // Surgical search-and-replace patch mode when `oldText` is supplied.
    if let Some(old_text) = args.get("oldText").and_then(Value::as_str) {
        if old_text.is_empty() {
            return Err("filesystem.write patch mode requires non-empty 'oldText'".to_string());
        }
        let new_text = args
            .get("newText")
            .and_then(Value::as_str)
            .ok_or_else(|| "filesystem.write patch mode requires a string 'newText' argument".to_string())?;
        let replace_all = args
            .get("replaceAll")
            .and_then(Value::as_bool)
            .unwrap_or(false);

        let target = resolve_existing_no_follow(&scope, &segments)?;
        let meta = no_follow_metadata(&target, "workspace_document")
            .map_err(|_| format!("file not found: {}", segments.join("/")))?;
        if classify_no_follow(&meta) != NoFollowKind::File {
            return Err("filesystem.write patch target must be a regular file".to_string());
        }
        if meta.len() as usize > MAX_WRITE_BYTES {
            return Err(format!(
                "target file exceeds maximum patch size of {MAX_WRITE_BYTES} bytes"
            ));
        }
        let existing_bytes = fs::read(&target)
            .map_err(|err| format!("failed to read target file for patch: {err}"))?;
        if existing_bytes.contains(&0) {
            return Err("cannot patch a binary file".to_string());
        }
        let existing = String::from_utf8(existing_bytes)
            .map_err(|_| "target file is not valid UTF-8 text".to_string())?;
        let match_count = existing.matches(old_text).count();
        if match_count == 0 {
            return Err("oldText was not found in the target file".to_string());
        }
        if match_count > 1 && !replace_all {
            return Err(format!(
                "oldText matched {match_count} times; provide more surrounding context or set replaceAll=true"
            ));
        }
        let (updated, replacements) = if replace_all {
            (existing.replace(old_text, new_text), match_count)
        } else {
            (existing.replacen(old_text, new_text, 1), 1)
        };
        if updated.len() > MAX_WRITE_BYTES {
            return Err(format!(
                "patched content exceeds maximum write size of {MAX_WRITE_BYTES} bytes"
            ));
        }
        atomic_write(&target, updated.as_bytes())
            .map_err(|err| format!("failed to write patched workspace file: {err}"))?;
        return Ok(json!({
            "path": segments.join("/"),
            "mode": "patch",
            "replacements": replacements,
            "bytesWritten": updated.len(),
            "created": false,
            "status": "written",
        }));
    }

    let content = args
        .get("content")
        .and_then(Value::as_str)
        .ok_or_else(|| "filesystem.write requires either 'content' or 'oldText'+'newText'".to_string())?;
    if content.len() > MAX_WRITE_BYTES {
        return Err(format!(
            "content exceeds maximum write size of {MAX_WRITE_BYTES} bytes"
        ));
    }
    let create_directories = args
        .get("createDirectories")
        .and_then(Value::as_bool)
        .unwrap_or(true);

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
        "mode": "write",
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

async fn run_mcp_call(
    workspace_path: &str,
    args: &Map<String, Value>,
    mcp_context: &McpExecutionContext,
    cancel_rx: watch::Receiver<bool>,
) -> Value {
    let Some(server_id) = args
        .get("serverId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return json!({ "error": "mcp.call requires a non-empty 'serverId' argument" });
    };
    let Some(tool_name) = args
        .get("tool")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return json!({ "error": "mcp.call requires a non-empty 'tool' argument" });
    };
    let tool_args = args
        .get("arguments")
        .cloned()
        .unwrap_or_else(|| json!({}));

    run_mcp_server_tool(
        workspace_path,
        server_id,
        tool_name,
        tool_args,
        mcp_context,
        cancel_rx,
    )
    .await
}

async fn run_mcp_server_tool(
    workspace_path: &str,
    server_id: &str,
    tool_name: &str,
    tool_args: Value,
    mcp_context: &McpExecutionContext,
    cancel_rx: watch::Receiver<bool>,
) -> Value {
    let Some(spec) = mcp_context.stdio_servers.get(server_id) else {
        return json!({
            "error": format!("running stdio MCP server '{server_id}' was not found in active configuration"),
        });
    };
    let fallback_cwd = match open_scope(workspace_path) {
        Ok(scope) => scope.root().to_path_buf(),
        Err(message) => return json!({ "error": message }),
    };
    match call_stdio_tool(spec, &fallback_cwd, tool_name, tool_args, None, cancel_rx).await {
        Ok(result) => json!({
            "serverId": server_id,
            "tool": tool_name,
            "result": result,
        }),
        Err(message) => json!({
            "serverId": server_id,
            "tool": tool_name,
            "error": message,
        }),
    }
}

/// SSRF-hardened read-only HTTP(S) request executor (GET/HEAD only, private/
/// loopback/link-local/CGNAT IPs rejected on initial host and every redirect).
async fn run_network_request(
    args: &Map<String, Value>,
    mut cancel_rx: watch::Receiver<bool>,
) -> Value {
    let Some(raw_url) = args
        .get("url")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return json!({ "error": "network.request requires a non-empty 'url' argument" });
    };
    let method_str = args
        .get("method")
        .and_then(Value::as_str)
        .map(|value| value.trim().to_ascii_uppercase())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "GET".to_string());
    let method = match method_str.as_str() {
        "GET" => reqwest::Method::GET,
        "HEAD" => reqwest::Method::HEAD,
        other => {
            return json!({
                "error": format!("network.request only supports read-only GET/HEAD methods (got {other})"),
            });
        }
    };
    if *cancel_rx.borrow() {
        return json!({ "url": raw_url, "error": "network request cancelled" });
    }

    let timeout = Duration::from_millis(DEFAULT_NET_TIMEOUT_MS.min(MAX_NET_TIMEOUT_MS));
    let mut current_url = match parse_and_validate_url(raw_url) {
        Ok(url) => url,
        Err(message) => return json!({ "url": raw_url, "error": message }),
    };

    let fetch_future = async {
        for _hop in 0..=MAX_NET_REDIRECTS {
            let (host, resolved_addr) = resolve_and_check_public_host(&current_url).await?;
            let client = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(timeout)
                .resolve(&host, resolved_addr)
                .user_agent("NonaCode/0.1")
                .build()
                .map_err(|err| format!("failed to build HTTP client: {err}"))?;

            let response = client
                .request(method.clone(), current_url.clone())
                .send()
                .await
                .map_err(|err| format!("network request failed: {err}"))?;

            let status = response.status();
            if status.is_redirection() {
                let Some(location) = response
                    .headers()
                    .get(reqwest::header::LOCATION)
                    .and_then(|v| v.to_str().ok())
                else {
                    return Err("redirect response missing Location header".to_string());
                };
                let next_url = current_url
                    .join(location)
                    .map_err(|err| format!("invalid redirect URL: {err}"))?;
                current_url = parse_and_validate_url(next_url.as_str())?;
                continue;
            }

            let content_type = response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();

            let mut collected = Vec::new();
            let mut truncated = false;
            if method != reqwest::Method::HEAD {
                let mut stream = response.bytes_stream();
                while let Some(chunk) = stream.next().await {
                    let chunk = chunk.map_err(|err| format!("failed reading response body: {err}"))?;
                    if collected.len() < MAX_NET_BODY_BYTES {
                        let remaining = MAX_NET_BODY_BYTES - collected.len();
                        let take = remaining.min(chunk.len());
                        collected.extend_from_slice(&chunk[..take]);
                        if take < chunk.len() {
                            truncated = true;
                            break;
                        }
                    } else {
                        truncated = true;
                        break;
                    }
                }
            }
            if truncated {
                trim_incomplete_utf8_tail(&mut collected);
            }
            let body = String::from_utf8_lossy(&collected).into_owned();
            return Ok(json!({
                "url": raw_url,
                "finalUrl": current_url.as_str(),
                "method": method_str,
                "status": status.as_u16(),
                "contentType": content_type,
                "bytesRead": body.len(),
                "truncated": truncated,
                "body": body,
            }));
        }
        Err(format!("exceeded maximum redirect limit ({MAX_NET_REDIRECTS})"))
    };

    tokio::select! {
        res = fetch_future => match res {
            Ok(value) => value,
            Err(message) => json!({ "url": raw_url, "error": message }),
        },
        _ = wait_cancelled(&mut cancel_rx) => json!({
            "url": raw_url,
            "error": "network request cancelled",
        }),
    }
}

fn parse_and_validate_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|err| format!("invalid URL: {err}"))?;
    match url.scheme() {
        "http" | "https" => {}
        other => {
            return Err(format!(
                "unsupported URL scheme '{other}': only http and https are allowed"
            ));
        }
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("URLs containing embedded credentials are not allowed".to_string());
    }
    let host = url
        .host_str()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "URL must include a host".to_string())?;
    let lower_host = host.to_ascii_lowercase();
    if lower_host == "localhost" || lower_host.ends_with(".localhost") || lower_host.ends_with(".local") {
        return Err("requests to local hostnames are blocked by SSRF policy".to_string());
    }
    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
        if is_disallowed_ip(ip) {
            return Err(format!("requests to private or local IP {ip} are blocked by SSRF policy"));
        }
    }
    Ok(url)
}

async fn resolve_and_check_public_host(url: &Url) -> Result<(String, SocketAddr), String> {
    let host = url
        .host_str()
        .ok_or_else(|| "URL must include a host".to_string())?
        .to_string();
    let port = url
        .port_or_known_default()
        .ok_or_else(|| "URL port could not be resolved".to_string())?;
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), port))
        .await
        .map_err(|err| format!("failed to resolve host '{host}': {err}"))?
        .collect();
    if addrs.is_empty() {
        return Err(format!("host '{host}' did not resolve to any IP address"));
    }
    for addr in &addrs {
        if is_disallowed_ip(addr.ip()) {
            return Err(format!(
                "host '{host}' resolved to disallowed private/local IP {}",
                addr.ip()
            ));
        }
    }
    Ok((host, addrs[0]))
}

/// Returns `true` for loopback, RFC1918 private, link-local (including cloud
/// metadata 169.254.169.254), CGNAT (100.64.0.0/10), unspecified, multicast,
/// broadcast, documentation, and IPv6 ULA/link-local/IPv4-mapped-private IPs.
pub(crate) fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_disallowed_v4(v4),
        IpAddr::V6(v6) => is_disallowed_v6(v6),
    }
}

fn is_disallowed_v4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    let is_cgnat = octets[0] == 100 && (octets[1] & 0xC0) == 64;
    let is_current_network = octets[0] == 0;
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || is_cgnat
        || is_current_network
}

fn is_disallowed_v6(ip: Ipv6Addr) -> bool {
    if let Some(mapped) = ip.to_ipv4_mapped() {
        return is_disallowed_v4(mapped);
    }
    let segments = ip.segments();
    let is_unique_local = (segments[0] & 0xFE00) == 0xFC00;
    let is_link_local = (segments[0] & 0xFFC0) == 0xFE80;
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || is_unique_local
        || is_link_local
}
