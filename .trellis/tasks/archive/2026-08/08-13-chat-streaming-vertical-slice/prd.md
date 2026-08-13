# Chat Streaming And Tool Approval (Task 5.3.1)

## Goal

真实调用 LLM provider 做流式响应 + 工具审批。支持 OpenAI 兼容 + Anthropic 两套协议。引入 reqwest HTTP client + 加密 API key 存储 + Tauri Channel 流式推送。

## 新基础设施

1. **reqwest**：HTTP client（rustls-tls + stream feature），安全策略登记。
2. **加密 API key 存储**：config migration 009 `provider_credential` 表，AES-256-GCM 加密，key 从机器信息派生。keystore 模块 + credential command。
3. **Tauri Channel**：Rust→前端流式推送（`tauri::ipc::Channel<StreamEventDto>`）。

## Requirements

- **R1**：OpenAI 兼容 provider（`POST {base}/chat/completions`，`data:` SSE，`[DONE]` 终止）。
- **R2**：Anthropic provider（`POST {base}/v1/messages`，`event:`+`data:` SSE，`message_stop` 终止）。
- **R3**：API key 加密存 config DB（AES-256-GCM），机器绑定 key 派生。
- **R4**：流式 chunk 通过 Tauri Channel 推前端，每 chunk 更新 assistant message（segment 0 replace）。
- **R5**：`startResponse`/`stopResponse`/`retryResponse` + `getScopeState`/`followScope`/`decideToolCall`。
- **R6**：lifecycle 集成（`supervisor.spawn_supervised(Streaming, ...)`，stop → cancel）。
- **R7**：tool approval gate（oneshot channel，暂停流等用户决定）。
- **R8**：secret redaction（API key / header 值不出现在 tracing/错误/events）。

## Acceptance Criteria

- [ ] `cargo fmt/clippy/test` 全绿
- [ ] `pnpm test/build`（含 check:security）全绿
- [ ] BACKEND_ROADMAP Task 5.3.1 标记完成

## 已知限制

- tool execution 只做审批 gate + 模拟执行结果（不真实执行工具）。
- 无 requestId 幂等键。
- 多段滚动不做。

## 不在范围

- context compaction（Task 5.4.1）。
