# Task 1.4.1 Current Gate Baseline

## Rust Shared-State Evidence

- `src-tauri/src/db/connection.rs:15-16` 定义唯一 chat history 文件 `chat-history.sqlite3`；`:40-52` 打开并迁移连接；`:94-114` 暴露共享连接访问。
- `src-tauri/src/lib.rs:45-48` 从同一 `AppDatabase` 初始化 `ConversationCatalogStore`、`ChatTranscriptStore` 与 `HistorySearchStore`；History Search 明确接收同一个 `Arc<Mutex<Connection>>`。
- Conversation create/delete 位于 `src-tauri/src/services/conversation/store.rs:169-219` 与 `:334-391`；delete 在 `:351-366` 清理 FTS、segment、share、active 数据。
- Transcript `list_messages` 位于 `src-tauri/src/services/transcript/store.rs:197-287`，查询在 `:221-237` 通过 `chatHistory` join 保持 workspace isolation。
- History Search `search` / `load_segment` 位于 `src-tauri/src/services/history_search/store.rs:89-266` 与 `:268-391`。

## Existing Test Risk

- Conversation 与 Transcript store tests 都调用真实 migration：`conversation/store.rs:527-536`、`transcript/store.rs:334-343`。
- History Search 的 `setup_test_db`（`history_search/store.rs:437-490`）手写 schema；其 segment fixture 使用与真实 `002_chathistory_segment.sql` 不同的列。独立 integration gate 必须使用真实 migration，不能复用这个 helper。
- 当前不存在一个测试串联 `ConversationCatalogStore::create -> segment/FTS fixture -> ChatTranscriptStore::list_messages -> HistorySearchStore::search/load_segment -> ConversationCatalogStore::delete`。

## TypeScript Routing Evidence

- `src/app/runtimeConfig.ts:27-34,49-56,117-120` 已有三项 feature key/default routing。
- `src/app/createAppServices.ts:173-181` 已独立实例化三个 Mock/Tauri service；`:149` 经 `resolveEffectiveDataSource` 处理 browser fallback。
- `src/app/createAppServices.test.ts:217-283` 已覆盖三项分别单 key Tauri；`:285-366` 覆盖单 key rollback 的主体。
- 缺口：conversation/chatTranscript rollback case 没有断言 History Search 仍为 Tauri；无 Tauri runtime 的两个 case 均遗漏 History Search 断言，其中名为 single feature 的 case 实际一次请求多个 feature（`:368-399`）。

## Trellis State

- 依赖 Task 1.1.1、1.2.1、1.3.1 已归档完成。
- 原路线图任务在开始本任务前已验证且工作树干净；以 `--no-commit` 归档，避免绕过 commit confirmation。
- `.trellis/spec/backend/chat-history-data.md:7-9` 明确 Task 5.1.1 才拥有首个 production writer，Task 1.4.1 只能提供 integration-gate fixture writer。

## Contract Verifier Archive Finding

- 首次全量 gate 发现 `.trellis/scripts/verify_contracts.mjs` 将 output hardcode 到已归档父任务的旧 active path，因而重建只含 `research/contract-methods.md` 的幽灵目录。
- 归档任务 `07-26-per-service-runtime-feature-routing/research/current-feature-routing-baseline.md:27` 已记录相同的 EOF/重写副作用，说明它是重复性工具缺陷而非本次偶发。
- 修复策略：active 路径必须含 `task.json` 才可选用，否则定位最新归档父任务；两处都不存在时 fail closed；现有内容与生成内容按 LF 归一化相同则不写文件。

## Final Review Locator Finding

- 独立 review 发现 `HistorySearchStore::search` 曾用 `segment_index * 1000 + message_index` 生成 locator sequence，而 `load_segment` 按 `messages_json` 的 domain sequence 查找；真实零基 message index 会导致 search 成功、loadSegment 失败。
- 集成 fixture 最初把首条消息的 `message_index` 人为设为 1，与 sequence 1 对齐，掩盖了生产缺陷。
- 修复后 fixture 使用 `message_index = 0`、domain `sequence = 1`；search 在 segment 存在时按 message id 解析持久 sequence，并由同一 gate 证明 loadSegment 闭环。
