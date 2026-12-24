//! Tool catalog aggregation (item 1.1).
//!
//! Aggregates the three tool sources — `skill_library`, `mcp_server`,
//! `system_tools` — into the single tool list handed to `ProviderRequest`.
//! This is the "汇流" seam: sources stay independent, and the aggregate
//! computes the visible set.
//!
//! Decisions locked in the review doc:
//! - 1.1c visibility vs executability: an `enabled` source item with a
//!   `deny` permission is **excluded entirely** — no "visible but unusable"
//!   partial state, and `deny` wins over everything.
//! - 1.1b snapshots are cached **per workspace and source revision**: catalog
//!   mutations invalidate the aggregate without waiting for a workspace switch.
//! - Schema is OpenAI-style `inputsSchema` for every source, so the
//!   adapters get a normalized `ProviderTool` (name/description/inputSchema).
//!
//! Permission contract (1.1c, actual sources):
//! - `skill_library`: only `enabled` items join the candidate set. No
//!   per-tool permission exists; skills are opt-in by the catalog switch.
//! - `mcp_server`: only `running` servers contribute their discovered tools.
//!   There is no per-tool deny — MCP tools are gated by server enablement and
//!   by the single `mcp.call` system-tool permission (deny below hides them).
//! - `system_tools`: the permission enum (`ask`/`allow-always`/`deny`) is the
//!   only per-id arbiter. `deny` excludes the id entirely; `ask` and
//!   `allow-always` keep it visible, with the execution-time decision left to
//!   the approval chain (1.3).
//!
//! **`deny` wins over everything**: a `deny` permission on `mcp.call`
//! excludes MCP tools even though the servers are running.

use std::{
    collections::HashMap,
    sync::Mutex,
};

use anyhow::Result;

use crate::{
    db::AppDatabase,
    services::{
        auto_work_contract::{ToolPermission, ToolSafety},
        mcp_server::store::{
            McpServerStore, McpServerTargetInputDto, McpServerToolDefinitionDto,
        },
        provider_api::ProviderTool,
        skill_library::store::{SkillLibraryItem, SkillLibraryStore},
        system_tools::store::{SystemToolEntryDto, SystemToolsStore},
    },
};

/// The aggregate result: the final tool list to send, already pruned and
/// sorted, for one workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolCatalog {
    pub workspace_path: String,
    pub tools: Vec<ProviderTool>,
    /// Dormant Stage B metadata. Legacy callers continue to consume `tools`;
    /// Auto Work freezes and authorizes against this richer projection.
    pub catalog_tools: Vec<CatalogTool>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CatalogTool {
    pub definition: ProviderTool,
    pub source: ToolSource,
    pub safety: ToolSafety,
    pub permission: ToolPermission,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToolSource {
    System,
    Mcp { server_id: String },
    Skill,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct CatalogRevision {
    skill: i64,
    mcp: i64,
    system_tools: i64,
}

#[derive(Debug, Clone)]
struct CachedCatalog {
    revision: CatalogRevision,
    catalog: ToolCatalog,
}

/// 1.1b per-workspace snapshot loader.
///
/// Holds the three source stores (constructed once, shared) plus a
/// workspace-keyed cache of the last computed catalog. Every request in a
/// workspace sees the same snapshot until one of the source revisions changes.
///
/// The stores are cheap handles (most hold no state beyond the DB path), so
/// sharing them by value through one `Arc<ChatStreamingInner>` costs nothing.
#[derive(Debug)]
pub struct ToolCatalogStore {
    skill_store: Option<SkillLibraryStore>,
    mcp_store: Option<McpServerStore>,
    system_tools_store: Option<SystemToolsStore>,
    /// Per-workspace computed catalogs. `std::sync::Mutex` is fine here: the
    /// critical section is a HashMap lookup plus three reads of the source
    /// catalogs, and the recompute path is short and infrequent.
    cache: Mutex<HashMap<String, CachedCatalog>>,
}

impl ToolCatalogStore {
    pub fn new(
        skill_store: SkillLibraryStore,
        mcp_store: McpServerStore,
        system_tools_store: SystemToolsStore,
    ) -> Self {
        Self {
            skill_store: Some(skill_store),
            mcp_store: Some(mcp_store),
            system_tools_store: Some(system_tools_store),
            cache: Mutex::new(HashMap::new()),
        }
    }

    /// A store with no sources. Used where the aggregate must be inert (e.g.
    /// stores constructed before their source stores are available). Any
    /// `snapshot` call on it returns an empty catalog without touching the
    /// filesystem.
    pub fn empty() -> Self {
        Self {
            skill_store: None,
            mcp_store: None,
            system_tools_store: None,
            cache: Mutex::new(HashMap::new()),
        }
    }

    /// Load (or recompute) the tool catalog for one workspace.
    ///
    /// A cache hit returns the entry; a miss runs the full aggregation and
    /// stores it. A workspace switch or any source catalog revision change
    /// invalidates the entry.
    pub fn snapshot(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
    ) -> Result<ToolCatalog> {
        let mut cache = self
            .cache
            .lock()
            .map_err(|_| anyhow::anyhow!("tool catalog cache poisoned"))?;
        let revision = self.source_revision(db)?;
        if let Some(cached) = cache.get(workspace_path) {
            if cached.revision == revision {
                return Ok(cached.catalog.clone());
            }
        }
        let catalog = self.compute(db, workspace_path)?;
        cache.insert(
            workspace_path.to_string(),
            CachedCatalog {
                revision,
                catalog: catalog.clone(),
            },
        );
        Ok(catalog)
    }

    fn source_revision(&self, db: &AppDatabase) -> Result<CatalogRevision> {
        Ok(CatalogRevision {
            skill: match &self.skill_store {
                Some(store) => store.load(db)?.catalog_revision,
                None => 0,
            },
            mcp: match &self.mcp_store {
                Some(store) => store.load(db)?.catalog_revision,
                None => 0,
            },
            system_tools: match &self.system_tools_store {
                Some(store) => store.load_system_tools(db)?.revision,
                None => 0,
            },
        })
    }

    /// Read the permission for one system tool id (`ask` / `allow-always` /
    /// `deny`), if the store is wired and the id exists.
    ///
    /// This is the 1.3 approval-gate input: the permission is consulted at
    /// execution time (pi's "approve as late as possible"), not when the tool
    /// enters the catalog.
    pub fn tool_permission(
        &self,
        db: &AppDatabase,
        tool_name: &str,
    ) -> Result<Option<String>> {
        let Some(store) = &self.system_tools_store else {
            return Ok(None);
        };
        let snapshot = store.load_system_tools(db)?;
        Ok(snapshot
            .tools
            .iter()
            .find(|entry| entry.id == tool_name)
            .map(|entry| entry.permission.clone()))
    }

    /// Compute the catalog from the three sources. Pure read pass over the
    /// config DB plus `McpServerStore::list_tools` for each running server.
    fn compute(&self, db: &AppDatabase, workspace_path: &str) -> Result<ToolCatalog> {
        let skill_tools = self.load_skill_tools(db)?;
        let mcp_tools = self.load_mcp_tools(db)?;
        let system_tools = self.load_system_tools(db)?;
        Ok(aggregate_tool_catalog(
            workspace_path,
            skill_tools,
            mcp_tools,
            &system_tools,
        ))
    }

    /// Skill source: every `enabled` item becomes a candidate tool. Skills are
    /// progressively disclosed (no input schema until the skill body is
    /// loaded), so the schema is an empty object — the adapter sends only the
    /// name/description, which is exactly what the model needs to decide
    /// whether to call it.
    fn load_skill_tools(&self, db: &AppDatabase) -> Result<Vec<CatalogTool>> {
        let Some(store) = &self.skill_store else {
            return Ok(Vec::new());
        };
        let snapshot = store.load(db)?;
        Ok(snapshot
            .skills
            .iter()
            .filter(|item| item.enabled)
            .map(|item| CatalogTool {
                definition: skill_item_to_tool(item),
                source: ToolSource::Skill,
                safety: ToolSafety::Unknown,
                // Skills have no per-tool permission contract yet. Unknown is
                // intentional: the dormant executor gate must fail closed.
                permission: ToolPermission::Unknown,
            })
            .collect())
    }

    /// MCP source: tools from every `running` server. The tool definitions
    /// carry the full OpenAI-style input schema, read through the store's
    /// discovery path (the server must be running for discovery to be real).
    fn load_mcp_tools(&self, db: &AppDatabase) -> Result<Vec<CatalogTool>> {
        let Some(store) = &self.mcp_store else {
            return Ok(Vec::new());
        };
        let snapshot = store.load(db)?;
        let mut tools = Vec::new();
        for server in snapshot.servers.iter().filter(|server| server.lifecycle_status == "running")
        {
            let result = store.list_tools(
                db,
                McpServerTargetInputDto {
                    action: "list-tools".to_string(),
                    server_id: server.id.clone(),
                    expected_server_revision: server.revision,
                },
            )?;
            let parent_permission = self
                .system_tools_store
                .as_ref()
                .map(|store| store.load_system_tools(db))
                .transpose()?
                .and_then(|snapshot| {
                    snapshot
                        .tools
                        .into_iter()
                        .find(|tool| tool.id == "mcp.call")
                        .map(|tool| ToolPermission::from_wire(Some(&tool.permission)))
                })
                .unwrap_or(ToolPermission::Unknown);
            if parent_permission == ToolPermission::Deny {
                continue;
            }
            tools.extend(result.tools.iter().map(|tool| CatalogTool {
                definition: mcp_tool_to_provider_tool(tool),
                source: ToolSource::Mcp {
                    server_id: server.id.clone(),
                },
                safety: mcp_tool_safety(tool),
                permission: parent_permission,
            }));
        }
        Ok(tools)
    }

    /// System-tools source: the 6 static ids, pruned by permission. `deny`
    /// excludes the id entirely; `ask` / `allow-always` keep it visible. Each
    /// system tool carries a fixed JSON Schema matching `tool_executor.rs`.
    fn load_system_tools(&self, db: &AppDatabase) -> Result<Vec<SystemToolEntryDto>> {
        let Some(store) = &self.system_tools_store else {
            return Ok(Vec::new());
        };
        let snapshot = store.load_system_tools(db)?;
        Ok(snapshot.tools)
    }
}

fn skill_item_to_tool(item: &SkillLibraryItem) -> ProviderTool {
    ProviderTool {
        name: item.name.clone(),
        description: item.description.clone(),
        input_schema: serde_json::json!({
            "type": "object",
            "properties": {},
            "additionalProperties": true,
        }),
    }
}

fn mcp_tool_to_provider_tool(tool: &McpServerToolDefinitionDto) -> ProviderTool {
    // The schema DTO serializes to the OpenAI shape (`type`/`properties`/
    // `required`/`additionalProperties`) as a JSON object — exactly what the
    // provider adapters expect in `ProviderTool.input_schema`.
    ProviderTool {
        name: tool.name.clone(),
        description: tool.description.clone(),
        input_schema: serde_json::to_value(&tool.input_schema)
            .unwrap_or_else(|_| serde_json::Value::Object(Default::default())),
    }
}

/// Aggregate the three sources for one workspace.
///
/// The result is deterministic; the caller caches it using the revisions of
/// all three source catalogs.
pub fn aggregate_tool_catalog(
    workspace_path: &str,
    skill_tools: Vec<CatalogTool>,
    mcp_tools: Vec<CatalogTool>,
    system_tool_entries: &[SystemToolEntryDto],
) -> ToolCatalog {
    let mut catalog_tools = Vec::with_capacity(
        skill_tools.len() + mcp_tools.len() + system_tool_entries.len(),
    );

    // Skill tools: already filtered to enabled by the loader.
    catalog_tools.extend(skill_tools);

    // MCP tools: already filtered to running servers by the loader.
    catalog_tools.extend(mcp_tools);

    // System tools: one fixed id each; `deny` excludes the tool entirely.
    // `ask` / `allow-always` stay visible — execution-time decision.
    for entry in system_tool_entries {
        if entry.permission == "deny" {
            continue;
        }
        catalog_tools.push(CatalogTool {
            definition: ProviderTool {
                name: entry.id.clone(),
                description: entry.description.clone(),
                input_schema: system_tool_schema(&entry.id),
            },
            source: ToolSource::System,
            safety: system_tool_safety(&entry.id),
            permission: ToolPermission::from_wire(Some(&entry.permission)),
        });
    }

    // Deterministic order: by name, so the schema prefix stays stable for
    // prompt caching (item 6).
    catalog_tools.sort_by(|a, b| a.definition.name.cmp(&b.definition.name));
    let tools = catalog_tools
        .iter()
        .map(|tool| tool.definition.clone())
        .collect();

    ToolCatalog {
        workspace_path: workspace_path.to_string(),
        tools,
        catalog_tools,
    }
}

fn system_tool_schema(tool_id: &str) -> serde_json::Value {
    match tool_id {
        "workspace.inspect" => serde_json::json!({
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Optional relative subdirectory path inside the workspace to inspect or search."
                },
                "glob": {
                    "type": "string",
                    "description": "Optional wildcard filter on relative path or filename (e.g. '*.rs', 'src/*.tsx')."
                },
                "query": {
                    "type": "string",
                    "description": "Optional text query to search inside workspace text files (returns matching file paths, line numbers, and previews)."
                },
                "caseSensitive": {
                    "type": "boolean",
                    "description": "Whether 'query' search is case-sensitive (default false)."
                },
                "maxDepth": {
                    "type": "integer",
                    "description": "Maximum directory traversal depth (1-6, default 3 for listing or 6 for search)."
                },
                "maxEntries": {
                    "type": "integer",
                    "description": "Maximum directory entries to return (1-300, default 100)."
                },
                "maxMatches": {
                    "type": "integer",
                    "description": "Maximum matching lines to return when 'query' is provided (1-200, default 50)."
                }
            },
            "additionalProperties": false
        }),
        "filesystem.read" => serde_json::json!({
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Relative file path inside the workspace to read."
                },
                "startLine": {
                    "type": "integer",
                    "description": "Optional 1-indexed starting line number (inclusive)."
                },
                "endLine": {
                    "type": "integer",
                    "description": "Optional 1-indexed ending line number (inclusive)."
                },
                "lineNumbers": {
                    "type": "boolean",
                    "description": "Prefix returned lines with 1-indexed line numbers (default false)."
                },
                "maxBytes": {
                    "type": "integer",
                    "description": "Maximum UTF-8 bytes to return (1-262144, default 65536)."
                }
            },
            "required": ["path"],
            "additionalProperties": false
        }),
        "filesystem.write" => serde_json::json!({
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Relative file path inside the workspace to write or patch."
                },
                "content": {
                    "type": "string",
                    "description": "Full UTF-8 file content to write (omit when using oldText/newText patch mode)."
                },
                "oldText": {
                    "type": "string",
                    "description": "Exact existing text snippet to replace in an existing file (patch mode)."
                },
                "newText": {
                    "type": "string",
                    "description": "Replacement text for oldText (required when oldText is provided)."
                },
                "replaceAll": {
                    "type": "boolean",
                    "description": "Replace every occurrence of oldText instead of requiring a unique match (default false)."
                },
                "createDirectories": {
                    "type": "boolean",
                    "description": "Whether to create missing parent directories inside the workspace (default true)."
                }
            },
            "required": ["path"],
            "additionalProperties": false
        }),
        "terminal.exec" => serde_json::json!({
            "type": "object",
            "properties": {
                "command": {
                    "type": "string",
                    "description": "Command string to execute inside the workspace."
                },
                "cwd": {
                    "type": "string",
                    "description": "Optional relative working directory inside the workspace."
                },
                "timeoutMs": {
                    "type": "integer",
                    "description": "Optional timeout in milliseconds (1000-120000, default 30000)."
                }
            },
            "required": ["command"],
            "additionalProperties": false
        }),
        "network.request" => serde_json::json!({
            "type": "object",
            "properties": {
                "url": {
                    "type": "string",
                    "description": "Target HTTP or HTTPS URL."
                },
                "method": {
                    "type": "string",
                    "description": "HTTP method such as GET or POST."
                }
            },
            "required": ["url"],
            "additionalProperties": false
        }),
        "mcp.call" => serde_json::json!({
            "type": "object",
            "properties": {
                "serverId": {
                    "type": "string",
                    "description": "Configured MCP server identifier."
                },
                "tool": {
                    "type": "string",
                    "description": "Tool name exposed by the target MCP server."
                },
                "arguments": {
                    "type": "object",
                    "description": "JSON arguments object for the MCP tool."
                }
            },
            "required": ["serverId", "tool"],
            "additionalProperties": false
        }),
        _ => serde_json::json!({
            "type": "object",
            "properties": {},
            "additionalProperties": true
        }),
    }
}

fn system_tool_safety(tool_name: &str) -> ToolSafety {
    match tool_name {
        "workspace.inspect" | "filesystem.read" => ToolSafety::ReadOnly,
        "filesystem.write" => ToolSafety::Mutating,
        _ => ToolSafety::Unknown,
    }
}

fn mcp_tool_safety(tool: &McpServerToolDefinitionDto) -> ToolSafety {
    match &tool.hints {
        Some(hints) if hints.read_only && !hints.destructive => ToolSafety::ReadOnly,
        _ => ToolSafety::Unknown,
    }
}

#[cfg(test)]
impl CatalogTool {
    pub(crate) fn test(
        name: &str,
        safety: ToolSafety,
        permission: ToolPermission,
    ) -> Self {
        Self {
            definition: ProviderTool {
                name: name.to_string(),
                description: String::new(),
                input_schema: serde_json::json!({ "type": "object" }),
            },
            source: ToolSource::System,
            safety,
            permission,
        }
    }
}

#[cfg(test)]
#[path = "tool_catalog_tests.rs"] mod tests; 
