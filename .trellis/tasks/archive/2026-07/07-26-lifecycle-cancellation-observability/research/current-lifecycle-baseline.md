# Current Lifecycle And Observability Baseline

## Rust 运行时现状

- `src-tauri/Cargo.toml:27-29`: `tokio = { version = "1", features = ["full"] }` 与 `tracing`/`tracing-subscriber` 已是直接依赖；本任务无需新增第三方依赖。
- `src-tauri/src/lib.rs:24-65`: `run()` 创建 `AppState { db, memory_store, ledger_store, workspace_store, workspace_guard }`；无任何长生命周期 supervisor/后台任务。
- `src-tauri/src/lib.rs:67-70`: `init_tracing()` 只初始化 `tracing_subscriber`（EnvFilter, fmt）；`grep tracing::` 显示 `src-tauri/src` 中当前**没有任何埋点使用**（migration、command、store 均无 span/event）。
- 当前 14 个 command 全部是短请求-响应（Health 1、Ledger 8、Workspace 5），无流式、无子进程、无网络长连接。取消/backpressure 的真实消费者（streaming/queue/cron/MCP/terminal/jobs/tunnel）都是未来任务。

## 错误与安全边界（已有基础）

- `src-tauri/src/commands/error.rs` + `src-tauri/src/services/error.rs`（Task 0.3.1）：`CommandResult<T>`/`CommandError::from_anyhow` 集中转换 typed `ServiceError`；错误 envelope 不泄漏 raw chain/路径/SQL。
- `.trellis/spec/backend/security-capability-gate.md`（Task 0.4.1）：tracing/日志只允许 code-owned operation/resource/field/status/count 值；env/header/secret/payload 值禁止进入 events。
- `.trellis/spec/backend/rust-structure.md` §Concurrency And Lifecycle：明确"Task 0.7.1 拥有可复用取消/生命周期基础；实现前不得声称存在共享 cancellation framework"。本任务完成后需改写该节为事实描述。

## Roadmap 契约（Task 0.7.1）

- 目标：统一长任务取消、shutdown cleanup、resource limits 和 tracing context。
- 交付物：state ownership pattern、cancellation/shutdown helpers、structured tracing policy。
- 依赖：Task 0.3.1、Task 0.4.1（均已完成）。
- 验收：异常/退出无遗留进程；backpressure 和并发上限可配置；migration/command 生命周期有必要日志。
- 下游消费者：Tasks 3.2.2、5.3.1、5.4.1、6.4.1、7.2.1、8.1.1、8.2.2、9.1.1、9.2.1 的依赖列表都含 0.7.1。

## 约束提醒

- `pnpm check:security` 检查 Cargo 直接依赖 exact allowlist（tauri/tauri-build/tauri-plugin-*）——tokio/tracing 非 tauri 前缀不在 allowlist 范围，新增普通 crate 不触发 gate，但 PRD 仍约定零新增依赖。
- 仓库无 down migration、无既有后台进程需要迁移；本任务为纯新增 Rust 基座 + 埋点，不改变 command 行为语义。
