# Chat Context Vertical Slice (Task 5.4.1)

## Goal

把 ChatContext 从 Mock 换成真实 Tauri 后端。3 个方法：`getScopeState`（token 预算投影）、`compact`（调 LLM summarize + Channel events）、`followScope`（跟随活动压缩）。

## Requirements

- **R1**：checkpoint 存 chat_history DB（migration 017），跨重启保留。
- **R2**：`getScopeState` 投影 token 预算——历史 token 优先用 assistant message 的真实 usage（Task 5.3.1 已落地），否则 `content.len()/4`；6 个 source 快照 + budget 一致性（usedTokens = sum(sources)）。
- **R3**：`compact` 调 LLM summarize（复用 Task 5.3.1 provider adapter），把 boundary 之前的旧消息发给 LLM 得到摘要 + retained facts。
- **R4**：每 scope 单个活动压缩防护；空闲检查（无 sending queue、无 active assistant）。
- **R5**：失败恢复（generation 不推进 + automaticCompactionPending 恢复）。
- **R6**：`followScope` 返回当前/完成的 checkpoint 结果（或 null）。
- **R7**：compact 通过 Tauri Channel 推 started/completed/failed events。
- **R8**：workspace 隔离（cwd_key）。

## Acceptance Criteria

- [ ] `cargo fmt/clippy/test` 全绿
- [ ] `pnpm test/build`（含 check:security）全绿
- [ ] BACKEND_ROADMAP Task 5.4.1 标记完成

## 已知限制

- memory/skills source 先用固定值（不真实投影）。
- 自动 compaction 触发逻辑简化（手动 compact 优先）。
