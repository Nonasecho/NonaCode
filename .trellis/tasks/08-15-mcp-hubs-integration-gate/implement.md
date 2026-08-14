# MCP And Hubs Integration Gate (Task 8.4.1) — Implement Plan

## 顺序清单

1. [x] 阅读范式：`automation_integration_tests.rs`、`workflow_execution_integration_tests.rs`
     与 Phase 8 store 公开 API（mcp_hub / mcp_server / claw_hub / skill_library）。
2. [x] 核对 `createAppServices.test.ts` 的 mcpHub/mcpServer/clawHub 逐键路由、
     回退与混源断言（clawHub Tauri + skillLibrary Mock、mcpHub Tauri + mcpServer Mock）。
     —— 394-422（逐键路由含混源）、605-633（逐键回退）覆盖完整，无需改动。
3. [x] 写 `design.md` 与 `implement.md`。
4. [x] 新建 `src-tauri/src/services/mcp_hubs_integration_tests.rs`（5 个测试）。
5. [x] 在 `src-tauri/src/services/mod.rs` 注册 `#[cfg(test)] mod mcp_hubs_integration_tests;`。
6. [x] 门禁全绿：cargo fmt / clippy -D warnings / cargo test（493）/
     pnpm vitest（1955）/ pnpm build（含 check:security）/
     verify_contracts.mjs / verify_backend_roadmap.mjs。
7. [x] BACKEND_ROADMAP.md：Task 8.4.1 已完成（2026-08-16）+ 实际交付；
     §8 下一步 → Task 9.1.1；服务矩阵无需改动。
8. [ ] 更新 `task.json`（status 保持 in_progress，由主会话归档时置 completed）。

## 回滚点

- 全部改动为新增测试文件 + mod.rs 一行注册 + 文档；失败时删除测试文件与注册行即可。
- 不修改任何生产 store / command / adapter / composition。

## 已知边界（写进交付说明）

- ClawHub 删除回退通过磁盘移除模拟（`delete_skill` 拒绝 clawhub source，与 Mock 一致）。
- mcpHub 的 `installing` 状态仅在事务内可见（8.1.1 单事务状态机），测试只断言
  事务外永无 `installing`。
