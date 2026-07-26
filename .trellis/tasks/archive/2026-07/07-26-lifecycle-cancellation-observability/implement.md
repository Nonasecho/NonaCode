# 实施计划：生命周期、取消与可观测性基础

## Steps

- [x] 1. 新建 `src-tauri/src/services/lifecycle/mod.rs`：SupervisorConfig/OperationKind/LifecycleSupervisor/OperationHandle 与 RAII guard；`services/mod.rs` 注册。
- [x] 2. `lib.rs`：AppState 增加 supervisor；run() 构造默认配置并接线退出路径 shutdown。
- [x] 3. tracing 埋点：migration to_latest 前后、`CommandError::from_anyhow`、supervisor 生命周期事件；字段守白名单。
- [x] 4. supervisor 单元测试六类场景（完成/取消/超时/限额两策略/shutdown/guard drop）。
- [x] 5. spec：新增 `.trellis/spec/backend/lifecycle-observability.md` + index 链接；改写 rust-structure §Concurrency And Lifecycle。
- [x] 6. `BACKEND_ROADMAP.md`：Task 0.7.1 标记完成；§8 下一任务 → Task 0.8.1；相关"0.7.1 未完成"措辞同步。
- [x] 7. 全量验证并修复；contract-methods.md 如仅剩生成器 EOF 空行差异则 `git checkout` 恢复。

## Validation Commands

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
pnpm test --run
pnpm build
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
py -3 ./.trellis/scripts/task.py validate 07-26-lifecycle-cancellation-observability
git diff --check
```

## Review Gates

- 取消为协作式且文档如实；无 detached 任务逃逸 supervisor。
- 日志字段白名单执行，无 secret/路径/payload/原始错误链。
- policy 零变更下 `pnpm check:security` 通过。
- 锁内无 await；clippy 零告警。

## Rollback Points

- 单一提交回滚；无数据/wire/policy 影响。
