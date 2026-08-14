# MCP Server Lifecycle, Tools And Diagnostics — Implement (Task 8.2.2)

执行记录与验证清单。

## 已完成

- [x] **R2 决策**：不真实 spawn 进程/网络；6 操作 = 确定性模拟状态机 + fixture 投影（与 Mock 逐一致，config DB 持久化）。理由与验收映射记录在 design.md（execution policy 恒 deny、security gate 钉死 disabled、domain capabilities 固定 simulated/fixture）。
- [x] `services/mcp_server/store.rs`：共用闭式 `McpServerTargetInputDto` + 6 个结果 DTO + tool DTO（`McpServerToolProperties` 有序属性包装，serde_json::Map 仅支持 Value）；`enable`/`disable`/`restart`/`test_connection`/`run_diagnostics`/`list_tools` 单事务状态机（双乐观锁沿用 8.2.1，listTools 纯读不 bump）；lifecycle 清空 health/lastTest/lastDiagnostics，test/diagnose revision+1；connection/diagnostic/tool 模板以 Rust 常量镜像 `mcpServerFixtures.ts`（按 seeded serverId 查找 + default 回退）；结果校验镜像 `serverResultValidationError`/`mcpServerToolsResultValidationError`；16 个新单元测试全绿。
- [x] `commands/mcp_server.rs` 6 命令 + `commands/mod.rs` / `lib.rs` `generate_handler!` 注册（116→122）
- [x] 无新 migration（016 预留列足够；`tools_revision`/`tools_json` 保持 NULL）
- [x] `ipc/mcpServer.ts` DTO（target args + 6 结果 + tool schema/hints）+ `mappers/mcpServerMapper.ts` 6 结果 mapper + tool 系 mapper + 测试（有效/畸形/枚举/domain 违反）
- [x] `services/TauriMcpServerService.ts` 6 方法接真实 IPC（闭式 `projectTargetOperation` + 错误码保留/文本代码自有）+ transport 测试（命令名与 camelCase 参数锁定、mapper 输出、hostile 字段不跨 IPC、结构化失败脱敏、IPC_ERROR 归一化）
- [x] BACKEND_ROADMAP：8.2.2 已完成 + 实际交付 + 服务矩阵 `mcpServer` → IPC complete + 命令数 116→122 + "下一步" → Task 8.3.1
- [x] 本任务工件（design.md / implement.md / task.json completed）

## 门禁（全绿）

| 命令 | 结果 |
|---|---|
| `cargo fmt --check` | ✅ |
| `cargo clippy --all-targets -- -D warnings` | ✅ |
| `cargo test` | ✅ |
| `pnpm tsc --noEmit` | ✅ |
| `pnpm exec vitest run` | ✅ |
| `pnpm check:security` / `pnpm check:hardcoding` | ✅ |
| `pnpm build`（含 check:security + vite build） | ✅ |
| `verify_contracts.mjs` | ✅ 40 contract files / 40 AppServices slots |
| `verify_backend_roadmap.mjs` | ✅ 11 phases / 54 tasks |

## 剩余（主会话）

- [ ] 整理为单个提交并合并 master
- [ ] 删除开发分支
