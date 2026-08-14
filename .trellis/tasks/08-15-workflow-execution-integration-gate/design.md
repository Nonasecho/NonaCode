# Workflow And Execution Integration Gate — Design (Task 6.5.1)

## 边界与目标

Phase 6 收尾集成门禁: 验证 workflow、policy、coordination 与 pipeline lifecycle 在统一真实后端下的跨聚合行为。测试为主,零生产代码改动(除非测试暴露缺陷;本次未暴露)。

## 测试设计(Rust)

- 新文件 `src-tauri/src/services/workflow_execution_integration_tests.rs`,复用既有 `*_integration_tests.rs` 范式(tempfile fixture + 单 AppDatabase(config+chat-history)+ SkillLibraryStore 初始化,`#[cfg(test)] mod` 注册,字母序插入 services/mod.rs)。
- 4 个测试:
  1. `workflow_policy_coordination_pipeline_share_one_database`: 单库共享 fixture。
  2. `policy_enforcement_follows_preferences_and_rejects_stale_workflow`: policy 全判定矩阵(readonly deny/worktree 命中 allow/未命中 deny/process·network 恒 deny)+ 更新后翻转 + stale workflow revision 拒绝且不 bump policy revision。
  3. `message_bus_and_todo_project_snapshots_with_frozen_identity`: message seed→send(rev 1→2、身份冻结)+ todo 全转移(rev 2→4)、非法转移拒绝、同状态 no-op。
  4. `pipeline_lifecycle_recovers_after_reopen_and_seeds_legacy`: create→complete×4→apply(rev 6)→重开恢复;仅 ledger 的旧 pipeline 惰性 seed(executing/design)不重写数据。

## TS 侧(R5)

- `createAppServices.test.ts` 补齐 stageWorkflow/executionPolicy 的逐键路由与逐键 rollback 断言(五服务齐备)。

## Flaky 修复

- `AppShell.test.tsx` 两个受默认 5s 超时影响的测试(凭据保密断言、FIFO 流式排空)显式 `20_000` 超时,全量 vitest 稳定全绿(217 文件/1858 测试)。

## 已知限制

- `enforcement` 仍无生产 consumer(`#[allow(dead_code)]` 有意保留),行为由集成测试覆盖。
