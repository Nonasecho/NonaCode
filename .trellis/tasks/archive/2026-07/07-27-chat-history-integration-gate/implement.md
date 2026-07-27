# 实施计划：Task 1.4.1 Chat History Integration Gate

## Ordered Work

- [x] 1. 点验三个 store 的公开 API、真实 migration schema 和现有 composition 测试结构。
- [x] 2. 新增基于真实 migration、单共享连接的 Rust 跨 store 集成测试与 test-only fixture writer。
- [x] 3. 补齐 `createAppServices.test.ts` 的三服务独立 rollback / browser fallback 断言。
- [x] 4. 运行 focused Rust/TS tests，修复编译、schema、locator 或断言问题。
- [x] 5. 更新 `BACKEND_ROADMAP.md` 的 Task 1.4.1 状态与下一任务指针；同步本任务产生的规范知识。
- [x] 6. 运行全量 gate：contract/roadmap verifiers、pnpm test/build、cargo fmt/clippy/test、git diff --check。
- [x] 7. 全范围 review，核对 PRD/design 每条验收证据并准备一次性 commit plan；不自动 push。

## Review Gates

- Rust 测试必须证明相同连接，而不只是三个独立测试都使用相同 schema。
- fixture writer 只能在 test build 存在。
- delete 后同时证明 API 不可见和相关表无残留。
- composition 测试必须让测试名、请求的 feature 数量与断言一致。

## Rollback Points

- Rust fixture/schema 不匹配：只回退 test module，不改 production migration。
- composition 断言暴露真实 wiring 缺陷：修复 wiring 并重新运行 security gate，不放宽测试。
- 全量 gate 失败：任务保持 `in_progress`，路线图不标记完成。
