# Chat Composer Vertical Slice (Task 5.1.1)

## Goal

把 ChatComposer 从 Mock 换成真实 Tauri 后端。**这是第一个写入聊天消息的 Rust 后端**（Task 1.2.1 ChatTranscript 只有读取）。契约不变：`loadConfiguration` + `sendMessage`。

## Background

- Task 1.4.1（Chat History）+ Task 2.1.1（Provider Model Settings）已交付。
- `chatHistorySegment.messages_json` 存消息（JSON 数组），无单独 message 表。
- `ConversationCatalogStore::create` 用空字符串占位 `provider_id`/`model`（NOT NULL）。
- `chatComposer` 不在 `RUNTIME_FEATURE_KEYS` 里，写死 Mock。
- `isChatRuntimeAvailable` 门控要求 conversation/transcript/search 全 Mock 时才允许 chat mutation。

## Requirements

- **R1**：`loadConfiguration` 读 provider_model_settings，投影出 enabled providers/models catalog + workspace working directories + attachment candidates。
- **R2**：`sendMessage` 校验 content（非空、≤12000 字符）+ context（modelId 在 catalog、workingDirectory 在目录、attachments ≤4 且在 candidates 里、总大小 ≤25MiB）。
- **R3**：`sendMessage` 写入用户消息到 `chatHistorySegment.messages_json`（segment 0），格式与 `transcript/store.rs::PersistedChatMessage` 一致，sequence = 跨段 max+1（事务内防并发）。
- **R4**：首次 sendMessage 时回填 `chatHistory.provider_id`/`model`/`updated_at`（替换 create 时的空字符串）。
- **R5**：conversation 不存在或不属于 workspace（`cwd_key`）→ NOT_FOUND。
- **R6**：幂等性靠事务内 sequence 计算（防并发重复）；无客户端 requestId。

## Acceptance Criteria

- [ ] `cargo fmt/clippy/test` 全绿
- [ ] `pnpm test/build`（含 check:security）全绿
- [ ] BACKEND_ROADMAP Task 5.1.1 标记完成

## 已知限制

- 幂等性：基本覆盖（事务内并发防护），无客户端重试幂等键。
- 助手回复：不在范围（Task 5.3.1）。
- 多段滚动：不做，单段 0。
- 取消：不实现。

## 不在范围

- 助手回复生成、streaming、turn queue、context compaction。
- requestId 幂等键。
