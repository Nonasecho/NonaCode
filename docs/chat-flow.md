# NonaCode 模型对话（Chat）全流程梳理

> 梳理对象：应用当前代码里「用户输入 → 发送 → 排队 → 上下文组装 → 模型调用 → 流式回写 → 工具调用/审批 → 落库 → 回读渲染」的完整链路。
>
> **方法**：以源码为准的静态走读。分三路并行深挖（前端链、Rust 后端链、Provider 调用层），关键结论由本人在源码中逐条复核。所有断言带 `文件:行` 证据。**未运行应用**，因此第 13 节中标注 ⚠️ 的结论属于高置信度的静态推断，建议实机验证。
>
> **代码基线**：`src/`（约 29 个 feature 模块）与 `src-tauri/src/`（约 160 个命令）。不含 `node_modules` / `dist` / `src-tauri/target`。

---

## 1. 一页总览

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户
    participant C as ChatComposer (View)
    participant R as useChatRuntimeState (Hook)
    participant CC as ChatComposerController
    participant SC as ChatStreamingController
    participant T as Tauri IPC
    participant RS as chat_streaming::store (Rust)
    participant P as ProviderApis (Rust)
    participant DB as chat-history.sqlite3

    U->>C: 输入 + Enter
    C->>CC: sendMessage / createAndSendMessage
    CC->>T: chat_composer_send_message
    T->>DB: 事务：追加 user 消息到 segment 0
    C->>R: onSent(sendResult) → startAssistantResponse
    R->>SC: startResponse(input, onUpdate)
    SC->>T: chat_streaming_start (Channel)
    T->>RS: start_response()
    RS->>DB: 写 assistant 占位(pending) + 发 started 事件
    RS->>DB: build_request_messages（读 segment 0 + checkpoint + tool catalog）
    RS->>P: ProviderApis::stream(route, request, cancel, on_chunk)
    loop 每个 delta
        P-->>RS: ProviderChunk::TextDelta / ThinkingDelta / Usage
        RS-->>T: Channel: contentDelta（整条消息快照）
        T-->>SC: onmessage → mapper 校验
        RS->>DB: 写回窗口（200ms 或 64KiB 触发）
    end
    P-->>RS: Done / Error
    RS->>DB: update_assistant(终态) + stop_reason
    RS-->>T: ChatStreamingResultDto（终态消息）
    T-->>SC: resolve
    SC-->>R: 终态消息
    R->>DB: 触发 transcript 重载 + context 预算刷新
```

**一句话概括**：前端是「View → Hook → Controller → Service 契约 → (Tauri invoke + mapper 校验 | Mock store)」；后端是「薄 command → 领域 store → SQLite」，模型调用统一收口在 `ProviderApis`，助手回复以**内存 live 镜像 + 后台批量写回**的方式落库，通过 Tauri `Channel` 把**整条消息快照**（不是增量）推给前端。

---

## 2. 分层与依赖方向

| 层 | 位置 | 模型对话相关的具体对象 |
|---|---|---|
| View | `src/features/*` | `chat-composer/ChatComposer.tsx`、`chat/ChatTranscriptPanel.tsx`、`chat-streaming/ChatAssistantResponsePanel.tsx`、`chat-tools/ChatToolCallPanel.tsx`、`chat-queue/ChatTurnQueuePanel.tsx`、`chat-context/ChatContextBudget.tsx` |
| Hook / 编排 | `src/app/screens/` | `useChatRuntimeState.ts`（chat core 编排器）、`useChatContextState.ts`、`useConversationCatalogState.ts`、`usePendingConversationState.ts`；壳层 `WorkbenchScreen.tsx`、`AppShell.tsx` |
| Controller | `src/features/*/XxxController.ts` | `ChatComposerController`、`ChatTranscriptController`、`ChatStreamingController`、`ChatToolApprovalController`、`ChatTurnQueueController` |
| 契约 | `src/contracts/` | `ChatComposerService`、`ChatTranscriptService`、`ChatStreamingService`、`ChatToolApprovalService`、`ChatTurnQueueService`、`ChatContextService`、`ConversationCatalogService` |
| 实现 | `src/services/` | 每个契约两份：`Tauri*Service.ts` / `Mock*Service.ts` |
| 适配 | `src/adapters/tauri/` | `ipc/chat*.ts`（wire DTO）+ `mappers/chat*.ts`（从 `unknown` 运行时校验后投影为 domain） |
| 后端 | `src-tauri/src/` | `commands/chat_*.rs`（薄）→ `services/chat_*/store.rs`（领域）→ `db/` |
| 模型协议 | `src-tauri/src/services/provider_api/` | `ProviderApis`（唯一协议分派点）+ 3 个 adapter |

依赖方向是单向的：`View → hook → Controller → Service(契约) → adapter → domain`，domain 不依赖 React 也不依赖适配层（`README.md:68`）。

**组装根**：`src/app/createAppServices.ts` 用 feature flag 逐槽位选择实现（chat 相关槽位见 `createAppServices.ts:209-257`），flag 真源是 `src/app/runtimeConfig.ts:33-61`（`conversationCatalog` / `chatTranscript` / `chatComposer` / `chatTurnQueue` / `chatStreaming` / `chatContext`）。

一个刻意的设计：`chatStreaming` 与 `chatToolApproval` 两个槽位在 Mock 模式下指向**同一个实例**（`createAppServices.ts:233-235`），因为工具审批是流式运行的一部分；`ChatTurnQueueSnapshotSource`（同步只读面）只有 Mock 能满足，Tauri 侧返回一个空实现占位（`createAppServices.ts:245-248`，说明见 `README.md:76`）。

---

## 3. 命令面（IPC 契约清单）

Tauri 命令注册在 `src-tauri/src/lib.rs:237-380`；前端调用点在各 `Tauri*Service.ts`。

| 命令 | 前端调用点 | 后端 store 方法 | 形态 |
|---|---|---|---|
| `conversation_list` | `TauriConversationCatalogService.ts:25` | `ConversationCatalogStore::list` | 同步+`spawn_blocking` |
| `conversation_select` / `create` / `rename` / `delete` / `set_pinned` / `set_shared` | `TauriConversationCatalogService.ts:91`（按命令名分派） | 同名 store 方法 | 同步，写事务 |
| `chat_transcript_list_messages` | `TauriChatTranscriptService.ts` | `ChatTranscriptStore::list_messages` | 同步+`spawn_blocking` |
| `chat_composer_load_configuration` | `TauriChatComposerService.ts:41` | `ChatComposerStore::load_configuration` | 同步 |
| `chat_composer_send_message` | `TauriChatComposerService.ts:61` | `ChatComposerStore::send_message` | 同步，写事务 |
| `chat_composer_create_and_send_message` | `TauriChatComposerService.ts:74` | `ChatComposerStore::create_and_send_message` | 同步，单事务原子 |
| `chat_streaming_start` | `TauriChatStreamingService.ts:47` | `ChatStreamingInner::start_response` | **async + Channel** |
| `chat_streaming_stop` | `TauriChatStreamingService.ts:64` | `stop_response` | async |
| `chat_streaming_retry` | `TauriChatStreamingService.ts:83` | `retry_response` | **async + Channel** |
| `chat_tool_approval_get_scope_state` | `TauriChatToolApprovalService.ts:44` | `get_scope_state` | 同步 |
| `chat_tool_approval_follow` | `TauriChatToolApprovalService.ts:63` | `ChatStreamingInner::follow_scope`（实时广播订阅，终态返回 `Option<ChatStreamingResultDto>`） | **async + Channel** |
| `chat_tool_approval_decide` | `TauriChatToolApprovalService.ts:88` | `decide_tool_call` | 同步 |
| `chat_turn_queue_list` / `enqueue` / `remove` / `pause` / `resume` / `claim_next` / `complete` / `block` | `TauriChatTurnQueueService.ts:42-123` | `ChatTurnQueueStore` 同名方法 | 同步，写事务 |
| `chat_context_get_scope_state` | `TauriChatContextService.ts:42` | `ChatContextStore::get_scope_state` | 同步 |
| `chat_context_compact` | `TauriChatContextService.ts:68` | `compact` | **async + Channel** |
| `chat_context_follow_scope` | `TauriChatContextService.ts:82` | `follow_scope` | 同步 |

**统一收口**：所有命令第一步都走 `authorize_active_workspace(命令名, workspace_path, &state)`（`commands/chat_streaming.rs:36-37` 等），把「workspace 授权」这件事收在命令层，store 层再做一次 `workspace_path_key` 一致性校验（`chat_streaming/store.rs:285-292`）。

---

## 4. 持久化模型

三个 SQLite 库位于应用数据目录 `.nonacode/`（`README.md:90`）：`chat-history.sqlite3`、`config.sqlite3`、`memory-index.sqlite3`。对话相关全部落在 **chat-history**。

| 表 | 迁移 | 作用 |
|---|---|---|
| `chatHistory` | `001` + `012`/`013` | 会话行：`title`、`provider_id`、`model`、`cwd`/`cwd_key`、`is_pinned`、`preview`、`created_at`/`updated_at` |
| `chatHistorySegment` | `002` | **整个会话的消息数组**：主键 `(conversation_id, segment_index)`，`messages_json` 存 `PersistedChatMessage[]` |
| `chatHistoryMessageFts` | `004`/`005`/`014` | FTS5（trigram）全文索引，供历史搜索 |
| `chat_turn_queue` / `chat_turn_queue_paused` | `016` | 轮次队列 + scope 级暂停标志 |
| `chat_context_checkpoint` | `017` | 压缩检查点（generation / boundary / summary / retained_facts / 6 源快照） |

**关键形态**：消息不是「一行一条」，而是**每个会话一个 JSON 数组**存在 `chatHistorySegment.messages_json`（`segment_index = 0`）。因此每一次追加、每一次 delta 写回、每一次工具状态更新，都是「读出整个数组 → 改 → 序列化 → UPSERT 回去」的 read-modify-write（`chat_composer/store.rs:548-569`、`chat_streaming/store_writeback_ops.rs:276-348`、`store_writeback_ops_tail.rs:11-67`）。这是理解后面所有写回策略的前提。

**连接策略**（`README.md:92`）：读多写少路径走只读连接池（`AppDatabase::with_chat_history_read`，带 `query_only`）；需要写或读己所写走写连接闭包（`with_chat_history_mut`）。chat-history 与 config 各持 1 写 + 3 只读连接。

**消息 schema**：`PersistedChatMessage`（`services/transcript/store.rs:242`）字段为 `id / role / content / createdAt / sequence / assistant? / attachments?`；`PersistedAssistantSnapshot`（`store.rs:125`）携带 `triggerMessageId / runId / attempt / status / thinking / modelId / modeId / taskPolicy / taskConstraint / phaseLog / usage / startedAt / updatedAt / endedAt / error / toolCalls / requestPayload / stopReason`。前后端共用同一 JSON 形状，Rust 侧 `ChatMessageDto = chat_composer::ChatMessageDto`（`chat_streaming/mod.rs:29`）刻意与 transcript 的 `PersistedChatMessage` 字节兼容。

另有 `chatHistoryActiveConversation` 表与 `chatHistory.preview / unread_count` 列（迁移 013）。

### 4.1 一次正常响应的写入顺序

全部是**独立的短事务**，没有跨表大事务：

| # | 时机 | 写操作 | 位置 |
|---|---|---|---|
| 1 | 用户发消息 | `chatHistorySegment` upsert segment 0（追加 user 消息，`sequence = max+1`）+ `chatHistory` 的 provider/model 回填（仅当为空） | `chat_composer/store.rs:391-408`；`create_and_send_message` 把「建会话 + preview + 首条消息」合成**一个**事务 `store.rs:200-235` |
| 2 | `start_response` | `upsert_assistant_message`：segment 0 追加 pending 助手消息（含完整 snapshot） | `store_writeback_ops_tail.rs:16-65` |
| 3 | spawn 前 | 无（route / catalog / request 全为只读） | — |
| 4 | 每回合、**发请求前** | `update_request_payload`（只改 `snapshot.request_payload`） | `store_writeback_ops_tail.rs:381-445` |
| 5 | 流式期间 | `update_window`（content / thinking / usage / status=streaming / updated_at，**整段重写**） | `store_writeback_ops.rs:556-625`，由后台 writer 执行 |
| 6 | 工具回合前 | `flush_window` + `flush_barrier` 等 writer ack | `store_writeback_ops.rs:493-542` |
| 7 | 每个工具调用 | `upsert_tool_call`（按 `call.id` 替换或追加 `snapshot.tool_calls[]`），**每个状态各一次事务** | `store_writeback_ops.rs:282-347` |
| 8 | 回合结束 | `flush_barrier` → `drop(write_tx)` → `writer.await` → `update_assistant`（**权威终态**） | `store_writeback_ops.rs:359-449` |
| 9 | 终态后 | `update_stop_reason`（窄写，避免与 delta writer 竞争） | `store_writeback_ops_tail.rs:461-511` |
| 10 | 终态事件 | **回读**消息后发 `completed/stopped/failed` | `store_writeback.rs:662-687` |

**失败/取消时写了什么**：

- 取消 → 终态 `Stopped`，已落盘的窗口内容保留；`update_assistant` **只在 `Completed` 时清空 error**（`store_writeback_ops.rs:417-421`）。
- provider 失败 → `Failed` + 代码自有 label 写入 `snapshot.error`；已收到的 usage 保留。
- spawn 失败 → `Failed` + `"streaming operation could not be started"`，内容不动（`store_writeback_ops.rs:244-266`）。
- 窗口写失败 → **吞掉**，只 `tracing::warn!`（`store_writeback_ops.rs:628-634`），靠终态写兜底。
- 崩溃 → 最后落盘的窗口内容 + `status=streaming` 保留（见 13.4 的问题）。

**流式路径不更新** `chatHistory.preview / unread_count / updated_at` —— 只有 composer 与 conversation 命令写 `chatHistory`。

### 4.2 启动恢复（三次）

`lib.rs:131-141` 在启动时按固定顺序执行三次恢复（构造顺序被显式注释固定，`lib.rs:92-101`）：

| 恢复 | 动作 |
|---|---|
| `ChatTurnQueueStore::recover_in_flight` | 残留 `sending` → `queued` |
| `ChatContextStore::recover_in_flight` | 残留 `compacting` → `failed` |
| `ChatStreamingStore::recover_orphaned_approvals` | `awaitingApproval` / `toolRunning` 的助手消息 → `stopped` |

第三次的设计理由写在注释里（`store.rs:201-213`）：内存里的审批门随重启消失，留着就是一个永远无法回答的门，降级为 `stopped` 才是「诚实」的终态。

**退出**：`RunEvent::ExitRequested | Exit` 时 `supervisor.shutdown(5s)` —— 先协作取消，超时后 `abort()`（`lib.rs:384-394`、`lifecycle/mod.rs:431-486`）。

### 4.3 AppState 里 chat 相关的共享状态

| 字段 | 持有的共享状态 |
|---|---|
| `db` | 3 个库；每个一个写连接 `Arc<Mutex<Connection>>` + 3 连接的只读池；`busy_timeout=5s`、`foreign_keys=ON`、WAL、`synchronous=NORMAL`（`db/connection.rs:370-383`） |
| `chat_composer_store` / `chat_turn_queue_store` | 无状态 unit struct |
| `chat_streaming_store` | `runs: Arc<Mutex<HashMap<assistantMsgId, ActiveRunEntry>>>`、`approvals: Arc<Mutex<HashMap<assistantMsgId, watch::Sender<Option<bool>>>>>`、`supervisor`、`tool_catalog`（`store.rs:108-117`） |
| `chat_context_store` | 每 scope 的在飞 compaction 标记；`supervisor` 字段目前**未被使用**（compact 仍 inline） |
| `supervisor` | 每 `OperationKind` 一个信号量（默认 `max_concurrent=4`、`overflow=Queue`）、`registry`、`shutting_down` 原子标志 |

要点：**流任务不持有 `AppDatabase`**，只拿 `db.chat_history_conn()` 的 `Arc<Mutex<Connection>>` 克隆 —— 因为 provider 设置与凭据在 spawn 之前就已解析（`store.rs:11-16` 注释）。**没有全局事件发射器、没有全局取消 token 集合**：取消按 run 存 `operation_id`，通过 `supervisor.cancel(id)` 触发。所有前端可见的流式输出走 `tauri::ipc::Channel`，**不使用 `app.emit` / 全局事件**。

---

## 5. 主流程 A：用户发送一条消息

### A.1 Composer 的提交决策树

入口 `ChatComposer.tsx:270 submit()`：

1. **门禁**：`canSend`（非 disabled、非 sending、草稿非空、未超 `MAX_CHAT_MESSAGE_LENGTH`）——`ChatComposer.tsx:268`。
2. **凭证门禁**：`selectedModel?.credentialReady` 为假时**不发请求**，改为弹「去配置 Provider」对话框（`ChatComposer.tsx:276-279`）。
3. **模式选择**：
   - `queueMode = effectiveResponseActive && queueController`（`ChatComposer.tsx:266`）——当前 scope 已有响应在跑时，发送变成**入队**；
   - 否则是直发。
4. **无会话 vs 有会话**：
   - `!conversationId`（工作区尚无会话）→ `onPendingSubmit(draft, context)`；
   - 否则 → `sendChatMessageInput(...)` 后走 `queueController.enqueue` 或 `controller.sendMessage`（`ChatComposer.tsx:326-335`）。
5. **竞态守卫**：`sendRequestRef` 递增 + `activeScopeKeyRef` 比对，保证切工作区后旧请求的结果被丢弃（`ChatComposer.tsx:280-307`、`336-342`）。
6. **成功后**：保留 `acceptedContext`（清空附件）、清草稿、`onQueued(result)` 或 `onSent(result)`（`ChatComposer.tsx:343-356`）。

### A.2 首次发送：原子创建会话

`ChatComposer.tsx:293` → `usePendingConversationState.submitPendingConversation`（`usePendingConversationState.ts:136`）→ `chat_composer_create_and_send_message`。

后端 `ChatComposerStore::create_and_send_message`（`chat_composer/store.rs:172`）在**一个事务**内完成：

1. 校验 workspace 与授权路径一致、内容合法、上下文合法（`validate_content` + `validate_context`）；
2. 附件先在事务外写入内容寻址存储（`admit_attachments`，`store.rs:414`，失败按单个隔离，不整体失败）；
3. 事务内：`conversation_title_from_first_message` 生成标题 → `create_conversation_in_transaction` → 回填 `chatHistory.preview` → 追加首条 user 消息 → 读回会话摘要；
4. 提交后返回 `{ conversation, sendResult }`。

前端拿到后**一次性提升所有 chat scope**（`usePendingConversationState.ts:157-166`）：清 pending 标记、写 `activeConversationIdRef`、`chatRuntime.setScope`、`chatContextScreen.setScope`、把新会话前插进目录并刷新。返回的 `sendResult` 被 `onSent` 直接当成普通发送结果使用，因此后续响应流程与常规发送完全一致。

并发去重：同一 pending scope 的并发提交用 `pendingConversationSubmissionsRef` 里的 `Symbol` token 去重，第二个提交返回 `null`（`usePendingConversationState.ts:144-149`、`170-174`）。

### A.3 常规发送：追加 user 消息

`chat_composer_send_message` → `ChatComposerStore::send_message`（`chat_composer/store.rs:123`）：

1. `validate_content`：trim 后非空、长度 ≤ `MAX_CHAT_MESSAGE_LENGTH`（12 000）；
2. 从 config 库**只读连接**读 provider 快照（`db.with_config_read(load_provider_snapshot)`，`store.rs:145`）；
3. `validate_context`（`store.rs:295`）校验四件事：`workingDirectory` 必须在授权工作区内；`modelId` 必须是**启用 Provider 的启用 Model**；`modeId` 若给了必须是 `agent/plan/ask` 之一；附件 ≤ 4 个、总字节 ≤ 25 MiB、id 不重复；
4. 单事务写：确认会话存在且 `cwd_key` 匹配（不匹配一律返回 not found，避免跨工作区探测）→ `next_sequence` → push `PersistedChatMessage{role: user}` → UPSERT segment 0 → **仅当 `chatHistory.provider_id` 为空时**回填 provider/model（`store.rs:520-530`）。

### A.4 前端衔接

`onSent` 绑定的就是 `chatRuntime.handlers.startAssistantResponse`（`WorkbenchScreen.tsx:140`），进入下一节。

---

## 6. 主流程 B：助手响应（后端引擎）

核心文件：`src-tauri/src/services/chat_streaming/{store.rs, store_writeback.rs, store_writeback_ops.rs, store_writeback_ops_tail.rs}`。

### B.1 `start_response` 的十步（`chat_streaming/store.rs:269`）

1. 参数 trim + 校验（`require_text`）；
2. 授权 workspace 与请求 workspace 的 `workspace_path_key` 必须一致（`store.rs:285-292`）；
3. `ensure_conversation_scope`：会话必须存在且属于该 workspace；
4. **占位与预留**：生成 `assistant_message_id`（UUID）、建 `completion` watch 通道、`reserve_run` —— **同一 scope 只允许一个活跃 run**，否则 `validation error: Assistant response is already active in this scope`（`store.rs:845-867`）；
5. 校验 trigger 必须是该会话里的一条 **user** 消息（`load_trigger_message`，`store.rs:906`）；
6. **解析模型路由** `resolve_route`（见 B.3）；
7. **组装请求面** `build_request_messages`（见 B.2）；
8. 计算 `tool_permissions` 快照（见 B.6）；
9. 写 assistant 占位消息（`status = pending`，`attempt = 1`，新 `run_id`）并**发 `started` 事件**（`store.rs:384-392`）；
10. `spawn_stream` 把流交给生命周期监管器（`LifecycleSupervisor::spawn_supervised(OperationKind::Streaming, "llm_stream")`，`store.rs:800-838`），拿到 `operation_id` 后 `reservation.commit`；最后 `wait_for_terminal(&mut completion).await` —— **命令只在终态才 resolve**。

`RunReservation` / `RunCleanup` 两个 `Drop` 实现保证无论正常结束、取消、panic 还是监管器关闭，run map 条目都会被清掉（`store.rs:143-189`）。

### B.2 请求面组装（`build_request_messages`，`store_writeback_ops_tail.rs:104`）

在**同一把数据库锁**下同时读 transcript 与最新 completed checkpoint，避免「旧消息面 + 新 boundary」的撕裂：

1. 读 `chatHistorySegment` segment 0 的 `messages_json`；
2. 读 `chat_context_checkpoint` 里该会话**最新 `status='completed'`** 的 `compacted_through_sequence / summary / retained_facts_json`（没有则为 boundary=0）；
3. 组装顺序：
   - 若存在 summary，先放一条 **user 角色**的 `[Compacted conversation context]\n{summary}\n\nRetained facts:\n- ...`（`store_writeback_ops_tail.rs:171-179`）；
   - 然后遍历 `sequence > boundary` 的消息，排除 trigger 自身、排除 `excluded_message_id`、排除内容为空的消息；**活跃态的 assistant 占位（pending/thinking/streaming/awaitingApproval/toolRunning）不进入模型可见面**（`store_writeback_ops_tail.rs:181-212`）；
   - user 消息若带附件，解析为 provider 图片块 `resolve_image_blocks`（最多 `MAX_MESSAGE_IMAGES`，单张失败只丢该张，`store_writeback_ops_tail.rs:226-247`）；
   - **最后固定 push trigger 消息**（先从原位置移除），保证 trigger 永远是最后一条（`store_writeback_ops_tail.rs:214`）；
4. `system` 由 `build_system_prompt`（`store_writeback_ops_tail.rs`）生成：角色 + workspace 路径 + 当前 `mode` 约束 + 默认编排器 `instructions` + 工作区指令文件自动发现（`discover_workspace_instructions` 按 `AGENTS.md` → `.nonacode/AGENTS.md` → `CLAUDE.md` 顺序探测，不跟随符号链接、上限 8 KiB）+ **排序后的工具名列表** + 4 条规则。易变内容（当前任务、压缩摘要、事实）仍走 user 消息，保持 system 前缀稳定、利于 prompt caching；
5. `tools` 来自 per-workspace 的 `ToolCatalog` 聚合快照，并在 `plan`/`ask` 模式下自动过滤写操作与终端执行工具（`filesystem.write`、`terminal.exec`）；
6. `mode` 透传实际对话模式（`agent` / `plan` / `ask`）。

### B.3 模型路由（`ResolvedModelRoute`，`provider_api/mod_ops.rs:44-129`）

一次请求解析一次并 clone 进执行任务：

- `resolve(db, snapshot, model_id)`：在快照里找**启用**的 model，找不到直接 `validation error: Assistant response model is not available`；
- `from_provider_model`：加载 provider 的解密凭证（`Keystore::load_credential`），解析代理策略（`ProviderProxy::resolve`）；
- 产物 `{ provider_id, model_id, base_url, protocol, api_key, proxy, max_tokens }`。

**协议属于 Model 自己**（`model.protocol` 字段，保存时已类型化校验），**没有 provider 级回退、没有 OpenAI 默认兜底**；无法解析的配置在**任何网络 I/O 之前**就失败（`provider_api/mod.rs:1-14`）。

#### B.3.1 三种线上协议与唯一分派点

`ModelProtocol` 只有三个变体（`model_protocol_catalog.rs:28-32`）：`openai-completions` / `openai-responses` / `anthropic-messages`。序列化字符串同时是 SQLite 存储值与 migration 028 的 CHECK 白名单（`db/migrations/config/028_model_owned_protocol.sql:68-70`），未知值解析失败即报错 —— **fail-closed，无默认协议**。

`ProviderApis::stream` / `complete` 是全仓**唯一一处穷尽 `match route.protocol`**（`provider_api/mod_ops.rs:190-215`、`231-237`），没有 `_` 分支：新增协议必须同时加 variant + adapter，编译器强制注册。

| 协议 | endpoint | 鉴权 | system 位置 |
|---|---|---|---|
| OpenAI Chat Completions | `{root}/chat/completions`（`openai_completions.rs:326`） | `Authorization: Bearer`（`:36`） | 首条 `{"role":"system"}` 消息（`:221-232`） |
| OpenAI Responses | `{root}/responses`（`openai_responses.rs:271`） | `Authorization: Bearer`（`:38`） | 顶层 `instructions`（`:181-187`） |
| Anthropic Messages | `{root}/v1/messages`（root 已含 `/v1` 则不重复，`anthropic_messages.rs:338`） | `x-api-key` + `anthropic-version: 2023-06-01`（`:37-38`） | 顶层 `system`，内容块数组并带 `cache_control:{type:"ephemeral"}`（`:224-240`） |

> Anthropic 的 `cache_control` 是**全仓唯一的显式 prompt caching 断点**。注释说明：system 是稳定前缀，其后 tools + 稳定摘要可命中缓存；DeepSeek/OpenAI 按前缀自动缓存，只有 Anthropic 需要显式声明（`anthropic_messages.rs:229-234`）。这与 B.2 里「system 只放慢变内容」的设计是同一件事的两面。

#### B.3.2 流式解析要点

- 统一 `response.bytes_stream()` + 增量 UTF-8 解码器 `sse::Utf8StreamDecoder`，跨 chunk 被切断的多字节 UTF-8 字符会暂存尾部字节直到完整拼接，避免中文/Emoji 出现 U+FFFD 乱码。
- SSE 解码器 `parse_sse_buffer`（`provider_api/sse.rs:33-84`）：`\n\n` 为帧边界，未终结帧留在 `remaining`；多条 `data:` 以 `\n` 连接；只剥一个前导空格；`:` 开头为心跳丢弃；支持 CRLF。
- **工具调用累积**：Completions 用 `BTreeMap<index, (id, name, args)>` 累积参数片段，**只有 `finish_reason == "tool_calls"` 才产出**（`openai_completions.rs:427-468`）；Anthropic 用单槽累积 `input_json_delta`，`content_block_stop` 时产出（`anthropic_messages.rs:477-539`）；Responses 的 arguments 一次性到达，无需累积器（`openai_responses.rs:311-319`）。
- **usage 单调化**：Anthropic 的 `message_start` 报全量 input、`message_delta` 只报 output，故用 `AtomicI64` 记忆最后一次非零 input，`total = input + output` 重算（`anthropic_messages.rs:67-88`）。理由：下游 store/UI 拒绝倒退的 usage。
- **stop_reason 归一**为 code-owned 标签（`max_tokens`/`length`/`max_output_tokens`/`content_filter`/`stop`/`tool_calls`），截断类由 `is_truncation_reason` 判定（`provider_api/mod.rs:107-111`、`181-186`）。

#### B.3.3 凭证与代理

- 密文表 `provider_credential(provider_id, ciphertext, nonce, updated_at)`，AES-256-GCM + 随机 12 字节 nonce（`keystore/master_key.rs:101-109`）。
- 主密钥优先放 **OS 凭据库**（Windows Credential Manager，DPAPI 支持），不可用时回退到 `SHA256(机器名 + 用户名 + 固定盐)` 的 machine-bound 派生（`master_key.rs:50-98`）。读取时先试活动密钥、失败再试 machine-bound 派生以兼容历史数据（`keystore/mod.rs:36-51`）。
- 威胁模型在注释里写明：OS 库防的是**离线数据库窃取**，同账户本地攻击者仍可要求 OS 解密（`keystore/mod.rs:9-13`）。
- **改 base_url 的 origin 即清空该 provider 的凭证**（`provider_model_settings/store_tail_ops.rs:45-49`），避免把 key 发给新主机。
- 代理解析失败**永不致命**，降级为 `System` 并打 code-owned warn（`provider_http.rs:111-114`）；自定义代理 URL 的密码从持久化形态中剥离，只在建 client 时显式施加 basic auth（`provider_http.rs:46-94`、`210-222`）。
- 强制发送 `User-Agent: NonaCode/<version>` —— 注释说明 Cloudflare 类 CDN 对无头客户端返回 403（`provider_http.rs:6-9`、`25`）。

#### B.3.4 模型目录（`resources/model-protocol-catalog`）

目录里 3 个文件：`ATTRIBUTION.md`、`conformance-cases.json`、`v1-earendil-works-pi-ai-0.84.2.generated.json`（约 130 KB，39 个 provider / 1267 个 model）。

- **生成器** `scripts/generate-model-protocol-catalog.mjs`：从 `@earendil-works/pi-ai` 的 builtin providers/models 提取，只保留 `provider id / model id / 原始 api` 三字段，对内容算 `contentDigest`。**版本化 append-only**：升级 pi-ai 只新增 `v2-*.generated.json`，v1 永不覆盖；CI 重新生成后 `git diff --exit-code`。
- **消费**：编译期 `include_str!` 内嵌 → `OnceLock` 惰性解析（`model_protocol_catalog.rs:128-130`、`245-251`）；migration 028 另有**独立锁定的快照** `migration_028_catalog()`，保证历史迁移不受后续目录升级影响（`:255-262`）。
- **确定性建议** `suggest_model_protocol`（`:279-313`）三级优先：`provider-model-exact` → `provider-catalog-uniform`（该 provider 目录内只有一个 api）→ `global-model-consensus`（仅当 provider id 在目录中完全不存在时）。匹配**大小写敏感、绝不 trim、不做名称/前缀/家族/URL 猜测**。
- 目录里只有 3 类 api 能映射到本应用支持的协议；`bedrock-converse-stream`、`google-generative-ai` 等一律返回 `None`（"不支持"而非"冲突"）。**目录只是建议**：在保存/导入/迁移时物化进 `model.protocol`，**运行时从不参与协议继承**。

### B.4 agent loop（`run_stream`，`store_writeback.rs:20`）

外层是一个 `loop`（受 `MAX_TOOL_TURNS = 25` 上限保护，超限时写入 `stop_reason = "max_tool_turns"` 并终止循环），**每轮 = 一次模型调用**；`messages` 跨轮累积（初始请求面 + 经 `bound_tool_output_for_model` 按 64 KiB UTF-8 安全截断的工具结果 + 新的 assistant 轮）：

```
loop {
    on_chunk = |chunk| { ... }                 // 累积 + 广播事件 + 标记窗口
    update_request_payload(...)                // 本轮请求面落盘（7a）
    result = ProviderApis::stream(route, req, cancel_rx, Some(STREAM_IDLE_TIMEOUT), on_chunk).await
    settle_terminal_state(...)                 // cancelled→Stopped, provider error→Failed(label)
    // 取出本轮累积状态
    if 没有工具调用 || 非 completed || result.is_err() { 记录终态; break }
    if stop_reason 是截断类 { 工具调用全部作废; 终态 completed; break }
    if tool_turn_count >= MAX_TOOL_TURNS { stop_reason = "max_tool_turns"; 终态 completed; break }
    flush_window(); messages.push(assistant_with_tool_calls(...));
    for call in 工具调用 { 审批门 / 直接执行 → bound_tool_output_for_model(64KiB) → push 回 messages }
    accumulated.clear();
}
```

**chunk 处理**（`store_writeback.rs:147-328`）：

| chunk | 动作 |
|---|---|
| `ThinkingDelta` | 追加到 live 镜像 `assistant.thinking`，状态置 `thinking`，窗口计数，发 `thinkingDelta` 事件 |
| `TextDelta` | 追加到轮累积 buffer **和** live 镜像 `content`，状态置 `streaming`，窗口计数，发 `contentDelta` 事件 |
| `Usage` | 记入本轮 usage 与窗口，状态置 `streaming`，发 `usage` 事件 |
| `ToolCall` | 收集到本轮 `tool_calls`，**不发事件**（在轮末统一处理） |
| `StopReason` | 记录，用于判断截断 |
| `Done` | 终态标记 `completed` |
| `Error(label)` | 终态标记 `failed` + label（label 是代码自有的，绝不是 HTTP body） |

`settle_terminal_state`（`store_writeback_ops.rs:194`）：取消优先于错误 —— `cancelled → Stopped`，否则有 provider error → `Failed(label)`。

### B.5 流式写回（write-behind，`store_writeback.rs:64-117` + `store_writeback_ops.rs:211-635`）

这是整条链路里最讲究的一段，三个角色：

- **`live_cell`**：assistant 消息的**内存镜像**。**所有事件 DTO 都从它渲染，绝不每 delta 重读数据库**（`store_writeback.rs:95-102`）。它跨轮**只追加不替换**，保证 `content` 单调增长 —— 这是前端「前缀有效性校验」能成立的前提。
- **`window_cell`（`PendingWindow`）**：待落盘的窗口累加器 `{ started, bytes, usage }`。
- **后台 writer task**：`tokio::spawn` 的单写者，消费 `mpsc::unbounded_channel::<WriteMsg>`，`WriteMsg::Window(WindowWrite)` 做批量 UPSERT，`WriteMsg::Flush(oneshot)` 是**写屏障**（writer 处理完它之前的所有消息后才 ack）。

窗口触发条件（**时间或字节先到者**）：`WRITE_BATCH_MAX_DELAY = 200ms` **或** `WRITE_BATCH_MAX_BYTES = 64 KiB`（`store_writeback_ops.rs:228-233`）。设计意图写在注释里：provider 回调**永不阻塞在数据库上**，锁只在批量写时短暂持有。

**强制 flush 点**（`flush_window` / `flush_barrier`）：
- 第一次工具调用写库之前（`store_writeback.rs:442`）——保证工具补丁打在最新内容之上；
- 终态写之前（`store_writeback.rs:649`）——**终态写是唯一权威状态**。

窗口写失败被吞掉（只 `tracing::warn!`），因为终态 `update_assistant` 一定会带上权威的最终内容（`store_writeback_ops.rs:628-635`）。

### B.6 工具调用与审批

**权限快照**（`tool_permissions`，`store.rs:938-950`）：遍历当前请求的 tool catalog，把每个工具名映射到它记录的权限（`ask` / `allow-always`）。**没有记录的默认 `allow-always`**（包括模型调用了一个不在 catalog 里的未知工具，`store_writeback.rs:448-451`）。

**`deny` 在更早的装配阶段就被排除了**（`tool_catalog.rs`）：

| 来源 | 规则 |
|---|---|
| `system_tools` 的 `deny` 条目 | **整条不进 catalog**（`tool_catalog.rs:344-360`） |
| MCP 工具 | `mcp.call` 为 `deny` 时**整批排除**（`tool_catalog.rs:264-279`，注释 "deny wins over everything"） |
| skill | 只取 `enabled`（`:225-243`） |
| MCP server | 只取 `running`（`:248-254`） |

因此「权限模型」（`ToolPermission{Ask, AllowAlways, Deny, Unknown}`）与「执行期决策」是分离的：**可见性在装配期裁剪，审批在执行期决策**（"approve as late as possible"）。工具列表**按 name 排序**，与 system prompt 的稳定前缀设计配套（`tool_catalog.rs:362-364`）。

**审批门的失败语义**：`decide_tool_call` 在 sender 已无接收者（run 已结束）时报 `NOT_FOUND "Pending tool approval is no longer active"`（`store.rs:722-740`）。`stop_response` 在 run 条目还没有 `operation_id`（刚 start 还没 spawn 完）时报 `CONFLICT "Assistant response is still starting"`（`store.rs:479-481`）。

**每个工具调用的完整生命周期**（`store_writeback.rs`）：

| 权限 | 事件序列 | 落盘序列 |
|---|---|---|
| `ask` → 批准 | `toolRequested` → （用户决策）→ `toolApproved` → `toolStarted` → `toolSucceeded`/`toolFailed` | `awaitingApproval` → `approved` → `running` → `succeeded`/`failed`(+result) |
| `ask` → 拒绝 | `toolRequested` → `toolRejected` | `awaitingApproval` → `rejected`(+decidedAt/+endedAt/+`result.kind=denied`)；同时把 `{"error":"tool call rejected by the user","denied":true}` 作为 tool_result 回灌给模型 |
| `allow-always` | `toolStarted` → `toolSucceeded`/`toolFailed` | `running` → `succeeded`/`failed`(+result) |
| 等待中或执行中取消/停止 | `toolCancelled` → 整个 run 收敛为 `stopped` | `cancelled`(+endedAt/+`result.kind=cancelled`)，并保留 `live_cell` 中已流出的正文 |

所有工具状态转换均采用**先落库、同步 `live_cell`、再发事件**的顺序，并在 `decide_tool_call` 中通过结构化门闩校验 `workspace_path`/`conversation_id`/`run_id`/`attempt`/`call_id` 及去重后回传精确的 `approved`/`rejected` 快照。

**截断保护**（item 2，`store_writeback.rs`）：如果 provider 的 `stop_reason` 属于截断类（`max_tokens` / `length` / `max_output_tokens` / `content_filter`，`provider_api/mod.rs`），**本轮所有工具调用一律作废**（落盘为 `failed` 并补齐完整归属与时间戳，不执行、不回灌），轮次以 `completed` 结束。

**结果解析**（`parse_tool_result`，`store_writeback_ops.rs`）：输出 JSON 里若有 `error` 键 → `kind = Error`，否则 `Success`，并记录真实 `duration_ms`。

> **当前执行器现状**（`chat_streaming/tool_executor.rs` + `mcp_server/stdio_client.rs`）：已接入完整的工作区与扩展工具执行器——`workspace.inspect`（支持 ReDoS 安全的 `glob` 路径过滤与 `query` 正文 grep 搜索，自动跳过二进制/符号链接/构建目录）、`filesystem.read`（支持 1-indexed `startLine`/`endLine` 分段读取与 `lineNumbers` 输出）、`filesystem.write`（同时支持整文件写入与 `oldText`/`newText`/`replaceAll` 精准补丁替换，均走 `WorkspacePathScope` + `fs_util` 原子写）、`repository.inspect`（基于 `gix`）、`terminal.exec`（支持超时/输出限流/`CancelSignal` 协作取消）、`network.request`（只读 `GET`/`HEAD`、SSRF 防护 + DNS IP 固定 + 最多 3 跳手动重定向逐跳校验 + 64 KiB 响应体上限），以及通过 `McpExecutionContext` + JSON-RPC 2.0 stdio 客户端执行的 `mcp.call` 与直连 MCP 工具调用。

### B.7 终态收敛（`store_writeback.rs:644-693`）

1. `flush_barrier` → `drop(write_tx)` → `await writer`（等后台写者排空）；
2. `update_assistant(终态 status, 最终 content, last_usage, error)` —— 单事务写 status / content / usage / ended_at / error；
3. `update_stop_reason` —— 只改 `snapshot.stop_reason` 的窄补丁，避免和上一步竞争（`store_writeback_ops_tail.rs:455`）；
4. **重读**消息（让终态事件带上 stopReason）；
5. 按终态发 `completed` / `stopped` / `failed` 事件；
6. 返回 `ChatStreamingResultDto`，同时通过 `completion` watch 唤醒 `start_response`。

`elapsed_ms` 不是 provider 给的，而是由 attempt 自己的 `started_at` 与 `ended_at` 推导（`store_writeback_ops.rs:164`、`store_writeback_ops.rs:404-415`）。

### B.8 停止与重试

**stop**（`store.rs:445`）：`find_run` → `supervisor.cancel(operation_id)` → `wait_for_terminal`；若监管任务退出时没发布终态（shutdown/panic），**回退读数据库里的持久化消息**作为结果（`store.rs:490-503`）。前端 `stopAssistantResponse` 会**先 pause 队列再 stop**（`useChatRuntimeState.ts:341-348`）。

**retry**（`store.rs:514`）：只允许 `stopped` / `failed`；`attempt += 1`、新 `run_id`、清空 content/thinking/usage/error、发 `retryStarted`、重新 spawn。一个明确的设计决策（注释 `store.rs:568-573`）：**重试使用当前默认模型重新解析路由**，而不是复用失败那次的模型 —— 否则一次模型被停用/替换/区域封锁就会把会话永久锁死。

### B.9 重启恢复

- `ChatStreamingStore::recover_orphaned_approvals`（`store.rs:214`）：启动时扫描所有会话，把卡在 `awaitingApproval` / `toolRunning` 的 assistant 消息**降级为 `stopped`**，error 写「interrupted by restart; pending tool approval was not answerable」。理由是内存里的审批门随重启消失，留着就是一个永远无法回答的门。
- `ChatTurnQueueStore::recover_in_flight`（`chat_turn_queue/store.rs:38`）：把残留的 `sending` 恢复为 `queued`。

---

## 7. 流程 C：轮次队列

**用途**：模型正在回答时用户继续发消息，不是被拒绝，而是进入 FIFO 队列，当前轮结束后自动继续。

**状态机**（`chat_turn_queue/mod.rs:1-17`）：

```
queued ──claim_next──> sending ──complete──> (删除)
                            └───block────> blocked ──resume──> queued
```

- **表**：`chat_turn_queue`（含 `status` / `error` / `context_json` / `estimated_tokens`）+ `chat_turn_queue_paused`（scope 级暂停位）。
- **`claim_next`**（`store.rs:288`）：在**同一个事务**里检查「已暂停 / 已有 sending / 队列为空」，三者任一成立就返回 `item: None`，否则把队头翻成 `sending`。「最多一个 sending」的原子性正是靠这个事务：第二个调用者必然先看到第一个的 `sending` 行。
- **`complete`**（`store.rs:449`）：删除队头，要求它仍是 FIFO 队头且状态为 `sending`。
- **`block`**（`store.rs:522`）：置 `blocked` + error，**并把 scope 置为 paused**。
- **`resume`**（`store.rs:228`）：清 paused 标志，并把**第一个可重试的 blocked** 复活为 `queued`；上下文不兼容的行保持 blocked 且队列保持 paused。
- **位置语义**：`position` 是跨所有状态的 1-based FIFO 序号（`store.rs:712`）。

**前端消费循环** `drainQueuedTurns`（`useChatRuntimeState.ts:213-274`）：

```
while (shouldContinue) {
    setResponseActive(true)
    await context.ensureReady()                    // 上下文预算就绪
    result = await queueController.consumeNext(...) // claim → sendMessage → complete → startResponse
    setLiveAssistantMessage(result.terminal.message)
    bumpTranscriptVersion(); setResponseActive(false)
    latest = await queueController.list(...)
    shouldContinue = !stopped && !latest.paused && latest.items[0]?.status === 'queued'
}
```

**drain 的触发点不是 composer，而是空闲检测**：`useChatIdleWorkState` 的 effect 在 `!responseActive && !contextBlocksChat && queueSnapshot && !paused && items[0].status === 'queued'` 时调用 `drainQueuedTurns`（`useChatIdleWorkState.ts:90-104`）。也就是说队列靠「响应结束 → 空闲 → 自动续跑」推进，而不是靠发送动作。

- **per-scope 去重锁** `queueDrainScopesRef`（`useChatRuntimeState.ts:75`、`216-217`）：同一 scope 不会并发跑两个 drain 循环；切 scope / 工作区时清空（`useChatRuntimeState.ts:116-118`）。
- `ChatTurnQueueController.consumeNext`（`chat-queue/ChatTurnQueueController.ts:97`）把四步串成一次「消费」：`claimNext` → `ChatComposerController.sendMessage` → `queue.complete` → `ChatStreamingController.startResponse`；**发送失败时**把该项 `block(error)` 并把队列置 paused（`ChatTurnQueueController.ts:148-165`）。
- **前端快照校验** `validateQueueSnapshot`（`ChatTurnQueueController.ts:236-272`）非常严格：position 必须等于 `index+1`、最多一个 sending/blocked 且必须是队头、content 必须已 trim、blocked 必须有 error 而其它状态必须 error 为 null。

### 7.1 入队阶段不写转录（理解时序的关键）

`enqueue` **只创建排队项，不调用 composer**（`MockChatTurnQueueService.ts:46-64`）。排队中的文本**只出现在队列面板**（`ChatTurnQueuePanel.tsx:57-61` 显示 content + modelId·constraint·cwd），转录里看不到。用户消息真正落库发生在 drain 时的 `composer.sendMessage(queuedTurnSendInput(claimed))`（`ChatTurnQueueController.ts:120-124`）。

由此推出两条时序结论：
1. 排队期间刷新/重启，用户消息尚未进入会话历史 —— 它只是队列里的一条待办；
2. 转录的可见性完全依赖 drain 之后的 `transcriptRefreshVersion` 递增 + 重新拉取，没有乐观插入。

另外：`ChatComposer` 在 `queueMode`（正在响应）下**不禁用输入框**，只有非队列模式下才禁用（`ChatComposer.tsx:266-267`）—— 这正是「边回答边排队」的交互基础。

---

## 8. 流程 D：上下文预算与压缩

**投影**（`chat_context/store_ops.rs:39 project_scope_state`）：同步读取 segment 0 + 最新 completed checkpoint boundary + 队列 token 和 + 检查点历史，组装 6 源列表与预算，并按**活跃模型的 context window** 缩放。

**预算的具体算法**（`chat_context/store.rs:88-134`、`:401-423`）：

- `max_tokens` = 会话活跃模型的 `context_window`；未知时回退 `256_000` 并把 `contextWindowKnown` 置 false；下限 1024；
- `warning = 60%`、`critical = 80%`、`reserved = min(1024, max/4)`、`remaining = max(0, max - used - reserved)`；
- 6 源里 `system` 固定计 720 token，`attachments` / `memory` / `skills` 恒为 0 且标记为 `deferred`（即这些源**尚未真正参与预算**）。

Token 估算策略（`chat_context/store.rs:49-56`）：**优先用最后一条带 usage 的 assistant 回复的 `input + output`**（那正是 provider 看到的上下文），再对更新的消息用启发式估算（≈4 bytes/token）。注释说明这替换了旧算法（把每次回复的 `total_tokens` 累加，会把整个输入上下文重复计数、预算迅速虚高）。

**重要边界**：`chat_context` **只是投影，不做任何请求裁剪**。真正减少进入模型的历史只有两条途径：checkpoint 的 boundary（B.2）与压缩本身。

**压缩**（`chat_context/store_ops.rs:131 compact`）：

1. `assert_idle`（`store_ops.rs:375-403`）：**存在活跃 assistant 消息或 `sending` 队列项时拒绝压缩**；
2. flight **先注册后落库**，以此原子地拒绝并发 compact（`store_ops.rs:204-222`）；
3. 插入 `compacting` 检查点，generation 单调递增；
4. `summarize_history`（`store_ops.rs:416`）走 `ProviderApis::complete`（非流式，默认模型，`COMPLETE_TIMEOUT = 60s`）；
5. 失败分类很关键：`SummarizeError::Config`（无可用默认模型 / 缺凭证 / 路由不可解析）**必须抛给调用方**；`SummarizeError::Transport` **降级为固定模板**（检查点仍然完成）。**摘要被截断也按 transport 失败处理**，理由是不完整摘要会永久污染历史（`store_ops.rs:455-478`）；
6. 完成后写 `summary` + `retained_facts_json`，`generation = completed_count + 1`（**只在 completed 时推进**）。

**兜底**：`FlightGuard::drop` 在任意错误/取消路径把未完成的 checkpoint 标为 `failed`，并且**用独立线程 + 独立数据库连接**执行 —— 避免在 `Drop` 里使用可能已被锁住的连接（`chat_context/store.rs:429-494`）。

**压缩如何影响下一次请求**：下一次 `build_request_messages` 会用最新 completed checkpoint 的 `boundary` 截断历史，并把 summary + retained facts 作为**一条 user 消息**塞在最前面（见 B.2）。前端在每次终态事件后会 `context.loadScope(...)` 刷新预算（`useChatRuntimeState.ts:206-207`）。

**压缩与交互的耦合**（前端）：`chatContextStateBlocksInteraction = automaticCompactionPending || compacting || failed`（`domain/chatContext.ts:285-287`），它同时是 composer 的 `disabled` 输入（`AppShell.tsx:334-338`）与 drain 的前置条件。注释解释这两个守卫**刻意不合并**：压缩必须被允许运行，而 drain 必须让路（`useChatIdleWorkState.ts:18-23`）。

---

## 9. 流程 E：transcript 读取与渲染

**后端**：`chat_transcript_list_messages(workspace_path, conversation_id, cursor, limit)`（`commands/transcript.rs:8`）—— 参数**扁平**（不是 `input` 对象），走 `tauri::async_runtime::spawn_blocking` + 只读连接（`commands/transcript.rs:22-26`）。默认页大小 8、上限 50（`transcript/store.rs:11-12`）。

**前端** `ChatTranscriptPanel.tsx`：

- `loadLatest`（首屏）与 `loadOlder`（游标向前翻页）（`ChatTranscriptPanel.tsx:65`、`157`）；
- `refreshVersion` 变化即重载最新页（`ChatTranscriptPanel.tsx:93-97`）——`transcriptRefreshVersion` 由 runtime 在 `started`/`updated`/终态/队列消费后递增；
- **live 消息不写进 `messages` 状态**，而是用 `mergeLiveTranscriptMessage(messages, liveMessage)` 在渲染时合并（`ChatTranscriptPanel.tsx:59-62`），避免每个 delta 都重排整个列表；
- **自动跟随滚动**：只有「新消息 / 正在跟随 / 距底部 < 220px」时才滚到底（`ChatTranscriptPanel.tsx:107-117`），并用 `ResizeObserver` 跟随内容增长（`ChatTranscriptPanel.tsx:120-138`）；
- 错误分槽：首屏 `error` 与翻页 `olderError` 分开。

**流式渲染** `ChatAssistantResponsePanel.tsx`：thinking 折叠面板（活跃时自动展开、结束后可折叠）、工具调用卡片列表、正文 + 活跃时的光标、错误条、页脚（状态 / attempt / usage / 请求摘要 / 截断标注 / 重试按钮）。

---

## 10. 状态机与事件总表

### 助手状态（8 态）

`pending → thinking → streaming → (awaitingApproval → toolRunning) → completed | stopped | failed`

- 活跃：`pending / thinking / streaming / awaitingApproval / toolRunning`（`domain/chatStreaming.ts:176`）
- 终态：`completed / stopped / failed`（`domain/chatStreaming.ts:184`）
- 可重试：`stopped / failed`（`domain/chatStreaming.ts:192`）

后端在工具审批与执行路径中已通过 `upsert_tool_call` 原子更新助手快照的 `awaitingApproval` / `toolRunning` / `streaming` / `stopped` 状态，与前端 8 态契约保持一致。

### 工具调用状态（7 态，全部实际使用）

`awaitingApproval | approved | rejected | running | succeeded | failed | cancelled`（`transcript/store.rs`）

### 流式事件（15 种，全部实际发出）

`started` `retryStarted` `thinkingDelta` `contentDelta` `usage` `toolRequested` `toolApproved` `toolRejected` `toolStarted` `toolSucceeded` `toolFailed` `toolCancelled` `completed` `stopped` `failed`

每个事件都携带**整条消息快照**（`StreamEventDto { kind, message }`，`chat_streaming/mod.rs`）。流式 delta 事件从内存 `live_cell` 组装；工具状态事件在 `upsert_tool_call` 落库并同步 `live_cell` **之后**发出，确保快照始终与最新持久化状态一致。

**kind ↔ status 的绑定**由 `chatStreamingUpdateMatchesStatus`（`domain/chatStreaming.ts:200-214`）在前端强制校验：

| kind | 前端要求的 assistant.status |
|---|---|
| `started` / `retryStarted` | `pending` |
| `thinkingDelta` | `thinking` |
| `contentDelta` / `usage` | `streaming` |
| `toolRequested` | `awaitingApproval` |
| `toolApproved` / `toolStarted` | `toolRunning` |
| `toolRejected` / `toolSucceeded` / `toolFailed` | `streaming` |
| `toolCancelled` | `stopped` |
| `completed` / `stopped` / `failed` | 同名终态 |

---

## 11. 错误处理、取消与并发防护

### 11.0 刷新模型：快照读 + Channel 推送，没有事件订阅也没有轮询

整条聊天链**不使用** Tauri 的 `listen()` 事件订阅，也**没有** `setInterval` 轮询。状态刷新只有三类触发：

| 触发 | 位置 |
|---|---|
| **(a) scope 激活 effect** | `useChatRuntimeState.ts:102-187`：切会话/工作区时重指 5 个 controller、清空 live 消息、并行拉 `queue.list` + `toolApproval.getScopeState`（active 则 `followScope`）+ `context.syncScope/ensureReady` |
| **(b) 流式/压缩的 Channel 回调** | `TauriChatStreamingService.ts:103-105`、`TauriChatContextService.ts` |
| **(c) 显式用户动作** | 发送、停止、重试、入队/移除/恢复、审批、压缩、切会话 |

React 侧**唯一的高频写入点**是 `liveAssistantMessage`（`useChatRuntimeState.ts:66`、`:197`）；队列、上下文、审批都是低频显式刷新。转录列表的刷新靠 `transcriptRefreshVersion` 递增驱动重载（`WorkbenchScreen.tsx:88`、`ChatTranscriptPanel.tsx:93-97`）。

### 11.1 前端三层防护

1. **scope 守卫**：每个 Controller 都持有 `activeWorkspacePath` / `activeConversationId` 和一个 **epoch 计数器**；`setActiveScope` 变化即递增，`isCurrent(epoch, input)` 同时比对 epoch 与 scope，任一不符就返回 `null`（例如 `ChatStreamingController.ts:83-131`、`ChatTurnQueueController.ts:209-217`）。这让「切工作区/切会话后回来的旧响应」直接作废而不是污染 UI。
2. **hook 层 scope 门禁**：`isCurrentChatScope(workspacePath, conversationId)` 在 `useChatRuntimeState` 的**每一个 async 续体**里检查（如 `useChatRuntimeState.ts:194-196`、`230`、`241`、`256`）。
3. **流式前缀校验**：`validateChatStreamingUpdate`（`ChatStreamingController.ts:134-168`）要求相邻两帧的 `id / sequence / runId / attempt` 完全一致、`content` 与 `thinking` 必须**前缀增长**（`startsWith`）、`toolCalls` 只能追加、`usage` 不得回退。这就是 B.5 里 live 镜像「只追加」的消费侧契约。

**双层校验**：同一个 payload 先过 mapper（`unknown` → domain，失败抛 `IPC_ERROR`），再过 Controller（业务不变量），例如 `ChatComposerController.ts:143-155`、`ChatTranscriptController.ts:67-90`、`ChatTurnQueueController.ts:236-272`。

**终态必须释放输入框**：`applyStreamingUpdate` 里有一条明确的注释（`useChatRuntimeState.ts:200-207`）——终态事件必须立刻 `setResponseActive(false)`，因为外层 start/stop/retry 的 Promise 可能已经先行结束、不再有人负责复位，否则「一次失败就会让对话框永久禁用」。

**后端错误**：`CommandError::from_anyhow(命令名, error)` 统一映射（`commands/error.rs`）；provider 侧的错误文本是**代码自有标签**（如 `provider stream returned http status 401`），HTTP body 从不外泄（`provider_api/mod.rs:16-21`）。前端 `normalizeServiceError` 把错误码映射为面向用户的消息（`TauriChatStreamingService.ts:22-32`、`131-133`）。

**取消**：`watch::Receiver<bool>` 从 `LifecycleSupervisor` 的 `CancelSignal` 共享而来（`store_writeback.rs:32-33`），同时用于 provider 读循环的 `select!`、审批门的等待循环、以及重试退避的 `select!`（`provider_api/mod_ops.rs:170-174`）。三个 adapter 在**请求发送前**与**读循环每次迭代**各有一处 `tokio::select!{biased; _ = cancel.changed() => return Ok(())}` —— **取消返回 `Ok(())` 而不是错误**，上层用 `cancel_signal.is_cancelled()` 决定落 `Stopped`。

**重试策略**（provider 层）：只有**无输出失败**才自动重试 —— 传输层 timeout/connect 失败，以及 HTTP `429/500/502/503/504`（`provider_api/mod_ops.rs:252-262`）。退避 `500ms → 1000ms`，**最多 3 次尝试**（`provider_api/mod.rs:61-64`）。注释解释了安全性边界：`on_chunk` 只从 adapter 的读循环里调用，所以「已经产出过 chunk」的失败重跑会重复事件，而「未产出」的不会。每次尝试都新建 reqwest Client，跨尝试不共享连接池。**非流式（压缩）从不自动重试**，由调用方降级。

**超时**：流式用 `STREAM_IDLE_TIMEOUT = 120s`，非流式（压缩）用 `COMPLETE_TIMEOUT = 60s` 总时限，模型发现用 15s。流式**没有总超时**（client 的 `timeout=None`）。注意 idle 超时的实现粒度是**chunk 间隔**（`next_chunk` 包住整个 `stream.next()`，`provider_api/mod_ops.rs:280`），与模块注释里 "gap between consecutive bytes" 的措辞略有出入。

### 11.2 聊天链的启用守卫

`isChatRuntimeAvailable`（`runtimeConfig.ts:146-164`）要求 **7 个 key 解析后的数据源全部相同**（conversationCatalog / chatTranscript / historySearch / chatComposer / chatStreaming / chatTurnQueue / chatContext），否则**整条聊天链关闭**。注释给出的理由：混合路由会导致发送的消息在读取侧不可见。该值在 `App.tsx:6-8` 计算后透传到 composer 与 transcript（`WorkbenchScreen.tsx:114,147`）。

`resolveEffectiveDataSource` 在「请求 tauri 但运行时不支持」时回退 mock（`runtimeConfig.ts:139-144`），保证浏览器里不会实例化 Tauri adapter。

---

## 12. Mock / Tauri 双实现

- **选择点**：`src/app/createAppServices.ts:209-257`，由 `runtimeConfig` 的 feature flag 决定；纯 Mock 运行时可在浏览器里 `pnpm dev` 完整跑起来，桌面壳只替换服务实现、不改 UI 代码（`README.md:5`）。
- **契约一致性**：`src/services/MockServices.contract.test.ts` + 各 `*Service.test.ts` 保证两侧同构。
- **Mock 侧的关键差异**：
  - `chatToolApproval` 与 `chatStreaming` 共用 `MockChatStreamingService` 实例；
  - Mock 的流由 `MockChatStreamingService` + `chatStreamingFixtures.ts` 的剧本驱动（含 `awaitingApproval` / `running` / `succeeded` / `cancelled` / `failed` 等分支剧本）；
  - `ChatTurnQueueSnapshotSource` 只有 Mock 实现，Tauri 侧是空占位（`createAppServices.ts:240-248`）。

---

## 13. 现状与风险清单

以下记录各问题项的当前解决状态与仍待推进的架构事项。

### 13.1 ✅ [已修复] 工具调用链路在 Tauri 运行时的前后端契约对齐

已通过以下修复完整打通：
- **（a）助手状态同步**：`upsert_tool_call` 原子更新 `snapshot.status` 与 `updated_at`，正确落盘 `awaitingApproval` / `toolRunning` / `streaming` / `stopped`。
- **（b）完整归属与元数据**：`ToolCallOwner` + `persisted_tool_call` 填充非空的 `assistant_message_id`、`run_id`、`attempt`、`tool.description`、`approval_reason`，并过滤空白 `input_fields` 键名。
- **（c）完整状态与迁移序列**：覆盖 `awaitingApproval → approved → running → succeeded/failed`、`rejected`（含 `ended_at` 与 `result.kind = Denied`）与 `cancelled`（含 `ended_at` 与 `result.kind = Cancelled`）；前端 `chatToolCallsFollow` 允许新增条目从 `awaitingApproval` / `running`（`allow-always`）/ `failed`（截断作废）起步。
- **（d）先落库后发事件**：所有工具状态事件均在 `upsert_tool_call` 落库并同步 `live_cell` 后发出，同时 `decide_tool_call` 通过 ack 通道返回精确快照。

### 13.2 ✅ [已修复] 真实工作区/Git/终端/网络/MCP 工具执行器与系统工具 JSON Schema

- `tool_catalog.rs` 为 6 个系统工具补齐并升级了规范的对象 JSON Schema（`type`/`properties`/`required`/`additionalProperties`）。
- `chat_streaming/tool_executor.rs` 实现了基于 `WorkspacePathScope` + `fs_util` 的增强版 `workspace.inspect`（`glob` + `query` 正文 grep）、`filesystem.read`（1-indexed 行区间分段与行号）、`filesystem.write`（整文件写 + `oldText`/`newText`/`replaceAll` 精准补丁替换），基于 `gix` 的 `repository.inspect`，支持超时/输出限流/`CancelSignal` 取消的 `terminal.exec`，以及 SSRF 加固的只读 `network.request`（DNS IP 固定 + 手动重定向逐跳复验 + 64 KiB 响应体上限）。
- `mcp_server/stdio_client.rs` 实现了零新增依赖的 JSON-RPC 2.0 stdio MCP 客户端，经由 `McpExecutionContext` 支撑显式 `mcp.call` 与直连已发现 MCP 工具名。
- `run_stream` 增加了 `MAX_TOOL_TURNS = 25` 循环上限（`stop_reason = "max_tool_turns"`）与 `bound_tool_output_for_model`（64 KiB UTF-8 安全截断）。

### 13.3 ✅ [已修复] 审批挂起或执行中断时保留已流出的正文

`run_stream` 在终态、截断与 `gate_dropped` 分支均从单调追加的 `live_cell.content` 读取最终正文，并在工具执行期取消时将工具标为 `Cancelled`、助手标为 `Stopped`，不再清空正文。

### 13.4 ✅ [已修复] 启动期恢复所有活跃态崩溃残留

`recover_orphaned_approvals` 已覆盖 `Pending`/`Thinking`/`Streaming`/`AwaitingApproval`/`ToolRunning` 五种非终态，降级为 `Stopped` 并将未完成的活跃工具调用标记为 `Cancelled`，避免永久阻塞上下文压缩。

### 13.5 ✅ [已修复] 200ms 写回窗口语义对齐

`PendingWindow::record_delta` 仅在空闲窗口首次收到 delta 时记录 `started`，避免慢速流不断重置计时器；`flush_window` 统一采用 `live_cell` → `window_cell` 锁序。

### 13.6 [待后续] 后端没有「队列 → 流式」的编排

`chat_turn_queue_claim_next` 只把队首置为 `sending` 并返回 DTO；编排目前仍在前端 `ChatTurnQueueController.consumeNext` 完成，进程崩溃时依赖启动期 `recover_in_flight` 回退到 `queued`。

### 13.7 [待后续] Tauri 模式下上下文预算的队列快照源

`chatTurnQueueSnapshotSource` 在 Tauri 侧仍为占位实现，后续需将后端队列快照同步接入上下文预算投影。

### 13.8 ✅ [已修复] 工具审批门清理、身份校验与重试残留

- 审批门决策完成及 `RunCleanup::drop` 时立即移除 `approvals` 条目，消除泄漏。
- `decide_tool_call` 完整校验 `workspace_path`/`conversation_id`/`run_id`/`attempt`/`call_id` 并拒绝重复决策。
- `retry_response` 重置 `tool_calls`、`request_payload`、`stop_reason`。

### 13.9 ✅ [已修复] 用户与助手消息写入 FTS5 全文索引

- `chat_composer/store.rs` 在追加用户消息的同一事务内写入 `chatHistoryMessageFts`（`role = 'user'`）。
- `chat_streaming/store_writeback_ops.rs` 的 `update_assistant` 在助手终态落盘时写入 `chatHistoryMessageFts`（`role = 'assistant'`，重试时先清理旧行再覆盖），为后续全角色检索提供索引基础（`HistorySearchStore::search` 默认查询契约保持不变）。

### 13.10 未接线能力状态更新

| 能力 | 状态 |
|---|---|
| **用户可编辑的 system prompt 与工作区指令** | ✅ 已接入：`start_response`/`retry_response` 注入 `AgentSettingsStore` 默认编排器 `instructions`，并自动发现工作区 `AGENTS.md` / `.nonacode/AGENTS.md` / `CLAUDE.md`（不跟随符号链接，上限 8 KiB） |
| **`max_tokens` / 采样参数配置** | 部分完成：✅ `ResolvedModelRoute.max_tokens` 已全协议转发（OpenAI `max_tokens` / Responses `max_output_tokens` / Anthropic `max_tokens`）；`temperature`/`top_p` 尚未在模型配置模型中暴露 |
| **`mode`（agent/plan/ask）** | ✅ 已接入：透传实际模式到 `ProviderRequest.mode` 与系统提示词，且在 `plan`/`ask` 模式下自动过滤 `filesystem.write` 与 `terminal.exec` |
| **`chat_tool_approval_follow`** | ✅ 已接入：`ActiveRunEntry.events` 增加 `tokio::sync::broadcast` 通道，`StreamEmitter` 实时扇出，`follow_scope` 对齐前端 `Option<ChatStreamingResultDto>` 契约 |
| **Execution Policy** | 待后续：`execution_policy/enforcement.rs` 尚未接入聊天的工具审批门 |
| **Auto Work 多阶段路由** | 待后续：`build_pipeline_snapshot` 与 `auto_work_orchestrator` 仍处于 dormant 阶段 |

### 13.11 [低优先级] 文档注释与少量内部死代码

`ActiveRun`、`ChatAssistantResponseStatusDto`、`ChatContextStore.supervisor` 等少量预留字段仍保留 `#[allow(dead_code)]`；已对主要流程注释进行同步。

### 13.12 前端性能与一致性

- ✅ **转录面板 memo 边界**：`ChatTranscriptPanel` 已用 `useMemo` 缓存 `projectChatContextTranscriptEntries`，并将消息行抽出为 `React.memo(TranscriptMessageRow)`，流式 delta 不再重渲染历史 Markdown 消息。
- ✅ **流式高频 delta 合批**：`liveMessageCoalescer` 在浏览器/WebView 运行时按 `requestAnimationFrame` 合批 `contentDelta`/`thinkingDelta`/`usage` 状态更新，工具/生命周期/终态事件立即刷新；Vitest 测试环境自动直通保持确定性。
- ✅ **Mapper 去重与构建分包**：`chatTurnQueueMapper.ts` 复用 `chatComposerMapper.ts` 导出的 `mapChatComposerContext`；`vite.config.ts` 拆分 `react-vendor`/`icons-vendor`/`markdown-vendor`，主入口 chunk gzip 体积由 612 kB 降至 409 kB。
- ✅ **分页加载状态复位**：`loadLatest` 启动时重置 `loadingOlder(false)`，避免切换会话时卡住翻页按钮；修复 `useChatRuntimeState` effect 依赖数组。
- **待后续**：每个 delta 仍传输全量消息快照（受限于前缀单调校验契约）；`ChatTurnQueueController.consumeNext` 内自建 controller、非首屏面板/Mermaid 懒加载与 Mock/Tauri 错误观测对齐可继续整理。

### 13.13 协议适配层的细节

- ✅ **Anthropic 保留 `tool_use` 前的助手文本**：`anthropic_messages::project_messages` 已在 `tool_use` 块之前保留非空 `text` 块。
- ✅ **Responses 识别 `reasoning_text.delta`**：与 `reasoning_summary_text.delta` 一并映射为 `ThinkingDelta`。
- ✅ **跨 chunk 增量 UTF-8 SSE 解码**：`sse::Utf8StreamDecoder` 已接入全部三个流式适配器，避免多字节字符被分片截断乱码。
- ✅ **触发消息图片附件解析**：`build_request_messages` 已对 trigger 用户消息执行 `resolve_image_blocks`。
- ✅ **非流式 `complete` 返回 `CompletionUsage`**：三协议适配器均提取 `input_tokens`/`output_tokens`/`total_tokens`，`chat_context::summarize_history` 优先采用真实 `output_tokens` 并在缺省时回退字节估算。
- **待后续**：idle 超时按 chunk 间隔而非逐字节计量。

### 13.14 [架构待演进] 单会话单段的全量 JSON 写放大

所有消息仍共用一个 `chatHistorySegment` 行；借助 200ms/64 KiB write-behind 窗口已缓解流式写放大，超长会话分段写回留待后续架构演进。

---

## 14. 快速索引

| 想知道… | 看这里 |
|---|---|
| 用户点发送后前端怎么决策 | `src/features/chat-composer/ChatComposer.tsx:270-364` |
| 首次发送为什么是原子的 | `src/app/screens/usePendingConversationState.ts:136-175`、`src-tauri/src/services/chat_composer/store.rs:172-236` |
| 聊天状态的编排总入口 | `src/app/screens/useChatRuntimeState.ts` |
| 后端一次响应的全流程 | `src-tauri/src/services/chat_streaming/store.rs:269-436` |
| 请求面怎么组装 | `src-tauri/src/services/chat_streaming/store_writeback_ops_tail.rs:104-221` |
| agent loop 与工具审批 | `src-tauri/src/services/chat_streaming/store_writeback.rs:20-693` |
| 流式写回窗口 | `src-tauri/src/services/chat_streaming/store_writeback_ops.rs:211-635` |
| 模型路由与协议分派 | `src-tauri/src/services/provider_api/mod_ops.rs:44-239` |
| 队列的原子 claim | `src-tauri/src/services/chat_turn_queue/store.rs:288-446` |
| 压缩检查点 | `src-tauri/src/services/chat_context/store_ops.rs:131-330` |
| 事件 kind ↔ status 契约 | `src/domain/chatStreaming.ts:119-214` |
| 工具调用合法性契约（与后端冲突处） | `src/domain/chatTools.ts:163-282` |
| 持久化写入顺序与事务边界 | `src-tauri/src/services/chat_streaming/store_writeback_ops.rs:282-625` |
| 启动恢复三件事 | `src-tauri/src/lib.rs:131-141` |

---

## 15. 尚未确定的事项

以下是走读中**无法从代码单独判定**、需要设计意图或实机验证才能收口的问题：

1. **13.1 的工具调用契约冲突是「已知未完成」还是「回归」** —— 从注释看 `chat_streaming/mod.rs` 仍停留在「工具审批是 stub」的阶段，而实现已经推进到完整 gate。是两端并行开发尚未对齐，还是曾经对齐过又漂移，需要看提交历史/任务看板。
2. **13.3 的「审批挂起时停止会清空正文」是否有意** —— 代码顺序（`clear()` 在 `clone()` 之前）看起来像疏漏，但也可能是「停止即丢弃该轮草稿」的有意选择。
3. **13.5 的 200ms 窗口语义** —— 实现是「距上一个 delta ≥200ms」，注释是「窗口最多保持 200ms」。二者在慢速流下行为不同，测试没有真实 `sleep` 覆盖时间触发，无法判断哪个是设计意图。
4. **13.9 的 FTS 索引无人写入** —— 是有意留给后续任务（历史搜索尚未接线），还是写入路径遗漏。
5. **崩溃残留的 `pending/thinking/streaming`** 是否有本文件之外（例如前端或 cron）的补偿机制。
6. **Tauri `Channel` 的事件顺序与合并语义** —— 前端代码假设严格有序且内容前缀单调（这是后端 live 镜像「只追加」的前提），但没有找到对 Channel 投递顺序的显式保证。
7. **`contextWindowKnown = false` 时 256 000 的回退值** 的来源依据（是经验值还是某个 provider 的常见上限）。
8. **多订阅者** —— Tauri 侧现已通过 `ActiveRunEntry.events` 的 `broadcast` 通道与 `chat_tool_approval_follow` 接入多订阅者实时事件转发（单测已覆盖），多窗口实机并行观察同一 run 的交互体验仍待实机验证。
