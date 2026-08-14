# MCP Hub Vertical Slice — Implement (Task 8.1.1)

执行记录与验证清单。

## 已完成

- [x] config DB migration `015_mcp_hub_catalog.sql`（state/category/entry + seed 与 Mock fixture 一致）+ `db/migrations/mod.rs` 注册（config 版本 14→15）与升级测试
- [x] `services/mcp_hub/store.rs`：DTO（camelCase）、browse/install/get_capabilities、`staging_path_for` 边界、capabilities 真实投影、`with_now` 时钟注入、reset、8 个 store 测试（含 `rejects_package_traversal`、reopen 持久化）
- [x] `commands/mcp_hub.rs` 3 命令 + `commands/mod.rs` / `services/mod.rs` / `lib.rs` 注册（AppState + generate_handler）
- [x] `db/recovery.rs` LATEST config 版本断言 14→15
- [x] TS domain `mcpHub.ts`：capabilities 扩宽（adapter/catalog/persistence 真实变体）+ `mcpHubTauriCapabilities` + UI label/description helpers
- [x] `ipc/mcpHub.ts` + `mappers/mcpHubMapper.ts`（runtime 校验）+ mapper 测试
- [x] `services/TauriMcpHubService.ts`（getCapabilities 静态投影 + browse/install IPC + 错误码保留）+ 测试
- [x] feature routing：`runtimeConfig.ts` `mcpHub` key、`createAppServices.ts` 三元路由（Mock fallback 保留）、`security-capability-policy.json`（runtimeFeatureKeys + compositionImports + mcp gate 双端 pin）、`security-capability-gate.test.ts` fixture 同步
- [x] 测试字面量批量补 key：`createAppServices.test.ts`（+逐键路由/rollback 断言）、`AppShell.test.tsx`、`App.test.tsx`、`runtimeConfig.test.ts`
- [x] UI `McpHubView.tsx` capability 驱动徽标/描述 + 视图测试（真实变体 copy）
- [x] BACKEND_ROADMAP：8.1.1 已完成 + 实际交付 + 服务矩阵 `mcpHub` → IPC complete + "下一步" → Task 8.2.1
- [x] `design.md` / `implement.md` 本任务工件

## 门禁（全绿）

| 命令 | 结果 |
|---|---|
| `cargo fmt --check` | ✅ |
| `cargo clippy --all-targets -- -D warnings` | ✅ |
| `cargo test` | ✅ 445 passed |
| `pnpm tsc --noEmit` | ✅ |
| `pnpm exec vitest run` | ✅ 全量 |
| `pnpm check:security` / `pnpm check:hardcoding` | ✅ |
| `pnpm build`（含 check:security + vite build） | ✅ |
| `verify_contracts.mjs` | ✅ 40 contract files / 40 AppServices slots |
| `verify_backend_roadmap.mjs` | ✅ 11 phases / 54 tasks |

## 剩余（主会话）

- [ ] 整理为单个提交并合并 master
- [ ] 删除开发分支
