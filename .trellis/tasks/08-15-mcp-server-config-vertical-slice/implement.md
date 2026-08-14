# MCP Server Catalog And Configuration — Implement (Task 8.2.1)

执行记录与验证清单。

## 已完成

- [x] config DB migration `016_mcp_server_catalog.sql`（`mcp_server_catalog_state` + `mcp_server`，双乐观锁列 + transport 分列 + 8.2.2 预留列 + seed 与 Mock fixture 一致）+ `db/migrations/mod.rs` 注册（config 版本 15→16）与升级测试（v15 fixture、schema 断言、写后校验）
- [x] `services/mcp_server/store.rs`：DTO（camelCase + tagged transport）、load/create/update/delete/get_capabilities、hub installed source 实时投影（R4）、双乐观锁 + 删除保护（R5）、transport/command/env 校验（R3，UTF-16 对齐）、`with_now` 时钟注入、reset、11 个 store 测试（含 keep 语义、stale/unknown source/active-delete typed error、reopen 持久化）
- [x] `commands/mcp_server.rs` 5 命令 + `commands/mod.rs` / `services/mod.rs` / `lib.rs` 注册（AppState + generate_handler）
- [x] `db/recovery.rs` LATEST config 版本断言 15→16（两处）
- [x] TS domain `mcpServer.ts`：capabilities 扩宽（adapter/persistence/mutations 真实变体）+ `mcpServerTauriCapabilities` + `capabilitiesEqual` 交叉组合
- [x] `ipc/mcpServer.ts` DTO + `mappers/mcpServerMapper.ts`（runtime 校验 + domain 校验）+ mapper 测试
- [x] `services/TauriMcpServerService.ts`（getCapabilities 静态投影 + load/create/update/delete IPC + 8.2.2 六方法 `AppError.unsupported` + 闭式 draft 投影 + 错误码保留/文本代码自有）+ 测试
- [x] feature routing：`runtimeConfig.ts` `mcpServer` key、`createAppServices.ts` 三元路由（Mock fallback 保留）、`security-capability-policy.json`（runtimeFeatureKeys + compositionImports + mcp gate 双端 pin）、`security-capability-gate.test.ts` fixture 同步、`runtimeConfig.test.ts`/`createAppServices.test.ts` 逐键路由/rollback 断言
- [x] BACKEND_ROADMAP：8.2.1 已完成 + 实际交付 + 服务矩阵 `mcpServer` → IPC partial (配置面) + 命令数 111→116 + "下一步" → Task 8.2.2
- [x] 本任务工件（implement.md / task.json completed）

## 门禁（全绿）

| 命令 | 结果 |
|---|---|
| `cargo fmt --check` | ✅ |
| `cargo clippy --all-targets -- -D warnings` | ✅ |
| `cargo test` | ✅ 458 passed |
| `pnpm tsc --noEmit` | ✅ |
| `pnpm exec vitest run` | ✅ 1931 passed（AppShell 重负载真实计时测试存在既有的随机超时 flake，与 MCP 无关；逐个复跑全过） |
| `pnpm check:security` / `pnpm check:hardcoding` | ✅ |
| `pnpm build`（含 check:security + vite build） | ✅ |
| `verify_contracts.mjs` | ✅ 40 contract files / 40 AppServices slots |
| `verify_backend_roadmap.mjs` | ✅ 11 phases / 54 tasks |

## 剩余（主会话）

- [ ] 整理为单个提交并合并 master
- [ ] 删除开发分支
