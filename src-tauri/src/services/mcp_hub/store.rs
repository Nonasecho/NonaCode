//! Persisted MCP Hub catalog cache (Task 8.1.1).
//!
//! Global singleton aggregate in the config database. The catalog revision
//! locks install mutations (expectedRevision optimistic lock), matching the
//! Mock store (src/mocks/MockMcpHubStore.ts) and the TypeScript domain in
//! `src/domain/mcpHub.ts`. The catalog is an offline cache: seed rows mirror
//! src/mocks/fixtures/mcpHubFixtures.ts exactly and there is no runtime
//! network fetch, so the cache is the only source.
//!
//! Install is simulated (no package download or filesystem side effect). The
//! store walks the Mock's state machine (available -> installing -> installed)
//! inside one SQLite transaction, records the canonical per-entry staging
//! directory as a boundary (`<data_dir>/staging/mcp-hub/<entry_id>`), and
//! rejects any entry id that could escape that root. Validation replicates the
//! domain's bounds and ID rule (UTF-16 code-unit lengths, lowercase/digit
//! dotted-segment IDs, query normalization trim + lower-case, bounded
//! collections).

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};

use crate::{db::AppDatabase, services::error::ServiceError};

// Bounds mirroring src/domain/mcpHub.ts. JS string bounds are UTF-16 code-unit
// counts, so Rust parity uses encode_utf16().count().
const MAX_QUERY_LENGTH: usize = 200;
const MAX_ID_LENGTH: usize = 96;
const MAX_NAME_LENGTH: usize = 120;
const MAX_PUBLISHER_LENGTH: usize = 120;
const MAX_SUMMARY_LENGTH: usize = 500;
const MAX_TAG_LENGTH: usize = 60;
const MAX_CATEGORY_LABEL_LENGTH: usize = 80;
const MAX_CATEGORY_DESCRIPTION_LENGTH: usize = 240;
const MAX_CATEGORIES: usize = 24;
const MAX_ENTRIES: usize = 100;
const MAX_TAGS_PER_ENTRY: usize = 12;
const MAX_CATEGORIES_PER_ENTRY: usize = 8;

// ===========================================================================
// Wire DTOs (camelCase). Output DTOs Serialize; input DTOs Deserialize.
// ===========================================================================

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpHubCapabilitiesDto {
    pub adapter: &'static str,
    pub catalog: &'static str,
    pub installation: &'static str,
    pub persistence: &'static str,
    pub network_access: &'static str,
    pub server_management: &'static str,
    pub tool_discovery: &'static str,
    pub pagination: &'static str,
    pub scope: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpHubCategoryDto {
    pub id: String,
    pub sort_order: i64,
    pub label: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpHubCatalogEntryDto {
    pub id: String,
    pub sort_order: i64,
    pub name: String,
    pub publisher: String,
    pub summary: String,
    pub tags: Vec<String>,
    pub category_ids: Vec<String>,
    pub installation_status: String,
    pub installed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpHubBrowseResultDto {
    pub revision: i64,
    pub capabilities: McpHubCapabilitiesDto,
    pub categories: Vec<McpHubCategoryDto>,
    pub entries: Vec<McpHubCatalogEntryDto>,
    pub normalized_query: String,
    pub category_id: Option<String>,
    pub total: i64,
    pub has_more: bool,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpHubBrowseInputDto {
    pub query: String,
    pub category_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpHubInstallInputDto {
    pub action: String,
    pub entry_id: String,
    pub expected_revision: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpHubInstallResultDto {
    pub revision: i64,
    pub entry: McpHubCatalogEntryDto,
}

// ===========================================================================
// Store
// ===========================================================================

#[derive(Debug)]
pub struct McpHubStore {
    now: fn() -> DateTime<Utc>,
}

impl McpHubStore {
    pub fn new() -> Self {
        Self { now: Utc::now }
    }

    #[cfg(test)]
    pub(crate) fn with_now(now: fn() -> DateTime<Utc>) -> Self {
        Self { now }
    }

    pub fn get_capabilities(&self) -> McpHubCapabilitiesDto {
        capabilities()
    }

    pub fn browse(
        &self,
        db: &AppDatabase,
        input: McpHubBrowseInputDto,
    ) -> Result<McpHubBrowseResultDto> {
        let normalized_query = input.query.trim().to_lowercase();
        if utf16_len(&normalized_query) > MAX_QUERY_LENGTH {
            return validation("query", "MCP Hub query is too long");
        }
        validate_category_filter(input.category_id.as_deref())?;
        db.with_config(|connection| {
            let snapshot = load_catalog(connection)?;
            if let Some(category_id) = &input.category_id {
                if !snapshot
                    .categories
                    .iter()
                    .any(|category| &category.id == category_id)
                {
                    return validation("categoryId", "MCP Hub category is unavailable");
                }
            }
            let entries = snapshot
                .entries
                .iter()
                .filter(|entry| {
                    entry_matches_query(entry, &normalized_query, input.category_id.as_deref())
                })
                .cloned()
                .collect::<Vec<_>>();
            let result = McpHubBrowseResultDto {
                revision: snapshot.revision,
                capabilities: capabilities(),
                categories: snapshot.categories,
                entries,
                normalized_query,
                category_id: input.category_id,
                total: 0,
                has_more: false,
                next_cursor: None,
            };
            let result = McpHubBrowseResultDto {
                total: result.entries.len() as i64,
                ..result
            };
            validate_browse_result(&result)?;
            Ok(result)
        })
    }

    pub fn install(
        &self,
        db: &AppDatabase,
        input: McpHubInstallInputDto,
    ) -> Result<McpHubInstallResultDto> {
        validate_install_input(&input)?;
        let installed_at = iso_millis_z(&(self.now)());
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start MCP Hub install transaction")?;
            assert_catalog_revision(&transaction, input.expected_revision)?;
            let entry = load_entry(&transaction, &input.entry_id)?
                .ok_or_else(|| ServiceError::not_found("entry", "MCP Hub entry was not found"))?;
            if entry.installation_status != "available" {
                return validation("entryId", "MCP Hub entry is not available for installation");
            }
            // Package staging boundary: the entry id is already validated as a
            // single safe ID segment; this second check guarantees the recorded
            // staging path stays under <data_dir>/staging/mcp-hub/.
            let staging_path = staging_path_for(db.data_dir(), &input.entry_id)?;
            set_entry_installing(&transaction, &input.entry_id, &staging_path)?;
            set_entry_installed(&transaction, &input.entry_id, &installed_at)?;
            bump_catalog_revision(&transaction)?;
            let revision = read_catalog_revision(&transaction)?;
            let entry = load_entry(&transaction, &input.entry_id)?
                .ok_or_else(|| ServiceError::not_found("entry", "MCP Hub entry was not found"))?;
            transaction
                .commit()
                .context("commit MCP Hub install transaction")?;
            Ok(McpHubInstallResultDto { revision, entry })
        })?;
        validate_install_result(&result)?;
        Ok(result)
    }

    /// Restores the seeded fixture catalog. Idempotent: clearing and re-seeding
    /// produces the same state on every call, mirroring the Mock store's
    /// `reset()` (src/mocks/MockMcpHubStore.ts). This is a test/fixture
    /// boundary, not an IPC command (Task 8.1.1 keeps three commands).
    pub fn reset(&self, db: &AppDatabase) -> Result<()> {
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start MCP Hub reset transaction")?;
            transaction
                .execute("DELETE FROM mcp_hub_entry", [])
                .context("clear MCP Hub entries for reset")?;
            transaction
                .execute("DELETE FROM mcp_hub_category", [])
                .context("clear MCP Hub categories for reset")?;
            transaction
                .execute("DELETE FROM mcp_hub_catalog_state", [])
                .context("clear MCP Hub catalog state for reset")?;
            insert_seed_rows(&transaction)?;
            transaction
                .commit()
                .context("commit MCP Hub reset transaction")?;
            Ok(())
        })
    }
}

impl Default for McpHubStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Validation and normalization (mirroring src/domain/mcpHub.ts)
// ===========================================================================

fn validate_category_filter(category_id: Option<&str>) -> Result<()> {
    if let Some(category_id) = category_id {
        if !valid_hub_id(category_id) {
            return validation("categoryId", "MCP Hub category ID is invalid");
        }
    }
    Ok(())
}

fn validate_install_input(input: &McpHubInstallInputDto) -> Result<()> {
    if input.action != "install" {
        return validation("action", "MCP Hub install action is invalid");
    }
    if !valid_hub_id(&input.entry_id) {
        return validation("entryId", "MCP Hub entry ID is invalid");
    }
    if input.expected_revision < 1 {
        return validation("expectedRevision", "Expected revision must be positive");
    }
    Ok(())
}

/// Matches the domain's MCP Hub ID rule: lowercase/digit segments separated by
/// a single `.`, `_`, `:`, or `-`, at most 96 characters.
fn valid_hub_id(value: &str) -> bool {
    if value.is_empty() || value.len() > MAX_ID_LENGTH {
        return false;
    }
    let bytes = value.as_bytes();
    let is_alnum = |byte: u8| byte.is_ascii_lowercase() || byte.is_ascii_digit();
    let is_separator = |byte: u8| matches!(byte, b'.' | b'_' | b':' | b'-');
    if !is_alnum(bytes[0]) {
        return false;
    }
    let mut previous_alnum = true;
    for &byte in &bytes[1..] {
        if is_alnum(byte) {
            previous_alnum = true;
        } else if is_separator(byte) {
            if !previous_alnum {
                return false;
            }
            previous_alnum = false;
        } else {
            return false;
        }
    }
    previous_alnum
}

fn entry_matches_query(
    entry: &McpHubCatalogEntryDto,
    normalized_query: &str,
    category_id: Option<&str>,
) -> bool {
    if let Some(category_id) = category_id {
        if !entry.category_ids.iter().any(|id| id == category_id) {
            return false;
        }
    }
    if normalized_query.is_empty() {
        return true;
    }
    entry.name.to_lowercase().contains(normalized_query)
        || entry.publisher.to_lowercase().contains(normalized_query)
        || entry.summary.to_lowercase().contains(normalized_query)
        || entry
            .tags
            .iter()
            .any(|tag| tag.to_lowercase().contains(normalized_query))
}

/// Replicates the aggregate invariants from `mcpHubCatalogStateValidationError`
/// (unique ids, strictly increasing orders, bounded fields, category
/// references, installation timestamp consistency) so the catalog cannot
/// persist or serve an invalid state.
fn validate_catalog(snapshot: &CatalogSnapshot) -> Result<()> {
    if snapshot.revision < 1 {
        return validation("snapshot", "MCP Hub catalog state is invalid");
    }
    if snapshot.categories.len() > MAX_CATEGORIES {
        return validation("snapshot", "MCP Hub categories must be a bounded array");
    }
    if snapshot.entries.len() > MAX_ENTRIES {
        return validation("snapshot", "MCP Hub entries must be a bounded array");
    }

    let mut category_ids = std::collections::HashSet::new();
    let mut category_orders = std::collections::HashSet::new();
    let mut previous_category_order = 0_i64;
    for category in &snapshot.categories {
        if !valid_hub_id(&category.id) {
            return validation("snapshot", "MCP Hub category ID is invalid");
        }
        if category.sort_order < 1
            || !canonical_required_text(
                &category.label,
                MAX_CATEGORY_LABEL_LENGTH,
                "MCP Hub category label",
            )?
        {
            return validation("snapshot", "MCP Hub category label is invalid");
        }
        if let Some(description) = &category.description {
            if !canonical_nullable_text(
                description,
                MAX_CATEGORY_DESCRIPTION_LENGTH,
                "MCP Hub category description",
            )? {
                return validation("snapshot", "MCP Hub category description is invalid");
            }
        }
        if !category_ids.insert(category.id.clone())
            || !category_orders.insert(category.sort_order)
            || category.sort_order <= previous_category_order
        {
            return validation("snapshot", "MCP Hub category order is invalid");
        }
        previous_category_order = category.sort_order;
    }

    let mut entry_ids = std::collections::HashSet::new();
    let mut entry_orders = std::collections::HashSet::new();
    let mut previous_entry_order = 0_i64;
    for entry in &snapshot.entries {
        validate_catalog_entry(entry)?;
        if !entry_ids.insert(entry.id.clone())
            || !entry_orders.insert(entry.sort_order)
            || entry.sort_order <= previous_entry_order
        {
            return validation("snapshot", "MCP Hub entry order is invalid");
        }
        previous_entry_order = entry.sort_order;
        if let Some(unknown_category) = entry
            .category_ids
            .iter()
            .find(|category_id| !category_ids.contains(*category_id))
        {
            return validation(
                "snapshot",
                format!("MCP Hub entry references unknown category: {unknown_category}"),
            );
        }
    }
    Ok(())
}

fn validate_catalog_entry(entry: &McpHubCatalogEntryDto) -> Result<()> {
    if !valid_hub_id(&entry.id)
        || !canonical_required_text(&entry.name, MAX_NAME_LENGTH, "MCP Hub entry name")?
        || !canonical_required_text(&entry.publisher, MAX_PUBLISHER_LENGTH, "MCP Hub publisher")?
        || !canonical_required_text(&entry.summary, MAX_SUMMARY_LENGTH, "MCP Hub summary")?
    {
        return validation("snapshot", "MCP Hub entry is invalid");
    }
    if entry.sort_order < 1 {
        return validation("snapshot", "MCP Hub entry order is invalid");
    }
    if entry.tags.is_empty()
        || entry.tags.len() > MAX_TAGS_PER_ENTRY
        || entry.category_ids.is_empty()
        || entry.category_ids.len() > MAX_CATEGORIES_PER_ENTRY
    {
        return validation("snapshot", "MCP Hub entry collections are invalid");
    }
    let mut normalized_tags = std::collections::HashSet::new();
    for tag in &entry.tags {
        if !canonical_required_text(tag, MAX_TAG_LENGTH, "MCP Hub tag")? {
            return validation("snapshot", "MCP Hub tag is invalid");
        }
        if !normalized_tags.insert(tag.to_lowercase()) {
            return validation("snapshot", "MCP Hub tags must be unique");
        }
    }
    let mut category_ids = std::collections::HashSet::new();
    for category_id in &entry.category_ids {
        if !valid_hub_id(category_id) {
            return validation("snapshot", "MCP Hub category reference is invalid");
        }
        if !category_ids.insert(category_id.clone()) {
            return validation("snapshot", "MCP Hub category references must be unique");
        }
    }
    if !matches!(
        entry.installation_status.as_str(),
        "available" | "installing" | "installed"
    ) {
        return validation("snapshot", "MCP Hub installation status is invalid");
    }
    match entry.installation_status.as_str() {
        "installed" => {
            if entry.installed_at.is_none() {
                return validation("snapshot", "Installed MCP Hub entry requires installedAt");
            }
        }
        _ => {
            if entry.installed_at.is_some() {
                return validation(
                    "snapshot",
                    "Uninstalled MCP Hub entry cannot have installedAt",
                );
            }
        }
    }
    Ok(())
}

fn validate_browse_result(result: &McpHubBrowseResultDto) -> Result<()> {
    let snapshot = CatalogSnapshot {
        revision: result.revision,
        categories: result.categories.clone(),
        entries: result.entries.clone(),
    };
    validate_catalog(&snapshot)?;
    if utf16_len(&result.normalized_query) > MAX_QUERY_LENGTH
        || result.normalized_query != result.normalized_query.trim().to_lowercase()
    {
        return validation("snapshot", "MCP Hub normalized query is invalid");
    }
    if let Some(category_id) = &result.category_id {
        if !valid_hub_id(category_id)
            || !result
                .categories
                .iter()
                .any(|category| &category.id == category_id)
        {
            return validation("snapshot", "MCP Hub result category is unavailable");
        }
    }
    if result.total != result.entries.len() as i64 {
        return validation("snapshot", "MCP Hub result total is inconsistent");
    }
    if result.has_more || result.next_cursor.is_some() {
        return validation("snapshot", "MCP Hub bounded-result metadata is invalid");
    }
    Ok(())
}

fn validate_install_result(result: &McpHubInstallResultDto) -> Result<()> {
    if result.revision < 1 {
        return validation("snapshot", "MCP Hub install result is invalid");
    }
    validate_catalog_entry(&result.entry)
}

fn canonical_required_text(value: &str, max: usize, _label: &'static str) -> Result<bool> {
    Ok(!value.is_empty() && value == value.trim() && utf16_len(value) <= max)
}

fn canonical_nullable_text(value: &str, max: usize, _label: &'static str) -> Result<bool> {
    Ok(!value.is_empty() && value == value.trim() && utf16_len(value) <= max)
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn iso_millis_z(value: &DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn capabilities() -> McpHubCapabilitiesDto {
    McpHubCapabilitiesDto {
        adapter: "tauri",
        catalog: "config",
        installation: "simulated",
        persistence: "config",
        network_access: "disabled",
        server_management: "unavailable",
        tool_discovery: "unavailable",
        pagination: "bounded-complete",
        scope: "application",
    }
}

// ===========================================================================
// Persistence helpers
// ===========================================================================

struct CatalogSnapshot {
    revision: i64,
    categories: Vec<McpHubCategoryDto>,
    entries: Vec<McpHubCatalogEntryDto>,
}

fn load_catalog(connection: &Connection) -> Result<CatalogSnapshot> {
    let revision = read_catalog_revision(connection)?;
    let mut category_statement = connection
        .prepare(
            "SELECT id, sort_order, label, description
             FROM mcp_hub_category
             ORDER BY sort_order ASC",
        )
        .context("prepare MCP Hub category query")?;
    let categories = category_statement
        .query_map([], read_category_row)
        .context("query MCP Hub categories")?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("collect MCP Hub categories")?;
    let mut entry_statement = connection
        .prepare(
            "SELECT id, sort_order, name, publisher, summary, tags_json, category_ids_json,
                    installation_status, installed_at
             FROM mcp_hub_entry
             ORDER BY sort_order ASC",
        )
        .context("prepare MCP Hub entry query")?;
    let entries = entry_statement
        .query_map([], read_entry_row)
        .context("query MCP Hub entries")?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("collect MCP Hub entries")?;
    let snapshot = CatalogSnapshot {
        revision,
        categories,
        entries,
    };
    validate_catalog(&snapshot)?;
    Ok(snapshot)
}

fn read_catalog_revision(connection: &Connection) -> Result<i64> {
    Ok(connection
        .query_row(
            "SELECT catalog_revision FROM mcp_hub_catalog_state WHERE singleton_id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query MCP Hub catalog state")?
        .ok_or_else(|| ServiceError::not_found("catalog", "MCP Hub catalog state is missing"))?)
}

fn load_entry(connection: &Connection, entry_id: &str) -> Result<Option<McpHubCatalogEntryDto>> {
    let mut statement = connection
        .prepare(
            "SELECT id, sort_order, name, publisher, summary, tags_json, category_ids_json,
                    installation_status, installed_at
             FROM mcp_hub_entry
             WHERE id = ?1",
        )
        .context("prepare MCP Hub entry query")?;
    let mut rows = statement
        .query_map(params![entry_id], read_entry_row)
        .context("query MCP Hub entry")?;
    rows.next().transpose().context("read MCP Hub entry")
}

fn read_category_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<McpHubCategoryDto> {
    Ok(McpHubCategoryDto {
        id: row.get(0)?,
        sort_order: row.get(1)?,
        label: row.get(2)?,
        description: row.get(3)?,
    })
}

fn read_entry_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<McpHubCatalogEntryDto> {
    Ok(McpHubCatalogEntryDto {
        id: row.get(0)?,
        sort_order: row.get(1)?,
        name: row.get(2)?,
        publisher: row.get(3)?,
        summary: row.get(4)?,
        tags: parse_string_array(row.get::<_, String>(5)?),
        category_ids: parse_string_array(row.get::<_, String>(6)?),
        installation_status: row.get(7)?,
        installed_at: row.get(8)?,
    })
}

fn parse_string_array(json: String) -> Vec<String> {
    serde_json::from_str(&json).unwrap_or_default()
}

fn set_entry_installing(
    transaction: &Transaction<'_>,
    entry_id: &str,
    staging_path: &Path,
) -> Result<()> {
    let changed = transaction
        .execute(
            "UPDATE mcp_hub_entry
             SET installation_status = 'installing', installed_at = NULL, staging_path = ?2
             WHERE id = ?1 AND installation_status = 'available'",
            params![entry_id, staging_path.to_string_lossy()],
        )
        .context("update MCP Hub entry to installing")?;
    if changed == 0 {
        return validation("entryId", "MCP Hub entry is not available for installation");
    }
    Ok(())
}

fn set_entry_installed(
    transaction: &Transaction<'_>,
    entry_id: &str,
    installed_at: &str,
) -> Result<()> {
    let changed = transaction
        .execute(
            "UPDATE mcp_hub_entry
             SET installation_status = 'installed', installed_at = ?2
             WHERE id = ?1 AND installation_status = 'installing'",
            params![entry_id, installed_at],
        )
        .context("update MCP Hub entry to installed")?;
    if changed == 0 {
        return validation("entryId", "MCP Hub installation state is no longer current");
    }
    Ok(())
}

fn bump_catalog_revision(transaction: &Transaction<'_>) -> Result<()> {
    transaction
        .execute(
            "UPDATE mcp_hub_catalog_state
             SET catalog_revision = catalog_revision + 1
             WHERE singleton_id = 1",
            [],
        )
        .context("bump MCP Hub catalog revision")?;
    Ok(())
}

fn assert_catalog_revision(connection: &Connection, expected: i64) -> Result<()> {
    let current = read_catalog_revision(connection)?;
    if current != expected {
        return validation("expectedRevision", "MCP Hub revision is stale");
    }
    Ok(())
}

/// Canonical install staging directory for an entry. The entry id is validated
/// as a single safe ID segment before this is reached; the checks here are a
/// defensive boundary so no id can escape the staging root (Task 8.1.1 package
/// staging policy). `:` is a legal domain ID separator, so a drive-prefix shape
/// (`a:...`) is rejected explicitly the same way the workspace path scope does.
/// Simulated installs record the path but create no files.
fn staging_path_for(data_dir: &Path, entry_id: &str) -> Result<PathBuf> {
    let bytes = entry_id.as_bytes();
    let has_drive_prefix =
        bytes.get(1) == Some(&b':') && bytes.first().is_some_and(u8::is_ascii_alphabetic);
    if entry_id.is_empty()
        || entry_id.contains('/')
        || entry_id.contains('\\')
        || entry_id.contains('\0')
        || entry_id == "."
        || entry_id == ".."
        || has_drive_prefix
        || Path::new(entry_id).is_absolute()
    {
        return validation("entryId", "MCP Hub staging path is unsafe");
    }
    Ok(data_dir.join("staging").join("mcp-hub").join(entry_id))
}

fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

// ===========================================================================
// Seed fixture (mirrors migration 015 and src/mocks/fixtures/mcpHubFixtures.ts)
// ===========================================================================

fn insert_seed_rows(transaction: &Transaction<'_>) -> Result<()> {
    transaction
        .execute(
            "INSERT INTO mcp_hub_catalog_state (singleton_id, catalog_revision) VALUES (1, 1)",
            [],
        )
        .context("seed MCP Hub catalog state")?;
    transaction
        .execute(
            "INSERT INTO mcp_hub_category (id, sort_order, label, description) VALUES
             ('developer-tools', 10, '开发工具', '面向代码理解、仓库导航与日常研发协作的连接器。'),
             ('knowledge-search', 20, '知识与检索', '将结构化知识源接入可搜索的 Mock 工具目录。'),
             ('data-automation', 30, '数据与自动化', '用于数据检查、任务编排和确定性自动化演示。'),
             ('observability', 40, '监控与诊断', '提供只读状态、事件与问题定位能力的 Mock 集成。')",
            [],
        )
        .context("seed MCP Hub categories")?;
    transaction
        .execute(
            "INSERT INTO mcp_hub_entry (
                id, sort_order, name, publisher, summary, tags_json, category_ids_json,
                installation_status, installed_at, staging_path
             ) VALUES
             ('repo-navigator', 10, 'Repo Navigator', 'Nona Labs',
              '按符号、路径和变更上下文浏览代码仓库，适合在规划阶段快速建立项目地图。',
              '[\"repository\",\"symbols\",\"navigation\"]',
              '[\"developer-tools\",\"knowledge-search\"]',
              'available', NULL, NULL),
             ('schema-lens', 20, 'Schema Lens', 'Northstar Works',
              '检查数据模型、字段关系和样例记录，并以只读方式展示结构差异。',
              '[\"schema\",\"data\",\"inspection\"]',
              '[\"knowledge-search\",\"data-automation\"]',
              'installed', '2026-07-18T00:00:00.000Z', NULL),
             ('task-weaver', 30, 'Task Weaver', 'Loopline Studio',
              '把离散任务整理成可观察的步骤清单，用于演示无外部执行的自动化编排。',
              '[\"tasks\",\"automation\",\"planning\"]',
              '[\"data-automation\"]',
              'available', NULL, NULL),
             ('incident-compass', 40, 'Incident Compass', 'Signal Orchard',
              '汇总确定性事件样例和服务状态，帮助定位演示环境中的异常链路。',
              '[\"incidents\",\"events\",\"diagnostics\"]',
              '[\"observability\"]',
              'available', NULL, NULL),
             ('context-vault', 50, 'Context Vault', 'Paper Kite Collective',
              '浏览长篇项目说明、决策记录和术语索引，同时验证长名称、长摘要与多标签在窄视口中的可读性。',
              '[\"documents\",\"context\",\"search\",\"long-content\"]',
              '[\"knowledge-search\"]',
              'available', NULL, NULL),
             ('release-observer', 60, 'Release Observer', 'Harbor Signals',
              '以只读 Mock 数据展示版本节点、检查结果与发布摘要，不连接真实仓库或流水线。',
              '[\"release\",\"checks\",\"status\"]',
              '[\"developer-tools\",\"observability\"]',
              'available', NULL, NULL)",
            [],
        )
        .context("seed MCP Hub entries")?;
    Ok(())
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

    fn fixture() -> (TempDir, AppDatabase, McpHubStore) {
        let temp_dir = TempDir::new().expect("create temp dir");
        let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
        let store = McpHubStore::with_now(|| fixed_now("2026-08-16T09:30:00.000Z"));
        (temp_dir, db, store)
    }

    fn browse_input(query: &str, category_id: Option<&str>) -> McpHubBrowseInputDto {
        McpHubBrowseInputDto {
            query: query.to_owned(),
            category_id: category_id.map(str::to_owned),
        }
    }

    fn install_input(entry_id: &str, expected_revision: i64) -> McpHubInstallInputDto {
        McpHubInstallInputDto {
            action: "install".to_owned(),
            entry_id: entry_id.to_owned(),
            expected_revision,
        }
    }

    fn entry<'a>(result: &'a McpHubBrowseResultDto, id: &str) -> &'a McpHubCatalogEntryDto {
        result
            .entries
            .iter()
            .find(|entry| entry.id == id)
            .expect("entry exists in browse result")
    }

    #[test]
    fn loads_the_seeded_catalog_with_persisted_capabilities() -> Result<()> {
        let (_dir, db, store) = fixture();
        let result = store.browse(&db, browse_input("", None))?;
        assert_eq!(result.revision, 1);
        assert_eq!(result.capabilities.adapter, "tauri");
        assert_eq!(result.capabilities.catalog, "config");
        assert_eq!(result.capabilities.persistence, "config");
        assert_eq!(result.capabilities.installation, "simulated");
        assert_eq!(result.capabilities.network_access, "disabled");
        assert_eq!(result.capabilities.server_management, "unavailable");
        assert_eq!(result.capabilities.tool_discovery, "unavailable");
        assert_eq!(result.capabilities.pagination, "bounded-complete");
        assert_eq!(result.capabilities.scope, "application");
        assert_eq!(result.categories.len(), 4);
        assert_eq!(result.entries.len(), 6);
        assert_eq!(result.total, 6);
        assert!(!result.has_more);
        assert!(result.next_cursor.is_none());
        let schema = entry(&result, "schema-lens");
        assert_eq!(schema.installation_status, "installed");
        assert_eq!(
            schema.installed_at.as_deref(),
            Some("2026-07-18T00:00:00.000Z")
        );
        assert_eq!(schema.tags, ["schema", "data", "inspection"]);
        assert_eq!(schema.category_ids, ["knowledge-search", "data-automation"]);
        let navigator = entry(&result, "repo-navigator");
        assert_eq!(navigator.installation_status, "available");
        assert!(navigator.installed_at.is_none());
        Ok(())
    }

    #[test]
    fn browse_filters_by_query_and_category_with_bounded_metadata() -> Result<()> {
        let (_dir, db, store) = fixture();

        let all = store.browse(&db, browse_input("  ", None))?;
        assert_eq!(all.normalized_query, "");
        assert_eq!(all.total, 6);

        let repo = store.browse(&db, browse_input("  RePo ", None))?;
        assert_eq!(repo.normalized_query, "repo");
        assert_eq!(repo.total, 1);
        assert_eq!(repo.entries[0].id, "repo-navigator");

        let tools = store.browse(&db, browse_input("", Some("developer-tools")))?;
        assert_eq!(tools.total, 2);
        assert_eq!(tools.entries[0].id, "repo-navigator");
        assert_eq!(tools.entries[1].id, "release-observer");

        let both = store.browse(&db, browse_input("observer", Some("developer-tools")))?;
        assert_eq!(both.total, 1);
        assert_eq!(both.entries[0].id, "release-observer");

        let tags = store.browse(&db, browse_input("long-content", None))?;
        assert_eq!(tags.total, 1);
        assert_eq!(tags.entries[0].id, "context-vault");

        let unavailable = store
            .browse(&db, browse_input("", Some("missing-category")))
            .expect_err("unavailable category must fail");
        assert!(matches!(
            unavailable.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "categoryId"
        ));
        Ok(())
    }

    #[test]
    fn installs_through_the_state_machine_and_bumps_revision() -> Result<()> {
        let (dir, db, store) = fixture();
        let result = store.install(&db, install_input("repo-navigator", 1))?;
        assert_eq!(result.revision, 2);
        assert_eq!(result.entry.id, "repo-navigator");
        assert_eq!(result.entry.installation_status, "installed");
        assert_eq!(
            result.entry.installed_at.as_deref(),
            Some("2026-08-16T09:30:00.000Z")
        );

        let browse = store.browse(&db, browse_input("", None))?;
        assert_eq!(browse.revision, 2);
        assert_eq!(browse.entries[0].installation_status, "installed");

        // The staging boundary is recorded as a path under the app data dir.
        let staging: Option<String> = db.with_config(|connection| {
            connection
                .query_row(
                    "SELECT staging_path FROM mcp_hub_entry WHERE id = 'repo-navigator'",
                    [],
                    |row| row.get(0),
                )
                .map_err(anyhow::Error::from)
        })?;
        let expected = dir
            .path()
            .join("staging")
            .join("mcp-hub")
            .join("repo-navigator")
            .to_string_lossy()
            .to_string();
        assert_eq!(staging.as_deref(), Some(expected.as_str()));

        // Duplicate install and stale revision are rejected with typed errors.
        let duplicate = store
            .install(&db, install_input("repo-navigator", 2))
            .expect_err("already-installed entry must fail");
        assert!(matches!(
            duplicate.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "entryId"
        ));

        let stale = store
            .install(&db, install_input("task-weaver", 1))
            .expect_err("stale revision must fail");
        assert!(matches!(
            stale.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedRevision"
        ));

        let missing = store
            .install(&db, install_input("missing-entry", 2))
            .expect_err("missing entry must be classified");
        assert!(matches!(
            missing.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "entry"
        ));
        Ok(())
    }

    #[test]
    fn install_state_survives_reopen_without_re_execution() -> Result<()> {
        let (dir, db, store) = fixture();
        store.install(&db, install_input("repo-navigator", 1))?;

        let reopened = AppDatabase::open_at(dir.path().to_path_buf()).expect("reopen database");
        let result = store.browse(&reopened, browse_input("", None))?;
        assert_eq!(result.revision, 2);
        assert_eq!(result.entries[0].installation_status, "installed");
        assert_eq!(
            result.entries[0].installed_at.as_deref(),
            Some("2026-08-16T09:30:00.000Z")
        );
        Ok(())
    }

    #[test]
    fn rejects_package_traversal_and_unsafe_staging_paths() -> Result<()> {
        let (_dir, db, store) = fixture();

        // The install input validation rejects traversal-shaped entry ids
        // before any staging path is computed.
        for hostile in [
            "../escape",
            "a/../b",
            "..\\escape",
            ".",
            "..",
            "a\\b",
            "a/b",
        ] {
            let error = store
                .install(&db, install_input(hostile, 1))
                .expect_err("traversal entry id must fail");
            assert!(
                matches!(
                    error.downcast_ref::<ServiceError>(),
                    Some(ServiceError::Validation { field, .. }) if *field == "entryId"
                ),
                "hostile id {hostile} must be rejected"
            );
        }

        // The staging helper itself is a defensive boundary.
        for hostile in [
            "",
            "../escape",
            "..\\escape",
            "a/b",
            "a\\b",
            ".",
            "..",
            "C:temp",
        ] {
            let error = staging_path_for(Path::new("C:/data"), hostile)
                .expect_err("unsafe staging path must fail");
            assert!(
                matches!(
                    error.downcast_ref::<ServiceError>(),
                    Some(ServiceError::Validation { .. })
                ),
                "hostile path {hostile} must be rejected"
            );
        }

        // A valid id still resolves inside the staging root.
        let resolved = staging_path_for(Path::new("C:/data"), "repo-navigator")?;
        assert_eq!(
            resolved,
            Path::new("C:/data")
                .join("staging")
                .join("mcp-hub")
                .join("repo-navigator")
        );
        Ok(())
    }

    #[test]
    fn rejects_invalid_inputs_and_invalid_ids() -> Result<()> {
        let (_dir, db, store) = fixture();

        let long_query = store
            .browse(&db, browse_input(&"x".repeat(201), None))
            .expect_err("over-long query must fail");
        assert!(matches!(
            long_query.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "query"
        ));

        let bad_category = store
            .browse(&db, browse_input("", Some("Bad Category")))
            .expect_err("invalid category id must fail");
        assert!(matches!(
            bad_category.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "categoryId"
        ));

        let bad_action = store
            .install(
                &db,
                McpHubInstallInputDto {
                    action: "uninstall".to_owned(),
                    entry_id: "repo-navigator".to_owned(),
                    expected_revision: 1,
                },
            )
            .expect_err("invalid action must fail");
        assert!(matches!(
            bad_action.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "action"
        ));

        let zero_revision = store
            .install(&db, install_input("repo-navigator", 0))
            .expect_err("non-positive revision must fail");
        assert!(matches!(
            zero_revision.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedRevision"
        ));
        Ok(())
    }

    #[test]
    fn reset_restores_the_seeded_fixture() -> Result<()> {
        let (_dir, db, store) = fixture();
        store.install(&db, install_input("repo-navigator", 1))?;
        assert_eq!(store.browse(&db, browse_input("", None))?.revision, 2);

        store.reset(&db)?;
        let result = store.browse(&db, browse_input("", None))?;
        assert_eq!(result.revision, 1);
        assert_eq!(result.entries.len(), 6);
        assert_eq!(result.entries[0].installation_status, "available");
        Ok(())
    }

    #[test]
    fn get_capabilities_reports_the_real_route() {
        let store = McpHubStore::new();
        let capabilities = store.get_capabilities();
        assert_eq!(capabilities.adapter, "tauri");
        assert_eq!(capabilities.persistence, "config");
        assert_eq!(capabilities.network_access, "disabled");
        assert_eq!(capabilities.installation, "simulated");
    }
}
