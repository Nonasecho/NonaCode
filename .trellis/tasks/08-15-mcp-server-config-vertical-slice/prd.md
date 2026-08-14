# MCP Server Catalog And Configuration (Task 8.2.1)

## Goal

持久化 MCP server definitions,先完成不启动进程的配置面,把 `mcpServer` 槽从 Mock-only 换成真实 Tauri 后端。本任务范围: `getCapabilities` / `load` / `create` / `update` / `delete`;enable/disable/restart/testConnection/diagnose/listTools 属 Task 8.2.2(Tauri 侧先 unsupported)。

## Requirements

- **R1**: config DB 持久化 server catalog(新 migration 016): 每 server 行(id/name/description/source_entry_id/transport kind + command/arguments/working_directory/environment 或 url/headers/lifecycle_status/health_status/时间戳/工具与诊断预留列)+ catalog revision;与 TS domain `src/domain/mcpServer.ts` 对齐(bounds: id ≤96、name ≤120、description ≤1000、command ≤500、argument ≤1000、workingDirectory ≤4096、url ≤2048、servers ≤100、arguments ≤64、configured values ≤64;UTF-16 计数)。
- **R2**: 双乐观锁: expectedCatalogRevision + expectedServerRevision(与 Mock 逐一致;create 只锁 catalog)。
- **R3**: transport/command/env 校验与 domain 逐条一致: stdio(command 非空 trimmed、arguments 数组、workingDirectory nullable、environment 键值)+ streamable-http/sse(url http(s)、headers);configured value status(configured/needs-attention)。
- **R4**: hub install source 投影: create/update 允许 sourceEntryId 引用 8.1.1 的 mcp_hub_entry(installed 状态),投影为 server config(name/publisher/installedAt 来源校验);未知/未安装 source typed error。
- **R5**: 删除保护: 删除非 disabled/error 状态的 server 被拒绝或先停机(与 Mock 语义一致,typed error)。
- **R6**: 5 个命令(mcp_server_load/create/update/delete + capabilities 静态)+ IPC DTO + mapper(runtime 校验)+ TauriMcpServerService(load/create/update/delete 真实 IPC;其余 5 方法 unsupported);feature key `mcpServer` 路由;Mock fallback 保留;capabilities 域扩宽(adapter/persistence/mutations 等真实变体,其余保持 fixture/simulated/disabled 语义)。
- **R7**: 升级 fixture;文档与 Roadmap 更新(8.2.1 已完成;矩阵 mcpServer 行更新为"IPC partial(配置面),lifecycle/tools 留待 8.2.2"或按矩阵状态定义如实标注;"下一步"仍指向 8.2.2)。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 8.2.1 标记完成,服务矩阵 `mcpServer` 行更新

## 不在范围

- server 进程 lifecycle/tools/diagnostics(8.2.2)、真实启动进程
