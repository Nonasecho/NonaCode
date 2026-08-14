-- MCP Hub catalog cache (Task 8.1.1). Global singleton aggregate in the
-- config database: one state row (catalog revision) plus category and entry
-- rows. The catalog revision is the optimistic lock for install mutations,
-- matching the Mock store's single-lock model and the TypeScript domain
-- (src/domain/mcpHub.ts).
--
-- The catalog is a persisted offline cache: seed rows mirror
-- src/mocks/fixtures/mcpHubFixtures.ts exactly so the Mock and the real
-- catalog start from the same state, and there is no runtime network fetch
-- (the cache is the only source).
--
-- installation_status mirrors the Mock state machine available -> installing
-- -> installed. staging_path records the canonical per-entry install staging
-- directory (a recorded boundary only; simulated installs create no files).
-- Both the state machine and the staging path are enforced by the store, and
-- the CHECK constraints below are a schema-level backstop.

CREATE TABLE IF NOT EXISTS mcp_hub_catalog_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    catalog_revision INTEGER NOT NULL CHECK (catalog_revision >= 1)
);

CREATE TABLE IF NOT EXISTS mcp_hub_category (
    id TEXT PRIMARY KEY CHECK (id = trim(id) AND length(id) BETWEEN 1 AND 96),
    sort_order INTEGER NOT NULL CHECK (sort_order >= 1),
    label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 80),
    description TEXT CHECK (description IS NULL OR length(trim(description)) BETWEEN 1 AND 240)
);

CREATE TABLE IF NOT EXISTS mcp_hub_entry (
    id TEXT PRIMARY KEY CHECK (id = trim(id) AND length(id) BETWEEN 1 AND 96),
    sort_order INTEGER NOT NULL CHECK (sort_order >= 1),
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    publisher TEXT NOT NULL CHECK (length(trim(publisher)) BETWEEN 1 AND 120),
    summary TEXT NOT NULL CHECK (length(trim(summary)) BETWEEN 1 AND 500),
    tags_json TEXT NOT NULL CHECK (json_valid(tags_json)),
    category_ids_json TEXT NOT NULL CHECK (json_valid(category_ids_json)),
    installation_status TEXT NOT NULL CHECK (
        installation_status IN ('available', 'installing', 'installed')
    ),
    installed_at TEXT CHECK (installed_at IS NULL OR length(trim(installed_at)) > 0),
    staging_path TEXT CHECK (staging_path IS NULL OR length(trim(staging_path)) > 0)
);

INSERT INTO mcp_hub_catalog_state (singleton_id, catalog_revision) VALUES (1, 1);

INSERT INTO mcp_hub_category (id, sort_order, label, description) VALUES
('developer-tools', 10, '开发工具', '面向代码理解、仓库导航与日常研发协作的连接器。'),
('knowledge-search', 20, '知识与检索', '将结构化知识源接入可搜索的 Mock 工具目录。'),
('data-automation', 30, '数据与自动化', '用于数据检查、任务编排和确定性自动化演示。'),
('observability', 40, '监控与诊断', '提供只读状态、事件与问题定位能力的 Mock 集成。');

INSERT INTO mcp_hub_entry (
    id, sort_order, name, publisher, summary, tags_json, category_ids_json,
    installation_status, installed_at, staging_path
) VALUES
('repo-navigator', 10, 'Repo Navigator', 'Nona Labs',
 '按符号、路径和变更上下文浏览代码仓库，适合在规划阶段快速建立项目地图。',
 '["repository","symbols","navigation"]',
 '["developer-tools","knowledge-search"]',
 'available', NULL, NULL),
('schema-lens', 20, 'Schema Lens', 'Northstar Works',
 '检查数据模型、字段关系和样例记录，并以只读方式展示结构差异。',
 '["schema","data","inspection"]',
 '["knowledge-search","data-automation"]',
 'installed', '2026-07-18T00:00:00.000Z', NULL),
('task-weaver', 30, 'Task Weaver', 'Loopline Studio',
 '把离散任务整理成可观察的步骤清单，用于演示无外部执行的自动化编排。',
 '["tasks","automation","planning"]',
 '["data-automation"]',
 'available', NULL, NULL),
('incident-compass', 40, 'Incident Compass', 'Signal Orchard',
 '汇总确定性事件样例和服务状态，帮助定位演示环境中的异常链路。',
 '["incidents","events","diagnostics"]',
 '["observability"]',
 'available', NULL, NULL),
('context-vault', 50, 'Context Vault', 'Paper Kite Collective',
 '浏览长篇项目说明、决策记录和术语索引，同时验证长名称、长摘要与多标签在窄视口中的可读性。',
 '["documents","context","search","long-content"]',
 '["knowledge-search"]',
 'available', NULL, NULL),
('release-observer', 60, 'Release Observer', 'Harbor Signals',
 '以只读 Mock 数据展示版本节点、检查结果与发布摘要，不连接真实仓库或流水线。',
 '["release","checks","status"]',
 '["developer-tools","observability"]',
 'available', NULL, NULL);
