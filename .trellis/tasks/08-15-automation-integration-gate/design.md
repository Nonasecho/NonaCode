# Automation Integration Gate — Design (Task 7.3.1)

## 边界与目标

Phase 7 收尾集成门禁：验证 cron task -> run/retry -> handoff 全链与重启恢复在统一真实后端下的集成行为。以测试为主，生产代码仅放宽测试构造器可见性（`with_now` → `pub(crate)`，`#[cfg(test)]`，无行为变化），不新增 IPC/服务/迁移。

## 测试设计（Rust）

新文件 `src-tauri/src/services/automation_integration_tests.rs`，复用 `workflow_execution_integration_tests.rs` 范式（tempfile fixture + 单 AppDatabase（config + chat-history），`#[cfg(test)] mod` 注册，字母序插入 services/mod.rs）。5 个测试：

1. `cron_task_run_retry_handoff_share_one_database`（R1）：单库共享 fixture 串联 013 → 014 → 7.2.2——create Prompt task（catalog 1→2）→ run（attempt 1、history revision、有限 remaining 消耗）→ 启用 seed HTTP task → run（failed retryable）→ retry（retryOf 链、attempt+1）→ handoff create 会话（固定标题 + prompt 消息逐字一致）→ 第二次 run 后 handoff select 既有会话（不新建、消息追加）→ task 过滤 history 可追溯（两条 Prompt run 带 handoff 收据、HTTP 链 retryOf 可回溯、failure retryable）。
2. `clock_fixture_determines_next_run_and_timestamps`（R2）：`with_now` 注入固定时钟 2026-07-23T10:00:00Z；create/enable 的 next_run_at 投影（10:15）、run 的 started_at/completed_at/duration_ms（18）、consume 后 next_run_at 重算全部确定性断言。
3. `concurrent_run_and_retry_reject_stale_revisions_with_unique_attempts`（R3）：两个线程以相同 expected 修订（catalog 2/task 1）竞跑同一 HTTP task；config mutex 串行化事务 → 恰好一个提交、败者 stale expectedTaskRevision（双乐观锁）；attempt 唯一（1→2）且按 task 隔离；成员变更后 stale catalog revision 拒绝；retry 跨 task 拒绝（NotFound run）。
4. `automation_state_recovers_after_reopen_without_re_execution`（R4）：create → run → handoff 后 drop 重开；catalog（revision/remaining/next_run_at）、run history（history_revision 不变 = 不重复执行）、handoff 记录（workspace/conversation/message）完整可读；重开后幂等重放返回同一收据且不重发消息；会话与消息记录存活。
5. `policy_default_deny_keeps_cron_host_execution_disabled`（R5）：cron task/run capabilities 的 host_execution/network_access/model_execution 恒为 disabled（execution/logs/results/retry/handoff=simulated）；enforcement evaluator 对任意 stage preference 拒绝 process/network。

## 测试支撑

- `cron_task::store` / `cron_run::store` 的 `with_now` 由私有 `#[cfg(test)]` 放宽为 `pub(crate)`（集成测试文件在服务模块之外）。唯一生产代码改动，纯可见性。

## TS 侧（R5 核对）

`createAppServices.test.ts` 已含 cronTasks/cronRuns 两个 key 的逐键 Tauri 路由断言（others stay Mock）与逐键 Mock rollback 断言（others stay Tauri）——核对通过，无需改动。

## 已知限制

- 执行仍为模拟（host/network/model disabled），真实调度执行属 Phase 8+ 范围外。
