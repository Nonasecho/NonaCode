# History Search Backend Specification

**Vertical Slice**: Task 1.3.1  
**Status**: Complete  
**Date**: 2026-07-26

## Overview

The history search service provides full-text search across chat message history using SQLite FTS5 trigram tokenization, with context segment loading for displaying matched messages with surrounding conversation context.

## Architecture

```
HistorySearchController (frontend)
    ↓
HistorySearchService contract
    ↓ Mock: substring match, chrono sort
    ↓ Tauri: TauriHistorySearchService
         ↓ invoke('history_search_search' | 'history_search_load_segment')
              ↓ Rust commands
                   ↓ HistorySearchStore
                        ↓ FTS5 MATCH + rank sort (search)
                        ↓ chatHistory JOIN (conversationTitle + loadSegment)
```

## FTS5 Query Strategy

### Trigram Tokenization

The FTS5 tables use `tokenize='trigram'`, which splits text into overlapping 3-character sequences. Query "cat" matches "concatenate" via trigrams ["con","onc","nca","cat",...].

**Match operator**:
```sql
SELECT * FROM chatHistoryMessageFts WHERE chatHistoryMessageFts MATCH ? AND ...
```

Query string is passed as-is; FTS5 trigram tokenizer handles normalization.

### Ranking

Uses FTS5 built-in `ORDER BY rank` (bm25 relevance scoring). Most relevant results appear first.

**Divergence from Mock acceptable**: Mock sorts by `createdAt DESC, sequence DESC` (chronological). Tauri's relevance ranking is a feature, not a regression.

### Snippet Generation

Uses FTS5 `snippet()` function to generate highlighted excerpts:

```sql
snippet(chatHistoryMessageFts, -1, '<mark>', '</mark>', '...', 28)
```

- Column index `-1`: all indexed columns (body, title, cwd)
- 28 tokens ≈ 112 characters (Mock's `SNIPPET_MAX_LENGTH`)
- Remove the `<mark>` tags and serialize `matchStart`/`matchEnd` as UTF-16 code-unit offsets over the tag-free snippet, matching JavaScript string slicing

**Divergence acceptable**: Token count ≠ character count (especially CJK), and FTS may choose different excerpt windows than Mock's centered approach.

### conversationTitle Resolution

```sql
SELECT 
    chatHistoryMessageFts.*,
    COALESCE(chatHistory.title, chatHistoryMessageFts.title) AS conversation_title
FROM chatHistoryMessageFts
LEFT JOIN chatHistory ON chatHistory.id = chatHistoryMessageFts.conversation_id
```

Fallback to first message title when `chatHistory` row doesn't exist (early data or not yet persisted).

### Locator Sequence Resolution

`chatHistoryMessageFts.message_index` is a segment-local index and is not the domain message `sequence`. For each result whose `chatHistorySegment` exists, the store reads that segment's `messages_json`, matches `message_id`, and uses the persisted message `sequence` in `HistoryMessageLocator`.

Early or stale FTS-only rows may have no segment projection. Search preserves their legacy `segment_index * 1000 + message_index` locator for compatibility, but `loadSegment` remains unavailable until a matching segment exists. If a segment exists but its JSON is corrupt or lacks the indexed message, search fails safely instead of manufacturing a locator.

### Empty FTS Tables

Until Task 5.1.1 (Chat Message Persistence) completes FTS population, tables are empty except test fixtures.

**Handling**: Return empty result page (`items: [], total: 0, nextCursor: null`), not an error. Matches Mock behavior for "no matches found."

## Workspace Isolation

Search scope is derived with `workspace_path_key(workspacePath)` and stored in `chatHistoryMessageFts.cwd_key`. All search queries filter by `chatHistoryMessageFts.cwd_key = ?`.

- Windows: normalize the display path prefix/separators/trailing separator, then lowercase the complete path; the drive component is retained.
- Unix: retain the normalized display path as-is.

## Pagination

**Cursor format**: numeric offset string (`/^\d+$/`)  
**Semantics**: exclusive-start offset into result set  
**Default limit**: 3  
**Max limit**: 50

Cursor validation reuses transcript pattern:
```rust
let offset = cursor.parse::<i64>()
    .map_err(|_| ServiceError::validation("History search cursor is invalid"))?;
if offset >= total {
    return Err(ServiceError::validation("History search cursor is outside the current result set"));
}
```

## loadSegment Window

1. Query `chatHistorySegment` by `workspacePath` + `conversationId`, sort ASC by `segment_index`
2. Parse `messages_json` arrays (Vec<PersistedChatMessage>), flatten to single Vec
3. Find `targetIndex`: `message.id == messageId AND message.sequence == locator.sequence`
4. Slice `[targetIndex - radius, targetIndex + radius + 1]`, clamped to array bounds

**Default radius**: 5  
**Max radius**: 10

## Wire DTOs

All response DTOs use `#[serde(rename_all = "camelCase")]`:

```rust
struct HistorySearchPageDto {
    workspace_path: String,
    query: String,
    conversation_id: Option<String>,
    items: Vec<HistorySearchResultDto>,
    next_cursor: Option<String>,
    total: i64,
}

struct HistorySearchResultDto {
    message_id: String,
    conversation_id: String,
    conversation_title: String,
    role: String,  // always "user"
    created_at: String,
    snippet: HistorySearchSnippetDto,
    locator: HistoryMessageLocatorDto,
}

struct HistoryMessageSegmentDto {
    workspace_path: String,
    conversation_id: String,
    conversation_title: String,
    target_message_id: String,
    messages: Vec<HistoryMessageDto>,
}
```

## Validation Messages (Exact Parity with Mock)

- "workspace path is required"
- "search query is required"
- "History search limit must be between 1 and 50"
- "History search cursor is invalid"
- "History search cursor is outside the current result set"
- "History segment radius must be between 0 and 10"
- "History message not found: {messageId}"

## Feature Routing

**Key**: `historySearch` (one of the 36 current runtime feature keys; single source of truth is `RUNTIME_FEATURE_KEYS` in `src/app/runtimeConfig.ts`)

**Default**: `'tauri'` in Tauri environment, `'mock'` in browser

**Rollback**: Set `config.features.historySearch = 'mock'` to revert to Mock implementation. FTS tables remain readable (additive schema).

## Commands

- `history_search_search(workspace_path, query, conversation_id?, cursor?, limit?)` → `HistorySearchPageDto`
- `history_search_load_segment(workspace_path, locator, radius?)` → `HistoryMessageSegmentDto`

Both registered in `generate_handler!` and initialized in `AppState`.

## Known Divergences from Mock

| Aspect | Mock | Tauri | Status |
|---|---|---|---|
| Matching | case-insensitive substring | FTS5 trigram MATCH | Acceptable (fuzzy match is feature) |
| Sort | DESC by createdAt, sequence | ORDER BY rank | Acceptable (relevance is feature) |
| Snippet | 112-char centered window | FTS snippet() ~28 tokens | Acceptable (minor visual diff) |
| Empty query | Controller short-circuits | N/A (store never receives empty) | Parity (handled upstream) |

## Security

- **Workspace isolation**: `workspace_path_key(workspacePath)` produces the code-owned `cwd_key` used by every search query
- **Query injection**: FTS MATCH uses bound parameters (`?`)
- **Secret leakage**: FTS doesn't index sensitive fields
- **Policy changes**: Only adds `TauriHistorySearchService` to compositionImports allowlist

## References

- Contract: `src/contracts/HistorySearchService.ts`
- Domain: `src/domain/historySearch.ts`
- Mock: `src/services/MockHistorySearchService.ts`
- Store: `src-tauri/src/services/history_search/store.rs`
- Migrations: `src-tauri/src/db/migrations/chat_history/004_chathistory_fts.sql`, `005_chathistory_segment_fts.sql`, `012_workspace_cwd_key.sql`, `013_conversation_catalog.sql`, `014_chathistory_message_fts_cwd_key.sql`
- Research: `.trellis/tasks/07-26-history-search-slice/research/history-search-baseline.md`
