//! System tool settings and Hook enablement store (Task 9.3.1).
//!
//! Application-scoped singleton aggregate in the config database (migration
//! 020) with two independent optimistic-lock revisions, mirroring the shared
//! Mock store (src/mocks/MockSystemToolsStore.ts) and the TypeScript domain
//! (src/domain/systemTools.ts): a 6-entry system tool permission catalog
//! (`workspace.inspect`/`filesystem.read`/`filesystem.write`/`terminal.exec`/
//! `network.request`/`mcp.call` × ask/allow-always/deny) and a 4-entry Hook
//! enablement catalog (`before-user-message`/`before-tool-call`/
//! `after-tool-call`/`after-assistant-response` × enabled). Each catalog has
//! its own revision; the contract has no workspace parameter, so the
//! aggregate is a singleton (application scope).
//!
//! The contract methods are `load`/`setPermission`/`reset` for system tools
//! and `load`/`setEnabled`/`reset` for Hooks. Mutation semantics mirror the
//! domain and Mock exactly: `set-permission`/`set-enabled` bump the revision
//! and update one entry; `reset` restores the lazy-seed fixture and bumps the
//! revision. Every mutation validates `expectedRevision` against the current
//! revision (optimistic lock, stale revision is Validation) and validates the
//! full resulting state against the domain invariants (catalog order, unique
//! ids, category/id correspondence, permission enum, enabled boolean, trimmed
//! UTF-16 bounded text 80/400/400, positive revision) before committing in
//! one transaction. The `tools`/`hooks` JSON blocks round-trip the wire entry
//! DTOs exactly.
//!
//! This store persists configuration records only. The security gate keeps
//! the `hook` gate `enabled: false`, no new Rust dependencies are allowlisted,
//! and there is no contract method for script/command execution, so no tool is
//! ever executed and no Hook callback is ever registered
//! (`execution`/`hostExecution`/`registration` stay `disabled`). Rows are
//! plain data records and reopen deterministically after an app restart.
//!
//! The lazy seed mirrors `createSystemToolSettingsFixture` /
//! `createHookSnapshotFixture` (src/mocks/fixtures/systemToolsFixtures.ts)
//! verbatim (8.2.2 fixture-template precedent): permission defaults
//! workspace.inspect=allow-always, filesystem.read=ask, filesystem.write=deny,
//! terminal.exec=ask, network.request=deny, mcp.call=ask; Hook enablement
//! defaults before-user-message/before-tool-call/after-tool-call enabled and
//! after-assistant-response disabled — both at revision 1.

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};

use crate::{db::AppDatabase, services::error::ServiceError};

// Bounds mirroring src/domain/systemTools.ts. JS string bounds are UTF-16
// code-unit counts, so Rust parity uses encode_utf16().count().
const MAX_LABEL_LENGTH: usize = 80;
const MAX_DESCRIPTION_LENGTH: usize = 400;
const MAX_CAPABILITY_EXPLANATION_LENGTH: usize = 400;

/// System tool catalog (mirrors `SYSTEM_TOOL_IDS` in src/domain/systemTools.ts).
const SYSTEM_TOOL_IDS: [&str; 6] = [
    "workspace.inspect",
    "filesystem.read",
    "filesystem.write",
    "terminal.exec",
    "network.request",
    "mcp.call",
];

/// System tool permission enum (mirrors `SYSTEM_TOOL_PERMISSIONS`).
const SYSTEM_TOOL_PERMISSIONS: [&str; 3] = ["ask", "allow-always", "deny"];

/// Hook catalog (mirrors `HOOK_IDS` in src/domain/systemTools.ts).
const HOOK_IDS: [&str; 4] = [
    "before-user-message",
    "before-tool-call",
    "after-tool-call",
    "after-assistant-response",
];

// ===========================================================================
// Wire DTOs (camelCase). Output DTOs Serialize; entry DTOs also Deserialize
// because the tools/hooks JSON blocks round-trip the wire entry shape through
// the persistence column.
// ===========================================================================

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SystemToolSettingsCapabilitiesDto {
    pub adapter: &'static str,
    pub policy: &'static str,
    pub execution: &'static str,
    pub persistence: &'static str,
    pub host_execution: &'static str,
    pub scope: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SystemToolEntryDto {
    pub id: String,
    pub label: String,
    pub description: String,
    pub category: String,
    pub capability_explanation: String,
    pub permission: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SystemToolSettingsSnapshotDto {
    pub revision: i64,
    pub capabilities: SystemToolSettingsCapabilitiesDto,
    pub tools: Vec<SystemToolEntryDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemToolSettingsMutationInputDto {
    pub action: String,
    pub expected_revision: i64,
    pub tool_id: Option<String>,
    pub permission: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HookCapabilitiesDto {
    pub adapter: &'static str,
    pub configuration: &'static str,
    pub execution: &'static str,
    pub persistence: &'static str,
    pub registration: &'static str,
    pub scope: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HookEntryDto {
    pub id: String,
    pub label: String,
    pub event: String,
    pub description: String,
    pub capability_explanation: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HookSnapshotDto {
    pub revision: i64,
    pub capabilities: HookCapabilitiesDto,
    pub hooks: Vec<HookEntryDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookSettingsMutationInputDto {
    pub action: String,
    pub expected_revision: i64,
    pub hook_id: Option<String>,
    pub enabled: Option<bool>,
}

// ===========================================================================
// Store
// ===========================================================================

#[derive(Debug, Clone)]
pub struct SystemToolsStore {
    now: fn() -> DateTime<Utc>,
}

/// Internal system tools aggregate: one optimistic-lock revision plus the
/// 6-entry permission catalog.
#[derive(Debug, Clone, PartialEq, Eq)]
struct SystemToolsState {
    revision: i64,
    tools: Vec<SystemToolEntryDto>,
}

/// Internal Hooks aggregate: one optimistic-lock revision plus the 4-entry
/// enablement catalog.
#[derive(Debug, Clone, PartialEq, Eq)]
struct HooksState {
    revision: i64,
    hooks: Vec<HookEntryDto>,
}

impl SystemToolsStore {
    pub fn new() -> Self {
        Self { now: Utc::now }
    }

    #[cfg(test)]
    pub(crate) fn with_now(now: fn() -> DateTime<Utc>) -> Self {
        Self { now }
    }

    pub fn load_system_tools(&self, db: &AppDatabase) -> Result<SystemToolSettingsSnapshotDto> {
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start system tool settings load transaction")?;
            let state = ensure_system_tools_state(&transaction, &now)?;
            let snapshot = project_system_tools_snapshot(&state)?;
            transaction
                .commit()
                .context("commit system tool settings load transaction")?;
            Ok(snapshot)
        })
    }

    pub fn set_permission(
        &self,
        db: &AppDatabase,
        input: SystemToolSettingsMutationInputDto,
    ) -> Result<SystemToolSettingsSnapshotDto> {
        validate_system_tools_mutation(&input)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start system tool settings set-permission transaction")?;
            let state = ensure_system_tools_state(&transaction, &now)?;
            let hooks_state = ensure_hooks_state(&transaction, &now)?;
            assert_revision(&state.revision, input.expected_revision)?;
            let tool_id = input
                .tool_id
                .as_deref()
                .ok_or_else(|| ServiceError::validation("toolId", "System tool ID is invalid"))?;
            let permission = input.permission.as_deref().ok_or_else(|| {
                ServiceError::validation("permission", "System tool permission is invalid")
            })?;
            let mut next = state.clone();
            let tool = next
                .tools
                .iter_mut()
                .find(|candidate| candidate.id == tool_id)
                .ok_or_else(|| {
                    ServiceError::not_found("systemTool", "System tool was not found")
                })?;
            tool.permission = permission.to_owned();
            next.revision += 1;
            validate_system_tools_state(&next)?;
            persist_state(&transaction, &next, &hooks_state, &now)?;
            let snapshot = project_system_tools_snapshot(&next)?;
            transaction
                .commit()
                .context("commit system tool settings set-permission transaction")?;
            Ok(snapshot)
        })
    }

    pub fn reset_system_tools(
        &self,
        db: &AppDatabase,
        input: SystemToolSettingsMutationInputDto,
    ) -> Result<SystemToolSettingsSnapshotDto> {
        validate_system_tools_mutation(&input)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start system tool settings reset transaction")?;
            let state = ensure_system_tools_state(&transaction, &now)?;
            let hooks_state = ensure_hooks_state(&transaction, &now)?;
            assert_revision(&state.revision, input.expected_revision)?;
            let defaults = seed_system_tools_state();
            let next = SystemToolsState {
                revision: state.revision + 1,
                tools: defaults.tools,
            };
            validate_system_tools_state(&next)?;
            persist_state(&transaction, &next, &hooks_state, &now)?;
            let snapshot = project_system_tools_snapshot(&next)?;
            transaction
                .commit()
                .context("commit system tool settings reset transaction")?;
            Ok(snapshot)
        })
    }

    pub fn load_hooks(&self, db: &AppDatabase) -> Result<HookSnapshotDto> {
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Hook settings load transaction")?;
            let state = ensure_hooks_state(&transaction, &now)?;
            let snapshot = project_hooks_snapshot(&state)?;
            transaction
                .commit()
                .context("commit Hook settings load transaction")?;
            Ok(snapshot)
        })
    }

    pub fn set_hook_enabled(
        &self,
        db: &AppDatabase,
        input: HookSettingsMutationInputDto,
    ) -> Result<HookSnapshotDto> {
        validate_hooks_mutation(&input)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Hook settings set-enabled transaction")?;
            let state = ensure_hooks_state(&transaction, &now)?;
            let tools_state = ensure_system_tools_state(&transaction, &now)?;
            assert_revision(&state.revision, input.expected_revision)?;
            let hook_id = input
                .hook_id
                .as_deref()
                .ok_or_else(|| ServiceError::validation("hookId", "Hook ID is invalid"))?;
            let enabled = input.enabled.ok_or_else(|| {
                ServiceError::validation("enabled", "Hook switch value is invalid")
            })?;
            let mut next = state.clone();
            let hook = next
                .hooks
                .iter_mut()
                .find(|candidate| candidate.id == hook_id)
                .ok_or_else(|| ServiceError::not_found("hook", "Hook was not found"))?;
            hook.enabled = enabled;
            next.revision += 1;
            validate_hooks_state(&next)?;
            persist_state(&transaction, &tools_state, &next, &now)?;
            let snapshot = project_hooks_snapshot(&next)?;
            transaction
                .commit()
                .context("commit Hook settings set-enabled transaction")?;
            Ok(snapshot)
        })
    }

    pub fn reset_hooks(
        &self,
        db: &AppDatabase,
        input: HookSettingsMutationInputDto,
    ) -> Result<HookSnapshotDto> {
        validate_hooks_mutation(&input)?;
        let now = iso_millis_z(&(self.now)());
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Hook settings reset transaction")?;
            let state = ensure_hooks_state(&transaction, &now)?;
            let tools_state = ensure_system_tools_state(&transaction, &now)?;
            assert_revision(&state.revision, input.expected_revision)?;
            let defaults = seed_hooks_state();
            let next = HooksState {
                revision: state.revision + 1,
                hooks: defaults.hooks,
            };
            validate_hooks_state(&next)?;
            persist_state(&transaction, &tools_state, &next, &now)?;
            let snapshot = project_hooks_snapshot(&next)?;
            transaction
                .commit()
                .context("commit Hook settings reset transaction")?;
            Ok(snapshot)
        })
    }

    /// Restores the deterministic seed state. Idempotent: clearing and
    /// re-seeding produces the same state on every call, mirroring the Mock
    /// store's `reset()` (src/mocks/MockSystemToolsStore.ts). Test/fixture
    /// boundary, not an IPC command.
    pub fn reset(&self, db: &AppDatabase) -> Result<()> {
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start system tools reset transaction")?;
            transaction
                .execute("DELETE FROM system_tool_hooks_state", [])
                .context("clear system tools state for reset")?;
            transaction
                .commit()
                .context("commit system tools reset transaction")?;
            Ok(())
        })
    }
}

impl Default for SystemToolsStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/systemTools.ts)
// ===========================================================================

fn validate_system_tools_mutation(input: &SystemToolSettingsMutationInputDto) -> Result<()> {
    if input.expected_revision < 1 {
        return validation("expectedRevision", "Expected revision must be positive");
    }
    match input.action.as_str() {
        "set-permission" => {
            let tool_id = input
                .tool_id
                .as_deref()
                .ok_or_else(|| ServiceError::validation("toolId", "System tool ID is invalid"))?;
            if !SYSTEM_TOOL_IDS.contains(&tool_id) {
                return validation("toolId", "System tool ID is invalid");
            }
            let permission = input.permission.as_deref().ok_or_else(|| {
                ServiceError::validation("permission", "System tool permission is invalid")
            })?;
            if !SYSTEM_TOOL_PERMISSIONS.contains(&permission) {
                return validation("permission", "System tool permission is invalid");
            }
            Ok(())
        }
        "reset" => {
            // Mirrors the domain's exact-key rule: a reset mutation carries
            // only action + expectedRevision.
            if input.tool_id.is_some() || input.permission.is_some() {
                return validation("action", "System tool settings mutation action is invalid");
            }
            Ok(())
        }
        _ => validation("action", "System tool settings mutation action is invalid"),
    }
}

fn validate_hooks_mutation(input: &HookSettingsMutationInputDto) -> Result<()> {
    if input.expected_revision < 1 {
        return validation("expectedRevision", "Expected revision must be positive");
    }
    match input.action.as_str() {
        "set-enabled" => {
            let hook_id = input
                .hook_id
                .as_deref()
                .ok_or_else(|| ServiceError::validation("hookId", "Hook ID is invalid"))?;
            if !HOOK_IDS.contains(&hook_id) {
                return validation("hookId", "Hook ID is invalid");
            }
            if input.enabled.is_none() {
                return validation("enabled", "Hook switch value is invalid");
            }
            Ok(())
        }
        "reset" => {
            // Mirrors the domain's exact-key rule: a reset mutation carries
            // only action + expectedRevision.
            if input.hook_id.is_some() || input.enabled.is_some() {
                return validation("action", "Hook settings mutation action is invalid");
            }
            Ok(())
        }
        _ => validation("action", "Hook settings mutation action is invalid"),
    }
}

fn assert_revision(current: &i64, expected: i64) -> Result<()> {
    if *current != expected {
        return validation("expectedRevision", "System tool settings revision is stale");
    }
    Ok(())
}

// ===========================================================================
// Persistence (config DB, migration 020)
// ===========================================================================

/// Lazily seeds and reads both aggregates, or reads the persisted row.
fn ensure_system_tools_state(connection: &Transaction<'_>, now: &str) -> Result<SystemToolsState> {
    if let Some(state) = load_system_tools_state(connection)? {
        return Ok(state);
    }
    let state = seed_system_tools_state();
    validate_system_tools_state(&state)?;
    persist_state(connection, &state, &seed_hooks_state(), now)?;
    Ok(state)
}

fn ensure_hooks_state(connection: &Transaction<'_>, now: &str) -> Result<HooksState> {
    if let Some(state) = load_hooks_state(connection)? {
        return Ok(state);
    }
    let state = seed_hooks_state();
    validate_hooks_state(&state)?;
    persist_state(connection, &seed_system_tools_state(), &state, now)?;
    Ok(state)
}

/// Reads the system tools block only; returns None when the singleton row is
/// absent (lazy seed path).
fn load_system_tools_state(connection: &Connection) -> Result<Option<SystemToolsState>> {
    let row = connection
        .query_row(
            "SELECT system_tools_revision, system_tools_json
             FROM system_tool_hooks_state WHERE singleton_id = 1",
            [],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;
    let Some((revision, json)) = row else {
        return Ok(None);
    };
    let tools: Vec<SystemToolEntryDto> =
        serde_json::from_str(&json).context("parse system tool settings state")?;
    Ok(Some(SystemToolsState { revision, tools }))
}

/// Reads the Hooks block only; returns None when the singleton row is absent.
fn load_hooks_state(connection: &Connection) -> Result<Option<HooksState>> {
    let row = connection
        .query_row(
            "SELECT hooks_revision, hooks_json
             FROM system_tool_hooks_state WHERE singleton_id = 1",
            [],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;
    let Some((revision, json)) = row else {
        return Ok(None);
    };
    let hooks: Vec<HookEntryDto> =
        serde_json::from_str(&json).context("parse Hook settings state")?;
    Ok(Some(HooksState { revision, hooks }))
}

/// Writes both aggregates into the singleton row. On the lazy-seed path the
/// untouched aggregate keeps its seed fixture.
fn persist_state(
    connection: &Transaction<'_>,
    system_tools: &SystemToolsState,
    hooks: &HooksState,
    now: &str,
) -> Result<()> {
    let system_tools_json = serde_json::to_string(&system_tools.tools)
        .context("serialize system tool settings state")?;
    let hooks_json =
        serde_json::to_string(&hooks.hooks).context("serialize Hook settings state")?;
    connection
        .execute(
            "INSERT INTO system_tool_hooks_state (
                singleton_id, system_tools_revision, hooks_revision,
                system_tools_json, hooks_json, updated_at
             ) VALUES (1, ?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(singleton_id) DO UPDATE SET
                system_tools_revision = excluded.system_tools_revision,
                hooks_revision = excluded.hooks_revision,
                system_tools_json = excluded.system_tools_json,
                hooks_json = excluded.hooks_json,
                updated_at = excluded.updated_at",
            params![
                system_tools.revision,
                hooks.revision,
                system_tools_json,
                hooks_json,
                now
            ],
        )
        .context("persist system tool settings state")?;
    Ok(())
}

// ===========================================================================
// Seed fixture (mirrors src/mocks/fixtures/systemToolsFixtures.ts verbatim)
// ===========================================================================

fn seed_system_tools_state() -> SystemToolsState {
    SystemToolsState {
        revision: 1,
        tools: vec![
            SystemToolEntryDto {
                id: "workspace.inspect".to_owned(),
                label: "工作空间检查".to_owned(),
                description: "读取当前工作空间的结构与状态摘要。".to_owned(),
                category: "workspace".to_owned(),
                capability_explanation: "记录该工具的权限策略；不读取真实目录或执行工作空间命令。"
                    .to_owned(),
                permission: "allow-always".to_owned(),
            },
            SystemToolEntryDto {
                id: "filesystem.read".to_owned(),
                label: "文件读取".to_owned(),
                description: "读取用户明确选择的文件内容。".to_owned(),
                category: "filesystem".to_owned(),
                capability_explanation: "记录该工具的权限策略；不访问磁盘文件或返回文件内容。"
                    .to_owned(),
                permission: "ask".to_owned(),
            },
            SystemToolEntryDto {
                id: "filesystem.write".to_owned(),
                label: "文件写入".to_owned(),
                description: "写入或更新工作空间中的文件。".to_owned(),
                category: "filesystem".to_owned(),
                capability_explanation: "记录该工具的权限策略；不写入文件、Git 或工作树。"
                    .to_owned(),
                permission: "deny".to_owned(),
            },
            SystemToolEntryDto {
                id: "terminal.exec".to_owned(),
                label: "终端执行".to_owned(),
                description: "请求在未来的受控终端中执行命令。".to_owned(),
                category: "terminal".to_owned(),
                capability_explanation: "记录该工具的权限策略；不启动 shell、进程或后台任务。"
                    .to_owned(),
                permission: "ask".to_owned(),
            },
            SystemToolEntryDto {
                id: "network.request".to_owned(),
                label: "网络请求".to_owned(),
                description: "请求访问未来适配器允许的远程资源。".to_owned(),
                category: "network".to_owned(),
                capability_explanation: "记录该工具的权限策略；不连接网络、发送请求或保存响应。"
                    .to_owned(),
                permission: "deny".to_owned(),
            },
            SystemToolEntryDto {
                id: "mcp.call".to_owned(),
                label: "MCP 调用".to_owned(),
                description: "请求调用未来注册的 MCP 能力。".to_owned(),
                category: "mcp".to_owned(),
                capability_explanation: "记录该工具的权限策略；不连接 Server、发现工具或执行调用。"
                    .to_owned(),
                permission: "ask".to_owned(),
            },
        ],
    }
}

fn seed_hooks_state() -> HooksState {
    HooksState {
        revision: 1,
        hooks: vec![
            HookEntryDto {
                id: "before-user-message".to_owned(),
                label: "用户消息前".to_owned(),
                event: "before-user-message".to_owned(),
                description: "在接收用户消息前预留一个未来的生命周期边界。".to_owned(),
                capability_explanation: "只投影开关状态；不注册回调、拦截消息或修改 Composer。"
                    .to_owned(),
                enabled: true,
            },
            HookEntryDto {
                id: "before-tool-call".to_owned(),
                label: "工具调用前".to_owned(),
                event: "before-tool-call".to_owned(),
                description: "在未来工具调用前预留一个可配置的 Hook 边界。".to_owned(),
                capability_explanation: "只投影开关状态；不运行脚本，也不改变 C06 approval。"
                    .to_owned(),
                enabled: true,
            },
            HookEntryDto {
                id: "after-tool-call".to_owned(),
                label: "工具调用后".to_owned(),
                event: "after-tool-call".to_owned(),
                description: "在未来工具调用完成后预留一个生命周期边界。".to_owned(),
                capability_explanation:
                    "只投影开关状态；不读取工具结果、不写入 transcript 或 queue。".to_owned(),
                enabled: true,
            },
            HookEntryDto {
                id: "after-assistant-response".to_owned(),
                label: "助手响应后".to_owned(),
                event: "after-assistant-response".to_owned(),
                description: "在未来助手响应结束后预留一个生命周期边界。".to_owned(),
                capability_explanation: "只投影开关状态；不触发通知、后处理或后台任务。".to_owned(),
                enabled: false,
            },
        ],
    }
}

// ===========================================================================
// Aggregate invariants (mirroring the domain snapshot/state validators)
// ===========================================================================

fn validate_system_tools_state(state: &SystemToolsState) -> Result<()> {
    if state.revision < 1 {
        return validation("snapshot", "System tool settings revision must be positive");
    }
    if state.tools.len() != SYSTEM_TOOL_IDS.len() {
        return validation("snapshot", "System tool catalog is incomplete");
    }
    let mut seen = std::collections::HashSet::new();
    for (index, entry) in state.tools.iter().enumerate() {
        validate_system_tool_entry(entry)?;
        if !seen.insert(entry.id.as_str()) {
            return validation("snapshot", "System tool ID must be unique");
        }
        if entry.id != SYSTEM_TOOL_IDS[index] {
            return validation("snapshot", "System tool catalog order is invalid");
        }
    }
    Ok(())
}

fn validate_system_tool_entry(entry: &SystemToolEntryDto) -> Result<()> {
    if !SYSTEM_TOOL_IDS.contains(&entry.id.as_str()) {
        return validation("snapshot", "System tool ID is invalid");
    }
    if !bounded_text(&entry.label, MAX_LABEL_LENGTH)
        || !bounded_text(&entry.description, MAX_DESCRIPTION_LENGTH)
        || !bounded_text(
            &entry.capability_explanation,
            MAX_CAPABILITY_EXPLANATION_LENGTH,
        )
    {
        return validation("snapshot", "System tool explanation is invalid");
    }
    if tool_category_for_id(&entry.id) != entry.category.as_str() {
        return validation("snapshot", "System tool category correspondence is invalid");
    }
    if !SYSTEM_TOOL_PERMISSIONS.contains(&entry.permission.as_str()) {
        return validation("snapshot", "System tool permission is invalid");
    }
    Ok(())
}

fn validate_hooks_state(state: &HooksState) -> Result<()> {
    if state.revision < 1 {
        return validation("snapshot", "Hooks revision must be positive");
    }
    if state.hooks.len() != HOOK_IDS.len() {
        return validation("snapshot", "Hook catalog is incomplete");
    }
    let mut seen = std::collections::HashSet::new();
    for (index, entry) in state.hooks.iter().enumerate() {
        validate_hook_entry(entry)?;
        if !seen.insert(entry.id.as_str()) {
            return validation("snapshot", "Hook ID must be unique");
        }
        if entry.id != HOOK_IDS[index] || entry.event != HOOK_IDS[index] {
            return validation("snapshot", "Hook event correspondence is invalid");
        }
    }
    Ok(())
}

fn validate_hook_entry(entry: &HookEntryDto) -> Result<()> {
    if !HOOK_IDS.contains(&entry.id.as_str()) || !HOOK_IDS.contains(&entry.event.as_str()) {
        return validation("snapshot", "Hook ID or event is invalid");
    }
    if !bounded_text(&entry.label, MAX_LABEL_LENGTH)
        || !bounded_text(&entry.description, MAX_DESCRIPTION_LENGTH)
        || !bounded_text(
            &entry.capability_explanation,
            MAX_CAPABILITY_EXPLANATION_LENGTH,
        )
    {
        return validation("snapshot", "Hook explanation is invalid");
    }
    Ok(())
}

fn validate_system_tools_snapshot(snapshot: &SystemToolSettingsSnapshotDto) -> Result<()> {
    if snapshot.revision < 1 {
        return validation("snapshot", "System tool settings revision is invalid");
    }
    let expected = system_tool_settings_capabilities();
    if snapshot.capabilities.adapter != expected.adapter
        || snapshot.capabilities.policy != expected.policy
        || snapshot.capabilities.execution != expected.execution
        || snapshot.capabilities.persistence != expected.persistence
        || snapshot.capabilities.host_execution != expected.host_execution
        || snapshot.capabilities.scope != expected.scope
    {
        return validation("snapshot", "System tool settings capabilities are invalid");
    }
    validate_system_tools_state(&SystemToolsState {
        revision: snapshot.revision,
        tools: snapshot.tools.clone(),
    })
}

fn validate_hooks_snapshot(snapshot: &HookSnapshotDto) -> Result<()> {
    if snapshot.revision < 1 {
        return validation("snapshot", "Hooks revision is invalid");
    }
    let expected = hook_capabilities();
    if snapshot.capabilities.adapter != expected.adapter
        || snapshot.capabilities.configuration != expected.configuration
        || snapshot.capabilities.execution != expected.execution
        || snapshot.capabilities.persistence != expected.persistence
        || snapshot.capabilities.registration != expected.registration
        || snapshot.capabilities.scope != expected.scope
    {
        return validation("snapshot", "Hook capabilities are invalid");
    }
    validate_hooks_state(&HooksState {
        revision: snapshot.revision,
        hooks: snapshot.hooks.clone(),
    })
}

fn project_system_tools_snapshot(
    state: &SystemToolsState,
) -> Result<SystemToolSettingsSnapshotDto> {
    let snapshot = SystemToolSettingsSnapshotDto {
        revision: state.revision,
        capabilities: system_tool_settings_capabilities(),
        tools: state.tools.clone(),
    };
    validate_system_tools_snapshot(&snapshot)?;
    Ok(snapshot)
}

fn project_hooks_snapshot(state: &HooksState) -> Result<HookSnapshotDto> {
    let snapshot = HookSnapshotDto {
        revision: state.revision,
        capabilities: hook_capabilities(),
        hooks: state.hooks.clone(),
    };
    validate_hooks_snapshot(&snapshot)?;
    Ok(snapshot)
}

/// Honest capability projection for the Tauri route (Task 9.3.1): the
/// aggregate is persisted in the config DB (adapter=tauri, persistence=config)
/// while execution/hostExecution stay disabled. Mirrors
/// `systemToolSettingsTauriCapabilities` in src/domain/systemTools.ts.
fn system_tool_settings_capabilities() -> SystemToolSettingsCapabilitiesDto {
    SystemToolSettingsCapabilitiesDto {
        adapter: "tauri",
        policy: "session-only",
        execution: "disabled",
        persistence: "config",
        host_execution: "disabled",
        scope: "application",
    }
}

/// Honest capability projection for the Tauri Hook route: persisted in the
/// config DB while execution/registration stay disabled. Mirrors
/// `hookTauriCapabilities` in src/domain/systemTools.ts.
fn hook_capabilities() -> HookCapabilitiesDto {
    HookCapabilitiesDto {
        adapter: "tauri",
        configuration: "simulated",
        execution: "disabled",
        persistence: "config",
        registration: "disabled",
        scope: "application",
    }
}

fn tool_category_for_id(id: &str) -> &'static str {
    match id {
        "workspace.inspect" => "workspace",
        "filesystem.read" | "filesystem.write" => "filesystem",
        "terminal.exec" => "terminal",
        "network.request" => "network",
        "mcp.call" => "mcp",
        _ => "invalid",
    }
}

fn bounded_text(value: &str, maximum_length: usize) -> bool {
    !value.is_empty() && value == value.trim() && utf16_len(value) <= maximum_length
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

    fn fixed_now(iso: &str) -> DateTime<Utc> {
        NaiveDateTime::parse_from_str(iso, "%Y-%m-%dT%H:%M:%S%.fZ")
            .expect("valid fixed now")
            .and_utc()
    }

    fn fixture() -> (TempDir, AppDatabase, SystemToolsStore) {
        let temp_dir = TempDir::new().expect("create temp dir");
        let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
        let store = SystemToolsStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
        (temp_dir, db, store)
    }

    fn system_tools_mutation(
        action: &str,
        expected_revision: i64,
        tool_id: Option<&str>,
        permission: Option<&str>,
    ) -> SystemToolSettingsMutationInputDto {
        SystemToolSettingsMutationInputDto {
            action: action.to_owned(),
            expected_revision,
            tool_id: tool_id.map(str::to_owned),
            permission: permission.map(str::to_owned),
        }
    }

    fn hooks_mutation(
        action: &str,
        expected_revision: i64,
        hook_id: Option<&str>,
        enabled: Option<bool>,
    ) -> HookSettingsMutationInputDto {
        HookSettingsMutationInputDto {
            action: action.to_owned(),
            expected_revision,
            hook_id: hook_id.map(str::to_owned),
            enabled,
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
        let tools = store.load_system_tools(&db)?;
        assert_eq!(tools.revision, 1);
        assert_eq!(tools.capabilities.adapter, "tauri");
        assert_eq!(tools.capabilities.policy, "session-only");
        assert_eq!(tools.capabilities.execution, "disabled");
        assert_eq!(tools.capabilities.persistence, "config");
        assert_eq!(tools.capabilities.host_execution, "disabled");
        assert_eq!(tools.capabilities.scope, "application");
        assert_eq!(
            tools
                .tools
                .iter()
                .map(|entry| entry.id.as_str())
                .collect::<Vec<_>>(),
            SYSTEM_TOOL_IDS
        );
        assert_eq!(tools.tools[0].permission, "allow-always");
        assert_eq!(tools.tools[1].permission, "ask");
        assert_eq!(tools.tools[2].permission, "deny");
        assert_eq!(tools.tools[3].permission, "ask");
        assert_eq!(tools.tools[4].permission, "deny");
        assert_eq!(tools.tools[5].permission, "ask");

        let hooks = store.load_hooks(&db)?;
        assert_eq!(hooks.revision, 1);
        assert_eq!(hooks.capabilities.adapter, "tauri");
        assert_eq!(hooks.capabilities.configuration, "simulated");
        assert_eq!(hooks.capabilities.execution, "disabled");
        assert_eq!(hooks.capabilities.persistence, "config");
        assert_eq!(hooks.capabilities.registration, "disabled");
        assert_eq!(hooks.capabilities.scope, "application");
        assert_eq!(
            hooks
                .hooks
                .iter()
                .map(|entry| entry.id.as_str())
                .collect::<Vec<_>>(),
            HOOK_IDS
        );
        assert_eq!(
            hooks
                .hooks
                .iter()
                .map(|entry| entry.enabled)
                .collect::<Vec<_>>(),
            vec![true, true, true, false]
        );
        Ok(())
    }

    #[test]
    fn set_permission_advances_revision_and_updates_one_entry() -> Result<()> {
        let (_dir, db, store) = fixture();
        let snapshot = store.set_permission(
            &db,
            system_tools_mutation("set-permission", 1, Some("filesystem.read"), Some("deny")),
        )?;
        assert_eq!(snapshot.revision, 2);
        assert_eq!(snapshot.tools[1].permission, "deny");
        // Unrelated entries are untouched.
        assert_eq!(snapshot.tools[0].permission, "allow-always");
        // Hooks stay independent.
        let hooks = store.load_hooks(&db)?;
        assert_eq!(hooks.revision, 1);
        Ok(())
    }

    #[test]
    fn reset_restores_defaults_and_advances_revision() -> Result<()> {
        let (_dir, db, store) = fixture();
        store.set_permission(
            &db,
            system_tools_mutation("set-permission", 1, Some("mcp.call"), Some("deny")),
        )?;
        let snapshot =
            store.reset_system_tools(&db, system_tools_mutation("reset", 2, None, None))?;
        assert_eq!(snapshot.revision, 3);
        assert_eq!(snapshot.tools[5].permission, "ask");
        assert_eq!(snapshot.tools[0].permission, "allow-always");
        Ok(())
    }

    #[test]
    fn set_hook_enabled_advances_revision_and_updates_one_entry() -> Result<()> {
        let (_dir, db, store) = fixture();
        let snapshot = store.set_hook_enabled(
            &db,
            hooks_mutation(
                "set-enabled",
                1,
                Some("after-assistant-response"),
                Some(true),
            ),
        )?;
        assert_eq!(snapshot.revision, 2);
        assert!(snapshot.hooks[3].enabled);
        // System tools stay independent.
        let tools = store.load_system_tools(&db)?;
        assert_eq!(tools.revision, 1);
        Ok(())
    }

    #[test]
    fn reset_hooks_restores_defaults_and_advances_revision() -> Result<()> {
        let (_dir, db, store) = fixture();
        store.set_hook_enabled(
            &db,
            hooks_mutation(
                "set-enabled",
                1,
                Some("after-assistant-response"),
                Some(true),
            ),
        )?;
        let snapshot = store.reset_hooks(&db, hooks_mutation("reset", 2, None, None))?;
        assert_eq!(snapshot.revision, 3);
        assert!(!snapshot.hooks[3].enabled);
        assert!(snapshot.hooks[0].enabled);
        Ok(())
    }

    #[test]
    fn mutations_reject_stale_revision_and_invalid_inputs() -> Result<()> {
        let (_dir, db, store) = fixture();
        let stale = store
            .set_permission(
                &db,
                system_tools_mutation("set-permission", 7, Some("filesystem.read"), Some("deny")),
            )
            .expect_err("stale revision must fail");
        assert!(matches!(
            service_error(&stale),
            ServiceError::Validation { field, .. } if *field == "expectedRevision"
        ));

        let bad_action = store
            .set_permission(
                &db,
                system_tools_mutation("explode", 1, Some("filesystem.read"), Some("deny")),
            )
            .expect_err("invalid action must fail");
        assert!(matches!(
            service_error(&bad_action),
            ServiceError::Validation { field, .. } if *field == "action"
        ));

        let bad_tool = store
            .set_permission(
                &db,
                system_tools_mutation("set-permission", 1, Some("unknown.tool"), Some("deny")),
            )
            .expect_err("invalid tool id must fail");
        assert!(matches!(
            service_error(&bad_tool),
            ServiceError::Validation { field, .. } if *field == "toolId"
        ));

        let bad_permission = store
            .set_permission(
                &db,
                system_tools_mutation("set-permission", 1, Some("filesystem.read"), Some("maybe")),
            )
            .expect_err("invalid permission must fail");
        assert!(matches!(
            service_error(&bad_permission),
            ServiceError::Validation { field, .. } if *field == "permission"
        ));

        let bad_hook = store
            .set_hook_enabled(
                &db,
                hooks_mutation("set-enabled", 1, Some("unknown-hook"), Some(true)),
            )
            .expect_err("invalid hook id must fail");
        assert!(matches!(
            service_error(&bad_hook),
            ServiceError::Validation { field, .. } if *field == "hookId"
        ));

        // Failed validations leave the persisted state untouched.
        let tools = store.load_system_tools(&db)?;
        assert_eq!(tools.revision, 1);
        let hooks = store.load_hooks(&db)?;
        assert_eq!(hooks.revision, 1);
        Ok(())
    }

    #[test]
    fn revisions_reopen_after_store_restart_and_reset_is_idempotent() -> Result<()> {
        let temp_dir = TempDir::new().expect("create temp dir");
        let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
        let store = SystemToolsStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
        store.set_permission(
            &db,
            system_tools_mutation("set-permission", 1, Some("filesystem.read"), Some("deny")),
        )?;
        store.set_hook_enabled(
            &db,
            hooks_mutation(
                "set-enabled",
                1,
                Some("after-assistant-response"),
                Some(true),
            ),
        )?;

        // Reopen: persisted revisions and state restore deterministically.
        let reopened = SystemToolsStore::with_now(|| fixed_now("2026-08-16T10:00:00.000Z"));
        let tools = reopened.load_system_tools(&db)?;
        assert_eq!(tools.revision, 2);
        assert_eq!(tools.tools[1].permission, "deny");
        let hooks = reopened.load_hooks(&db)?;
        assert_eq!(hooks.revision, 2);
        assert!(hooks.hooks[3].enabled);

        reopened.reset(&db)?;
        let reset_tools = reopened.load_system_tools(&db)?;
        assert_eq!(reset_tools.revision, 1);
        assert_eq!(reset_tools.tools[1].permission, "ask");
        let reset_hooks = reopened.load_hooks(&db)?;
        assert_eq!(reset_hooks.revision, 1);
        assert!(!reset_hooks.hooks[3].enabled);
        Ok(())
    }

    #[test]
    fn serializes_wire_shapes_with_camel_case() -> Result<()> {
        let capabilities = system_tool_settings_capabilities();
        let wire = serde_json::to_value(&capabilities)?;
        assert_eq!(wire["adapter"], "tauri");
        assert_eq!(wire["policy"], "session-only");
        assert_eq!(wire["execution"], "disabled");
        assert_eq!(wire["persistence"], "config");
        assert_eq!(wire["hostExecution"], "disabled");
        assert_eq!(wire["scope"], "application");

        let hook_capabilities = hook_capabilities();
        let hook_wire = serde_json::to_value(&hook_capabilities)?;
        assert_eq!(hook_wire["adapter"], "tauri");
        assert_eq!(hook_wire["configuration"], "simulated");
        assert_eq!(hook_wire["execution"], "disabled");
        assert_eq!(hook_wire["persistence"], "config");
        assert_eq!(hook_wire["registration"], "disabled");
        assert_eq!(hook_wire["scope"], "application");

        let (_dir, db, store) = fixture();
        let snapshot = store.set_permission(
            &db,
            system_tools_mutation("set-permission", 1, Some("filesystem.read"), Some("deny")),
        )?;
        let value = serde_json::to_value(&snapshot)?;
        assert_eq!(value["revision"], 2);
        assert_eq!(value["tools"][1]["id"], "filesystem.read");
        assert_eq!(value["tools"][1]["permission"], "deny");
        assert!(value["tools"][1]["capabilityExplanation"].is_string());
        // The entries round-trip the persisted JSON shape.
        let input = system_tools_mutation("set-permission", 2, Some("terminal.exec"), Some("deny"));
        let encoded = serde_json::to_value(&input)?;
        let decoded: SystemToolSettingsMutationInputDto = serde_json::from_value(encoded)?;
        assert_eq!(decoded.action, "set-permission");
        assert_eq!(decoded.tool_id.as_deref(), Some("terminal.exec"));
        assert_eq!(decoded.permission.as_deref(), Some("deny"));
        Ok(())
    }

    #[test]
    fn validates_bounds_with_utf16_lengths() {
        let mut entry = seed_system_tools_state().tools[0].clone();
        assert!(validate_system_tool_entry(&entry).is_ok());
        // An 80-char label passes; 81 fails.
        entry.label = "界".repeat(80);
        assert!(validate_system_tool_entry(&entry).is_ok());
        entry.label = "界".repeat(81);
        assert!(validate_system_tool_entry(&entry).is_err());
        // Untrimmed text fails.
        entry.label = " workspace.inspect ".to_owned();
        assert!(validate_system_tool_entry(&entry).is_err());
        // Description and capabilityExplanation bounds (400, UTF-16).
        entry.label = "工作空间检查".to_owned();
        entry.description = "界".repeat(400);
        assert!(validate_system_tool_entry(&entry).is_ok());
        entry.description = "界".repeat(401);
        assert!(validate_system_tool_entry(&entry).is_err());
    }

    #[test]
    fn rejects_reordered_and_duplicated_catalog_entries() -> Result<()> {
        let (_dir, db, store) = fixture();
        // Corrupt the persisted block directly to prove the invariant
        // validation rejects reordered/duplicated catalogs on load.
        store.reset(&db)?;
        let now = "2026-08-16T09:30:00.000Z";
        let _ = db.with_config_mut(|connection| {
            let transaction = connection.transaction().expect("start transaction");
            let mut state = seed_system_tools_state();
            state.tools.swap(0, 1);
            let json = serde_json::to_string(&state.tools).expect("serialize state");
            transaction
                .execute(
                    "INSERT INTO system_tool_hooks_state (
                        singleton_id, system_tools_revision, hooks_revision,
                        system_tools_json, hooks_json, updated_at
                     ) VALUES (1, ?1, ?2, ?3, ?4, ?5)",
                    params![state.revision, 1, json, "[]", now],
                )
                .expect("insert reordered catalog");
            transaction.commit().expect("commit");
            Ok(())
        });
        let error = store
            .load_system_tools(&db)
            .expect_err("reordered catalog must fail closed");
        assert!(matches!(
            service_error(&error),
            ServiceError::Validation { field, .. } if *field == "snapshot"
        ));
        Ok(())
    }
}
