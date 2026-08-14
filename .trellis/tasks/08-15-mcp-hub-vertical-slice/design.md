# MCP Hub Vertical Slice — Design (Task 8.1.1)

## 边界

- **契约**：`McpHubService.getCapabilities / browse / install`（`src/contracts/McpHubService.ts`，不变）。
- **不在范围**：真实网络拉取、真实安装执行、Server 配置/生命周期（8.2.1/8.2.2）。

## 数据流

1. **持久化 catalog cache**：config DB 新 migration 015（`mcp_hub_catalog_state`/`mcp_hub_category`/`mcp_hub_entry`），惰性 seed 与 `src/mocks/fixtures/mcpHubFixtures.ts` 逐字一致；cache 即唯一来源，无运行时网络。
2. **browse**：Rust store 从 config DB 读全量 catalog（revision + categories + entries），按 domain 语义过滤（query trim+lowercase、categoryId 过滤、搜索 name/publisher/summary/tags），返回 bounded 元数据（hasMore=false、nextCursor=null）。
3. **install**：单 SQLite 事务内两阶段状态机（available → installing → installed），expectedRevision 乐观锁；安装为模拟，仅记录 staging 边界路径（`<data_dir>/staging/mcp-hub/<entry_id>`），不产生文件副作用；冲突/非法 entry 为 typed error。
4. **命令**：`mcp_hub_get_capabilities` / `mcp_hub_browse` / `mcp_hub_install`；TS 侧 `TauriMcpHubService` + `mcpHubMapper`（runtime 校验 + domain 校验）。
5. **路由**：feature key `mcpHub`；Mock fallback 保留；`mcp` security gate 的 `mcpHub` 槽双端 pin（Tauri + mockFallback）。

## Capabilities 域（R6）

- domain `McpHubCapabilities` 扩宽：adapter（mock-scenario|tauri）、catalog（fixture|config）、persistence（session-only|config）可变，其余字段固定（7.1.1/7.2.1 交叉组合模式，与 cronTask 一致）。
- `mcpHubTauriCapabilities` 常量 = Rust `capabilities()` 投影（adapter=tauri、catalog=config、persistence=config、installation=simulated、networkAccess=disabled、serverManagement/toolDiscovery=unavailable、pagination=bounded-complete、scope=application）。
- UI 徽标/描述改为 capability 驱动，持久化行为不再描述为 session-only。

## 边界与安全（对应 mcp gate prerequisites）

- package integrity：store 读取时对 entry 行做完整性校验（id/label/name/publisher/summary/tags/categoryIds/status/installedAt + 集合不变量）。
- path safety：`staging_path_for` 拒绝遍历/绝对/驱动器前缀形态，记录 staging 边界（`rejects_package_traversal` 测试）。
- network policy：capabilities `networkAccess=disabled`，无新增网络面。

## 兼容性

- 旧 config DB（v14 及更早）经 migration 升级到 v15，已有表/行保留；recovery 测试的 LATEST 版本断言同步到 config=15。
- Mock 行为不变（fixture 与状态机语义保持），Mock 测试无需改动。

## Rollback

- 单 key 配置回退（`features.mcpHub: 'mock'`），无需 revert 数据；安全 gate 双端 pin 支持任意一端。
