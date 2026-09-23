//! Tunnel store (Task 9.2.1).
//!
//! Per-workspace tunnel state in the config database (migration 019) with a
//! single optimistic-lock revision, mirroring the Mock store
//! (src/mocks/MockTunnelStore.ts) and the TypeScript domain
//! (src/domain/tunnel.ts): at most one tunnel per workspace, with the
//! active/stopped/failed status machine and the revision + bounds semantics
//! (workspace ≤4096, id ≤96, publicUrl ≤2048, failureMessage ≤500, port
//! 1-65535, UTF-16 string lengths) kept byte-identical where the Mock observes
//! them.
//!
//! The tunnel runtime is **deterministically simulated** (see design.md R1):
//! the security gate keeps the `tunnel` gate `enabled: false`, the 6.2.1
//! execution policy network evaluator is always-deny, and no new Rust
//! dependencies are allowlisted, so no host process or network socket is ever
//! opened and `hostExecution`/`networkExposure` stay `disabled`. The tunnel is
//! a plain persisted record that reopens deterministically after an app
//! restart; the "restart/cleanup" acceptance is locked by tests asserting the
//! store never opens a listener (there is nothing to close at exit).
//!
//! The workspace path is validated by the shared workspace path policy
//! (`workspace::path::workspace_path_key`, same absolute-path + platform
//! normalization used by Execution Policy and Stage Workflow), while the
//! snapshot echoes the caller-provided workspace path. The lazy seed mirrors
//! `createTunnelFixture` exactly: the `/mock/workspace` path receives the rich
//! fixture (fixture copy shared verbatim with the Mock, 8.2.2 template
//! precedent) and every other workspace starts empty at revision 1.

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use url::Url;
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    services::{error::ServiceError, workspace::path::workspace_path_key},
};

// Bounds mirroring src/domain/tunnel.ts. JS string bounds are UTF-16 code-unit
// counts, so Rust parity uses encode_utf16().count().
const MAX_WORKSPACE_PATH_LENGTH: usize = 4_096;
const MAX_TUNNEL_ID_LENGTH: usize = 96;
const MAX_PUBLIC_URL_LENGTH: usize = 2_048;
const MAX_FAILURE_MESSAGE_LENGTH: usize = 500;
const MIN_PORT: i64 = 1;
const MAX_PORT: i64 = 65_535;

/// Deterministic fixture workspace (mirrors the Mock's `/mock/workspace` seed
/// path). Must be an absolute path on the host platform because the workspace
/// path policy rejects non-absolute paths; the directory never needs to exist
/// (best-effort normalization in `workspace::path::workspace_path_key`).
#[cfg(windows)]
const FIXTURE_WORKSPACE_PATH: &str = r"E:\mock\workspace";
#[cfg(not(windows))]
const FIXTURE_WORKSPACE_PATH: &str = "/mock/workspace";

/// Mirrors `TUNNEL_PUBLIC_URL_ORIGIN` in src/mocks/fixtures/tunnelFixtures.ts.
const TUNNEL_PUBLIC_URL_ORIGIN: &str = "https://local-tunnel.preview.invalid";

const TUNNEL_STATUSES: [&str; 3] = ["active", "stopped", "failed"];

// ===========================================================================
// Wire DTOs (camelCase). Output DTOs Serialize; input DTOs Deserialize; the
// tunnel DTO also round-trips through the JSON persistence column.
// ===========================================================================

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TunnelCapabilitiesDto {
    pub adapter: &'static str,
    pub exposure: &'static str,
    pub persistence: &'static str,
    pub host_execution: &'static str,
    pub network_exposure: &'static str,
    pub scope: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalTunnelDto {
    pub id: String,
    pub local_port: i64,
    pub public_url: Option<String>,
    pub status: String,
    pub created_at: String,
    pub updated_at: String,
    pub stopped_at: Option<String>,
    pub failure_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TunnelWorkspaceSnapshotDto {
    pub workspace_path: String,
    pub revision: i64,
    pub capabilities: TunnelCapabilitiesDto,
    pub tunnel: Option<LocalTunnelDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelLoadInputDto {
    pub workspace_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelMutationInputDto {
    pub action: String,
    pub workspace_path: String,
    pub expected_revision: i64,
    pub local_port: Option<i64>,
    pub tunnel_id: Option<String>,
}

// ===========================================================================
// Store
// ===========================================================================

#[derive(Debug)]
pub struct TunnelStore {
    now: fn() -> DateTime<Utc>,
}

/// Internal per-workspace aggregate: one optimistic-lock revision plus the
/// optional tunnel record.
#[derive(Debug, Clone, PartialEq, Eq)]
struct WorkspaceState {
    revision: i64,
    tunnel: Option<LocalTunnelDto>,
}

impl TunnelStore {
    pub fn new() -> Self {
        Self { now: Utc::now }
    }

    #[cfg(test)]
    pub(crate) fn with_now(now: fn() -> DateTime<Utc>) -> Self {
        Self { now }
    }

    pub fn get_capabilities(&self) -> TunnelCapabilitiesDto {
        tunnel_capabilities()
    }

    pub fn load(
        &self,
        db: &AppDatabase,
        input: TunnelLoadInputDto,
    ) -> Result<TunnelWorkspaceSnapshotDto> {
        let workspace_key = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Tunnel load transaction")?;
            let state = ensure_state(&transaction, &workspace_key, &input.workspace_path, &now)?;
            let snapshot = project_snapshot(&input.workspace_path, &state)?;
            transaction
                .commit()
                .context("commit Tunnel load transaction")?;
            Ok(snapshot)
        })
    }

    pub fn create(
        &self,
        db: &AppDatabase,
        input: TunnelMutationInputDto,
    ) -> Result<TunnelWorkspaceSnapshotDto> {
        validate_tunnel_mutation(&input)?;
        let workspace_key = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        let tunnel_id = format!("local-tunnel-{}", Uuid::new_v4());
        let public_url = format!("{TUNNEL_PUBLIC_URL_ORIGIN}/{tunnel_id}");
        let local_port = input
            .local_port
            .ok_or_else(|| ServiceError::validation("localPort", "Tunnel local port is invalid"))?;
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Tunnel create transaction")?;
            let state = ensure_state(&transaction, &workspace_key, &input.workspace_path, &now)?;
            assert_revision(&state, input.expected_revision)?;
            if state
                .tunnel
                .as_ref()
                .is_some_and(|tunnel| tunnel.status == "active")
            {
                return validation("workspacePath", "An active Tunnel already exists");
            }
            let next = WorkspaceState {
                revision: state.revision + 1,
                tunnel: Some(LocalTunnelDto {
                    id: tunnel_id,
                    local_port,
                    public_url: Some(public_url),
                    status: "active".to_owned(),
                    created_at: now.clone(),
                    updated_at: now.clone(),
                    stopped_at: None,
                    failure_message: None,
                }),
            };
            validate_state(&next)?;
            persist_state(&transaction, &workspace_key, &next, &now)?;
            let snapshot = project_snapshot(&input.workspace_path, &next)?;
            transaction
                .commit()
                .context("commit Tunnel create transaction")?;
            Ok(snapshot)
        })
    }

    pub fn stop(
        &self,
        db: &AppDatabase,
        input: TunnelMutationInputDto,
    ) -> Result<TunnelWorkspaceSnapshotDto> {
        validate_tunnel_mutation(&input)?;
        let workspace_key = validate_workspace_path(&input.workspace_path)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Tunnel stop transaction")?;
            let state = ensure_state(&transaction, &workspace_key, &input.workspace_path, &now)?;
            assert_revision(&state, input.expected_revision)?;
            let tunnel_id = input
                .tunnel_id
                .as_deref()
                .ok_or_else(|| ServiceError::validation("tunnelId", "Tunnel ID is invalid"))?;
            let tunnel = state
                .tunnel
                .as_ref()
                .filter(|candidate| candidate.id == tunnel_id)
                .ok_or_else(|| ServiceError::not_found("tunnel", "Tunnel was not found"))?;
            if tunnel.status != "active" {
                return validation("tunnelId", "Tunnel is not active");
            }
            let mut stopped = tunnel.clone();
            stopped.status = "stopped".to_owned();
            stopped.updated_at = now.clone();
            stopped.stopped_at = Some(now.clone());
            let next = WorkspaceState {
                revision: state.revision + 1,
                tunnel: Some(stopped),
            };
            validate_state(&next)?;
            persist_state(&transaction, &workspace_key, &next, &now)?;
            let snapshot = project_snapshot(&input.workspace_path, &next)?;
            transaction
                .commit()
                .context("commit Tunnel stop transaction")?;
            Ok(snapshot)
        })
    }

    /// Restores the deterministic seed state. Idempotent: clearing and
    /// re-seeding produces the same state on every call, mirroring the Mock
    /// store's `reset()` (src/mocks/MockTunnelStore.ts). Test/fixture
    /// boundary, not an IPC command.
    pub fn reset(&self, db: &AppDatabase) -> Result<()> {
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Tunnel reset transaction")?;
            transaction
                .execute("DELETE FROM tunnel_workspace_state", [])
                .context("clear Tunnel state for reset")?;
            transaction
                .commit()
                .context("commit Tunnel reset transaction")?;
            Ok(())
        })
    }
}

impl Default for TunnelStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/tunnel.ts)
// ===========================================================================

fn validate_workspace_path(workspace_path: &str) -> Result<String> {
    if workspace_path.is_empty()
        || workspace_path != workspace_path.trim()
        || utf16_len(workspace_path) > MAX_WORKSPACE_PATH_LENGTH
    {
        return validation(
            "workspacePath",
            "Workspace path is required, trimmed, and bounded",
        );
    }
    // Shared workspace path policy: absolute path + platform normalization.
    workspace_path_key(workspace_path)
}

fn validate_tunnel_mutation(input: &TunnelMutationInputDto) -> Result<()> {
    if input.expected_revision < 1 {
        return validation("expectedRevision", "Expected revision must be positive");
    }
    match input.action.as_str() {
        "create-tunnel" => {
            let port = input.local_port.ok_or_else(|| {
                ServiceError::validation("localPort", "Tunnel local port is invalid")
            })?;
            if !valid_port(port) {
                return validation(
                    "localPort",
                    format!(
                        "Tunnel local port must be an integer from {MIN_PORT} through {MAX_PORT}"
                    ),
                );
            }
            Ok(())
        }
        "stop-tunnel" => {
            if !valid_tunnel_id(input.tunnel_id.as_deref()) {
                return validation("tunnelId", "Tunnel ID is invalid");
            }
            Ok(())
        }
        _ => validation("action", "Tunnel mutation action is invalid"),
    }
}

fn valid_port(value: i64) -> bool {
    (MIN_PORT..=MAX_PORT).contains(&value)
}

/// Matches the domain ID rule `/^[a-zA-Z0-9._:-]+$/` with trim and bound.
fn valid_tunnel_id(value: Option<&str>) -> bool {
    match value {
        Some(id) if !id.is_empty() && id == id.trim() && utf16_len(id) <= MAX_TUNNEL_ID_LENGTH => {
            id.chars().all(|character| {
                character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | ':' | '-')
            })
        }
        _ => false,
    }
}

fn assert_revision(state: &WorkspaceState, expected: i64) -> Result<()> {
    if state.revision != expected {
        return validation("expectedRevision", "Tunnel revision is stale");
    }
    Ok(())
}

// ===========================================================================
// Persistence (config DB, migration 019)
// ===========================================================================

fn ensure_state(
    connection: &Transaction<'_>,
    workspace_key: &str,
    workspace_path: &str,
    now: &str,
) -> Result<WorkspaceState> {
    if let Some(state) = load_state(connection, workspace_key)? {
        return Ok(state);
    }
    let state = seed_state_for(workspace_path);
    validate_state(&state)?;
    persist_state(connection, workspace_key, &state, now)?;
    Ok(state)
}

fn load_state(connection: &Connection, workspace_key: &str) -> Result<Option<WorkspaceState>> {
    let row = connection
        .query_row(
            "SELECT revision, tunnel_json
             FROM tunnel_workspace_state WHERE workspace_path_key = ?1",
            params![workspace_key],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;
    let Some((revision, tunnel_json)) = row else {
        return Ok(None);
    };
    let tunnel: Option<LocalTunnelDto> =
        serde_json::from_str(&tunnel_json).context("parse Tunnel state")?;
    Ok(Some(WorkspaceState { revision, tunnel }))
}

fn persist_state(
    connection: &Transaction<'_>,
    workspace_key: &str,
    state: &WorkspaceState,
    now: &str,
) -> Result<()> {
    let tunnel_json = serde_json::to_string(&state.tunnel).context("serialize Tunnel state")?;
    connection
        .execute(
            "INSERT INTO tunnel_workspace_state (
                workspace_path_key, revision, tunnel_json, updated_at
             ) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(workspace_path_key) DO UPDATE SET
                revision = excluded.revision,
                tunnel_json = excluded.tunnel_json,
                updated_at = excluded.updated_at",
            params![workspace_key, state.revision, tunnel_json, now],
        )
        .context("persist Tunnel state")?;
    Ok(())
}

// ===========================================================================
// Seed fixture (mirrors src/mocks/fixtures/tunnelFixtures.ts verbatim)
// ===========================================================================

fn seed_state_for(workspace_path: &str) -> WorkspaceState {
    if workspace_path == FIXTURE_WORKSPACE_PATH {
        WorkspaceState {
            revision: 1,
            tunnel: Some(LocalTunnelDto {
                id: "tunnel-fixture-active".to_owned(),
                local_port: 4_173,
                public_url: Some(
                    "https://local-tunnel.preview.invalid/tunnel-fixture-active".to_owned(),
                ),
                status: "active".to_owned(),
                created_at: "2026-07-17T23:52:00.000Z".to_owned(),
                updated_at: "2026-07-17T23:52:00.000Z".to_owned(),
                stopped_at: None,
                failure_message: None,
            }),
        }
    } else {
        WorkspaceState {
            revision: 1,
            tunnel: None,
        }
    }
}

// ===========================================================================
// Aggregate invariants (mirroring the domain snapshot/state validators)
// ===========================================================================

fn validate_state(state: &WorkspaceState) -> Result<()> {
    if state.revision < 1 {
        return validation("snapshot", "Tunnel revision must be positive");
    }
    if let Some(tunnel) = &state.tunnel {
        validate_tunnel(tunnel)?;
    }
    Ok(())
}

fn validate_tunnel(tunnel: &LocalTunnelDto) -> Result<()> {
    if !valid_tunnel_id(Some(&tunnel.id)) {
        return validation("snapshot", "Tunnel ID is invalid");
    }
    if !valid_port(tunnel.local_port) {
        return validation(
            "snapshot",
            format!("Tunnel local port must be an integer from {MIN_PORT} through {MAX_PORT}"),
        );
    }
    if !TUNNEL_STATUSES.contains(&tunnel.status.as_str()) {
        return validation("snapshot", "Tunnel status is invalid");
    }
    if !canonical_iso(&tunnel.created_at) || !canonical_iso(&tunnel.updated_at) {
        return validation("snapshot", "Tunnel lifetime timestamps are invalid");
    }
    if let Some(stopped_at) = &tunnel.stopped_at {
        if !canonical_iso(stopped_at) {
            return validation("snapshot", "Tunnel stoppedAt is invalid");
        }
    }
    if let Some(public_url) = &tunnel.public_url {
        if !valid_public_url(public_url) {
            return validation("snapshot", "Tunnel public URL is invalid");
        }
    }
    if let Some(failure_message) = &tunnel.failure_message {
        if !canonical_text(failure_message, MAX_FAILURE_MESSAGE_LENGTH) {
            return validation("snapshot", "Tunnel failure message is invalid");
        }
    }

    let created = parse_iso(&tunnel.created_at);
    let updated = parse_iso(&tunnel.updated_at);
    if updated < created {
        return validation("snapshot", "Tunnel updatedAt cannot precede createdAt");
    }
    if let Some(stopped_at) = &tunnel.stopped_at {
        let stopped = parse_iso(stopped_at);
        if stopped < created || stopped > updated {
            return validation("snapshot", "Tunnel stoppedAt is inconsistent");
        }
    }

    match tunnel.status.as_str() {
        "active" => {
            if tunnel.public_url.is_none()
                || tunnel.stopped_at.is_some()
                || tunnel.failure_message.is_some()
            {
                return validation("snapshot", "Active Tunnel metadata is inconsistent");
            }
        }
        "stopped" => {
            if tunnel.public_url.is_none()
                || tunnel.stopped_at.is_none()
                || tunnel.failure_message.is_some()
            {
                return validation("snapshot", "Stopped Tunnel metadata is inconsistent");
            }
        }
        "failed" => {
            if tunnel.public_url.is_some()
                || tunnel.stopped_at.is_some()
                || tunnel.failure_message.is_none()
            {
                return validation("snapshot", "Failed Tunnel metadata is inconsistent");
            }
        }
        _ => return validation("snapshot", "Tunnel status is invalid"),
    }
    Ok(())
}

fn validate_snapshot(snapshot: &TunnelWorkspaceSnapshotDto) -> Result<()> {
    if snapshot.workspace_path.is_empty()
        || snapshot.workspace_path != snapshot.workspace_path.trim()
        || utf16_len(&snapshot.workspace_path) > MAX_WORKSPACE_PATH_LENGTH
    {
        return validation("snapshot", "Tunnel snapshot workspace path is invalid");
    }
    if snapshot.revision < 1 {
        return validation("snapshot", "Tunnel snapshot revision is invalid");
    }
    let expected = tunnel_capabilities();
    if snapshot.capabilities.adapter != expected.adapter
        || snapshot.capabilities.exposure != expected.exposure
        || snapshot.capabilities.persistence != expected.persistence
        || snapshot.capabilities.host_execution != expected.host_execution
        || snapshot.capabilities.network_exposure != expected.network_exposure
        || snapshot.capabilities.scope != expected.scope
    {
        return validation("snapshot", "Tunnel capabilities are invalid");
    }
    validate_state(&WorkspaceState {
        revision: snapshot.revision,
        tunnel: snapshot.tunnel.clone(),
    })
}

fn project_snapshot(
    workspace_path: &str,
    state: &WorkspaceState,
) -> Result<TunnelWorkspaceSnapshotDto> {
    let snapshot = TunnelWorkspaceSnapshotDto {
        workspace_path: workspace_path.to_owned(),
        revision: state.revision,
        capabilities: tunnel_capabilities(),
        tunnel: state.tunnel.clone(),
    };
    validate_snapshot(&snapshot)?;
    Ok(snapshot)
}

fn tunnel_capabilities() -> TunnelCapabilitiesDto {
    TunnelCapabilitiesDto {
        adapter: "tauri",
        exposure: "simulated",
        persistence: "config",
        host_execution: "disabled",
        network_exposure: "disabled",
        scope: "workspace",
    }
}

fn valid_public_url(value: &str) -> bool {
    if value.is_empty() || value != value.trim() || utf16_len(value) > MAX_PUBLIC_URL_LENGTH {
        return false;
    }
    match Url::parse(value) {
        Ok(parsed) => {
            parsed.scheme() == "https"
                && parsed.username().is_empty()
                && parsed.password().is_none()
                && parsed.fragment().is_none()
                && parsed.as_str() == value
        }
        Err(_) => false,
    }
}

fn canonical_text(value: &str, maximum_length: usize) -> bool {
    !value.is_empty() && value == value.trim() && utf16_len(value) <= maximum_length
}

fn canonical_iso(value: &str) -> bool {
    DateTime::parse_from_rfc3339(value)
        .map(|parsed| parsed.to_rfc3339_opts(SecondsFormat::Millis, true) == value)
        .unwrap_or(false)
}

fn parse_iso(value: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(value)
        .expect("canonical ISO timestamp")
        .with_timezone(&Utc)
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn iso_millis_z(value: &DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;

