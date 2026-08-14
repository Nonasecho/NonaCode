# Pipeline Lifecycle Completion — Implement (Task 6.4.1)

执行记录与验证清单。

## 已完成(Rust)

- [x] migration 018(`pipeline_lifecycle`,chat-history)
- [x] `services/ledger/store.rs`: query_lifecycle(惰性 seed)/mutate_lifecycle(单事务: 校验 → workspace guard → 乐观锁 → 动作 → upsert);6 个新测试(full chain、legacy seed、非法输入、scope/path guard、reopen 持久化、trigger 注入回滚)
- [x] `commands/ledger.rs` 注册 2 个命令;lib.rs generate_handler + recovery.rs/workspace store 版本断言 17→18

## 已完成(TS)

- [x] `ipc/pipeline.ts` lifecycle DTO;`pipelineMapper.ts` 两个 mapper(12 测试)
- [x] `TauriPipelineService.ts` 两桩替换为真实 IPC;capabilities.lifecycleMutations → 'simulated'
- [x] payload fixtures + TauriServices.test.ts 4 个 transport 测试
- [x] BACKEND_ROADMAP: 6.4.1 已完成 + 实际交付;服务矩阵 pipeline → IPC complete;基线 §2.1/§2.2 同步(101 commands、chat-history v18、config v12)

## 门禁(全绿)

| 命令 | 结果 |
|---|---|
| `cargo fmt --check` / `clippy --all-targets -- -D warnings` | ✅ |
| `cargo test` | ✅ 402 passed |
| `pnpm tsc --noEmit` / `pnpm vitest run` | ✅ 217 files / 1858 tests |
| `pnpm build`(check:hardcoding + check:security) | ✅ |
| `verify_contracts.mjs` / `verify_backend_roadmap.mjs` | ✅ 40/40 |

## 剩余(主会话)

- [ ] 整理为单个提交并合并 master
- [ ] 删除开发分支
