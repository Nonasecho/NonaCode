# Cron Run And Retry Vertical Slice — Implement (Task 7.2.1)

执行记录与验证清单。

## 已完成(Rust)

- [x] migration 014(cron_run_history_state + cron_run,seed 3 fixture run,无 FK 到 cron_task)
- [x] `services/cron_run/`(store: load filter/run/retry/reset;双锁;模拟结果逐字一致;有限任务消费同事务;10 个新测试含原子回滚与重开幂等)
- [x] `commands/cron_run.rs` 3 个同步 command(handler 107→110);recovery.rs config LATEST 14;v13→v14 升级 fixture
- [x] cron_task/store.rs 暴露 pub(crate) 助手(共享 aggregate)

## 已完成(TS)

- [x] ipc/cronRun.ts DTO;cronRunMapper(+测试);TauriCronRunService(handoff/reset → unsupported)
- [x] domain capabilities 扩宽(adapter/persistence);runtimeConfig `cronRuns` key;createAppServices 路由(Mock fallback 保留)
- [x] security-capability-policy.json + gate fixture;UI 运行历史头部按 capability 区分
- [x] BACKEND_ROADMAP: 7.2.1 已完成 + 实际交付;矩阵 cronRuns → IPC complete;Mock 槽 12→11;"下一步" → 7.2.2;feature-routing.md 12 keys;migration-recovery.md config 14
- [x] 清理 cronRunMapper 未使用导入

## 门禁(全绿)

| 命令 | 结果 |
|---|---|
| `cargo fmt --check` / `clippy --all-targets -- -D warnings` | ✅ |
| `cargo test` | ✅ 424 passed |
| `pnpm tsc --noEmit` / `pnpm vitest run` | ✅ 219 files / 1892 tests |
| `pnpm build`(check:hardcoding + check:security) | ✅ |
| `verify_contracts.mjs` / `verify_backend_roadmap.mjs` | ✅ 40/40 |

## 剩余(主会话)

- [ ] 整理为单个提交并合并 master
- [ ] 删除开发分支
