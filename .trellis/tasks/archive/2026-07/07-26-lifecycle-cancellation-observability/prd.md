# 生命周期、取消与可观测性基础

## Goal

为后续所有长任务型后端切片（streaming、queue、cron、MCP、terminal、jobs、tunnel）建立统一的 Rust 生命周期基座：受监督的操作注册、协作式取消、超时与并发上限、应用退出时的确定性清理，以及符合安全规范的 structured tracing 策略，并给现有 migration/command 生命周期补齐必要日志。

## Requirements

- 新增可复用的 `LifecycleSupervisor`（AppState 持有）：注册/派生受监督操作，每个操作有 code-owned kind、唯一 id、取消信号与完成句柄。
- 协作式取消：操作 future 通过取消信号提前退出；`cancel(id)`、`cancel_kind(kind)` 与 `shutdown(deadline)` 可用，shutdown 后不得残留运行中任务（测试证明）。
- 资源上限可配置：per-kind 并发上限（信号量）与可选超时在 supervisor 构造时配置；超限时新操作按策略排队或拒绝，行为有测试。
- Guard/Drop 语义：操作句柄 drop 或失败路径也会触发清理，不泄漏 permit/注册表条目。
- Structured tracing 策略落地：为 migration 启动（各库 to_latest）、command 错误转换（`CommandError::from_anyhow`）与 supervisor 生命周期事件补充 span/event；字段仅含 code-owned operation/resource/kind/status/count，禁止 secret、路径、payload、原始错误链（遵循 security gate 规范）。
- 仅使用现有依赖（tokio/tracing/anyhow 等）；不新增 crate、不新增 Tauri command、不改 IPC/契约/前端。
- 更新 backend spec：新增 lifecycle 指南并改写 `rust-structure.md` §Concurrency And Lifecycle 为事实描述。

## Constraints

- 不引入真实子进程/网络消费者（属各 owner task）；本任务只交付基座与其单元测试。
- 不改变现有 14 个 command 的行为语义与响应；埋点为纯观测性新增。
- 不声称支持进程级抢占取消；取消是协作式的，文档必须如实描述。

## Acceptance Criteria

- [x] supervisor 单元测试覆盖：正常完成、显式取消、超时取消、并发上限（排队/拒绝两策略）、shutdown(deadline) 后注册表为空且任务全部结束、guard drop 清理。
- [x] 伪长任务在 shutdown 后无遗留（tokio 测试内验证 join 完成，无 detached 任务）。
- [x] migration 启动与 command 错误路径产生结构化日志，且字段不含 secret/路径/payload。
- [x] `cargo fmt --check`、`cargo clippy -D warnings`、`cargo test` 通过；`pnpm test --run`、`pnpm build`、verifiers、`git diff --check` 通过。
- [x] `pnpm check:security` 通过且 policy 零变更。
- [x] backend spec 新增 lifecycle 指南、rust-structure 生命周期节改写；`BACKEND_ROADMAP.md` 标记 Task 0.7.1 完成，下一任务指向 Task 0.8.1。

## Out Of Scope

- 不实现 streaming/进程/网络等真实长任务（Tasks 5.3.1、8.2.2、9.1.1 等自带）。
- 不做前端取消 UI 或 IPC 取消命令。
- 不引入 metrics/OTLP 导出；tracing fmt 输出即可。
