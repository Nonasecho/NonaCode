//! Unit tests for `tool_catalog.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module. //! The body is copied verbatim: re-indenting a module body also re-indents raw string //! literal contents and silently changes fixture data.

    use super::*;
    use crate::services::{
        mcp_server::store::{
            McpServerToolInputPropertyDto, McpServerToolInputSchemaDto,
            McpServerToolProperties,
        },
        system_tools::store::SystemToolEntryDto,
    };

    fn tool(name: &str, source: ToolSource) -> CatalogTool {
        CatalogTool {
            definition: ProviderTool {
                name: name.to_string(),
                description: String::new(),
                input_schema: serde_json::json!({ "type": "object" }),
            },
            source,
            safety: ToolSafety::Unknown,
            permission: ToolPermission::Unknown,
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
            vec![tool("skill.tool", ToolSource::Skill)],
            vec![tool("mcp.tool", ToolSource::Mcp { server_id: "server".into() })],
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
            vec![tool("z-tool", ToolSource::Skill)],
            vec![tool("a-tool", ToolSource::Mcp { server_id: "server".into() })],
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

    #[test]
    fn system_tools_carry_valid_object_json_schemas() {
        let catalog = aggregate_tool_catalog(
            "/ws",
            Vec::new(),
            Vec::new(),
            &[
                system_entry("workspace.inspect", "allow-always"),
                system_entry("filesystem.read", "ask"),
                system_entry("filesystem.write", "ask"),
                system_entry("terminal.exec", "ask"),
                system_entry("network.request", "ask"),
                system_entry("mcp.call", "ask"),
            ],
        );
        for tool in &catalog.tools {
            assert_eq!(
                tool.input_schema["type"], "object",
                "tool {} should declare type=object",
                tool.name
            );
            assert!(
                tool.input_schema["properties"].is_object(),
                "tool {} should declare properties object",
                tool.name
            );
            assert_eq!(tool.input_schema["additionalProperties"], false);
        }
        let inspect = catalog.tools.iter().find(|t| t.name == "workspace.inspect").unwrap();
        assert!(inspect.input_schema["properties"]["query"].is_object());
        assert!(inspect.input_schema["properties"]["glob"].is_object());
        let read = catalog.tools.iter().find(|t| t.name == "filesystem.read").unwrap();
        assert_eq!(read.input_schema["required"], serde_json::json!(["path"]));
        assert!(read.input_schema["properties"]["startLine"].is_object());
        assert!(read.input_schema["properties"]["endLine"].is_object());
        let write = catalog.tools.iter().find(|t| t.name == "filesystem.write").unwrap();
        assert_eq!(write.input_schema["required"], serde_json::json!(["path"]));
        assert!(write.input_schema["properties"]["oldText"].is_object());
        assert!(write.input_schema["properties"]["newText"].is_object());
        let exec = catalog.tools.iter().find(|t| t.name == "terminal.exec").unwrap();
        assert_eq!(exec.input_schema["required"], serde_json::json!(["command"]));
    }

