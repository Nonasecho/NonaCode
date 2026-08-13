# Chat Turn Queue Vertical Slice (Task 5.2.1)

## Goal

把 ChatTurnQueue 从纯内存 Mock 换成持久、可恢复的真实 Tauri 后端。8 个方法：`list`/`enqueue`/`remove`/`pause`/`resume`/`claimNext`/`complete`/`block`。

## Requirements

- **R1**：持久化到 chat_history DB（migration 016），支持重启恢复。
- **R2**：状态机 queued→sending→(complete=移除 | block=blocked)，并发上限 1（最多 1 个 sending/blocked，必须是 head）。
- **R3**：`claimNext` 原子性（SQL 事务内 SELECT head + UPDATE sending）。
- **R4**：重启恢复：所有 `sending` 项回退为 `queued`。
- **R5**：`complete` = 删除行；重复 complete → NOT_FOUND。
- **R6**：`block` 联动 paused=true；`resume` 复位 paused + 第一个 blocked 回 queued。
- **R7**：`enqueue` 校验 model（via provider settings catalog）。
- **R8**：position 动态重算（按 created_at 排序，返回时 index+1）。
- **R9**：workspace 隔离（cwd_key）。

## Acceptance Criteria

- [ ] `cargo fmt/clippy/test` 全绿
- [ ] `pnpm test/build`（含 check:security）全绿
- [ ] BACKEND_ROADMAP Task 5.2.1 标记完成

## 已知限制

- 不改 MockChatContextService（context Tauri 化是 Task 5.4.1）。
- 无 requestId 幂等键。
- estimated_tokens 简化估算。

## 不在范围

- ChatContextService Tauri 化、streaming、助手回复。
