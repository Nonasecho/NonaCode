# Message Bus And Todo Vertical Slice — Implement (Task 6.3.1)

执行记录与验证清单。

## 已完成(Rust)

- [x] migration 012(execution_coordination 四张表,per-workspace)
- [x] `services/execution_coordination/`(store: load_messages/send_message/load_todos/mutate_todo,双/单乐观锁、identity 校验、状态转移、no-op、全删全插;19 个单元测试)
- [x] `commands/execution_coordination.rs` 4 个同步 command;lib.rs/AppState/mod.rs 注册
- [x] migrations/mod.rs 注册 version 12;recovery.rs LATEST=12

## 已完成(TS)

- [x] `ipc/messageBus.ts`、`ipc/todo.ts` DTO;`messageBusMapper.ts`(31 测试)、`todoMapper.ts`(25 测试)
- [x] `TauriMessageBusService.ts`、`TauriTodoService.ts`(closed projection/scope guard/redaction)
- [x] domain capabilities persistence → `'session-only' | 'config'`;runtimeConfig 双 feature key;createAppServices 拆分(Mock 共享保留);129 处测试 fixture 补齐;security-capability-policy.json inventory + compositionImports
- [x] BACKEND_ROADMAP: 6.3.1 已完成 + 实际交付;服务矩阵 messageBus/todo → IPC complete;下一步 → 6.4.1

## 门禁(全绿)

| 命令 | 结果 |
|---|---|
| `cargo fmt --check` / `clippy --all-targets -- -D warnings` | ✅ |
| `cargo test` | ✅ 395 passed |
| `pnpm tsc --noEmit` / `pnpm vitest run` | ✅ 217 files / 1847 tests |
| `pnpm build`(check:hardcoding + check:security) | ✅ |
| `verify_contracts.mjs` / `verify_backend_roadmap.mjs` | ✅ 40/40 |

## 剩余(主会话)

- [ ] 整理为单个提交并合并 master
- [ ] 删除开发分支
