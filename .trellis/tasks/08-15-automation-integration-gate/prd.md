# Automation Integration Gate (Task 7.3.1)

## Goal

验证 cron task -> run/retry -> handoff 全链与重启恢复。Phase 7 收尾集成门禁: 以测试为主,除非暴露缺陷否则不改生产代码。

## Requirements

- **R1**: Rust 集成测试(参照 workflow_execution_integration_tests.rs 范式): 单库 fixture 上完整走 cron task(013)+ run/retry history(014)+ handoff 跨库协调: create prompt task → run → retry 链 → handoff(create/select 会话)→ 结果可追溯。
- **R2**: 时钟 fixture: 注入 now 时钟断言 nextRunAt/时间戳确定性(7.1.1/7.2.1 的 injectable clock)。
- **R3**: 并发 runs: 同 task 并发 run/retry 的 revision 冲突与隔离(双锁 stale 拒绝、attempt 唯一)。
- **R4**: 恢复: DB 重开后 task catalog、run history、handoff 记录完整可读,不重复执行。
- **R5**: policy 与 Mock rollback: execution policy 对 cron host execution 的默认拒绝语义保持(hostExecution disabled);TS composition 中 cronTasks/cronRuns 逐键路由与回退断言(核对/补齐 createAppServices.test.ts)。
- **R6**: 文档: BACKEND_ROADMAP Task 7.3.1 标记完成 + 实际交付;"下一步" → Task 8.1.1;写 design.md/implement.md。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 7.3.1 标记完成

## 不在范围

- Phase 8+ 新服务、真实调度执行、新 IPC 面
