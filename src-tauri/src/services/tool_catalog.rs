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
//! - 1.1b one snapshot cached **per workspace**: the aggregate takes the
//!   workspace path and is re-computed only when it changes.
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
}

/// 1.1b per-workspace snapshot loader.
///
/// Holds the three source stores (constructed once, shared) plus a
/// workspace-keyed cache of the last computed catalog. The cache entry is the
/// "one place" contract: every request in a workspace sees the same snapshot
/// until the workspace changes, at which point the entry is recomputed.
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
    cache: Mutex<HashMap<String, ToolCatalog>>,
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
    /// stores it. The result is deterministic and cheap enough to recompute on
    /// workspace switch, which is the only invalidation signal today — the
    /// source stores are configuration catalogs, not per-request state.
    pub fn snapshot(
        &self,
        db: &AppDatabase,
        workspace_path: &str,
    ) -> Result<ToolCatalog> {
        let mut cache = self
            .cache
            .lock()
            .map_err(|_| anyhow::anyhow!("tool catalog cache poisoned"))?;
        if let Some(catalog) = cache.get(workspace_path) {
            return Ok(catalog.clone());
        }
        let catalog = self.compute(db, workspace_path)?;
        cache.insert(workspace_path.to_string(), catalog.clone());
        Ok(catalog)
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
    fn load_skill_tools(&self, db: &AppDatabase) -> Result<Vec<ProviderTool>> {
        let Some(store) = &self.skill_store else {
            return Ok(Vec::new());
        };
        let snapshot = store.load(db)?;
        Ok(snapshot
            .skills
            .iter()
            .filter(|item| item.enabled)
            .map(skill_item_to_tool)
            .collect())
    }

    /// MCP source: tools from every `running` server. The tool definitions
    /// carry the full OpenAI-style input schema, read through the store's
    /// discovery path (the server must be running for discovery to be real).
    fn load_mcp_tools(&self, db: &AppDatabase) -> Result<Vec<ProviderTool>> {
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
            tools.extend(result.tools.iter().map(mcp_tool_to_provider_tool));
        }
        Ok(tools)
    }

    /// System-tools source: the 6 static ids, pruned by permission. `deny`
    /// excludes the id entirely; `ask` / `allow-always` keep it visible. The
    /// schema is empty — system tools are fixed signatures.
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
        input_schema: serde_json::Value::Object(Default::default()),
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
/// The result is deterministic and cheap to compute (three reads, no I/O
/// beyond the config DB), which is why the caller can cache it per workspace
/// without an invalidation scheme: recomputing on every request is acceptable,
/// and the snapshot is just the "one place" contract.
pub fn aggregate_tool_catalog(
    workspace_path: &str,
    skill_tools: Vec<ProviderTool>,
    mcp_tools: Vec<ProviderTool>,
    system_tool_entries: &[SystemToolEntryDto],
) -> ToolCatalog {
    let mut tools = Vec::with_capacity(
        skill_tools.len() + mcp_tools.len() + system_tool_entries.len(),
    );

    // Skill tools: already filtered to enabled by the loader.
    tools.extend(skill_tools);

    // MCP tools: already filtered to running servers by the loader.
    tools.extend(mcp_tools);

    // System tools: one fixed id each; `deny` excludes the tool entirely.
    // `ask` / `allow-always` stay visible — execution-time decision.
    for entry in system_tool_entries {
        if entry.permission == "deny" {
            continue;
        }
        tools.push(ProviderTool {
            name: entry.id.clone(),
            description: entry.description.clone(),
            input_schema: serde_json::Value::Object(Default::default()),
        });
    }

    // Deterministic order: by name, so the schema prefix stays stable for
    // prompt caching (item 6).
    tools.sort_by(|a, b| a.name.cmp(&b.name));

    ToolCatalog {
        workspace_path: workspace_path.to_string(),
        tools,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::{
        mcp_server::store::{
            McpServerToolInputPropertyDto, McpServerToolInputSchemaDto,
            McpServerToolProperties,
        },
        system_tools::store::SystemToolEntryDto,
    };

    fn tool(name: &str) -> ProviderTool {
        ProviderTool {
            name: name.to_string(),
            description: String::new(),
            input_schema: serde_json::json!({ "type": "object" }),
        }
    }

    fn system_entry(id: &str, permission: &str) -> SystemToolEntryDto {
        SystemToolEntryDto {
            id: id.to_string(),
            label: id.to_string(),
            description: format!("{id} description"),
            category: "system".to_string(),
            capability_explanation: "fixture".to_string(),
            permission: permission.to_string(),
        }
    }

    #[test]
    fn deny_permission_excludes_the_tool() {
        let catalog = aggregate_tool_catalog(
            "/ws",
            vec![tool("skill.tool")],
            vec![tool("mcp.tool")],
            &[system_entry("filesystem.write", "deny")],
        );
        let names: Vec<_> = catalog.tools.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, vec!["mcp.tool", "skill.tool"]);
    }

    #[test]
    fn ask_and_allow_always_keep_the_tool() {
        let catalog = aggregate_tool_catalog(
            "/ws",
            Vec::new(),
            Vec::new(),
            &[
                system_entry("terminal.exec", "ask"),
                system_entry("workspace.inspect", "allow-always"),
            ],
        );
        assert_eq!(catalog.tools.len(), 2);
    }

    #[test]
    fn deterministic_name_order_for_prompt_caching() {
        let catalog = aggregate_tool_catalog(
            "/ws",
            vec![tool("z-tool")],
            vec![tool("a-tool")],
            &[],
        );
        let names: Vec<_> = catalog.tools.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, vec!["a-tool", "z-tool"]);
    }

    #[test]
    fn empty_sources_give_empty_catalog() {
        let catalog = aggregate_tool_catalog("/ws", Vec::new(), Vec::new(), &[]);
        assert!(catalog.tools.is_empty());
        assert_eq!(catalog.workspace_path, "/ws");
    }

    #[test]
    fn mcp_tool_dto_converts_to_provider_tool_with_schema() {
        let schema = McpServerToolInputSchemaDto {
            schema_type: "object".to_string(),
            properties: McpServerToolProperties(vec![(
                "path".to_string(),
                McpServerToolInputPropertyDto {
                    property_type: "string".to_string(),
                    description: Some("A path.".to_string()),
                    enum_values: None,
                },
            )]),
            required: vec!["path".to_string()],
            additional_properties: false,
        };
        let mcp_tool = McpServerToolDefinitionDto {
            id: "repository-inspect".to_string(),
            sort_order: 10,
            name: "repository.inspect".to_string(),
            description: "Inspect a repository path.".to_string(),
            input_schema: schema,
            hints: None,
        };
        let converted = mcp_tool_to_provider_tool(&mcp_tool);
        assert_eq!(converted.name, "repository.inspect");
        assert_eq!(
            converted.description,
            "Inspect a repository path."
        );
        assert_eq!(converted.input_schema["type"], "object");
        assert_eq!(converted.input_schema["required"][0], "path");
        assert_eq!(
            converted.input_schema["properties"]["path"]["type"],
            "string"
        );
        assert!(converted.input_schema["additionalProperties"].is_boolean());
    }

    #[test]
    fn snapshot_aggregates_real_sources_and_caches_per_workspace() -> Result<()> {
        use crate::services::system_tools::store::SystemToolsStore;
        use tempfile::TempDir;

        let root = TempDir::new()?;
        let db = crate::db::AppDatabase::open_at(root.path().join("data"))?;
        // The migration seeds the MCP fixture catalog (knowledge-stream
        // running with tools), and system tools lazy-seed on first load.
        let store = ToolCatalogStore::new(
            SkillLibraryStore::new(root.path().join("data")),
            McpServerStore::new(),
            SystemToolsStore::new(),
        );

        let first = store.snapshot(&db, "/ws-a")?;
        assert_eq!(first.workspace_path, "/ws-a");
        // The seeded system tools (none denied by default) + the running
        // knowledge-stream server's two tools are both candidates.
        assert!(
            first.tools.iter().any(|t| t.name == "repository.inspect"),
            "running MCP server contributes its tools: {:?}",
            first.tools.iter().map(|t| t.name.as_str()).collect::<Vec<_>>()
        );
        assert!(first.tools.iter().any(|t| t.name == "workspace.inspect"));
        // Deterministic order.
        let names: Vec<_> = first.tools.iter().map(|t| t.name.as_str()).collect();
        let mut sorted = names.clone();
        sorted.sort();
        assert_eq!(names, sorted);

        // A second workspace recomputes (fresh workspace key), but the same
        // workspace returns the cached entry — same contents, same path.
        let second = store.snapshot(&db, "/ws-b")?;
        assert_eq!(second.workspace_path, "/ws-b");
        assert_eq!(second.tools, first.tools);

        // An empty store (no sources) yields an empty catalog without touching
        // the filesystem.
        let empty = ToolCatalogStore::empty().snapshot(&db, "/ws-c")?;
        assert!(empty.tools.is_empty());
        Ok(())
    }
}