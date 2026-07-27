# PRD: History Search Vertical Slice

**Task**: 1.3.1  
**Date**: 2026-07-26  
**Status**: Planning

---

## Goal

实现 `historySearch` 服务的真实 SQLite FTS5 后端，提供 `search` 和 `loadSegment` 两个方法，读取 `chatHistoryMessageFts`/`chatHistorySegmentFts` 表，完成会话历史全文搜索与上下文片段加载的纵向切片。用户价值：在积累的会话历史中快速定位相关对话片段，提升信息检索效率。

---

## Background

- **前置完成**：Task 0.2.1 建立 FTS5 trigram 表结构（004/005 migrations），Task 1.1.1 会话目录与 Task 1.2.1 对话记录已提供 cwd_key scoping 与 cursor 分页模式。
- **当前状态**：`historySearch` 在 `createAppServices.ts:175` 无条件使用 Mock（与 transcript/composer 共享 `chatMessageStore`）；FTS 表存在但仅有测试 fixture 数据，生产写入由 Task 5.1.1 负责。
- **Baseline**：`.trellis/tasks/07-26-history-search-slice/research/history-search-baseline.md` 记录 Mock 行为真值（case-insensitive substring、DESC chrono sort、offset cursor、limit 1-50 default 3、radius 0-10 default 2、role='user' only）、FTS schema（trigram tokenizer、INDEXED body/title/cwd、UNINDEXED metadata）、frontend HistorySearchController 期望（empty-query short-circuit、epoch cancellation、scope enforcement）。

---

## Requirements

### Functional

1. **search 方法**：
   - 输入：`workspacePath`（必填）、`query`（必填）、可选 `conversationId`/`cursor`/`limit`
   - 行为：
     - 用 FTS5 MATCH 查询 `chatHistoryMessageFts.body` trigram 匹配（case-insensitive，接受 FTS trigram 比 Mock substring 更模糊的匹配）
     - 过滤：`cwd`（通过 `workspace_path_key` 归一化）、`role='user'`、可选 `conversation_id`
     - 排序：FTS5 `rank` DESC（最相关优先，接受与 Mock 的 DESC chrono 不同）
     - 分页：offset-string cursor（格式 `^\d+$`，exclusive-start，default limit 3, max 50），超范围报 VALIDATION_ERROR："History search cursor is outside the current result set"
     - 输出：`HistorySearchPage`（`items: HistorySearchResult[]`，`nextCursor`，`total`），每个结果含 `snippet`（FTS5 snippet() 或 highlight() 生成，映射为 `HistorySearchSnippet{text, matchStart, matchEnd}`）、`conversationTitle`（JOIN `chatHistory` 表获取，若无则用 first message title）
   - 空表处理：FTS 无数据时返回空结果（`items=[]`, `total=0`, `nextCursor=null`），不报错
   - Validation：workspacePath/query required、limit integer 1-50、cursor numeric string、cursor out-of-range

2. **loadSegment 方法**：
   - 输入：`workspacePath`（必填）、`locator{conversationId, messageId, sequence}`（必填）、可选 `radius`（default 2, max 10）
   - 行为：
     - 查询 `chatHistory`/`chatHistorySegment` 表（非 FTS），过滤 `workspacePath`（cwd_key）+ `conversationId`，按 sequence ASC 排序
     - 定位 target message（by `messageId` AND `sequence`），取 `[targetIndex - radius, targetIndex + radius + 1]` 窗口（clamp 边界）
     - 输出：`HistoryMessageSegment`（`conversationTitle`、`targetMessageId`、`messages: HistoryMessage[]`）
   - 错误：target 不存在报 NOT_FOUND："History message not found: {messageId}"
   - Validation：workspacePath/conversationId/messageId required、radius integer 0-10

3. **Feature routing（第 6 个 key）**：
   - `runtimeConfig.ts`：inline literal/RUNTIME_FEATURE_KEYS/default 构造增加 `'historySearch'`
   - `security-capability-policy.json`：`runtimeFeatureKeys` 增加 `'historySearch'`，`compositionImports` 增加 `'TauriHistorySearchService'`
   - `createAppServices.ts:175`：由无条件 Mock 改为 ternary：`isMock(config.features.historySearch) ? new MockHistorySearchService(runtime, chatMessageStore) : new TauriHistorySearchService()`
   - 所有现有 full feature 对象字面量（tests 中约 80+ 处）增加第 6 个 key
   - 新增 composition tests：`historySearch`-only routing、mixed、single-key rollback、browser fallback

### Non-Functional

- **Workspace isolation**：任何查询结果不得泄露其他 workspace 的数据，Windows 路径大小写变体视为同一 `cwd_key`
- **Mock parity validation messages**：复用 Mock 的验证错误文本（"workspace path is required", "search query is required", "History search limit must be between 1 and 50", "History search cursor is invalid", "History search cursor is outside the current result set", "History segment radius must be between 0 and 10", "History message not found: {messageId}"）
- **FTS divergence acceptable**：trigram 匹配范围 > substring、rank sort ≠ chrono sort、snippet 窗口选择可能不同——这些是特性，非 bug
- **Zero new dependencies**：FTS5 已随 SQLite 内置，snippet()/highlight() 为内置函数

---

## Constraints

- 不触碰 `src/domain/historySearch.ts`、`src/contracts/HistorySearchService.ts`、`src/services/MockHistorySearchService.ts`
- 不修改 FTS schema（004/005 migrations 不变）
- Task 5.1.1 拥有 FTS 写入，本任务只读，必须优雅处理空表
- HistorySearchController 在前端已做 empty-query short-circuit（line 40-42），Tauri store 接收的 query 保证非空
- conversationTitle 为必填字段（HistorySearchResult），必须有回退策略（JOIN chatHistory 或用 first message title）

---

## Acceptance Criteria

- [ ] `RUNTIME_FEATURE_KEYS` 与 `RuntimeConfig['features']` keys 编译期一致（漏键或多键无法通过 tsc）
- [ ] `historySearch` 可独立 mock/tauri 切换，composition tests 覆盖单独切换与回退
- [ ] 浏览器环境（无 `__TAURI__`）下即使 features/platform 被覆盖为 `'tauri'`，composition 仍全部实例化 Mock 实现，有测试证明
- [ ] Tauri 可用（伪 `__TAURI__`）时现有 tauri/mixed 组合测试语义保持
- [ ] `pnpm check:security` 通过且 policy 文件零变更（compositionImports 增加 1 项例外）
- [ ] Rust store tests 覆盖：
   - `search`：happy path（FTS MATCH + rank sort + snippet + conversationTitle JOIN）、validation（5 类错误消息 verbatim）、empty FTS table → empty page、pagination（offset 0/middle/end/out-of-range）、workspace isolation（含 Windows 路径变体共享 cwd_key）、role='user' filter、optional conversationId scoping
   - `loadSegment`：happy path（sequence 排序 + radius 窗口）、validation（3 类错误消息）、NOT_FOUND、radius 边界（0 / clamp at start/end / max 10）、workspace isolation
- [ ] TS boundary：camelCase wire DTOs、mapper 全 malformed matrix（snippet nested structure、missing fields、invalid enums）、TauriHistorySearchService 归一为 IPC_ERROR、transport tests（exact command names、camelCase args、structured error passthrough、legacy string）
- [ ] `pnpm test --run`、`pnpm build`、contract/roadmap verifiers、`git diff --check` 全通过
- [ ] Backend spec 记录 FTS query 策略（trigram MATCH、rank sort、snippet()、empty-table 语义、conversationTitle JOIN 回退）
- [ ] `BACKEND_ROADMAP.md` 标记 Task 1.3.1 完成，下一任务指向 Task 1.4.1，service matrix `historySearch` → `IPC complete`，§2.1 命令数 22→24（两个新 command）、Mock-only 槽 34→33

---

## Out Of Scope

- 不实现 FTS 写入/更新逻辑（Task 5.1.1 拥有）
- 不优化 FTS query performance（如 external content tables、rank caching）
- 不实现 search result deduplication（用户可能匹配同一会话多条消息，全部返回）
- 不实现 advanced search syntax（如 boolean operators、phrase match、field-specific queries）
- 不修改 Mock behavior（保持现有 substring match + chrono sort 作为 parity baseline）
- 不为 loadSegment 实现 message content hydration（返回的 messages 仅含 DB 存在字段）

---

## Technical Notes

### FTS Query Strategy (Open Decision: Approved Pattern)

- **MATCH operator**: `chatHistoryMessageFts MATCH ?` with query as-is (FTS5 trigram tokenizer handles normalization)
- **Rank**: `ORDER BY rank` (FTS5 built-in bm25)
- **Snippet**: Use `snippet(chatHistoryMessageFts, -1, '<mark>', '</mark>', '...', 28)` (28 tokens ≈ 112 chars), parse `<mark>` positions to compute `matchStart`/`matchEnd` byte offsets
- **conversationTitle JOIN**: `LEFT JOIN chatHistory ON chatHistory.id = chatHistoryMessageFts.conversation_id`, fallback to first message title if NULL
- **Empty table**: `total = 0` row from `COUNT(*)`, return empty page immediately

### Workspace Scoping

Use `workspace_path_key(cwd)` per `src-tauri/src/services/conversation/store.rs` pattern (line 44-52): normalize Windows `\` to `/`, case-insensitive on Windows (strip drive letter for key).

### Cursor Validation

Reuse transcript pattern: `/^\d+$/.test(cursor)`, `VALIDATION_ERROR` if malformed, out-of-range check after COUNT(*).

### Migration/Command Count

- 两个新 command：`history_search_search`、`history_search_load_segment`
- `generate_handler` 22→24
- AppState 增加 `history_search_store: HistorySearchStore`

---

## Open Questions

*(All resolved — FTS query strategy follows approved vertical-slice pattern; empty-table semantics match Mock; conversationTitle JOIN with fallback is tractable.)*

---

## Dependencies

- Task 1.1.1 (Conversation Catalog) — provides cwd_key scoping pattern
- Task 1.2.1 (Chat Transcript) — provides offset-string cursor validation pattern
- Phase 0 migrations — FTS tables exist (004/005)

---

## Estimates

**M (2-4 person-days)** per roadmap — matches conversation catalog complexity (FTS query + JOIN adds ~1 day vs simple store reads).
