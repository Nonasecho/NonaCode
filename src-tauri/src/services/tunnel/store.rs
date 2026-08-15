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
mod tests {
    use chrono::NaiveDateTime;
    use tempfile::TempDir;

    use super::*;
    use crate::db::AppDatabase;

    fn fixture_workspace() -> &'static str {
        FIXTURE_WORKSPACE_PATH
    }

    fn fixed_now(iso: &str) -> DateTime<Utc> {
        NaiveDateTime::parse_from_str(iso, "%Y-%m-%dT%H:%M:%S%.fZ")
            .expect("valid fixed now")
            .and_utc()
    }

    fn fixture() -> (TempDir, AppDatabase, TunnelStore) {
        let temp_dir = TempDir::new().expect("create temp dir");
        let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
        let store = TunnelStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
        (temp_dir, db, store)
    }

    fn load_input(workspace_path: &str) -> TunnelLoadInputDto {
        TunnelLoadInputDto {
            workspace_path: workspace_path.to_owned(),
        }
    }

    fn mutation(
        action: &str,
        workspace_path: &str,
        expected_revision: i64,
    ) -> TunnelMutationInputDto {
        TunnelMutationInputDto {
            action: action.to_owned(),
            workspace_path: workspace_path.to_owned(),
            expected_revision,
            local_port: None,
            tunnel_id: None,
        }
    }

    fn create_input(
        workspace_path: &str,
        expected_revision: i64,
        local_port: i64,
    ) -> TunnelMutationInputDto {
        TunnelMutationInputDto {
            action: "create-tunnel".to_owned(),
            workspace_path: workspace_path.to_owned(),
            expected_revision,
            local_port: Some(local_port),
            tunnel_id: None,
        }
    }

    fn stop_input(
        workspace_path: &str,
        expected_revision: i64,
        tunnel_id: &str,
    ) -> TunnelMutationInputDto {
        TunnelMutationInputDto {
            action: "stop-tunnel".to_owned(),
            workspace_path: workspace_path.to_owned(),
            expected_revision,
            local_port: None,
            tunnel_id: Some(tunnel_id.to_owned()),
        }
    }

    fn service_error(error: &anyhow::Error) -> &ServiceError {
        error
            .downcast_ref::<ServiceError>()
            .expect("typed service error")
    }

    #[test]
    fn loads_the_seeded_fixture_with_persisted_capabilities() -> Result<()> {
        let (_dir, db, store) = fixture();
        let snapshot = store.load(&db, load_input(fixture_workspace()))?;
        assert_eq!(snapshot.workspace_path, fixture_workspace());
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.capabilities.adapter, "tauri");
        assert_eq!(snapshot.capabilities.exposure, "simulated");
        assert_eq!(snapshot.capabilities.persistence, "config");
        assert_eq!(snapshot.capabilities.host_execution, "disabled");
        assert_eq!(snapshot.capabilities.network_exposure, "disabled");
        assert_eq!(snapshot.capabilities.scope, "workspace");
        let tunnel = snapshot.tunnel.expect("fixture tunnel exists");
        assert_eq!(tunnel.id, "tunnel-fixture-active");
        assert_eq!(tunnel.local_port, 4_173);
        assert_eq!(
            tunnel.public_url.as_deref(),
            Some("https://local-tunnel.preview.invalid/tunnel-fixture-active")
        );
        assert_eq!(tunnel.status, "active");
        assert_eq!(tunnel.created_at, "2026-07-17T23:52:00.000Z");
        assert_eq!(tunnel.updated_at, "2026-07-17T23:52:00.000Z");
        assert_eq!(tunnel.stopped_at, None);
        assert_eq!(tunnel.failure_message, None);
        Ok(())
    }

    #[test]
    fn fresh_workspace_starts_empty_and_is_isolated() -> Result<()> {
        let (_dir, db, store) = fixture();
        let snapshot = store.load(&db, load_input("E:/other-workspace"))?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.tunnel, None);
        // The fixture workspace is untouched.
        let fixture_snapshot = store.load(&db, load_input(fixture_workspace()))?;
        assert_eq!(
            fixture_snapshot.tunnel.as_ref().map(|t| t.id.as_str()),
            Some("tunnel-fixture-active")
        );
        Ok(())
    }

    #[test]
    fn create_advances_revision_with_generated_id_and_public_url() -> Result<()> {
        let (_dir, db, store) = fixture();
        let workspace = "E:/tunnel-workspace";
        let snapshot = store.create(&db, create_input(workspace, 1, 8_080))?;
        assert_eq!(snapshot.revision, 2);
        let tunnel = snapshot.tunnel.expect("created tunnel exists");
        assert!(tunnel.id.starts_with("local-tunnel-"));
        assert_eq!(tunnel.local_port, 8_080);
        assert_eq!(
            tunnel.public_url.as_deref(),
            Some(format!("https://local-tunnel.preview.invalid/{}", tunnel.id).as_str())
        );
        assert_eq!(tunnel.status, "active");
        assert_eq!(tunnel.created_at, "2026-08-16T09:30:00.000Z");
        assert_eq!(tunnel.updated_at, "2026-08-16T09:30:00.000Z");
        assert_eq!(tunnel.stopped_at, None);
        assert_eq!(tunnel.failure_message, None);

        // A second create after a stop is a replacement (new id, revision 3).
        let stopped = store.stop(&db, stop_input(workspace, 2, &tunnel.id))?;
        assert_eq!(stopped.revision, 3);
        let replacement = store.create(&db, create_input(workspace, 3, 9_000))?;
        assert_eq!(replacement.revision, 4);
        let replacement_tunnel = replacement.tunnel.expect("replacement tunnel exists");
        assert_ne!(replacement_tunnel.id, tunnel.id);
        assert_eq!(replacement_tunnel.local_port, 9_000);
        assert_eq!(replacement_tunnel.status, "active");
        Ok(())
    }

    #[test]
    fn create_rejects_an_existing_active_tunnel_without_bumping_revision() -> Result<()> {
        let (_dir, db, store) = fixture();
        let error = store
            .create(&db, create_input(fixture_workspace(), 1, 8_080))
            .expect_err("active fixture tunnel must block create");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "workspacePath"
        ));
        assert!(error
            .to_string()
            .contains("An active Tunnel already exists"));
        // The fixture state is untouched.
        let snapshot = store.load(&db, load_input(fixture_workspace()))?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(
            snapshot.tunnel.as_ref().map(|t| t.id.as_str()),
            Some("tunnel-fixture-active")
        );
        Ok(())
    }

    #[test]
    fn stop_marks_only_the_matching_active_tunnel_stopped() -> Result<()> {
        let (_dir, db, store) = fixture();
        let snapshot = store.stop(
            &db,
            stop_input(fixture_workspace(), 1, "tunnel-fixture-active"),
        )?;
        assert_eq!(snapshot.revision, 2);
        let tunnel = snapshot.tunnel.expect("stopped tunnel exists");
        assert_eq!(tunnel.status, "stopped");
        assert_eq!(tunnel.updated_at, "2026-08-16T09:30:00.000Z");
        assert_eq!(
            tunnel.stopped_at.as_deref(),
            Some("2026-08-16T09:30:00.000Z")
        );
        assert_eq!(
            tunnel.public_url.as_deref(),
            Some("https://local-tunnel.preview.invalid/tunnel-fixture-active")
        );
        assert_eq!(tunnel.failure_message, None);
        Ok(())
    }

    #[test]
    fn stop_rejects_missing_and_not_active_tunnels() -> Result<()> {
        let (_dir, db, store) = fixture();
        let missing = store
            .stop(&db, stop_input(fixture_workspace(), 1, "missing-tunnel"))
            .expect_err("missing tunnel must fail");
        assert!(matches!(
            service_error(&missing),
            ServiceError::NotFound { resource, .. } if *resource == "tunnel"
        ));

        // Stop the active tunnel first, then stopping again is not active.
        store.stop(
            &db,
            stop_input(fixture_workspace(), 1, "tunnel-fixture-active"),
        )?;
        let not_active = store
            .stop(
                &db,
                stop_input(fixture_workspace(), 2, "tunnel-fixture-active"),
            )
            .expect_err("stopped tunnel must reject a second stop");
        assert!(matches!(
            service_error(&not_active),
            ServiceError::Validation { field, .. } if *field == "tunnelId"
        ));
        assert!(not_active.to_string().contains("Tunnel is not active"));
        Ok(())
    }

    #[test]
    fn mutations_reject_stale_revision_and_invalid_inputs() -> Result<()> {
        let (_dir, db, store) = fixture();
        let stale = store
            .create(&db, create_input(fixture_workspace(), 7, 8_080))
            .expect_err("stale revision must fail");
        assert!(matches!(
            service_error(&stale),
            ServiceError::Validation { field, .. } if *field == "expectedRevision"
        ));

        let bad_action = store
            .create(&db, mutation("explode", fixture_workspace(), 1))
            .expect_err("invalid action must fail");
        assert!(matches!(
            service_error(&bad_action),
            ServiceError::Validation { field, .. } if *field == "action"
        ));

        let bad_port = store
            .create(&db, create_input(fixture_workspace(), 1, 0))
            .expect_err("out-of-bounds port must fail");
        assert!(matches!(
            service_error(&bad_port),
            ServiceError::Validation { field, .. } if *field == "localPort"
        ));

        let bad_id = store
            .stop(&db, stop_input(fixture_workspace(), 1, "bad id"))
            .expect_err("invalid tunnel id must fail");
        assert!(matches!(
            service_error(&bad_id),
            ServiceError::Validation { field, .. } if *field == "tunnelId"
        ));

        // Failed validations leave the persisted state untouched.
        let snapshot = store.load(&db, load_input(fixture_workspace()))?;
        assert_eq!(snapshot.revision, 1);
        Ok(())
    }

    #[test]
    fn workspace_path_policy_rejects_relative_paths() -> Result<()> {
        let (_dir, db, store) = fixture();
        let error = store
            .load(&db, load_input("relative/workspace"))
            .expect_err("relative workspace path must fail");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "path"
        ));
        Ok(())
    }

    #[test]
    fn revisions_reopen_after_store_restart_and_reset_is_idempotent() -> Result<()> {
        let temp_dir = TempDir::new().expect("create temp dir");
        let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
        let store = TunnelStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
        store.stop(
            &db,
            stop_input(fixture_workspace(), 1, "tunnel-fixture-active"),
        )?;
        let created = store.create(&db, create_input(fixture_workspace(), 2, 9_000))?;
        assert_eq!(created.revision, 3);

        // Reopen: persisted revision and state restore deterministically and
        // remain usable (no lifecycle replay, no listener to clean up).
        let reopened = TunnelStore::with_now(|| fixed_now("2026-08-16T10:00:00.000Z"));
        let snapshot = reopened.load(&db, load_input(fixture_workspace()))?;
        assert_eq!(snapshot.revision, 3);
        let tunnel = snapshot.tunnel.expect("tunnel restored");
        assert_eq!(
            tunnel.id,
            created.tunnel.as_ref().expect("created tunnel").id
        );
        assert_eq!(tunnel.status, "active");
        reopened.stop(&db, stop_input(fixture_workspace(), 3, &tunnel.id))?;

        reopened.reset(&db)?;
        let reset = reopened.load(&db, load_input(fixture_workspace()))?;
        assert_eq!(reset.revision, 1);
        assert_eq!(
            reset.tunnel.as_ref().map(|t| t.id.as_str()),
            Some("tunnel-fixture-active")
        );
        Ok(())
    }

    #[test]
    fn serializes_wire_shapes_with_camel_case() -> Result<()> {
        let capabilities = tunnel_capabilities();
        let wire = serde_json::to_value(&capabilities)?;
        assert_eq!(wire["adapter"], "tauri");
        assert_eq!(wire["exposure"], "simulated");
        assert_eq!(wire["persistence"], "config");
        assert_eq!(wire["hostExecution"], "disabled");
        assert_eq!(wire["networkExposure"], "disabled");
        assert_eq!(wire["scope"], "workspace");

        let (_dir, db, store) = fixture();
        let workspace = "E:/serialize-workspace";
        let snapshot = store.create(&db, create_input(workspace, 1, 8_080))?;
        let value = serde_json::to_value(&snapshot)?;
        assert_eq!(value["workspacePath"], workspace);
        assert_eq!(value["revision"], 2);
        assert!(value["tunnel"]["localPort"].is_number());
        assert!(value["tunnel"]["publicUrl"].is_string());
        assert!(value["tunnel"]["stoppedAt"].is_null());
        assert!(value["tunnel"]["failureMessage"].is_null());
        // The tunnel JSON round-trips the persisted shape.
        let input = TunnelMutationInputDto {
            action: "create-tunnel".to_owned(),
            workspace_path: "E:/round-trip".to_owned(),
            expected_revision: 1,
            local_port: Some(8_081),
            tunnel_id: None,
        };
        let encoded = serde_json::to_value(&input)?;
        let decoded: TunnelMutationInputDto = serde_json::from_value(encoded)?;
        assert_eq!(decoded.workspace_path, "E:/round-trip");
        assert_eq!(decoded.local_port, Some(8_081));
        Ok(())
    }

    #[test]
    fn validates_the_generated_public_url_shape() {
        assert!(valid_public_url(
            "https://local-tunnel.preview.invalid/local-tunnel-1"
        ));
        assert!(valid_public_url(
            "https://local-tunnel.preview.invalid/tunnel-fixture-active"
        ));
        assert!(!valid_public_url(
            "http://local-tunnel.preview.invalid/local-tunnel-1"
        ));
        assert!(!valid_public_url(
            "https://local-tunnel.preview.invalid/tunnel#hash"
        ));
        assert!(!valid_public_url(
            "https://user:pass@local-tunnel.preview.invalid/tunnel"
        ));
        assert!(!valid_public_url(
            "https://LOCAL-TUNNEL.preview.invalid/tunnel"
        ));
    }
}
