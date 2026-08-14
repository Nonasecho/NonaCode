# Chat Runtime Integration Gate (Task 5.5.1)

## Goal

集成验证门禁：验证 compose → queue → stream/approval → context 四个真实后端的共享边界（chat_history DB）。不写新功能。

## Requirements

- **R1**：Rust 集成测试验证 compose→queue→context 端到端流程，共享同一个 chat_history DB + workspace scope。
- **R2**：验证 queue 重启恢复（sending→queued 回退）。
- **R3**：逐服务 Mock rollback 已被 createAppServices.test.ts 覆盖，接受现有覆盖。

## Acceptance Criteria

- [ ] `cargo fmt/clippy/test` 全绿
- [ ] `pnpm test/build` 通过
- [ ] BACKEND_ROADMAP Task 5.5.1 标记完成，Phase 5 全部完成

## 不在范围

- 无新命令/生产代码改动（纯测试 + 文档）
