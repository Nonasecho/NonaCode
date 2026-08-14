# Execution Policy Vertical Slice (Task 6.2.1)

## Goal

把 ExecutionPolicy 从 Mock 换成真实 Tauri 后端（3 方法）+ 新增 enforcement 内部 API（File/Process/Network 决策 + 审计）。messageBus/todo 保持 Mock（Task 6.3.1）。

## Requirements

- **R1**：per-workspace 持久化（config migration 011），照 stage_workflow 模式。
- **R2**：双乐观锁（policy revision + stage workflow revision）。
- **R3**：四种合法组合校验（readonly/none/空、worktree/none/空、worktree/explicit|auto/≥1 路径）。
- **R4**：路径校验（正斜杠、workspace 相对、normalize、无 ..、≤24 条、≤512 字符）。
- **R5**：no-op 不 bump；restore 可见变化才 bump。
- **R6**：enforcement 内部 API：evaluate_file_write（readonly→deny；worktree+命中→allow）/ evaluate_process（恒 deny）/ evaluate_network（恒 deny）+ tracing 审计。不暴露 IPC。
- **R7**：默认 fixture 镜像（coding=worktree/explicit+src/**,tests/**，其余 readonly/none）。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm test/build（含 check:security）全绿
- [ ] BACKEND_ROADMAP Task 6.2.1 标记完成

## 不在范围

- messageBus/todo（Task 6.3.1）、不启用任何高风险服务
