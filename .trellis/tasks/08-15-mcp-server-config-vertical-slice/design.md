# MCP Server Catalog And Configuration — Design (Task 8.2.1)

## 边界与目标

把 `mcpServer` 槽从 Mock-only 换成真实 Tauri 后端,先完成不启动进程的配置面(load/create/update/delete);6 个 lifecycle/tools 方法(enable/disable/restart/testConnection/diagnose/listTools)Tauri 侧 unsupported,留待 8.2.2。真实启动进程不在范围。

## 数据模型与持久化

- config migration 016: `mcp_server_catalog_state`(singleton catalogRevision)+ `mcp_server` 行(server revision;stdio command/arguments/working_directory/environment_json 或 url/headers_json;lifecycle/health 状态;时间戳;8.2.2 预留 last_test_json/last_diagnostics_json/tools_json)。seed 与 `mcpServerFixtures.ts` 逐一致(3 个 server)。
- **秘值边界**: DB 持久化 `{name, value, status, updatedAt}`(value 可空);IPC 响应只投影 `{name, status, updatedAt}`;秘值绝不进入 snapshot/error/tracing(secret-bearing 边界,ipc-convention)。

## 并发与校验

- 双乐观锁: create 只锁 catalog;update 锁 server revision;delete 锁 catalog + server revision(与 Mock 逐一致)。
- transport/command/env 校验与 domain 逐条一致: UTF-16 上限、canonical trimmed、arguments ≤64 无 CR/LF、configured-name 正则、header 大小写不敏感去重、env 大小写敏感去重、http(s) 无凭据 URL、set/keep 语义(create 拒绝 keep;keep needs-attention 值拒绝)。
- 保护: 仅 `disabled` 可 update/delete(与 Mock `canUpdateMcpServer`/`canDeleteMcpServer` 一致)。
- 事务: 校验 + 写 + 读回 + snapshot 校验在同一 SQLite 事务;load 的 snapshot fail-closed 复算 installedSources/sourceEntryId 引用/name 唯一/排序。

## Hub 投影(R4)

- create/update 的 sourceEntryId 引用 `mcp_hub_entry`(installed);server 的 name/description 取 draft 自填值,sourceEntryId 仅建立引用,installedSources(含 name/publisher/installedAt)由 hub installed entries 实时投影;未知/未安装 source → VALIDATION_ERROR,server 不存在 → NOT_FOUND。

## TS 侧

- capabilities 域扩宽(adapter/persistence 双取值 + `mutations: 'real'` 新取值,六处一致: domain 常量/校验/Rust/mapper/UI/文档);`mcpServerTauriCapabilities` + cross-variant `capabilitiesEqual`(照抄 8.1.1 模式)。
- `TauriMcpServerService`: 4 方法真实 IPC(closed draft 投影,stray 字段/secret 不跨 IPC;错误仅保留 code + code-owned 消息);6 方法 unsupported 不触 transport。
- feature key `mcpServer` 默认 tauri;policy 的 mcp gate 双端 pin;Mock 路径继续 `new MockMcpServerStore(() => mcpHubStore.read())` 不破坏 mcpHub。

## 已知限制

- name 唯一: SQLite ASCII `lower()` vs Rust `to_lowercase()` vs JS `toLocaleLowerCase('en-US')` 的非 ASCII 理论差异(未 exercise)。
- update 为同事务 delete+insert,重置 health_status/last_test 为 untested/NULL(配置变更使旧健康失效,合理)。
