# Workflow And Execution Integration Gate (Task 6.5.1)

## Goal

验证 workflow、policy、coordination 与 pipeline lifecycle 在统一真实后端下的集成行为。本任务为集成门禁: 以测试为主,除非集成测试暴露缺陷,否则不改生产代码。

## Requirements

- **R1**: Rust 集成测试(参照 `src-tauri/src/services/*_integration_tests.rs` 既有模式,如 chat_runtime_integration_tests.rs): workflow + policy + coordination + pipeline lifecycle 跨聚合的集成场景。
- **R2**: policy 拒绝/允许覆盖: execution policy 变更后 enforcement 判定正确(readonly deny / worktree 命中 allow / 未命中 deny;process/network 恒 deny);stage workflow 与 policy 双乐观锁联动(stale workflow revision 拒绝 policy mutation)。
- **R3**: message/todo projection 覆盖: message send 经 agent catalog identity 校验后投影到快照(revision/排序/冻结身份);todo mutation 状态转移与 revision 投影正确。
- **R4**: pipeline recovery 覆盖: create → complete-stage 链 → apply-result 后重开数据库,lifecycle 状态可恢复;旧 pipeline 惰性 seed 可加载。
- **R5**: feature rollback 覆盖: TS composition 中 stageWorkflow/executionPolicy/messageBus/todo/pipeline 五个服务可独立回退到 Mock 且不破坏其它槽(补齐/核对 createAppServices.test.ts 的逐键 rollback 断言)。
- **R6**: 文档更新: BACKEND_ROADMAP Task 6.5.1 标记完成 + 实际交付;服务矩阵无变化(本任务不新增 IPC);"下一步" → Task 7.1.1。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 6.5.1 标记完成

## 不在范围

- Phase 7+ 新服务、新契约方法、执行引擎
- 不新增 IPC 面
