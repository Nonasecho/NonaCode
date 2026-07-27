# Research: Chat Transcript Vertical Slice Baseline (Task 1.2.1)

- **Query**: Baseline for implementing real SQLite-backed `chatTranscript` slot (`listMessages`) reading `chatHistorySegment.messages_json`
- **Scope**: internal
- **Date**: 2026-07-26

## 1. Contract

`src/contracts/ChatTranscriptService.ts` (5 lines total):

```typescript
export interface ChatTranscriptService {
  listMessages(input: ChatTranscriptInput): Promise<ChatTranscriptPage>;
}
```

Single method. Types come from `src/domain/chatTranscript.ts`.

## 2. Domain

`src/domain/chatTranscript.ts`:

- `ChatMessageRole = 'user' | 'assistant'` (line 3).
- `ChatMessage` (lines 5-14): `{ id, workspacePath, conversationId, role, content: string, createdAt: string, sequence: number, assistant?: ChatAssistantResponseSnapshot }`. Content is a plain markdown string — there are NO structured content parts.
- `ChatTranscriptInput` (lines 16-21): `{ workspacePath, conversationId, cursor?: string | null, limit?: number }`.
- `ChatTranscriptPage` (lines 23-29): `{ workspacePath, conversationId, items: ChatMessage[], olderCursor: string | null, total: number }`. Note the field is `olderCursor` (backward pagination), unlike conversation's `nextCursor`.
- Helpers: `chatTranscriptInput(...)` factory (line 31), `cloneChatMessage` (line 40, deep-clones `assistant`).

Assistant metadata `ChatAssistantResponseSnapshot` is in `src/domain/chatStreaming.ts:22-36`: `{ triggerMessageId, runId, attempt, status: ChatAssistantResponseStatus, thinking, modelId, modeId: ChatComposerModeId, usage: ChatAssistantUsage | null, startedAt, updatedAt, endedAt: string | null, error: string | null, toolCalls?: ChatToolCallSnapshot[] }`. Statuses (lines 5-13): pending/thinking/streaming/awaitingApproval/toolRunning/completed/stopped/failed. `ChatAssistantUsage` (lines 15-20): inputTokens/outputTokens/totalTokens/elapsedMs. Tool call snapshot lives in `src/domain/chatTools.ts` (`ChatToolCallSnapshot`, plus invariants `chatToolCallsMatchOwner` / `chatToolCallsFollow`).

Error codes used throughout: `AppError('VALIDATION_ERROR', ...)` from services/mocks; controller throws `AppError('IPC_ERROR', ...)` on invalid pages; Tauri adapters wrap invoke errors as `AppError.fromUnknown(error, 'IPC_ERROR')`.

## 3. Mock behavior

`src/services/MockChatTranscriptService.ts`:

- Constants: `DEFAULT_PAGE_SIZE = 8`, `MAX_PAGE_SIZE = 50` (lines 10-11).
- `listMessages` (lines 19-41):
  1. `prepare()` → `runtime.logEvent('chat.listMessages')`, `runtime.maybeThrow('chat.listMessages')`, `runtime.delay(65)` (lines 43-47).
  2. Trims/validates workspacePath + conversationId (`VALIDATION_ERROR` "<field> is required", lines 50-56).
  3. limit default 8; must be integer in 1..=50 else `VALIDATION_ERROR` "Chat transcript limit must be between 1 and 50" (lines 23-26).
  4. Scope filter by exact `workspacePath` + `conversationId` string equality; sort by `sequence` asc then `createdAt.localeCompare` tiebreak (lines 28-30).
  5. **Cursor = exclusive end index into the sorted scoped array** (backward pagination): no cursor → `end = total`; cursor must match `/^\d+$/` else `VALIDATION_ERROR` "Chat transcript cursor is invalid"; `end > total` → `VALIDATION_ERROR` "Chat transcript cursor is outside the current conversation" (lines 58-70). `start = max(0, end - limit)`; returns `slice(start, end)` in ascending order; `olderCursor = start > 0 ? String(start) : null`; `total = scopedMessages.length` (lines 31-40).
  6. **Unknown conversation / empty conversation is NOT an error**: it returns an empty page (`items: []`, `olderCursor: null`, `total: 0`).

`src/mocks/chatMessageStore.ts` (`MockChatMessageStore`, implements `ChatMessageStore extends ChatMessageSource`):

- `ChatMessageSource` = read side: `listMessages(): ChatMessage[]` (flat clone of ALL messages across workspaces/conversations) + `getMessage(workspacePath, conversationId, messageId)` (lines 6-9).
- Write side (`nextSequence`, `append`, `replaceAssistantMessage`, `reset`, lines 11-16) enforces: unique id, per-(workspace, conversation) sequence contiguous from 1, assistant/user metadata invariants, assistant identity/attempt/toolCall transition rules (lines 46-107), assistant must reference an earlier user trigger in the same scope (lines 114-140).
- Seeded from `chatMessageFixture` (`src/mocks/fixtures/chatTranscriptFixtures.ts:3-93`): 22 messages across 6 conversations — 12 in `('/mock/workspace', 'conversation-architecture')` (markdown, math, mermaid, image content), plus `conversation-untracked-file` (3), `conversation-pipeline` (3), `conversation-test-gate` (2), `conversation-long-title` (1), and 2 in POSIX workspace `('/home/user/projects/posix-project', 'conversation-posix-notes')`. Fixture messages have no `assistant` snapshots. `createChatTranscriptPageFixture` (lines 95-109) builds the page shape.

**Sharing** — `src/app/createAppServices.ts:148` creates ONE `MockChatMessageStore` per composition, passed to: `MockHistorySearchService` (line 174), `MockChatTranscriptService` (line 175), `MockChatComposerService` (lines 176-180), `MockChatStreamingService` (line 181, also serves `chatToolApproval`), `MockChatContextService` (lines 184-188). Task 1.2.1 must NOT break this sharing: composer sendMessage → streaming startResponse → transcript listMessages / historySearch round-trips are asserted in `createAppServices.test.ts` (C04 shared-store test at lines ~660-736: `transcript.items.at(-2)` = sent message, `.at(-1)` = streamed assistant message) and in the cron handoff test (lines 440-459: handoff writes a user message via composer, then `services.chatTranscript.listMessages` with limit 50 must contain it). These tests run with `dataSource: 'mock'`, so keeping the Mock path intact preserves them. The real Tauri transcript only needs read parity for data present in SQLite.

## 4. DB reality

`src-tauri/src/db/migrations/chat_history/002_chathistory_segment.sql`:

```sql
chatHistorySegment (
  conversation_id TEXT NOT NULL,           -- FK chatHistory(id) ON DELETE CASCADE
  segment_index INTEGER NOT NULL,
  segment_id TEXT NOT NULL,
  summary_json TEXT,                       -- nullable
  messages_json TEXT NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (conversation_id, segment_index),
  UNIQUE (conversation_id, segment_id)
)
-- idx: (conversation_id, updated_at DESC)
```

`chatHistory` (001_chathistory.sql) has `active_segment_index INTEGER NOT NULL DEFAULT 0`, `total_segment_count INTEGER NOT NULL DEFAULT 0`, `total_message_count INTEGER NOT NULL DEFAULT 0` (lines 9-11) plus `cwd`, `cwd_key` (012), `preview`/`unread_count` (013). **No code reads or maintains `total_message_count`/`active_segment_index`/`total_segment_count` today** — the conversation store `create` (store.rs:200-214) doesn't set them (defaults 0), and grep finds no other reader/writer. They are currently NOT meaningful; segment ordering is `segment_index`.

**No producer of `messages_json` exists.** Grep for `messages_json` across the repo hits only: the DDL (002, and `subagentRunSegment` in 008), migration test inserts in `src-tauri/src/db/migrations/mod.rs:166-172` (raw literal, `'[]'`-style test payloads), and conversation delete-cascade test insert `store.rs:804-809` (`messages_json = '[]'`). No Rust or TS code defines a persisted message JSON schema. **Task 1.2.1 must define the persisted message JSON schema for reading; the real writer arrives with Task 5.1.1** (per BACKEND_ROADMAP.md line 642: `chatTranscript` is "Mock-only, shared chat message store, Task 1.2.1").

`chatHistoryFtsSegmentIndex` (004_chathistory_fts.sql:16-23): `(conversation_id, segment_index) PK, segment_updated_at, conversation_updated_at, indexed_at` — a reindex bookkeeping table. `chatHistoryMessageFts` (004:1-14, fts5 trigram): unindexed conversation_id/segment_index/segment_id/message_index/message_id/role/created_at/updated_at + indexed title/cwd/body. `chatHistorySegmentFts` (005): conversation_id/segment_index/segment_id UNINDEXED + title/cwd/body + timestamps.

## 5. Existing pattern to copy (conversation slice, Task 1.1.1)

- **Store** `src-tauri/src/services/conversation/store.rs`:
  - Struct holds only `database_path`; methods take `&Connection`/`&mut Connection` (lines 26-28, 73-79). Constants `DEFAULT_PAGE_SIZE`/`MAX_PAGE_SIZE` at lines 11-12 (conversation uses default 4; transcript Mock uses 8).
  - `Serialize` DTOs with `#[serde(rename_all = "camelCase")]` (lines 30-59) so IPC payloads arrive camelCase.
  - Validation helpers `require_workspace_path`/`require_conversation_id` (lines 398-416) returning `ServiceError::validation(field, msg)`; `parse_cursor` ASCII-digit check + out-of-range mapping (lines 418-434); `not_found` helper (436-441); `ensure_conversation_exists` scoped by `cwd_key` (443-460).
  - **Workspace scoping**: `workspace_path_key(workspace_path)` from `crate::services::workspace::path` (store.rs:9, 92) — `src-tauri/src/services/workspace/path.rs:69-71`, normalizes absolute path (canonicalize if dir exists) → platform path key; Windows variant test at store.rs:918-926 proves case/slash-insensitive matching. All queries filter `WHERE c.cwd_key = ?1`.
  - Mock-parity comments citing exact Mock semantics (lines 16-19, 425-426). Cursor validation errors mirror Mock messages verbatim.
  - In-file `#[cfg(test)]` tests using `Connection::open_in_memory()` + `chat_history_migrations().to_latest` (lines 527-532), covering pagination, validation, workspace isolation, cascade.
- **Command** `src-tauri/src/commands/conversation.rs`: thin `#[tauri::command]` fns, snake_case args (`workspace_path`, `cursor: Option<String>`, `limit: Option<i64>`), `state.db.with_chat_history(|conn| store.list(...))` (read) / `with_chat_history_mut` (write), `CommandError::from_anyhow("conversation_list", error)` (lines 11-26). Store instance lives on `AppState` (`state.conversation_store`).
- **IPC DTO types** `src/adapters/tauri/ipc/conversation.ts`: camelCase interfaces mirroring Rust serde output + `...IpcArgs extends Record<string, unknown>` arg shapes.
- **Mapper** `src/adapters/tauri/mappers/conversationMapper.ts`: `expectRecord/expectString/expectNumber/expectNullableString/expectArray/expectEnum` from `./validation` with context strings (`'conversation page item ${index}'`).
- **Service** `src/services/TauriConversationCatalogService.ts`: `invoke('conversation_list', { workspacePath, cursor: input.cursor ?? null, limit: input.limit ?? null })` → mapper; catch → `AppError.fromUnknown(error, 'IPC_ERROR')`.
- **Transport tests** `src/services/TauriServices.test.ts` (`describe('Tauri service transport boundaries')`, line 30): mocks `@tauri-apps/api/core` invoke, asserts exact command name + arg payload (lines 239-256) and error context passthrough (lines 335-341).

## 6. Frontend consumers

- `ChatTranscriptController` (`src/features/chat/ChatTranscriptController.ts`): scope guard (`setActiveScope`, throws `VALIDATION_ERROR` "Chat transcript request is outside the active scope"), epoch-based stale-drop, and `validatePage` (lines 67-91) which enforces on EVERY page: items match input scope, unique identities, **strictly increasing `sequence`**, and `total >= items.length`; violation → `AppError('IPC_ERROR', 'Chat transcript service returned an invalid page')`. A Tauri implementation must satisfy these invariants.
- `ChatTranscriptPanel` (`src/features/chat/ChatTranscriptPanel.tsx`): initial load with no cursor/limit (line 71), older-page load passes `page.olderCursor` (line 164).
- AppShell wiring: `src/app/AppShell.tsx:393-395` (`new ChatTranscriptController(services.chatTranscript)`), scope reset at 1842, panel at 3515-3517.
- Tests touching `services.chatTranscript` (all Mock-composed today): `AppShell.test.tsx:3281,3301,3328` (direct listMessages), 3414/3549 (spies); `createAppServices.test.ts:446` (cron handoff → transcript contains handoff user message, limit 50) and :720 (C04 shared store: composer + streaming output visible in transcript); `App.test.tsx:43` asserts constructor name `'MockChatTranscriptService'` (must be updated if browser default changes — but browser fallback keeps Mock, so likely only the tauri-flagged cases change). Once `chatTranscript` is feature-routed, `createAppServices.test.ts:84,144`-style instance assertions and the mixed/fallback cases must include the 5th key; the composition object literal at `createAppServices.ts:280` stays.

## 7. Feature routing (current: 4 keys)

- `src/app/runtimeConfig.ts:27-32`: `RUNTIME_FEATURE_KEYS = ['health', 'pipeline', 'workspace', 'conversationCatalog'] as const satisfies readonly (keyof RuntimeConfig['features'])[]`; inline features literal at 47-52; default construction at 109-114 with `satisfies Record<RuntimeFeatureKey, DataSource>`.
- Policy `scripts/security-capability-policy.json:21-28`: `runtimeFeatureKeys` (4, sorted) and `compositionImports` (5 Tauri classes incl. `TauriPlatformPort`).
- Spec `.trellis/spec/backend/feature-routing.md` "Adding A New Feature Key" (lines 21-30), 6 steps to do in ONE change: (1) inline features literal (keep TypeLiteral — the gate AST-parses it), (2) `RUNTIME_FEATURE_KEYS` + `createDefaultRuntimeConfig`, (3) policy `runtimeFeatureKeys` + new `TauriChatTranscriptService` in `compositionImports`, (4) one lazy ternary `isMock(config.features.chatTranscript) ? new Mock... : new Tauri...` in `createAppServices.ts` (currently line 175 is unconditional Mock), (5) tests in `runtimeConfig.test.ts` (key consistency test at line 134) / `createAppServices.test.ts` / `App.test.tsx`, (6) `pnpm check:security` + tests + build. `chatTranscript` is not a gated high-risk slot, so no NewExpression-form constraint beyond the ternary convention.
- Note: config literals in many existing tests spell out all feature keys explicitly (e.g. `createAppServices.test.ts:467`) — adding a 5th key to the inline type makes those object literals fail tsc until updated (features is a full Record in `RuntimeConfig`, only `RuntimeConfigOverrides.features` is Partial).

## 8. Open decisions to flag

1. **Persisted message JSON schema** — nothing defines `messages_json` content today. This task must define the read schema (presumably a JSON array of message objects mirroring `ChatMessage` minus workspace/conversation scope, with optional assistant snapshot) and document that the only producers until Task 5.1.1 are test fixtures / the 1.4.1 integration-gate fixture writer ("创建会话 -> 写入 fixture -> transcript/search", roadmap line 245). Snake_case vs camelCase inside the JSON blob is an open choice (segment rows use snake_case columns; IPC DTOs use camelCase via serde).
2. **Corrupt/empty segment handling** — roadmap acceptance (line 228): "顺序、cursor、空/损坏 segment、workspace isolation 有覆盖". Mock has no corrupt-data path; behavior for unparsable `messages_json` (error vs skip) and for a conversation with zero segments (Mock returns empty page, total 0 — no error) must be decided. Mock precedent: unknown/empty conversation → empty page, not NOT_FOUND; conversation store precedent: unknown workspace list → empty catalog (store.rs:688-693).
3. **Cursor design** — Mock cursor is a numeric exclusive-end index over the whole per-conversation message sequence (backward pagination, `olderCursor`), while `messages_json` groups messages into segments. The real store must flatten segment messages in `segment_index` asc + intra-segment order to reproduce global `sequence` ordering, or map the numeric cursor onto (segment_index, message_index). Mock error strings to mirror: "Chat transcript cursor is invalid" / "Chat transcript cursor is outside the current conversation" / "Chat transcript limit must be between 1 and 50". Also `message_count` per segment could support cursor math but no code maintains it yet.
4. **`total_message_count`/`active_segment_index` on chatHistory** — currently dead (always 0); deciding whether 1.2.1 reads them for `total` (unsafe, unmaintained) or computes total from segments is open; computing from segment rows matches current DB reality.

## Related Specs

- `.trellis/spec/backend/feature-routing.md` — feature key addition procedure
- `.trellis/tasks/archive/2026-07/07-26-conversation-catalog-slice/` — prior slice's PRD/design/research (same pattern)
- `BACKEND_ROADMAP.md:222-229` — Task 1.2.1 definition; line 642 service-slot matrix; line 49 shared message state note

## Caveats / Not Found

- No `TauriChatTranscriptService`, no `chat_transcript`/`transcript` Rust module or command exists yet (verified by grep) — greenfield except the pattern.
- No producer/consumer of `summary_json` either; `chatHistorySegmentFts`/`chatHistoryFtsSegmentIndex` are only touched by migration tests and conversation delete cascade.
