# Design: History Search Vertical Slice

**Task**: 1.3.1  
**Date**: 2026-07-26

---

## Architecture

```
Frontend (HistorySearchController)
    ↓ empty-query short-circuit, epoch cancellation
HistorySearchService contract
    ↓ Mock: chatMessageStore substring match, chrono sort
    ↓ Tauri: TauriHistorySearchService
         ↓ invoke('history_search_search' | 'history_search_load_segment')
              ↓ Rust commands (thin wrappers)
                   ↓ HistorySearchStore
                        ↓ FTS5 MATCH + rank sort (search)
                        ↓ chatHistory JOIN (conversationTitle + loadSegment)
```

**Boundaries**:
- Mock 与 Tauri 通过 feature routing (`config.features.historySearch`) 切换，Mock 继续共享 `chatMessageStore`（与 transcript/composer/streaming 一致）
- Tauri 只读 FTS 表，不写入（Task 5.1.1 拥有写入）
- Controller 已处理 empty-query、workspace scope 校验、epoch 取消——store 不重复这些逻辑

---

## Data Flow

### search 方法

1. **Input validation** (Rust store):
   ```rust
   // workspacePath/query required, trim
   // limit: Option<i64> → default 3, validate 1-50
   // cursor: Option<String> → parse as i64, validate /^\d+$/, check < total after COUNT
   // conversationId: Option<String> → WHERE clause
   ```

2. **FTS5 MATCH query**:
   ```sql
   SELECT 
       chatHistoryMessageFts.*,
       chatHistory.title AS conversation_title,
       snippet(chatHistoryMessageFts, -1, '<mark>', '</mark>', '...', 28) AS snippet_text
   FROM chatHistoryMessageFts
   LEFT JOIN chatHistory ON chatHistory.id = chatHistoryMessageFts.conversation_id
   WHERE chatHistoryMessageFts MATCH ?  -- query as-is, trigram tokenizer handles
       AND cwd = ?                       -- workspace_path_key(workspacePath)
       AND role = 'user'
       AND (? IS NULL OR conversation_id = ?)  -- optional conversationId filter
   ORDER BY rank  -- FTS5 bm25 relevance
   LIMIT ? OFFSET ?
   ```

3. **Total count** (separate query for pagination):
   ```sql
   SELECT COUNT(*) FROM chatHistoryMessageFts
   WHERE ... -- same WHERE clause
   ```

4. **Snippet parsing**:
   - `snippet_text` 形如 `"prefix <mark>matched</mark> suffix"`
   - 找 `<mark>` 起止位置，计算 UTF-8 byte offsets 作为 `matchStart`/`matchEnd`
   - 去掉 `<mark>`/`</mark>` tag，得最终 `snippet.text`

5. **conversationTitle fallback**:
   - JOIN 得到的 `conversation_title` 若为 NULL（chatHistory 表未建立 conversation 行，或早期数据），用当前 FTS row 的 `title` 字段（即 first message title）

6. **Output DTO**:
   ```rust
   #[derive(Serialize)]
   #[serde(rename_all = "camelCase")]
   struct HistorySearchResultDto {
       message_id: String,
       conversation_id: String,
       conversation_title: String,
       role: String,  // always "user"
       created_at: String,
       snippet: HistorySearchSnippetDto,
       locator: HistoryMessageLocatorDto,
   }
   ```

### loadSegment 方法

1. **Input validation**:
   ```rust
   // workspacePath/conversationId/messageId required
   // locator.sequence: i64
   // radius: Option<i64> → default 2, validate 0-10
   ```

2. **Query chatHistorySegment + messages_json**:
   ```sql
   SELECT segment_index, messages_json
   FROM chatHistorySegment
   WHERE conversation_id = ?
     AND cwd = ?  -- workspace_path_key(workspacePath)
   ORDER BY segment_index ASC
   ```

3. **Flatten + locate**:
   - 解析 `messages_json` (Vec<PersistedChatMessage>，复用 transcript store 的 serde struct)
   - 按 (segment_index, message_index_in_json) 拼接成单一 Vec
   - 找 `targetIndex`: message.id == messageId AND message.sequence == locator.sequence
   - NOT_FOUND if missing

4. **Window slice**:
   ```rust
   let start = (targetIndex as i64 - radius).max(0) as usize;
   let end = ((targetIndex as i64 + radius + 1).min(messages.len() as i64)) as usize;
   let window = &messages[start..end];
   ```

5. **conversationTitle**:
   - SELECT `title` FROM `chatHistory` WHERE `id = conversationId`
   - 若无，用 first message title fallback

6. **Output DTO**:
   ```rust
   #[derive(Serialize)]
   #[serde(rename_all = "camelCase")]
   struct HistoryMessageSegmentDto {
       workspace_path: String,
       conversation_id: String,
       conversation_title: String,
       target_message_id: String,
       messages: Vec<HistoryMessageDto>,
   }
   ```

---

## Compatibility

### Mock Parity Deviations (Accepted)

| Aspect | Mock | Tauri | Justification |
|---|---|---|---|
| Matching | `content.toLowerCase().includes(query.toLowerCase())` | FTS5 trigram MATCH | Trigram more flexible, catches typos/partial words |
| Sort | DESC by createdAt, then sequence | FTS5 rank DESC | Relevance ranking is user value, not regression |
| Snippet window | `createHistorySearchSnippet` (112 char, centered) | FTS5 `snippet()` (28 tokens ≈ 112 char) | Minor visual differences acceptable |

### Validation Messages (Exact Parity)

Reuse Mock's exact strings:
- "workspace path is required"
- "search query is required"
- "History search limit must be between 1 and 50"
- "History search cursor is invalid"
- "History search cursor is outside the current result set"
- "History segment radius must be between 0 and 10"
- "History message not found: {messageId}"

### Empty FTS Tables

Task 5.1.1 未完成前，FTS 表为空（除测试 fixture）。返回 `{items: [], total: 0, nextCursor: null}` 而非错误——与 Mock "no matches" 行为一致。

---

## Feature Routing (6th Key)

### runtimeConfig.ts Changes

```typescript
// Line ~48-54: inline literal
const config = {
  // ... existing 5 keys
  historySearch: DEFAULT_DATA_SOURCE,
};

// Line 27-33: RUNTIME_FEATURE_KEYS
export const RUNTIME_FEATURE_KEYS = [
  'chatTranscript',
  'conversationCatalog',
  'health',
  'historySearch',  // NEW
  'pipeline',
  'workspace',
] as const;

// Line 109-117: default construction
function createDefaultRuntimeConfig(...): RuntimeConfig {
  return {
    features: {
      chatTranscript: DEFAULT_DATA_SOURCE,
      conversationCatalog: DEFAULT_DATA_SOURCE,
      health: DEFAULT_DATA_SOURCE,
      historySearch: DEFAULT_DATA_SOURCE,  // NEW
      pipeline: DEFAULT_DATA_SOURCE,
      workspace: DEFAULT_DATA_SOURCE,
    },
    // ...
  };
}
```

### security-capability-policy.json Changes

```json
{
  "runtimeFeatureKeys": [
    "chatTranscript",
    "conversationCatalog",
    "health",
    "historySearch",  // NEW
    "pipeline",
    "workspace"
  ],
  "compositionImports": [
    "TauriChatTranscriptService",
    "TauriConversationCatalogService",
    "TauriHealthService",
    "TauriHistorySearchService",  // NEW
    "TauriPipelineService",
    "TauriPlatformPort",
    "TauriWorkspaceService"
  ]
}
```

### createAppServices.ts Routing

```typescript
// Line 175: replace unconditional Mock
const historySearchService: HistorySearchService = isMock(config.features.historySearch)
  ? new MockHistorySearchService(runtime, chatMessageStore)
  : new TauriHistorySearchService();
```

Mock 分支保留 `chatMessageStore` 参数（与 transcript/composer 一致），Tauri 分支无需参数（直接 IPC 调用）。

---

## Tradeoffs

### Trigram vs Substring

**Choice**: Use FTS5 trigram MATCH as-is (query 传入不做 token 切分).  
**Tradeoff**: 比 Mock substring 匹配更模糊（"cat" 可匹配 "concatenate"），但这是全文搜索的预期行为——用户获益于容错性，而非回归。  
**Alternative rejected**: Rust 侧手动 substring filter FTS results → 失去 FTS rank 优势，且性能差。

### Rank vs Chrono Sort

**Choice**: ORDER BY rank (relevance first).  
**Tradeoff**: 与 Mock 的 DESC createdAt 顺序不同，但相关性排序是搜索的核心价值——测试应断言 rank 机制存在，而非硬编码 Mock 的时间序。  
**Alternative rejected**: ORDER BY created_at DESC → 失去 FTS 的核心优势，用户得不到"最相关在前"。

### snippet() 28 Tokens

**Choice**: `snippet(chatHistoryMessageFts, -1, '<mark>', '</mark>', '...', 28)` — 28 tokens ≈ 112 chars (Mock SNIPPET_MAX_LENGTH).  
**Tradeoff**: Token 计数与字符计数不完全等价（CJK 1 token ≈ 1-3 chars），snippet 可能略长或短于 112 chars，且窗口选择由 FTS 决定（可能不居中 match）。  
**Alternative rejected**: Rust 侧手动切窗口 → 需重新定位 match，复杂度高且与 FTS 脱节。

### conversationTitle JOIN Fallback

**Choice**: LEFT JOIN chatHistory, NULL → 用 FTS row 的 title (first message title).  
**Tradeoff**: 早期数据或未建立 conversation 行时，conversationTitle 可能是 message title 而非真正的 conversation title，但这是数据现状的忠实反映，且优于报错或返回空字符串。  
**Alternative rejected**: NOT_FOUND when conversation missing → 过于严格，破坏对历史数据的可读性。

---

## Operational Notes

### Rollout

1. **Default**: `historySearch: 'mock'` (via `DEFAULT_DATA_SOURCE`)，渐进式启用 Tauri 实现
2. **Override**: `runtimeConfig.ts` 支持 per-key override，开发/测试可单独启用 `historySearch: 'tauri'`
3. **Browser fallback**: 无 `__TAURI__` 时，即使 `config.features.historySearch = 'tauri'`，composition 应实例化 Mock（现有 browser-fallback test 模式）

### Rollback

- Feature key 改回 `'mock'` 即回退至 Mock behavior
- FTS 表为只读，rollback 无需 data migration
- Mock 共享 chatMessageStore 不受影响

### Monitoring

- Rust store 增加 tracing 埋点：search query/result count、loadSegment target hit/miss、FTS query duration（若 > 100ms 告警）
- CommandError::from_anyhow 捕获 FTS syntax error（malformed MATCH query）并归一为 UNKNOWN_ERROR

---

## Migration Strategy

**无需新 migration**——FTS 表已存在（004/005），schema 不变。Task 5.1.1 负责 FTS 写入逻辑，本任务只添加读取路径。

---

## Security

- **Path isolation**: `workspace_path_key(cwd)` 归一化防止路径遍历（Windows `\` vs `/`、大小写）
- **Query injection**: FTS5 MATCH operator 使用 bound parameter (`?`)，无 SQL injection 风险
- **Secret leakage**: FTS 不索引 secret 字段（仅 body/title/cwd），snippet 不含 API key/token
- **Policy changes**: 仅增加 1 个 compositionImports (`TauriHistorySearchService`)，无新 permission/plugin，`pnpm check:security` 应零告警通过

---

## Open Technical Decisions

*(All resolved)*

- **FTS query form**: MATCH operator with query as-is (trigram tokenizer 自动处理)
- **Rank computation**: FTS5 内置 bm25
- **Snippet generation**: `snippet()` 函数，28 tokens，解析 `<mark>` tag
- **conversationTitle source**: JOIN chatHistory, NULL fallback to FTS row title
- **Empty table handling**: COUNT(*) = 0 → empty page，不报错
- **Cursor format**: numeric offset string (复用 transcript pattern)
