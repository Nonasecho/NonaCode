//! External Coding CLI Harness (`claude` / `codex`) process adapter.
//!
//! Spawns local coding agent CLIs (`Claude Code` via `claude -p --output-format stream-json --verbose`
//! and `Codex CLI` via `codex exec --json --skip-git-repo-check`) inside the active workspace,
//! parses their real-time NDJSON event streams into normalized [`CliStreamEvent`] items,
//! persists external `session_id` / `thread_id` bindings per `(conversation_id, cli_kind)` for
//! multi-turn `--resume` continuation, and injects cross-agent handoff summaries whenever
//! consecutive turns switch between Claude Code and Codex.

use std::{
    collections::HashSet,
    env,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

use anyhow::{anyhow, Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::watch,
};
use url::Url;

use crate::model_protocol_catalog::ModelProtocol;

/// Threshold above which prompts are piped over `stdin` instead of passed via
/// argv so Windows `CreateProcessW` (32,767 UTF-16 limit) never fails on large
/// cross-agent handoffs.
const ARGV_PROMPT_MAX_BYTES: usize = 12_000;

/// Timeout for `--version` binary health probes in Settings.
const DETECT_PROBE_TIMEOUT: Duration = Duration::from_secs(4);

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Supported external CLI harness kinds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CliHarnessKind {
    ClaudeCode,
    Codex,
}

impl CliHarnessKind {
    pub const ALL: [Self; 2] = [Self::ClaudeCode, Self::Codex];

    pub const fn from_protocol(protocol: ModelProtocol) -> Option<Self> {
        match protocol {
            ModelProtocol::ClaudeCodeCli => Some(Self::ClaudeCode),
            ModelProtocol::CodexCli => Some(Self::Codex),
            ModelProtocol::OpenAiCompletions
            | ModelProtocol::OpenAiResponses
            | ModelProtocol::AnthropicMessages => None,
        }
    }

    pub const fn protocol(self) -> ModelProtocol {
        match self {
            Self::ClaudeCode => ModelProtocol::ClaudeCodeCli,
            Self::Codex => ModelProtocol::CodexCli,
        }
    }

    pub const fn id(self) -> &'static str {
        match self {
            Self::ClaudeCode => "claude",
            Self::Codex => "codex",
        }
    }

    pub const fn display_name(self) -> &'static str {
        match self {
            Self::ClaudeCode => "Claude Code",
            Self::Codex => "Codex CLI",
        }
    }

    pub const fn binary_stem(self) -> &'static str {
        match self {
            Self::ClaudeCode => "claude",
            Self::Codex => "codex",
        }
    }

    pub const fn default_base_url(self) -> &'static str {
        match self {
            Self::ClaudeCode => "cli://claude",
            Self::Codex => "cli://codex",
        }
    }

    pub const fn api_key_env_var(self) -> &'static str {
        match self {
            Self::ClaudeCode => "ANTHROPIC_API_KEY",
            Self::Codex => "OPENAI_API_KEY",
        }
    }

    /// Generic model IDs that mean "let the CLI use its own default model"
    /// rather than passing an explicit `--model` flag.
    pub fn is_generic_model_id(self, model_id: &str) -> bool {
        let trimmed = model_id.trim();
        matches!(
            (self, trimmed),
            (
                Self::ClaudeCode,
                "claude" | "claude-code" | "claude-cli" | "claude-default"
            ) | (
                Self::Codex,
                "codex" | "codex-cli" | "codex-default" | "openai-codex"
            )
        )
    }
}

/// Detection snapshot returned to the frontend Settings modal for one CLI tool.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CliAgentDetectionDto {
    pub id: String,
    pub display_name: String,
    pub protocol: ModelProtocol,
    pub default_base_url: String,
    pub installed: bool,
    pub executable_path: Option<String>,
    pub version: Option<String>,
}

/// Normalized event emitted while streaming a single CLI turn.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliStreamEvent {
    SessionStarted {
        external_session_id: String,
    },
    ThinkingDelta(String),
    TextDelta(String),
    ToolStarted {
        call_id: String,
        name: String,
        arguments_json: String,
    },
    ToolFinished {
        call_id: String,
        output: String,
        is_error: bool,
    },
    Usage {
        input_tokens: i64,
        output_tokens: i64,
        total_tokens: i64,
    },
}

pub mod collab_mcp;
pub mod remote_daemon;

/// Parameters for launching one CLI turn.
#[derive(Debug, Clone)]
pub struct CliTurnLaunch {
    pub kind: CliHarnessKind,
    pub base_url: String,
    pub model_id: String,
    pub api_key: String,
    pub workspace_path: String,
    pub mode: String,
    pub prompt: String,
    pub system_append: Option<String>,
    pub resume_session_id: Option<String>,
    pub is_delegated_subturn: bool,
    pub image_paths: Vec<String>,
}

/// Outcome returned when a CLI turn process exits.
#[derive(Debug, Clone, Default)]
pub struct CliTurnOutcome {
    pub external_session_id: Option<String>,
    pub rate_limited: bool,
    pub retry_after_secs: Option<u64>,
}

/// Extract an optional `?bin=/custom/path` executable override from a `cli://` URL.
pub fn custom_executable_from_base_url(base_url: &str) -> Option<String> {
    let parsed = Url::parse(base_url).ok()?;
    if parsed.scheme() != "cli" {
        return None;
    }
    parsed.query_pairs().find_map(|(key, value)| {
        let trimmed = value.trim();
        (key == "bin" && !trimmed.is_empty()).then(|| trimmed.to_string())
    })
}

/// Extract whether multi-CLI MCP collaboration (`?collab=1`) is enabled on a `cli://` URL.
pub fn extract_collab_enabled_from_base_url(base_url: &str) -> bool {
    let Ok(parsed) = Url::parse(base_url) else {
        return false;
    };
    if parsed.scheme() != "cli" {
        return false;
    }
    parsed.query_pairs().any(|(key, value)| {
        key == "collab" && matches!(value.trim(), "1" | "true" | "yes")
    })
}

/// Configure OS-specific flags so spawned CLI subprocesses never flash a
/// console window on Windows.
fn configure_command_platform(cmd: &mut Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = cmd;
}

/// Locate the executable path for `kind`, honoring any explicit override first
/// and then scanning `PATH`, login-shell hydrated paths, and common user-level
/// version-manager directories (`nvm`, `volta`, `pnpm`, `fnm`, `mise`, `bun`, `cargo`).
pub fn resolve_cli_executable(kind: CliHarnessKind, custom_override: Option<&str>) -> Option<PathBuf> {
    if let Some(raw) = custom_override.map(str::trim).filter(|s| !s.is_empty()) {
        let candidate = PathBuf::from(raw);
        if candidate.is_file() {
            return Some(candidate);
        }
        if candidate.components().count() == 1 {
            if let Some(found) = search_in_directories(raw, &candidate_search_dirs()) {
                return Some(found);
            }
        }
        return None;
    }

    search_in_directories(kind.binary_stem(), &candidate_search_dirs())
}

/// Unwrap Windows npm / pnpm / yarn `.cmd` or `.bat` shim scripts into either:
/// - a direct native `.exe` binary (`claude-code` 2.x native launcher), or
/// - `(node_executable, vec![js_entrypoint])` (classic npm JS shim).
///
/// Launching the unwrapped target directly via `CreateProcessW` avoids both
/// Windows `ERROR_BAD_EXE_FORMAT` (`os error 193`) and `cmd.exe` `%*` batch
/// truncation on multiline `--append-system-prompt` / user prompts.
pub fn unwrap_windows_cmd_shim(shim_path: &Path) -> Option<(PathBuf, Vec<String>)> {
    let ext = shim_path.extension().and_then(|e| e.to_str())?;
    if !ext.eq_ignore_ascii_case("cmd") && !ext.eq_ignore_ascii_case("bat") {
        return None;
    }
    let shim_dir = shim_path.parent()?;
    let meta = std::fs::metadata(shim_path).ok()?;
    if !meta.is_file() || meta.len() > 65_536 {
        return None;
    }
    let content = std::fs::read_to_string(shim_path).ok()?;

    let mut native_exe: Option<PathBuf> = None;
    let mut js_script: Option<PathBuf> = None;

    for token in extract_double_quoted_tokens(&content) {
        let Some(rel) = strip_batch_dp0_prefix(token) else {
            continue;
        };
        let Some(resolved) = join_normalized_relative_path(shim_dir, rel) else {
            continue;
        };
        let file_name_lower = resolved
            .file_name()
            .and_then(|n| n.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();

        if file_name_lower.ends_with(".exe") && file_name_lower != "node.exe" {
            if resolved.is_file() {
                native_exe = Some(resolved);
                break;
            }
        } else if (file_name_lower.ends_with(".js")
            || file_name_lower.ends_with(".mjs")
            || file_name_lower.ends_with(".cjs"))
            && resolved.is_file()
        {
            js_script = Some(resolved);
        }
    }

    if let Some(exe) = native_exe {
        return Some((exe, Vec::new()));
    }

    if let Some(script) = js_script {
        let local_node_exe = shim_dir.join("node.exe");
        let local_node = shim_dir.join("node");
        let node_bin = if local_node_exe.is_file() {
            Some(local_node_exe)
        } else if local_node.is_file() {
            Some(local_node)
        } else {
            search_in_directories("node", &candidate_search_dirs())
        }?;
        return Some((node_bin, vec![script.to_string_lossy().into_owned()]));
    }

    None
}

fn extract_double_quoted_tokens(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'"' {
            let start = i + 1;
            let mut end = start;
            while end < bytes.len() && bytes[end] != b'"' && bytes[end] != b'\n' && bytes[end] != b'\r' {
                end += 1;
            }
            if end < bytes.len() && bytes[end] == b'"' {
                out.push(&text[start..end]);
                i = end + 1;
                continue;
            }
        }
        i += 1;
    }
    out
}

fn strip_batch_dp0_prefix(token: &str) -> Option<&str> {
    let trimmed = token.trim();
    let lower = trimmed.to_ascii_lowercase();
    for prefix in ["%~dp0", "%dp0%"] {
        if lower.starts_with(prefix) {
            let rest = &trimmed[prefix.len()..];
            let stripped = rest.trim_start_matches(['\\', '/']);
            if !stripped.is_empty() {
                return Some(stripped);
            }
        }
    }
    None
}

fn join_normalized_relative_path(base: &Path, raw_rel: &str) -> Option<PathBuf> {
    let mut acc = base.to_path_buf();
    for part in raw_rel.split(['\\', '/']) {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            if !acc.pop() {
                return None;
            }
            continue;
        }
        acc.push(part);
    }
    Some(acc)
}

#[cfg(all(unix, not(test)))]
fn hydrated_login_shell_dirs() -> &'static Vec<PathBuf> {
    use std::sync::{mpsc, OnceLock};

    static CACHE: OnceLock<Vec<PathBuf>> = OnceLock::new();
    CACHE.get_or_init(|| {
        let shell = env::var("SHELL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "/bin/sh".to_string());
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let out = std::process::Command::new(shell)
                .args([
                    "-ilc",
                    "printf '__NONACODE_PATH__%s__NONACODE_END__' \"$PATH\"",
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .output();
            let _ = tx.send(out);
        });
        let Ok(Ok(output)) = rx.recv_timeout(Duration::from_millis(1500)) else {
            return Vec::new();
        };
        let stdout = String::from_utf8_lossy(&output.stdout);
        let Some(start) = stdout.find("__NONACODE_PATH__") else {
            return Vec::new();
        };
        let after = &stdout[start + "__NONACODE_PATH__".len()..];
        let Some(end) = after.find("__NONACODE_END__") else {
            return Vec::new();
        };
        env::split_paths(&after[..end])
            .filter(|p| !p.as_os_str().is_empty())
            .collect()
    })
}

fn candidate_search_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let mut seen = HashSet::new();
    let mut push_dir = |dir: PathBuf| {
        if !dir.as_os_str().is_empty() && seen.insert(dir.clone()) {
            dirs.push(dir);
        }
    };

    if let Some(path_os) = env::var_os("PATH") {
        for entry in env::split_paths(&path_os) {
            push_dir(entry);
        }
    }

    #[cfg(all(unix, not(test)))]
    {
        for entry in hydrated_login_shell_dirs() {
            push_dir(entry.clone());
        }
    }

    if let Some(home) = dirs::home_dir() {
        push_dir(home.join(".local").join("bin"));
        push_dir(home.join(".volta").join("bin"));
        push_dir(home.join(".fnm").join("aliases").join("default").join("bin"));
        push_dir(home.join(".local").join("share").join("pnpm"));
        push_dir(home.join("Library").join("pnpm"));
        push_dir(home.join(".local").join("share").join("mise").join("shims"));
        push_dir(home.join(".asdf").join("shims"));
        push_dir(home.join(".npm-global").join("bin"));
        push_dir(home.join(".bun").join("bin"));
        push_dir(home.join(".cargo").join("bin"));
        push_dir(home.join("scoop").join("shims"));
        push_dir(home.join("AppData").join("Roaming").join("npm"));
        push_dir(home.join("AppData").join("Local").join("pnpm"));
        push_dir(home.join("AppData").join("Local").join("Programs").join("claude"));

        // Scan nvm node installations (newest version sorted first).
        let nvm_versions = home.join(".nvm").join("versions").join("node");
        if let Ok(entries) = std::fs::read_dir(nvm_versions) {
            let mut version_bins: Vec<PathBuf> = entries
                .filter_map(|e| e.ok())
                .map(|e| e.path().join("bin"))
                .filter(|p| p.is_dir())
                .collect();
            version_bins.sort_by(|a, b| b.cmp(a));
            for bin_dir in version_bins {
                push_dir(bin_dir);
            }
        }
    }

    for env_key in ["NVM_SYMLINK", "PNPM_HOME", "FNM_MULTISHELL_PATH"] {
        if let Some(val) = env::var_os(env_key) {
            push_dir(PathBuf::from(val));
        }
    }
    if let Some(volta) = env::var_os("VOLTA_HOME") {
        push_dir(PathBuf::from(volta).join("bin"));
    }

    #[cfg(windows)]
    {
        if let Some(appdata) = env::var_os("APPDATA") {
            push_dir(PathBuf::from(appdata).join("npm"));
        }
        if let Some(local_appdata) = env::var_os("LOCALAPPDATA") {
            let base = PathBuf::from(local_appdata);
            push_dir(base.join("pnpm"));
            push_dir(base.join("Programs").join("claude"));
            push_dir(base.join("Microsoft").join("WinGet").join("Links"));
        }
    }

    #[cfg(not(windows))]
    {
        push_dir(PathBuf::from("/opt/homebrew/bin"));
        push_dir(PathBuf::from("/usr/local/bin"));
        push_dir(PathBuf::from("/usr/bin"));
    }

    dirs
}

fn build_enriched_path_env(effective_exe: &Path) -> Option<std::ffi::OsString> {
    let mut ordered = Vec::new();
    let mut seen = HashSet::new();
    if let Some(parent) = effective_exe.parent() {
        if !parent.as_os_str().is_empty() && seen.insert(parent.to_path_buf()) {
            ordered.push(parent.to_path_buf());
        }
    }
    for dir in candidate_search_dirs() {
        if seen.insert(dir.clone()) {
            ordered.push(dir);
        }
    }
    env::join_paths(ordered).ok()
}

/// Resolve how to spawn `executable`, unwrapping `.cmd` / `.bat` npm shims into
/// direct binary invocations and falling back to `cmd.exe /d /s /c` on Windows
/// only for custom batch scripts. Returns `(program, prefix_args, uses_cmd_shell)`.
fn prepare_executable_invocation(executable: &Path) -> (PathBuf, Vec<String>, bool) {
    if let Some((unwrapped_exe, prefix_args)) = unwrap_windows_cmd_shim(executable) {
        return (unwrapped_exe, prefix_args, false);
    }

    #[cfg(windows)]
    {
        if let Some(ext) = executable.extension().and_then(|e| e.to_str()) {
            if ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat") {
                let comspec = env::var_os("COMSPEC")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| PathBuf::from("cmd.exe"));
                return (
                    comspec,
                    vec![
                        "/d".to_string(),
                        "/s".to_string(),
                        "/c".to_string(),
                        executable.to_string_lossy().into_owned(),
                    ],
                    true,
                );
            }
        }
    }

    (executable.to_path_buf(), Vec::new(), false)
}

fn search_in_directories(stem: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    #[cfg(windows)]
    let suffixes: &[&str] = if Path::new(stem).extension().is_some() {
        &[""]
    } else {
        &[".exe", ".cmd", ".bat", ""]
    };

    #[cfg(not(windows))]
    let suffixes: &[&str] = &[""];

    for dir in dirs {
        for suffix in suffixes {
            let candidate = dir.join(format!("{stem}{suffix}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// Detect all supported local coding CLIs (`claude` and `codex`) and probe
/// their installed version strings.
pub async fn detect_cli_agents(
    claude_override: Option<&str>,
    codex_override: Option<&str>,
) -> Vec<CliAgentDetectionDto> {
    let mut results = Vec::with_capacity(CliHarnessKind::ALL.len());
    for kind in CliHarnessKind::ALL {
        let custom = match kind {
            CliHarnessKind::ClaudeCode => claude_override,
            CliHarnessKind::Codex => codex_override,
        };
        results.push(detect_single_cli(kind, custom).await);
    }
    results
}

async fn detect_single_cli(
    kind: CliHarnessKind,
    custom_override: Option<&str>,
) -> CliAgentDetectionDto {
    let Some(exe) = resolve_cli_executable(kind, custom_override) else {
        return CliAgentDetectionDto {
            id: kind.id().to_string(),
            display_name: kind.display_name().to_string(),
            protocol: kind.protocol(),
            default_base_url: kind.default_base_url().to_string(),
            installed: false,
            executable_path: None,
            version: None,
        };
    };

    let version = probe_cli_version(&exe).await;
    CliAgentDetectionDto {
        id: kind.id().to_string(),
        display_name: kind.display_name().to_string(),
        protocol: kind.protocol(),
        default_base_url: kind.default_base_url().to_string(),
        installed: true,
        executable_path: Some(exe.to_string_lossy().into_owned()),
        version,
    }
}

async fn probe_cli_version(executable: &Path) -> Option<String> {
    let (program, prefix_args, _) = prepare_executable_invocation(executable);
    let mut cmd = Command::new(&program);
    cmd.args(&prefix_args)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(enriched_path) = build_enriched_path_env(&program) {
        cmd.env("PATH", enriched_path);
    }
    configure_command_platform(&mut cmd);

    let output = tokio::time::timeout(DETECT_PROBE_TIMEOUT, cmd.output())
        .await
        .ok()?
        .ok()?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let line = stdout
        .lines()
        .chain(stderr.lines())
        .map(str::trim)
        .find(|line| !line.is_empty())?;
    Some(line.chars().take(96).collect())
}

// ---------------------------------------------------------------------------
// Persisted CLI session binding (`cli_conversation_session`)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredCliSession {
    pub external_session_id: String,
    pub last_sequence: i64,
    pub working_directory: String,
}

pub fn load_cli_session(
    conn: &Connection,
    conversation_id: &str,
    kind: CliHarnessKind,
) -> Result<Option<StoredCliSession>> {
    conn.query_row(
        "SELECT external_session_id, last_sequence, working_directory
         FROM cli_conversation_session
         WHERE conversation_id = ?1 AND cli_kind = ?2",
        params![conversation_id, kind.protocol().as_str()],
        |row| {
            Ok(StoredCliSession {
                external_session_id: row.get(0)?,
                last_sequence: row.get(1)?,
                working_directory: row.get::<_, Option<String>>(2)?.unwrap_or_default(),
            })
        },
    )
    .optional()
    .context("load persisted external CLI session binding")
}

pub fn save_cli_session(
    conn: &Connection,
    conversation_id: &str,
    kind: CliHarnessKind,
    external_session_id: &str,
    last_sequence: i64,
    working_directory: &str,
) -> Result<()> {
    let session_id = external_session_id.trim();
    if session_id.is_empty() {
        return Ok(());
    }
    conn.execute(
        "INSERT INTO cli_conversation_session (
             conversation_id, cli_kind, external_session_id, last_sequence, working_directory, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(conversation_id, cli_kind) DO UPDATE SET
             external_session_id = excluded.external_session_id,
             last_sequence = excluded.last_sequence,
             working_directory = excluded.working_directory,
             updated_at = excluded.updated_at",
        params![
            conversation_id,
            kind.protocol().as_str(),
            session_id,
            last_sequence.max(0),
            working_directory.trim(),
            Utc::now().to_rfc3339(),
        ],
    )
    .context("persist external CLI session binding")?;
    Ok(())
}

/// Resets persisted `--resume` bindings for every CLI harness on `conversation_id`
/// while recording `watermark_sequence` so the next turn starts a fresh CLI session
/// without re-injecting pre-reset messages (T3 Code `/clear` & `Restart agent session` parity).
pub fn reset_cli_sessions(
    conn: &Connection,
    conversation_id: &str,
    watermark_sequence: i64,
) -> Result<()> {
    let now = Utc::now().to_rfc3339();
    let seq = watermark_sequence.max(0);
    for kind in CliHarnessKind::ALL {
        conn.execute(
            "INSERT INTO cli_conversation_session (
                 conversation_id, cli_kind, external_session_id, last_sequence, working_directory, updated_at
             ) VALUES (?1, ?2, '', ?3, '', ?4)
             ON CONFLICT(conversation_id, cli_kind) DO UPDATE SET
                 external_session_id = '',
                 last_sequence = excluded.last_sequence,
                 working_directory = '',
                 updated_at = excluded.updated_at",
            params![conversation_id, kind.protocol().as_str(), seq, now],
        )
        .context("reset persisted external CLI session binding")?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Subprocess execution + real-time NDJSON stream parser
// ---------------------------------------------------------------------------

/// Run one turn against an external CLI (`claude` or `codex`), invoking
/// `on_event` synchronously for each parsed event as stdout lines arrive.
pub fn run_cli_turn<'a>(
    launch: &'a CliTurnLaunch,
    cancel_rx: watch::Receiver<bool>,
    on_event: impl FnMut(CliStreamEvent) + Send + 'a,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<CliTurnOutcome>> + Send + 'a>> {
    Box::pin(async move {
        if *cancel_rx.borrow() {
            return Err(anyhow!("cancelled"));
        }

        if let Some(remote_target) =
            remote_daemon::extract_remote_target_from_base_url(&launch.base_url)
        {
            return remote_daemon::run_remote_cli_turn(
                &remote_target,
                launch,
                cancel_rx,
                on_event,
            )
            .await;
        }

        run_local_cli_turn(launch, cancel_rx, on_event).await
    })
}

struct LocalAttemptFailure {
    message: String,
    cancelled: bool,
    emitted_any_content: bool,
}

async fn run_local_cli_turn(
    launch: &CliTurnLaunch,
    cancel_rx: watch::Receiver<bool>,
    mut on_event: impl FnMut(CliStreamEvent) + Send,
) -> Result<CliTurnOutcome> {
    if *cancel_rx.borrow() {
        return Err(anyhow!("cancelled"));
    }

    let custom_bin = custom_executable_from_base_url(&launch.base_url);
    let executable = resolve_cli_executable(launch.kind, custom_bin.as_deref()).ok_or_else(|| {
        match custom_bin {
            Some(path) => anyhow!(
                "{} executable was not found at '{}'; check Settings -> CLI path",
                launch.kind.display_name(),
                path
            ),
            None => anyhow!(
                "{} ('{}') was not found on PATH; install it or configure its path in Settings",
                launch.kind.display_name(),
                launch.kind.binary_stem()
            ),
        }
    })?;

    match execute_local_cli_attempt(&executable, launch, cancel_rx.clone(), &mut on_event).await {
        Ok(outcome) => Ok(outcome),
        Err(failure) => {
            // Stale `--resume` auto-healing: if a resumed session ID was deleted
            // or belongs to another checkout and the CLI failed immediately before
            // emitting any output (and is not rate-limited or user-cancelled),
            // transparently retry once as a fresh session.
            let can_retry_fresh = launch
                .resume_session_id
                .as_deref()
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
                && !failure.cancelled
                && !failure.emitted_any_content
                && parse_rate_limit_retry_secs(&failure.message).is_none();

            if can_retry_fresh {
                let mut fresh_launch = launch.clone();
                fresh_launch.resume_session_id = None;
                execute_local_cli_attempt(&executable, &fresh_launch, cancel_rx, &mut on_event)
                    .await
                    .map_err(|retry_err| anyhow!(retry_err.message))
            } else {
                Err(anyhow!(failure.message))
            }
        }
    }
}

async fn execute_local_cli_attempt(
    executable: &Path,
    launch: &CliTurnLaunch,
    mut cancel_rx: watch::Receiver<bool>,
    on_event: &mut (impl FnMut(CliStreamEvent) + Send),
) -> std::result::Result<CliTurnOutcome, LocalAttemptFailure> {
    let (program, prefix_args, uses_cmd_shell) = prepare_executable_invocation(executable);
    let prompt_needs_stdin_for_cmd = uses_cmd_shell
        && (launch.prompt.contains('\n')
            || launch.prompt.contains('\r')
            || launch.prompt.contains(['&', '|', '^', '<', '>', '%']));
    let use_stdin_prompt = launch.prompt.len() > ARGV_PROMPT_MAX_BYTES || prompt_needs_stdin_for_cmd;

    let mut effective_launch = launch.clone();
    if uses_cmd_shell {
        // Flatten newlines in `--append-system-prompt` when falling back to cmd.exe
        // so batch `%*` never truncates arguments at `\n`.
        if let Some(sys) = effective_launch.system_append.as_mut() {
            *sys = sys.replace("\r\n", " | ").replace('\n', " | ");
        }
    }
    let cli_args = build_cli_arguments(&effective_launch, use_stdin_prompt);

    let mut cmd = Command::new(&program);
    cmd.args(&prefix_args)
        .args(&cli_args)
        .current_dir(&launch.workspace_path)
        .stdin(if use_stdin_prompt {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    configure_command_platform(&mut cmd);

    if let Some(enriched_path) = build_enriched_path_env(&program) {
        cmd.env("PATH", enriched_path);
    }
    if !launch.api_key.trim().is_empty() {
        cmd.env(launch.kind.api_key_env_var(), launch.api_key.trim());
    }
    if launch.is_delegated_subturn {
        cmd.env("NONACODE_COLLAB_DEPTH", "1");
    }

    let mut child = cmd.spawn().map_err(|err| LocalAttemptFailure {
        message: format!(
            "failed to launch {} at '{}': {err}",
            launch.kind.display_name(),
            program.display()
        ),
        cancelled: false,
        emitted_any_content: false,
    })?;

    if use_stdin_prompt {
        if let Some(mut stdin) = child.stdin.take() {
            let stdin_payload = if launch.kind == CliHarnessKind::Codex
                && launch.resume_session_id.is_none()
            {
                match launch
                    .system_append
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    Some(sys) => format!("[Workspace Context]\n{sys}\n\n{}", launch.prompt),
                    None => launch.prompt.clone(),
                }
            } else {
                launch.prompt.clone()
            };
            let prompt_bytes = stdin_payload.into_bytes();
            tokio::spawn(async move {
                let _ = stdin.write_all(&prompt_bytes).await;
                let _ = stdin.shutdown().await;
            });
        }
    }

    let stdout = child.stdout.take().ok_or_else(|| LocalAttemptFailure {
        message: "CLI stdout pipe unavailable".to_string(),
        cancelled: false,
        emitted_any_content: false,
    })?;
    let stderr = child.stderr.take().ok_or_else(|| LocalAttemptFailure {
        message: "CLI stderr pipe unavailable".to_string(),
        cancelled: false,
        emitted_any_content: false,
    })?;

    let stderr_task = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr).lines();
        let mut collected = Vec::new();
        while let Ok(Some(line)) = reader.next_line().await {
            if collected.len() < 40 {
                collected.push(line);
            }
        }
        collected.join("\n")
    });

    let mut lines = BufReader::new(stdout).lines();
    let mut parser = CliJsonStreamParser::new(launch.kind);

    loop {
        tokio::select! {
            biased;
            changed = cancel_rx.changed() => {
                if changed.is_ok() && *cancel_rx.borrow() {
                    let _ = child.kill().await;
                    return Err(LocalAttemptFailure {
                        message: "cancelled".to_string(),
                        cancelled: true,
                        emitted_any_content: parser.emitted_any_content,
                    });
                }
            }
            next = lines.next_line() => {
                match next {
                    Ok(Some(line)) => {
                        for event in parser.feed_line(&line) {
                            on_event(event);
                        }
                    }
                    Ok(None) => break,
                    Err(err) => {
                        let _ = child.kill().await;
                        return Err(LocalAttemptFailure {
                            message: format!("failed reading {} output: {err}", launch.kind.display_name()),
                            cancelled: false,
                            emitted_any_content: parser.emitted_any_content,
                        });
                    }
                }
            }
        }
    }

    let status = tokio::select! {
        biased;
        changed = cancel_rx.changed() => {
            if changed.is_ok() && *cancel_rx.borrow() {
                let _ = child.kill().await;
                return Err(LocalAttemptFailure {
                    message: "cancelled".to_string(),
                    cancelled: true,
                    emitted_any_content: parser.emitted_any_content,
                });
            }
            child.wait().await.map_err(|err| LocalAttemptFailure {
                message: format!("wait for CLI exit: {err}"),
                cancelled: false,
                emitted_any_content: parser.emitted_any_content,
            })?
        }
        waited = child.wait() => waited.map_err(|err| LocalAttemptFailure {
            message: format!("wait for CLI exit: {err}"),
            cancelled: false,
            emitted_any_content: parser.emitted_any_content,
        })?,
    };

    let stderr_text = stderr_task.await.unwrap_or_default();
    if let Some(err_msg) = parser.terminal_error.take() {
        return Err(LocalAttemptFailure {
            message: err_msg,
            cancelled: false,
            emitted_any_content: parser.emitted_any_content,
        });
    }
    if !status.success() && !parser.emitted_any_content {
        let detail = first_meaningful_error(&stderr_text)
            .unwrap_or_else(|| format!("{} exited with status {status}", launch.kind.display_name()));
        return Err(LocalAttemptFailure {
            message: detail,
            cancelled: false,
            emitted_any_content: false,
        });
    }

    let retry_after_secs = parse_rate_limit_retry_secs(&stderr_text);
    let rate_limited = retry_after_secs.is_some();
    Ok(CliTurnOutcome {
        external_session_id: parser.external_session_id,
        rate_limited,
        retry_after_secs,
    })
}

pub(crate) fn build_cli_arguments(launch: &CliTurnLaunch, use_stdin_prompt: bool) -> Vec<String> {
    let mut args = Vec::new();
    let is_readonly = matches!(launch.mode.as_str(), "plan" | "ask" | "readonly");

    match launch.kind {
        CliHarnessKind::ClaudeCode => {
            args.push("-p".to_string());
            args.push("--output-format".to_string());
            args.push("stream-json".to_string());
            args.push("--verbose".to_string());

            if is_readonly {
                args.push("--permission-mode".to_string());
                args.push("plan".to_string());
            } else {
                args.push("--dangerously-skip-permissions".to_string());
            }

            if !launch.kind.is_generic_model_id(&launch.model_id) {
                args.push("--model".to_string());
                args.push(launch.model_id.clone());
            }

            if let Some(session_id) = launch
                .resume_session_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                args.push("--resume".to_string());
                args.push(session_id.to_string());
            }

            let collab_enabled = !launch.is_delegated_subturn
                && extract_collab_enabled_from_base_url(&launch.base_url)
                && env::var("NONACODE_COLLAB_DEPTH").unwrap_or_default() != "1";

            let mut effective_sys = launch
                .system_append
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);

            if collab_enabled {
                if let Ok(exe_path) = env::current_exe() {
                    let mcp_json = collab_mcp::build_claude_collab_mcp_config_json(
                        &exe_path,
                        &launch.workspace_path,
                        is_readonly,
                        None,
                    );
                    args.push("--mcp-config".to_string());
                    args.push(mcp_json);
                    args.push("--allowedTools".to_string());
                    args.push("mcp__nonacode_collab__delegate_to_codex".to_string());

                    let collab_note = "Multi-Agent Collaboration: You can call `mcp__nonacode_collab__delegate_to_codex` to delegate second-opinion code reviews, root-cause investigations, or focused sub-tasks to OpenAI Codex CLI inside the same workspace.";
                    effective_sys = Some(match effective_sys {
                        Some(prev) => format!("{prev}\n\n{collab_note}"),
                        None => collab_note.to_string(),
                    });
                }
            }

            if let Some(sys) = effective_sys {
                args.push("--append-system-prompt".to_string());
                args.push(sys);
            }

            if !launch.image_paths.is_empty() {
                let ws_root = Path::new(&launch.workspace_path);
                let mut added_dirs = HashSet::new();
                for img_path in &launch.image_paths {
                    let candidate = Path::new(img_path);
                    if !candidate.starts_with(ws_root) {
                        if let Some(parent) = candidate.parent() {
                            let dir_str = parent.to_string_lossy().into_owned();
                            if !dir_str.is_empty() && added_dirs.insert(dir_str.clone()) {
                                args.push("--add-dir".to_string());
                                args.push(dir_str);
                            }
                        }
                    }
                }
            }

            if !use_stdin_prompt {
                args.push("--".to_string());
                args.push(launch.prompt.clone());
            }
        }
        CliHarnessKind::Codex => {
            args.push("exec".to_string());
            if let Some(thread_id) = launch
                .resume_session_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                args.push("resume".to_string());
                args.push(thread_id.to_string());
            }
            args.push("--json".to_string());
            args.push("--skip-git-repo-check".to_string());

            if is_readonly {
                args.push("-s".to_string());
                args.push("read-only".to_string());
            } else {
                args.push("--full-auto".to_string());
            }

            for img_path in &launch.image_paths {
                let trimmed = img_path.trim();
                if !trimmed.is_empty() {
                    args.push("-i".to_string());
                    args.push(trimmed.to_string());
                }
            }

            if !launch.kind.is_generic_model_id(&launch.model_id) {
                args.push("-m".to_string());
                args.push(launch.model_id.clone());
            }

            let effective_prompt = match launch
                .system_append
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(sys) if launch.resume_session_id.is_none() => {
                    format!("[Workspace Context]\n{sys}\n\n{}", launch.prompt)
                }
                _ => launch.prompt.clone(),
            };

            if use_stdin_prompt {
                args.push("-".to_string());
            } else {
                args.push(effective_prompt);
            }
        }
    }

    args
}

/// Stateful line-by-line NDJSON parser supporting Claude Code `stream-json`
/// and Codex CLI `exec --json` event envelopes.
pub struct CliJsonStreamParser {
    kind: CliHarnessKind,
    pub external_session_id: Option<String>,
    pub terminal_error: Option<String>,
    pub emitted_any_content: bool,
    saw_partial_text_deltas: bool,
    saw_partial_thinking_deltas: bool,
    started_tools: HashSet<String>,
}

impl CliJsonStreamParser {
    pub fn new(kind: CliHarnessKind) -> Self {
        Self {
            kind,
            external_session_id: None,
            terminal_error: None,
            emitted_any_content: false,
            saw_partial_text_deltas: false,
            saw_partial_thinking_deltas: false,
            started_tools: HashSet::new(),
        }
    }

    pub fn feed_line(&mut self, raw_line: &str) -> Vec<CliStreamEvent> {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            return Vec::new();
        }
        let Ok(value) = serde_json::from_str::<Value>(trimmed) else {
            // Non-JSON stdout fallback: emit verbatim line so plain wrappers degrade cleanly.
            self.emitted_any_content = true;
            return vec![CliStreamEvent::TextDelta(format!("{raw_line}\n"))];
        };

        let mut out = Vec::new();
        if let Some(id) = value
            .get("session_id")
            .or_else(|| value.get("thread_id"))
            .or_else(|| value.get("conversation_id"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if self.external_session_id.as_deref() != Some(id) {
                self.external_session_id = Some(id.to_string());
                out.push(CliStreamEvent::SessionStarted {
                    external_session_id: id.to_string(),
                });
            }
        }

        match self.kind {
            CliHarnessKind::ClaudeCode => self.parse_claude_event(&value, &mut out),
            CliHarnessKind::Codex => self.parse_codex_event(&value, &mut out),
        }

        out
    }

    fn parse_claude_event(&mut self, value: &Value, out: &mut Vec<CliStreamEvent>) {
        let event_type = value.get("type").and_then(Value::as_str).unwrap_or("");
        match event_type {
            "stream_event" => {
                if let Some(delta) = value.pointer("/event/delta") {
                    match delta.get("type").and_then(Value::as_str) {
                        Some("text_delta") => {
                            if let Some(text) = delta.get("text").and_then(Value::as_str) {
                                if !text.is_empty() {
                                    self.saw_partial_text_deltas = true;
                                    self.emitted_any_content = true;
                                    out.push(CliStreamEvent::TextDelta(text.to_string()));
                                }
                            }
                        }
                        Some("thinking_delta") => {
                            if let Some(thinking) = delta.get("thinking").and_then(Value::as_str) {
                                if !thinking.is_empty() {
                                    self.saw_partial_thinking_deltas = true;
                                    out.push(CliStreamEvent::ThinkingDelta(thinking.to_string()));
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            "assistant" => {
                if let Some(blocks) = value
                    .pointer("/message/content")
                    .and_then(Value::as_array)
                {
                    for block in blocks {
                        match block.get("type").and_then(Value::as_str) {
                            Some("thinking") if !self.saw_partial_thinking_deltas => {
                                if let Some(thinking) = block.get("thinking").and_then(Value::as_str) {
                                    if !thinking.is_empty() {
                                        out.push(CliStreamEvent::ThinkingDelta(thinking.to_string()));
                                    }
                                }
                            }
                            Some("text") if !self.saw_partial_text_deltas => {
                                if let Some(text) = block.get("text").and_then(Value::as_str) {
                                    if !text.is_empty() {
                                        if self.emitted_any_content {
                                            out.push(CliStreamEvent::TextDelta(format!("\n\n{text}")));
                                        } else {
                                            out.push(CliStreamEvent::TextDelta(text.to_string()));
                                        }
                                        self.emitted_any_content = true;
                                    }
                                }
                            }
                            Some("tool_use") => {
                                let call_id = block
                                    .get("id")
                                    .and_then(Value::as_str)
                                    .unwrap_or("cli_tool")
                                    .to_string();
                                let name = block
                                    .get("name")
                                    .and_then(Value::as_str)
                                    .unwrap_or("tool")
                                    .to_string();
                                let args_json = block
                                    .get("input")
                                    .map(Value::to_string)
                                    .unwrap_or_else(|| "{}".to_string());
                                if self.started_tools.insert(call_id.clone()) {
                                    out.push(CliStreamEvent::ToolStarted {
                                        call_id,
                                        name,
                                        arguments_json: args_json,
                                    });
                                }
                            }
                            _ => {}
                        }
                    }
                }
                // Reset partial-delta trackers for the next assistant turn after tool execution.
                self.saw_partial_text_deltas = false;
                self.saw_partial_thinking_deltas = false;

                if let Some(usage) = value.pointer("/message/usage") {
                    if let Some(ev) = extract_usage_event(usage) {
                        out.push(ev);
                    }
                }
            }
            "user" => {
                if let Some(blocks) = value
                    .pointer("/message/content")
                    .and_then(Value::as_array)
                {
                    for block in blocks {
                        if block.get("type").and_then(Value::as_str) == Some("tool_result") {
                            let call_id = block
                                .get("tool_use_id")
                                .and_then(Value::as_str)
                                .unwrap_or("cli_tool")
                                .to_string();
                            let is_error = block
                                .get("is_error")
                                .and_then(Value::as_bool)
                                .unwrap_or(false);
                            let output = stringify_tool_content(block.get("content"));
                            out.push(CliStreamEvent::ToolFinished {
                                call_id,
                                output,
                                is_error,
                            });
                        }
                    }
                }
            }
            "result" => {
                if let Some(usage) = value.get("usage") {
                    if let Some(ev) = extract_usage_event(usage) {
                        out.push(ev);
                    }
                }
                let is_error = value
                    .get("is_error")
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
                    || value
                        .get("subtype")
                        .and_then(Value::as_str)
                        .is_some_and(|sub| sub.starts_with("error"));
                if is_error {
                    let msg = value
                        .get("result")
                        .or_else(|| value.get("error"))
                        .and_then(Value::as_str)
                        .unwrap_or("Claude Code CLI reported an execution error");
                    self.terminal_error = Some(msg.to_string());
                } else if !self.emitted_any_content {
                    if let Some(result_text) = value.get("result").and_then(Value::as_str) {
                        if !result_text.is_empty() {
                            self.emitted_any_content = true;
                            out.push(CliStreamEvent::TextDelta(result_text.to_string()));
                        }
                    }
                }
            }
            _ => {}
        }
    }

    fn parse_codex_event(&mut self, value: &Value, out: &mut Vec<CliStreamEvent>) {
        let event_type = value.get("type").and_then(Value::as_str).unwrap_or("");
        match event_type {
            "item.started" => {
                if let Some(item) = value.get("item") {
                    let item_id = item
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or("codex_item")
                        .to_string();
                    match item.get("type").and_then(Value::as_str) {
                        Some("command_execution") => {
                            let cmd = item.get("command").and_then(Value::as_str).unwrap_or("");
                            if self.started_tools.insert(item_id.clone()) {
                                out.push(CliStreamEvent::ToolStarted {
                                    call_id: item_id,
                                    name: "Bash".to_string(),
                                    arguments_json: json!({ "command": cmd }).to_string(),
                                });
                            }
                        }
                        Some("file_change") => {
                            let args = item
                                .get("changes")
                                .cloned()
                                .unwrap_or_else(|| json!([]));
                            if self.started_tools.insert(item_id.clone()) {
                                out.push(CliStreamEvent::ToolStarted {
                                    call_id: item_id,
                                    name: "FileChange".to_string(),
                                    arguments_json: json!({ "changes": args }).to_string(),
                                });
                            }
                        }
                        Some("mcp_tool_call") => {
                            let tool_name = item
                                .get("tool")
                                .or_else(|| item.get("name"))
                                .and_then(Value::as_str)
                                .unwrap_or("mcp_tool")
                                .to_string();
                            let args = item
                                .get("arguments")
                                .map(Value::to_string)
                                .unwrap_or_else(|| "{}".to_string());
                            if self.started_tools.insert(item_id.clone()) {
                                out.push(CliStreamEvent::ToolStarted {
                                    call_id: item_id,
                                    name: tool_name,
                                    arguments_json: args,
                                });
                            }
                        }
                        _ => {}
                    }
                }
            }
            "item.completed" => {
                if let Some(item) = value.get("item") {
                    let item_id = item
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or("codex_item")
                        .to_string();
                    match item.get("type").and_then(Value::as_str) {
                        Some("reasoning") => {
                            if let Some(text) = item
                                .get("text")
                                .or_else(|| item.get("summary"))
                                .and_then(Value::as_str)
                            {
                                if !text.is_empty() {
                                    out.push(CliStreamEvent::ThinkingDelta(text.to_string()));
                                }
                            }
                        }
                        Some("agent_message" | "message") => {
                            if let Some(text) = extract_codex_message_text(item) {
                                if !text.is_empty() {
                                    if self.emitted_any_content {
                                        out.push(CliStreamEvent::TextDelta(format!("\n\n{text}")));
                                    } else {
                                        out.push(CliStreamEvent::TextDelta(text));
                                    }
                                    self.emitted_any_content = true;
                                }
                            }
                        }
                        Some("command_execution") => {
                            let cmd = item.get("command").and_then(Value::as_str).unwrap_or("");
                            if self.started_tools.insert(item_id.clone()) {
                                out.push(CliStreamEvent::ToolStarted {
                                    call_id: item_id.clone(),
                                    name: "Bash".to_string(),
                                    arguments_json: json!({ "command": cmd }).to_string(),
                                });
                            }
                            let output = item
                                .get("aggregated_output")
                                .or_else(|| item.get("output"))
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string();
                            let exit_code = item.get("exit_code").and_then(Value::as_i64).unwrap_or(0);
                            out.push(CliStreamEvent::ToolFinished {
                                call_id: item_id,
                                output,
                                is_error: exit_code != 0,
                            });
                        }
                        Some("file_change") => {
                            let changes = item.get("changes").cloned().unwrap_or_else(|| json!([]));
                            if self.started_tools.insert(item_id.clone()) {
                                out.push(CliStreamEvent::ToolStarted {
                                    call_id: item_id.clone(),
                                    name: "FileChange".to_string(),
                                    arguments_json: json!({ "changes": changes }).to_string(),
                                });
                            }
                            let summary = summarize_codex_file_changes(item.get("changes"));
                            out.push(CliStreamEvent::ToolFinished {
                                call_id: item_id,
                                output: summary,
                                is_error: item.get("status").and_then(Value::as_str) == Some("failed"),
                            });
                        }
                        Some("mcp_tool_call") => {
                            let tool_name = item
                                .get("tool")
                                .or_else(|| item.get("name"))
                                .and_then(Value::as_str)
                                .unwrap_or("mcp_tool")
                                .to_string();
                            if self.started_tools.insert(item_id.clone()) {
                                out.push(CliStreamEvent::ToolStarted {
                                    call_id: item_id.clone(),
                                    name: tool_name,
                                    arguments_json: "{}".to_string(),
                                });
                            }
                            let output = stringify_tool_content(item.get("result").or_else(|| item.get("output")));
                            let is_error = item.get("status").and_then(Value::as_str) == Some("failed")
                                || item.get("error").is_some_and(|e| !e.is_null());
                            out.push(CliStreamEvent::ToolFinished {
                                call_id: item_id,
                                output,
                                is_error,
                            });
                        }
                        _ => {}
                    }
                }
            }
            "turn.completed" => {
                if let Some(usage) = value.get("usage") {
                    if let Some(ev) = extract_usage_event(usage) {
                        out.push(ev);
                    }
                }
            }
            "turn.failed" | "error" => {
                let msg = value
                    .pointer("/error/message")
                    .or_else(|| value.get("message"))
                    .and_then(Value::as_str)
                    .unwrap_or("Codex CLI reported an execution error");
                self.terminal_error = Some(msg.to_string());
            }
            _ => {}
        }
    }
}

fn extract_codex_message_text(item: &Value) -> Option<String> {
    if let Some(text) = item.get("text").and_then(Value::as_str) {
        return Some(text.to_string());
    }
    let content = item.get("content")?.as_array()?;
    let parts: Vec<&str> = content
        .iter()
        .filter_map(|part| part.get("text").and_then(Value::as_str))
        .collect();
    (!parts.is_empty()).then(|| parts.join(""))
}

fn summarize_codex_file_changes(changes: Option<&Value>) -> String {
    let Some(items) = changes.and_then(Value::as_array) else {
        return "Applied file changes".to_string();
    };
    let lines: Vec<String> = items
        .iter()
        .filter_map(|entry| {
            let path = entry.get("path").and_then(Value::as_str)?;
            let kind = entry
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("modified");
            Some(format!("{kind}: {path}"))
        })
        .collect();
    if lines.is_empty() {
        "Applied file changes".to_string()
    } else {
        lines.join("\n")
    }
}

fn stringify_tool_content(content: Option<&Value>) -> String {
    let Some(val) = content else {
        return String::new();
    };
    match val {
        Value::String(s) => truncate_utf8(s, 16_384),
        Value::Array(items) => {
            let joined: Vec<String> = items
                .iter()
                .map(|item| {
                    item.get("text")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .unwrap_or_else(|| item.to_string())
                })
                .collect();
            truncate_utf8(&joined.join("\n"), 16_384)
        }
        other => truncate_utf8(&other.to_string(), 16_384),
    }
}

fn truncate_utf8(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &text[..end])
}

fn extract_usage_event(usage: &Value) -> Option<CliStreamEvent> {
    let base_in = usage
        .get("input_tokens")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let cache_read = usage
        .get("cache_read_input_tokens")
        .or_else(|| usage.get("cached_input_tokens"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let cache_create = usage
        .get("cache_creation_input_tokens")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let input_tokens = base_in + cache_read + cache_create;
    let output_tokens = usage
        .get("output_tokens")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let total_tokens = usage
        .get("total_tokens")
        .and_then(Value::as_i64)
        .unwrap_or(input_tokens + output_tokens);
    (input_tokens > 0 || output_tokens > 0 || total_tokens > 0).then_some(CliStreamEvent::Usage {
        input_tokens,
        output_tokens,
        total_tokens,
    })
}

fn first_meaningful_error(stderr: &str) -> Option<String> {
    let lines: Vec<&str> = stderr
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    (!lines.is_empty()).then(|| {
        let joined = lines.into_iter().take(6).collect::<Vec<_>>().join(" | ");
        truncate_utf8(&joined, 512)
    })
}

fn is_rate_limit_text(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("rate limit")
        || lower.contains("rate_limit")
        || lower.contains("usage limit")
        || lower.contains("quota")
        || lower.contains("too many requests")
        || lower.contains("429")
}

/// Inspect CLI stderr or terminal error text for rate-limit / quota-window
/// exhaustion and return a cooldown duration in seconds (`[5, 7200]`, default `300`).
pub fn parse_rate_limit_retry_secs(text: &str) -> Option<u64> {
    if !is_rate_limit_text(text) {
        return None;
    }

    let lower = text.to_ascii_lowercase();
    let tokens: Vec<&str> = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect();

    for (idx, token) in tokens.iter().enumerate() {
        // Match standalone numeric token followed by unit ("15 minutes", "45 seconds", "1 hour")
        if let Ok(value) = token.parse::<u64>() {
            if value > 0 {
                if let Some(unit) = tokens.get(idx + 1).copied() {
                    let multiplier = match unit {
                        "s" | "sec" | "secs" | "second" | "seconds" => Some(1u64),
                        "m" | "min" | "mins" | "minute" | "minutes" => Some(60u64),
                        "h" | "hr" | "hrs" | "hour" | "hours" => Some(3600u64),
                        _ => None,
                    };
                    if let Some(mult) = multiplier {
                        return Some(value.saturating_mul(mult).clamp(5, 7200));
                    }
                }
                // Match "retry-after: 60" / "retry after 60"
                if idx >= 2 && tokens[idx - 2] == "retry" && tokens[idx - 1] == "after" {
                    return Some(value.clamp(5, 7200));
                }
            }
        } else if let Some(num_str) = token.strip_suffix('s') {
            if idx >= 2 && tokens[idx - 2] == "retry" && tokens[idx - 1] == "after" {
                if let Ok(value) = num_str.parse::<u64>() {
                    if value > 0 {
                        return Some(value.clamp(5, 7200));
                    }
                }
            }
        } else if let Some(num_str) = token.strip_suffix('m') {
            if idx >= 1 && matches!(tokens[idx - 1], "in" | "after" | "wait") {
                if let Ok(value) = num_str.parse::<u64>() {
                    if value > 0 {
                        return Some(value.saturating_mul(60).clamp(5, 7200));
                    }
                }
            }
        }
    }

    Some(300)
}

#[cfg(test)]
mod tests;
