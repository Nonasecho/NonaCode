# Execution Policy Vertical Slice — Implement (Task 6.2.1)

执行记录与验证清单(前一会话产出主干实现于 `97b6499 临时提交`,本记录为收尾补齐)。

## 已完成(Rust)

- [x] migration 011(`execution_policy_state` + `execution_policy_preference`,per-workspace)
- [x] `services/execution_policy/{mod,store}.rs`:load / update_stage / restore_defaults;双乐观锁;四组合校验;路径校验;no-op / restore 可见变化语义;惰性 seed 默认 fixture
- [x] `services/execution_policy/enforcement.rs`:evaluate_file_write / evaluate_process / evaluate_network + tracing 审计(不暴露 IPC)
- [x] `commands/execution_policy.rs` ×3 同步 command;`lib.rs` 注册
- [x] 单测:store 15 + enforcement 5

## 已完成(TS)

- [x] `ipc/executionPolicy.ts` DTO、`mappers/executionPolicyMapper.ts`(+30 测试)、`services/TauriExecutionPolicyService.ts`
- [x] `createAppServices.ts` 桌面模式接线:`executionPolicy → TauriExecutionPolicyService`;messageBus/todo 保持共享 Mock
- [x] `runtimeConfig.ts` feature key;`AppShell.tsx` 消费;全部内联 `features` 字面量(≈125 处)与 security-gate fixture 补齐 `executionPolicy`
- [x] `BACKEND_ROADMAP.md`:Task 6.2.1 标已完成 + 实际交付;服务矩阵行 → IPC complete;Phase 6 进度段更新

## 门禁(全绿)

| 命令 | 结果 |
|---|---|
| `cargo fmt --check` | ✅ |
| `cargo clippy --all-targets -- -D warnings` | ✅ |
| `cargo test` | ✅ 376 passed |
| `pnpm tsc --noEmit` | ✅ |
| `pnpm vitest run` | ✅ 215 files / 1772 tests |
| `pnpm build`(check:hardcoding + check:security + tsc + vite) | ✅ |

## 剩余(主会话)

- [ ] Phase 3.4 提交(工作树差异)
- [ ] `/trellis:finish-work` 归档任务
