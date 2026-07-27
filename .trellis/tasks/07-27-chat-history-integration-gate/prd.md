# Chat History Integration Gate (Task 1.4.1)

## Goal

验证 Conversation Catalog、Chat Transcript 与 History Search 在同一真实 chat-history SQLite 上完成创建、fixture 写入、读取/搜索、删除闭环，并补齐逐服务 Mock rollback 证明。

## Requirements

- 使用 `chat_history::to_latest` 创建真实 migrated SQLite fixture，不手写简化 schema。
- 在同一个 `Arc<Mutex<Connection>>` 上构造 `ConversationCatalogStore`、`ChatTranscriptStore` 与 `HistorySearchStore`，证明三个服务共享同一数据源。
- 通过 `ConversationCatalogStore::create` 创建会话；在正式 writer（Task 5.1.1）落地前，仅由测试 fixture writer 写入符合 `.trellis/spec/backend/chat-history-data.md` 的 `messages_json` 与现有 FTS 表。
- 用 transcript 读取消息，用 history search 搜索并加载命中上下文，再通过 conversation catalog 删除会话。
- 删除后证明 transcript/search 不再返回该会话数据，并证明 segment、FTS、share、active conversation 等现有级联/清理边界无残留。
- 对 `conversationCatalog`、`chatTranscript`、`historySearch` 三个 runtime feature 分别保留独立 Tauri 启用和单 key Mock rollback；补齐当前 composition 测试遗漏的交叉断言与无 Tauri runtime fallback 断言。
- 保留 Mock fallback，不改变现有 contract、IPC DTO/command、migration、生产数据写入路径或默认 feature 策略。
- Contract verifier 在路线图任务归档后必须更新现存归档 artifact，不得重新创建同名 active-task 目录，也不得因 CRLF/LF 差异制造无意义变更。
- 完成后更新 `BACKEND_ROADMAP.md`：Task 1.4.1 标记完成，下一实施任务指向 Task 2.1.1。

## Acceptance Criteria

- [x] Rust 集成测试在同一 migrated `chat-history.sqlite3` 连接上完成 create -> fixture write -> transcript/search/loadSegment -> delete 闭环。
- [x] transcript 断言消息排序、conversation/workspace scope 与 fixture 内容一致；history search 断言命中 user message，且 `loadSegment` 返回目标消息上下文。
- [x] delete 后 transcript/search 为空，并对相关持久表执行残留计数断言。
- [x] `createAppServices.test.ts` 明确覆盖三个服务分别单 key 切到 Tauri、分别单 key 回退 Mock，以及无 Tauri runtime 时分别回退 Mock。
- [x] 不新增 migration、command、permission/plugin 或高风险 capability；security gate 仍通过。
- [x] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过。
- [x] 连续运行 contract verifier 时 artifact 路径稳定，内容未变化则工作树不产生额外 diff。
- [x] `pnpm test --run`、`pnpm build`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test` 与 `git diff --check` 通过。

## Constraints And Out Of Scope

- Task 5.1.1 仍拥有首个生产消息 writer；本任务只增加 `#[cfg(test)]` fixture writer。
- 不修正 History Search 现有手写 schema 单元测试；本 gate 用真实 migration 独立覆盖该风险。
- 不改变 Mock 与 Tauri 的既有可接受排序/匹配差异。
- 依赖 Tasks 1.1.1、1.2.1、1.3.1 已完成并已归档。
