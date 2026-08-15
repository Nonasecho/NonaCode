# 实施计划：Task 9.4.1 Terminal And System Tools Integration Gate

## Ordered Work

- [x] 1. 点验三个 store（TerminalJobs/Tunnel/SystemTools）公开 API、config DB
      migration schema（018/019/020）、`workspace_path_key` 归一化与现有
      `createAppServices.test.ts` 五槽路由/回退断言结构。
- [x] 2. 新增 `terminal_system_tools_integration_tests.rs`（8 个测试，真实 migration
      fixture + 固定时钟）：跨聚合 spine、权限默认值、危险命令/路径拒绝、端口
      拒绝与 active 冲突、应用退出清理 reopen、资源上限（sessions/jobs/output
      行）、平台归一 `workspace_path_key`、capabilities + enforcement 恒 deny。
- [x] 3. `services/mod.rs` 在 `#[cfg(test)]` 注册新集成测试模块。
- [x] 4. 核对/补齐 `createAppServices.test.ts`：五槽逐键路由与回退断言已存在，
      补齐 browser fallback 测试缺失的 `tunnel` 实例断言。
- [ ] 5. 运行 focused Rust 测试，修复编译/断言问题。
- [ ] 6. 更新 `BACKEND_ROADMAP.md`：Task 9.4.1 标记完成 + 实际交付 + "下一步" →
      Task 10.1.1。
- [ ] 7. 运行全量 gate：cargo fmt/clippy/test、pnpm tsc/vitest/build（含
      check:security）、verify_contracts.mjs / verify_backend_roadmap.mjs、
      git diff --check。

## Review Gates

- Rust 测试必须证明同一 config DB 上四个聚合（terminal/backgroundJobs 共享 store）
  的跨聚合一致性，而不只是各聚合独立测试。
- fixture 只能在 test build 存在；生产代码零改动。
- 危险命令/路径/端口拒绝断言必须指向确定字段（input/command/workspacePath/path/
  localPort），不能只断言失败。
- reopen 断言必须同时证明 revision 恢复、无瞬态行（SQL 计数）与 reset 幂等。
- composition 测试名、请求的 feature 数量与断言一致。

## Rollback Points

- Rust fixture/schema 不匹配：只回退 test module，不改 production migration。
- composition 断言暴露真实 wiring 缺陷：修复 wiring 并重新运行 security gate，
  不放宽测试。
- 全量 gate 失败：任务保持 `in_progress`，路线图不标记完成。
