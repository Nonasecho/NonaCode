# 设计：生命周期、取消与可观测性基础

## Boundary

Rust-only 新增模块 + 既有代码埋点；无 IPC、schema、前端变化。

```text
src-tauri/src/services/lifecycle/
  mod.rs          # LifecycleSupervisor、OperationKind、SupervisorConfig、OperationHandle（tests inline）
src-tauri/src/lib.rs              # AppState 增加 supervisor 字段；run() 退出路径接线 shutdown
src-tauri/src/commands/error.rs   # from_anyhow 处补 tracing event
src-tauri/src/db/*                # 各库 to_latest 前后补 span/event
```

## LifecycleSupervisor

- `SupervisorConfig`：per-kind `KindLimit { max_concurrent, default_timeout: Option<Duration>, overflow: Reject | Queue }`，code-owned 默认表，构造时可覆盖（满足"backpressure 与并发上限可配置"验收）。
- `OperationKind`：code-owned enum（Streaming、Queue、Cron、Mcp、Terminal、Job、Tunnel、Maintenance）——仅作分类与限额键，不含用户数据。
- `spawn_supervised(kind, name, fut)`：获取 per-kind semaphore permit（按 overflow 策略排队或立即拒绝）→ 注册 entry（uuid id、kind、started_at、取消 token：`tokio::sync::watch` 或等价手写，零新增依赖）→ `tokio::spawn` 包装 future（`tokio::select!` on token/timeout/fut）→ 完成时注销并释放 permit。返回 `OperationHandle { id, cancel(), join() }`。
- `shutdown(deadline)`：向所有 token 发取消 → join_all 带 deadline → 超时任务 abort 并记录 warn event → 注册表清空。`run()` 退出路径（`RunEvent::ExitRequested`/`Exit`）调用；单元测试直接调用验证。
- Guard 语义：entry 与 permit 绑定 RAII guard（`Drop` 注销），future panic/提前 drop 也回收；注册表用 `std::sync::Mutex<HashMap>`，锁内无 await（rust-structure 规则）。

## Tracing 策略

- span/event 命名 `lifecycle.<kind>`、`migration.<db>`、`command.error`；字段白名单：`operation`、`kind`、`id`、`status`、`elapsed_ms`、`count`、`from_version`/`to_version`。
- `CommandError::from_anyhow(operation, err)` 处 `tracing::warn!(operation, code, ...)`——不输出错误链文本；如需诊断可输出 root cause 类型名，不输出消息内容。
- migration：每库 to_latest 前 info（db、from_version）、成功 info（to_version、elapsed_ms）、失败 warn。
- spec 落地：新增 `.trellis/spec/backend/lifecycle-observability.md`（API、协作式取消语义、限额策略、tracing 字段白名单、下游消费者接入步骤）；`rust-structure.md` §Concurrency And Lifecycle 改写为事实描述并链接。

## Tests（`#[cfg(test)]` + tokio::test）

1. 正常完成：spawn → join → 注册表空。
2. 显式取消：长 future 响应 token 提前退出，join 返回 Cancelled。
3. 超时：default_timeout 命中 → Cancelled(Timeout)。
4. 并发上限：Reject 策略下第二个立即拒绝；Queue 策略下排队并在首个完成后运行。
5. shutdown：多个伪长任务 → shutdown(短 deadline) → 全部结束、注册表空、permit 无泄漏。
6. guard drop：future panic 后 entry/permit 回收，后续 spawn 不受影响。

## Compatibility / Rollback

- AppState 新增字段为纯新增；现有 commands 不消费 supervisor（首个真实消费者为 Task 3.2.2/5.3.1 等）。
- 回滚 = revert 单一提交；无数据、wire、policy 影响。

## Risks

- tauri RunEvent 钩子无法在单测中运行——shutdown 语义以单元测试为准，退出接线以代码走查 + Task 0.8.1 packaged smoke 验证。
- clippy `-D warnings` 零告警要求；锁内不得 await。
