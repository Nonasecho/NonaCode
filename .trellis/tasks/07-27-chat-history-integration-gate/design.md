# 设计：Task 1.4.1 Chat History Integration Gate

## Boundary

- `src-tauri/src/services/mod.rs`：仅在 test build 注册跨服务集成测试模块。
- `src-tauri/src/services/chat_history_integration_tests.rs`：拥有真实 migration fixture、测试数据 writer 和完整闭环断言。
- `src/app/createAppServices.test.ts`：补齐三服务独立 rollback 与 browser fallback 证明。
- `BACKEND_ROADMAP.md`：在验证通过后更新 Task 1.4.1 状态与下一任务指针。
- `.trellis/spec/backend/feature-routing.md`：若最终核验确认其“当前 keys”清单已过时，随本任务同步到当前事实。
- `.trellis/scripts/verify_contracts.mjs`：归档后解析生成物位置并避免仅换行符差异的重写。

## Shared Database Fixture

1. `Connection::open_in_memory()` 后调用 `chat_history::to_latest`，确保测试面对生产 migration schema。
2. 将连接包装为一个 `Arc<Mutex<Connection>>`；三个 store 从这一个连接派生，测试不得各建独立数据库。
3. 使用 Conversation Catalog 的 production `create` 方法创建 scoped conversation。
4. fixture writer 在一个 transaction 中写入：
   - `chatHistorySegment.messages_json`，内容遵循 chat-history-data contract；
   - `chatHistoryMessageFts`，包含 search 实现要求的 `cwd_key`/user message locator 字段；
   - 必要的 segment FTS/index/share fixture，用于证明 delete 清理现有相关表。
5. 释放连接锁后依次调用 Transcript 和 History Search store API，避免跨 store 调用持锁。
6. 使用 Conversation Catalog 的 production `delete` 方法删除，再通过三个 store API与 SQL count 双重证明不可见且无残留。

## Assertions

- transcript：同 workspace 返回按 sequence 排序的 user/assistant 消息；其他 workspace 不可见。
- search：query 命中 user message，conversation id/title/locator 正确；`load_segment` 返回包含 target 的窗口。
- locator：FTS `message_index` 使用真实零基 segment index；返回的 locator sequence 必须来自 `messages_json` 的 domain sequence，不能由 FTS 位置推导。
- delete：transcript page 与 search page 均为空；segment、message FTS、segment FTS/index、share、active selection 对该 conversation 的计数均为零。

## Composition Rollback

- 保留现有 table/分组测试结构，补足 rollback 时另外两个 chat-history Tauri service 的实例断言。
- 无 Tauri runtime fallback 改为按三个 chat-history feature 单 key验证，避免测试名与配置不一致。
- 这些测试只证明 composition 可回退，不实例化或调用真实 transport。

## Risks And Mitigations

- 风险：手写测试 schema 与 migration 漂移。缓解：集成 gate 只使用 `chat_history::to_latest`。
- 风险：fixture 与未来 production writer 混淆。缓解：writer 位于 `#[cfg(test)]` 模块，并在 PRD/spec 中保留 Task 5.1.1 ownership。
- 风险：FTS fixture 与 transcript JSON locator 不一致。缓解：同一 fixture 常量生成两侧字段，并断言 `load_segment` target。
- 风险：旧 Search 实现用 `segment_index * 1000 + message_index` 伪造 domain sequence。缓解：存在 segment 时按 message id 解析真实 sequence；只对无 segment 的早期 FTS-only 行保留旧 locator 兼容值。
- 风险：Mutex deadlock。缓解：每个 store 调用前显式缩短/释放 guard 生命周期。
- 风险：路线图父任务归档后 verifier 重建旧 active 目录。缓解：先检查带 `task.json` 的 active 路径，再按月份倒序寻找归档路径；输出按 LF 归一化比较后再决定是否写入。

## Rollout And Rollback

- 生产代码行为不变；测试 gate 可直接删除而不影响数据。
- 三个 feature key 继续可分别设为 `mock`；不删除任何 Mock implementation。
- 无 migration，因此不需要升级 fixture或恢复流程变更。
