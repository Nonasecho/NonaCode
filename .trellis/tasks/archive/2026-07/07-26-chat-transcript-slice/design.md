# 设计：Chat Transcript Vertical Slice

## 链路

```text
src-tauri/src/services/transcript/mod.rs + store.rs   # ChatTranscriptStore（只读）
src-tauri/src/commands/transcript.rs                  # chat_transcript_list_messages
src-tauri/src/lib.rs                                  # AppState.transcript_store + 注册（22）
src/adapters/tauri/ipc/chatTranscript.ts
src/adapters/tauri/mappers/chatTranscriptMapper.ts(+test)
src/services/TauriChatTranscriptService.ts
src/app/runtimeConfig.ts / createAppServices.ts / policy  # 第 5 键 chatTranscript
.trellis/spec/backend/chat-history-data.md            # 消息 JSON schema 契约（供 5.1.1 写入方复用）
```

## 持久化消息 JSON schema（camelCase）

`messages_json` = `PersistedChatMessage[]`：

```json
{ "id": "…", "role": "user|assistant", "content": "…", "createdAt": "ISO", "sequence": 1,
  "assistant": { "triggerMessageId": "…", "runId": "…", "attempt": 1, "status": "completed|…8 枚举",
                  "thinking": "…", "modelId": "…", "modeId": "…", "usage": {"inputTokens":0,…}|null,
                  "startedAt": "…", "updatedAt": "…", "endedAt": "…|null", "error": "…|null",
                  "toolCalls": [ … ] 可选 } 可选 }
```

Rust 侧 serde 结构 `#[serde(rename_all = "camelCase")]` 兼作 DB 解析与 IPC 输出（wire 上补 workspacePath/conversationId 形成完整 ChatMessage DTO）。未知字段忽略（serde 默认），缺失必填/非法枚举 → 解析失败 → 损坏处理。toolCalls 结构按 `src/domain/chatTools.ts` 的 `ChatToolCallSnapshot` 字段镜像。

## Store（只读）

- `list_messages(conn, workspace_path, conversation_id, cursor, limit)`：
  1. 校验（Mock 文案）；`workspace_path_key` 求 cwd_key。
  2. `SELECT messages_json, segment_index FROM chatHistorySegment JOIN chatHistory … WHERE cwd_key=? AND conversation_id=? ORDER BY segment_index ASC`（JOIN 保证 workspace 隔离；无行 → 空页）。
  3. 逐段 `serde_json::from_str::<Vec<PersistedChatMessage>>`，失败 → `anyhow` 带 `conversation_id`/`segment_index` 上下文（envelope → UNKNOWN_ERROR，不含 JSON 内容）。
  4. 拼接后按 `(sequence, createdAt)` 升序；cursor/limit 语义照 Mock（exclusive end、默认 8、上限 50、`^\d+$`、end>total 报越界）。
  5. 输出 `ChatTranscriptPageDto`（camelCase），items 补 workspacePath（回显入参）与 conversationId。
- 不写任何表；不读 `total_message_count`。

## Command / TS

- `chat_transcript_list_messages(state, workspace_path, conversation_id, cursor, limit)` → `with_chat_history(|conn| …)` + `CommandError::from_anyhow`。
- mapper 全字段验证：role/status 枚举、usage/toolCalls 可空与嵌套、sequence number、assistant 可选；detached 输出。
- `TauriChatTranscriptService.listMessages` → invoke（unknown 绑定）→ mapper → `AppError.fromUnknown('IPC_ERROR')`。
- transport 测试：命令名、camelCase args（cursor/limit null 归一）、VALIDATION/NOT_FOUND 结构化透传（本切片主要 VALIDATION/UNKNOWN）、legacy string、mapper 失败。

## Feature 路由（第 5 键）

按 feature-routing.md 六步一次改齐；注意 `RuntimeConfig.features` 是完整 Record——所有显式 feature 字面量的既有测试（createAppServices/App/AppShell/RightSidebar/WorkspaceFilesView 等）需补 `chatTranscript` 键；浏览器回退/单键回退/混合用例纳入第 5 键。App.test 浏览器断言保持 Mock。

## 测试矩阵（Rust store 重点）

- 多 segment 拼接顺序 + sequence 严格递增；assistant snapshot（含 usage/toolCalls/null 字段）解析往返。
- cursor：无 cursor 取尾页、中间页、start=0 时 olderCursor=null、非法、越界。
- 空会话/未知会话/跨 workspace（含 Windows 路径变体同 key 可见、不同 workspace 不可见）。
- 损坏 segment：非 JSON、元素缺字段、非法枚举 → 分类错误且消息不含 JSON 内容。
- limit 边界 1/50/0/51。

## Rollout / Rollback

- 默认路由跟随 effectiveSource；回退 = 配置 `chatTranscript:'mock'`。纯读切片，无数据风险；回滚 revert 单提交。

## Risks

- 既有测试大量完整 feature 字面量需机械更新（tsc 会逐一暴露）。
- 未来 5.1.1 写入方必须遵守 chat-history-data.md schema——spec 中显式声明该契约归属。
