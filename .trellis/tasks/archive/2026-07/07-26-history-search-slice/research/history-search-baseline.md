# History Search Baseline Research

**Task**: 1.3.1 History Search Vertical Slice  
**Date**: 2026-07-26  
**Scope**: Implement `historySearch` service with `search` and `loadSegment` methods reading from SQLite FTS5 tables

---

## 1. Contract

**File**: `src/contracts/HistorySearchService.ts`

```typescript
export interface HistorySearchService {
  search(input: HistorySearchInput): Promise<HistorySearchPage>;      // Line 9
  loadSegment(input: LoadHistorySegmentInput): Promise<HistoryMessageSegment>; // Line 10
}
```

Two methods, both async, using domain types from `historySearch.ts`.

---

## 2. Domain Types

**File**: `src/domain/historySearch.ts`

### Input Types
- **HistorySearchInput** (35-41): `workspacePath`, `query`, optional `conversationId`, `cursor`, `limit`
- **LoadHistorySegmentInput** (52-56): `workspacePath`, `locator: HistoryMessageLocator`, optional `radius`
- **HistoryMessageLocator** (19-23): `conversationId`, `messageId`, `sequence`

### Output Types
- **HistorySearchPage** (43-50): `workspacePath`, `query`, `conversationId | null`, `items: HistorySearchResult[]`, `nextCursor`, `total`
- **HistorySearchResult** (25-33): `messageId`, `conversationId`, `conversationTitle`, `role: 'user'` (hardcoded), `createdAt`, `snippet: HistorySearchSnippet`, `locator`
- **HistorySearchSnippet** (13-17): `text`, `matchStart`, `matchEnd` (byte offsets for highlight)
- **HistoryMessageSegment** (58-64): `workspacePath`, `conversationId`, `conversationTitle`, `targetMessageId`, `messages: HistoryMessage[]`
- **HistoryMessage** (3-11): full message shape with `id`, `workspacePath`, `conversationId`, `role`, `content`, `createdAt`, `sequence`

### Helpers
- **createHistorySearchSnippet(content, normalizedQuery)** (86-104): Creates snippet with 112-char max, centers match, adds ellipsis, computes relative offsets
- **SNIPPET_MAX_LENGTH** = 112 (line 66)
- **emptyHistorySearchPage** (106-118): Returns empty page structure

---

## 3. Mock Behavior (Truth Source)

**File**: `src/services/MockHistorySearchService.ts`

### Constants
- DEFAULT_SEARCH_PAGE_SIZE = 3 (line 18)
- MAX_SEARCH_PAGE_SIZE = 50 (line 19)
- DEFAULT_SEGMENT_RADIUS = 2 (line 20)
- MAX_SEGMENT_RADIUS = 10 (line 21)

### search() Method (29-64)
1. **Validation**:
   - workspacePath required (31): "workspace path is required"
   - query required (32): "search query is required"
   - limit integer 1-50 (36-38): "History search limit must be between 1 and 50"
   - cursor numeric string (parseCursor 118-126): "History search cursor is invalid" if not `/^\d+$/`
   - cursor out-of-range (48-50): "History search cursor is outside the current result set"
2. **Matching** (41-46):
   - Filters: workspacePath exact, role='user' only, optional conversationId exact, content.toLocaleLowerCase().includes(normalizedQuery)
   - **Case-insensitive substring match** (not trigram tokenization, just includes())
   - normalizedQuery = query.toLocaleLowerCase() (line 33)
3. **Sorting** (46): DESC by createdAt string, then DESC by sequence (most recent first)
4. **Pagination** (39, 51): Cursor = exclusive-start numeric offset (like transcript, but forward direction here since sorted DESC); slice(offset, offset+limit)
5. **Result** (52-63): Maps to HistorySearchResult with createHistorySearchSnippet(), nextCursor = String(offset+items.length) if more exist else null, total = matches.length
6. **Shared data source** (26): `messageSource: ChatMessageSource = new MockChatMessageStore()` — Mock shares chatMessageStore across transcript/composer/streaming/historySearch per createAppServices.ts line 175-184

### loadSegment() Method (66-94)
1. **Validation**:
   - workspacePath required (68): "workspace path is required"
   - conversationId required (69): "conversation ID is required"
   - messageId required (70): "message ID is required"
   - radius integer 0-10 (71-74): "History segment radius must be between 0 and 10"
2. **Lookup** (76-84): Filters by workspacePath+conversationId, sorts ASC by sequence, finds targetIndex by messageId+sequence match, NOT_FOUND if missing: "History message not found: {messageId}"
3. **Window** (86-87): slice [targetIndex-radius, targetIndex+radius+1] clamped to array bounds
4. **Result** (88-93): HistoryMessageSegment with conversationTitle from fixture, messages array

### ScenarioRuntime
- Lines 96-100: `prepare(operation, delayMs)` logs event, maybeThrow, delay — no actual async delays in real Tauri

---

## 4. DB FTS Tables Reality

**Created**: Phase 0 migrations (Task 0.2.1 established FTS foundation)

### chatHistoryMessageFts (004_chathistory_fts.sql)
```sql
CREATE VIRTUAL TABLE chatHistoryMessageFts USING fts5(
    conversation_id UNINDEXED,    -- metadata
    segment_index UNINDEXED,      -- metadata
    segment_id UNINDEXED,         -- metadata
    message_index UNINDEXED,      -- metadata
    message_id UNINDEXED,         -- metadata
    role UNINDEXED,               -- metadata
    title,                        -- INDEXED (conversation title)
    cwd,                          -- INDEXED (workspace path)
    body,                         -- INDEXED (message content)
    created_at UNINDEXED,         -- timestamp
    updated_at UNINDEXED,         -- timestamp
    tokenize='trigram'            -- FTS5 trigram tokenizer
);
```

### chatHistorySegmentFts (005_chathistory_segment_fts.sql)
```sql
CREATE VIRTUAL TABLE chatHistorySegmentFts USING fts5(
    conversation_id UNINDEXED,
    segment_index UNINDEXED,
    segment_id UNINDEXED,
    title,                        -- INDEXED
    cwd,                          -- INDEXED
    body,                         -- INDEXED (segment summary)
    created_at UNINDEXED,
    updated_at UNINDEXED,
    tokenize='trigram'
);
```

### chatHistoryFtsSegmentIndex (004_chathistory_fts.sql:16-23)
Tracks which segments have been indexed (conversation_id, segment_index, timestamps).

### Writers
**Current state**: Only test fixtures write to FTS tables (src-tauri/src/db/migrations/mod.rs:174-192, src-tauri/src/services/conversation/store.rs:811-827 in delete cascade cleanup). **No production writer exists yet** — Task 5.1.1 (Chat Message Persistence) will own FTS population per roadmap. This slice must handle **empty FTS tables gracefully** (return empty results, not errors).

---

## 5. Existing Patterns to Copy

### Conversation Catalog (Task 1.1.1)
- **Store**: `src-tauri/src/services/conversation/store.rs` — cwd_key scoping via `workspace_path_key(cwd)`, ServiceError::validation/not_found, transactions, row projection fns, offset-string cursor validation
- **Commands**: `src-tauri/src/commands/conversation.rs` — thin wrappers, CommandError::from_anyhow
- **TS**: `src/adapters/tauri/ipc/conversation.ts`, `mappers/conversationMapper.ts` with full malformed matrix, `TauriConversationCatalogService.ts` normalizing to IPC_ERROR
- **Tests**: Rust store tests for happy/validation/not-found/pagination/workspace-isolation/Windows-path-variants; TS mapper malformed matrix + transport tests

### Chat Transcript (Task 1.2.1, just landed)
- **Store**: `src-tauri/src/services/transcript/store.rs` — multi-segment flattening, backward pagination (exclusive-end cursor), corruption handling (anyhow → UNKNOWN_ERROR), camelCase serde DTOs
- **Spec**: `.trellis/spec/backend/chat-history-data.md` documents persisted JSON schema
- **TS**: `src/adapters/tauri/ipc/chatTranscript.ts`, mapper with assistant snapshot nested validation, TauriChatTranscriptService

### Common Feature Routing Pattern (now 5 keys)
- runtimeConfig.ts: inline literal + RUNTIME_FEATURE_KEYS + default construction
- security-capability-policy.json: runtimeFeatureKeys allowlist + compositionImports allowlist
- createAppServices.ts: lazy ternary `isMock(config.features.X) ? Mock : Tauri`
- Tests: key-consistency, per-key override, mixed/single-key-rollback/browser-fallback composition tests
- Line 175 establishes Mock historySearch currently unconditional (not yet routed)

---

## 6. Frontend Consumers

### HistorySearchController
**File**: `src/features/history-search/HistorySearchController.ts`

- **Scope enforcement** (37): `assertActiveWorkspace(input.workspacePath)` — rejects if not activeWorkspacePath
- **Empty query handling** (40-42): Returns `emptyHistorySearchPage` immediately without calling service
- **Epoch cancellation** (39, 51, 56): Tracks searchEpoch/locatorEpoch, returns null if stale
- **Validation expectations**: Service throws AppError('VALIDATION_ERROR'/'NOT_FOUND'), controller propagates

### HistorySearchPanel (src/features/history-search/HistorySearchPanel.tsx)
Renders search UI, calls controller.search with query/cursor/limit, displays HistorySearchResult items with snippet highlighting.

### Tests
- HistorySearchController.test.ts: Asserts empty-query short-circuit, epoch cancellation, workspace scope, error propagation
- LocatedHistorySegment.test.tsx: Renders message segment with target highlight

---

## 7. Feature Routing (Adding 6th Key)

**Current state** (after Task 1.2.1):
- RUNTIME_FEATURE_KEYS = ['chatTranscript', 'conversationCatalog', 'health', 'pipeline', 'workspace'] (5 keys)
- security-capability-policy.json: runtimeFeatureKeys array (5), compositionImports allowlist (6 Tauri* classes)
- createAppServices.ts line 175: `historySearchService` unconditionally Mock with shared chatMessageStore

**Steps to add `historySearch` as 6th key**:
1. runtimeConfig.ts: Add 'historySearch' to inline literal (line ~48-54), RUNTIME_FEATURE_KEYS array (line 27-33), default construction (line 109-117)
2. security-capability-policy.json: Add 'historySearch' to runtimeFeatureKeys, add 'TauriHistorySearchService' to compositionImports
3. createAppServices.ts: Replace line 175 unconditional Mock with ternary: `isMock(config.features.historySearch) ? new MockHistorySearchService(runtime, chatMessageStore) : new TauriHistorySearchService()`
4. Update ALL existing full feature-object literals in tests (runtimeConfig.test.ts, createAppServices.test.ts, App.test.tsx, AppShell.test.tsx, security-capability-gate.test.ts base fixture)
5. Add composition tests: historySearch-only routing, mixed with other keys, single-key rollback, browser fallback
6. Verify `pnpm check:security` passes (policy/runtime/composition aligned)

---

## 8. Open Design Decisions

### A. FTS Trigram Semantics
**FTS5 trigram tokenizer** splits text into overlapping 3-character sequences. Query "cat" matches "concatenate" via trigrams ["con","onc","nca","cat",...]. Mock uses simple `includes()` substring match — **Tauri should use FTS5 MATCH operator with trigram queries**, which gives fuzzy/partial matching behavior. Accept that trigram FTS will match more liberally than Mock's exact substring.

### B. Ranking
**FTS5 default**: bm25() rank (relevance scoring). Mock sorts by createdAt DESC + sequence DESC (chronological, no relevance). **Tauri should use `ORDER BY rank`** (FTS5 built-in), accept divergence from Mock's chronological sort — this is a feature (better matches first), not a bug.

### C. Match Snippet Generation
**FTS5 snippet() function**: Generates highlighted excerpts with configurable delimiters. Mock uses `createHistorySearchSnippet` (112-char window, ellipsis, byte offsets). **Tauri should use snippet() or highlight()**, map FTS offsets to HistorySearchSnippet.matchStart/matchEnd. Accept minor visual differences (FTS may pick different excerpt windows).

### D. Empty Query
Mock controller short-circuits empty query (returns emptyHistorySearchPage without calling service). **Tauri store receives non-empty query** (controller already filtered). No special handling needed.

### E. Empty FTS Tables (No Writer Yet)
Task 5.1.1 owns FTS population. Until then, **FTS tables are empty** except test fixtures. **Tauri should return empty results** (items=[], total=0, nextCursor=null), NOT an error — matches Mock behavior for "no matches found".

### F. Cursor Design
Mock uses numeric offset string (like transcript). **Tauri should use same**: cursor = String(offset), parse as integer, validate `/^\d+$/`, reject out-of-range with Mock's message. FTS5 doesn't have stable rowid cursors for MATCH queries, so offset-based is correct.

### G. Workspace Isolation
FTS `cwd` column holds workspace path. **Tauri must filter by cwd** (use `workspace_path_key(cwd)` for normalization like conversation store) AND scope results to that workspace — never leak cross-workspace search results.

### H. conversationTitle Lookup
HistorySearchResult requires `conversationTitle`. FTS tables don't have a dedicated conversation title column (only message/segment titles). **Tauri should JOIN chatHistory table** by conversation_id to fetch conversation-level title, or use first message title as fallback if no conversation row exists yet.

### I. Role Filtering
Mock filters `role='user'` only (line 43). FTS `role` column is UNINDEXED metadata. **Tauri must add `AND role = 'user'`** to WHERE clause.

### J. loadSegment Sequence-Based Lookup
Mock finds message by `messageId + sequence` (line 80). **Tauri should query chatHistory/chatHistorySegment tables** (not FTS), JOIN by conversation_id, filter by message_id AND sequence, fetch radius window. FTS tables don't store full message content (only indexed excerpts).

---

## Summary

**Contract**: 2 methods (search, loadSegment).  
**Mock truth**: Case-insensitive substring match, DESC chrono sort, offset cursor, limit 1-50 default 3, radius 0-10 default 2, role='user' only, empty query/no-results → empty page.  
**FTS reality**: trigram-tokenized tables, currently empty (writer in Task 5.1.1), MATCH operator + rank-based sort acceptable divergence.  
**Patterns**: Copy conversation (cwd_key scoping, ServiceError, camelCase DTOs) + transcript (cursor validation, tests).  
**Routing**: Add 6th key `historySearch`, keep Mock sharing chatMessageStore, Tauri reads FTS + chatHistory JOIN.  
**Open**: FTS trigram semantics, rank vs chrono sort, snippet() vs manual, empty tables → empty results, conversationTitle JOIN strategy.
