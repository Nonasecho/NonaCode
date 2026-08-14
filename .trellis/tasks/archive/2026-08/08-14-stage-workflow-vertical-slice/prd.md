# Stage Workflow Vertical Slice (Task 6.1.1)

## Goal

把 StageWorkflow 从 Mock 换成真实 Tauri 后端。3 个方法：loadWorkflow、mutateWorkflow、restoreDefaults。照 agent_settings 的 config aggregate + mutation 模式。

## Requirements

- **R1**：per-workspace 持久化（config migration 010），用 workspace_path_key 做 DB key。
- **R2**：6 个 mutation action（create/update/remove/toggle/set-required/reorder）+ 乐观锁 3 revision（state + model catalog + skill catalog）。
- **R3**：reference 校验（model 引用 + skill 引用）。
- **R4**：no-op 不 bump revision。
- **R5**：restoreDefaults 替换回 fixture 默认 4 stage。
- **R6**：capabilities persistence 改为 'config'。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm test/build（含 check:security）全绿
- [ ] BACKEND_ROADMAP Task 6.1.1 标记完成

## 不在范围

- execute contract、policy enforcement（Task 6.2.1）
