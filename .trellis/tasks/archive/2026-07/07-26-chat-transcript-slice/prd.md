# Chat Transcript Vertical Slice

## Goal

按 roadmap Task 1.2.1，为 `chatTranscript` 槽实现真实 SQLite 读取切片：从 `chatHistorySegment.messages_json` 提供稳定的 transcript 向后分页（`listMessages`），定义持久化消息 JSON schema（写入方为未来 Task 5.1.1），行为与 Mock 可见语义一致，并纳入 feature 路由（第 5 个 key）。

## Requirements

- 契约仅 `listMessages(ChatTranscriptInput) → ChatTranscriptPage`；语义与 Mock 逐条对齐（research §3）：
  - workspacePath/conversationId 非空校验（"<field> is required"）；limit 默认 8、整数 1..50，否则 "Chat transcript limit must be between 1 and 50"。
  - cursor 为 exclusive-end 数字字符串（向后分页）：非 `^\d+$` → "Chat transcript cursor is invalid"；end > total → "Chat transcript cursor is outside the current conversation"；`start = max(0, end-limit)`，items 升序，`olderCursor = start>0 ? String(start) : null`，`total` = 该会话消息总数。
  - 未知/空会话与跨 workspace 的会话 → 空页（items=[], olderCursor=null, total=0），不报错。
  - 满足 ChatTranscriptController `validatePage` 不变量：items 属于请求 scope、id 唯一、`sequence` 严格递增、`total >= items.length`。
- **持久化消息 JSON schema（本任务定义，写入方 Task 5.1.1）**：`messages_json` 为 camelCase JSON 数组，元素 `{ id, role: 'user'|'assistant', content, createdAt, sequence, assistant? }`，`assistant` 形如 `ChatAssistantResponseSnapshot`（含 usage/toolCalls 可选结构）；workspacePath/conversationId 由行作用域推导不入 JSON。schema 写入新 spec `.trellis/spec/backend/chat-history-data.md` 供 5.1.1 复用。
- 读取路径：按 `cwd_key`（`workspace_path_key`）+ conversation_id 过滤，`segment_index ASC` 读段、解析拼接后按 `sequence ASC, createdAt ASC` 排序；不读取无人维护的 `total_message_count`/`active_segment_index`（total 由实际消息数计算）。
- 损坏 segment（JSON 不可解析或元素缺必填字段/非法枚举）：返回稳定分类错误（经 anyhow 上下文 → `UNKNOWN_ERROR` envelope），上下文仅含 conversation id / segment index 等 code-owned 标签，不泄漏 JSON 内容；有测试。
- 1 个新 command `chat_transcript_list_messages`（21→22）；无 migration、无 schema 变更、无第三方依赖。
- TS 边界：`ipc/chatTranscript.ts` camelCase DTO、`chatTranscriptMapper.ts`（unknown 入参，全 malformed 矩阵，含 assistant 嵌套与 toolCalls/usage 可空性）、`TauriChatTranscriptService`、transport 测试、payload fixtures。
- Feature 路由第 5 键 `chatTranscript` 一次改齐（runtimeConfig literal + RUNTIME_FEATURE_KEYS + 默认构造 + policy 两 allowlist + composition 三元式 + 既有测试 feature 字面量更新）；`pnpm check:security` 通过。
- Mock 组合共享链路（composer→streaming→transcript、cron handoff）不受影响（均为 mock 路由测试）。

## Constraints

- 不改契约/domain/Mock；不动既有 21 个 command；不写入任何数据（纯读切片）。
- 11 个 gated 槽构造形态不动。

## Acceptance Criteria

- [x] 顺序、cursor（含越界/非法）、空会话、跨 workspace 隔离、损坏 segment 各有 Rust store 测试。
- [x] 多 segment 拼接与 `sequence` 严格递增投影有测试（含 assistant snapshot 消息往返）。
- [x] mapper/transport 测试齐全（命令名、camelCase args、结构化错误透传、legacy 兼容、mapper 失败归一）。
- [x] feature key/policy/composition 一次改齐，混合与回退用例覆盖第 5 键；`pnpm check:security` 绿。
- [x] `chat-history-data.md` 定义消息 JSON schema 并入 index；roadmap：Task 1.2.1 完成、§8 → 1.3.1、矩阵 `chatTranscript` → IPC complete、§2.1 命令数 22 与 34 Mock-only。
- [x] cargo fmt/clippy(-D warnings)/test、`pnpm test --run`、`pnpm build`、双 verifiers、task validate、`git diff --check` 全绿。

## Out Of Scope

- 消息写入/segment 生成（5.1.1）、搜索（1.3.1）、unread/preview 维护、FTS。
