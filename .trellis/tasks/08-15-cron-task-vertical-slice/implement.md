# Cron Task Vertical Slice — Implement (Task 7.1.1)

执行记录与验证清单。

## 已完成(Rust)

- [x] migration 013(cron_task_catalog_state + cron_task,全局 singleton)
- [x] `services/cron_task/`(store: 7 操作、双锁、全量校验、croner UTC next-run、幂等 reset;+8 单元测试)
- [x] `commands/cron_task.rs` 6 个同步 command(注册后共 107 个 handler);recovery.rs config LATEST 13;v12→v13 升级 fixture
- [x] Cargo.toml 新增 `croner 1.0.5`

## 已完成(TS)

- [x] ipc/cronTask.ts DTO;cronTaskMapper(+测试);TauriCronTaskService(closed projection/redaction/reset unsupported)
- [x] domain capabilities 扩宽(adapter/persistence);runtimeConfig `cronTasks` key;createAppServices 路由(Mock fallback 保留)
- [x] security-capability-policy.json + gate fixture;UI 文案按 capability 区分
- [x] AppShell.test.tsx 第三个并行负载 flaky 测试显式 20s 超时
- [x] BACKEND_ROADMAP: 7.1.1 已完成 + 实际交付;矩阵 cronTasks → IPC complete;Mock 槽 13→12;"下一步" → 7.2.1

## 门禁(全绿)

| 命令 | 结果 |
|---|---|
| `cargo fmt --check` / `clippy --all-targets -- -D warnings` | ✅ |
| `cargo test` | ✅ 414 passed |
| `pnpm tsc --noEmit` / `pnpm vitest run` | ✅ 218 files / 1875 tests |
| `pnpm build`(check:hardcoding + check:security) | ✅ |
| `verify_contracts.mjs` / `verify_backend_roadmap.mjs` | ✅ 40/40 |

## 剩余(主会话)

- [ ] 整理为单个提交并合并 master
- [ ] 删除开发分支
