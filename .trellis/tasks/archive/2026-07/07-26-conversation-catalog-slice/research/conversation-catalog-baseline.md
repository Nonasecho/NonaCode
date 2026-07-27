# Research: Conversation Catalog Vertical Slice Baseline (Task 1.1.1)

- **Query**: Baseline for real SQLite-backed `conversationCatalog` implementation
- **Scope**: internal
- **Date**: 2026-07-26

## 1. Contract

`src/contracts/ConversationCatalogService.ts:13-21` — interface `ConversationCatalogService`:

| Method | Input | Output |
|---|---|---|
| `list` | `ConversationListInput` | `Promise<ConversationPage>` |
| `select` | `ConversationScopedInput` | `Promise<ConversationSummary>` |
| `create` | `CreateConversationInput` | `Promise<ConversationSummary>` |
| `rename` | `RenameConversationInput` | `Promise<ConversationSummary>` |
| `delete` | `ConversationScopedInput` | `Promise<ConversationDeleteResult>` |
| `setPinned` | `SetConversationPinnedInput` | `Promise<ConversationSummary>` |
| `setShared` | `SetConversationSharedInput` | `Promise<ConversationSummary>` |

## 2. Domain (`src/domain/conversation.ts`)

- `ConversationShareState = 'private' | 'shared'` (line 1).
- `ConversationSummary` (lines 3-13): `id, workspacePath, title, preview, createdAt, updatedAt` (ISO strings), `pinned: boolean`, `unreadCount: number`, `shareState`.
- `ConversationListInput` (15-19): `workspacePath`, `cursor?: string | null`, `limit?: number`.
- `ConversationPage` (21-27): `workspacePath`, `items: ConversationSummary[]`, `activeConversationId: string | null`, `nextCursor: string | null`, `total: number`.
- `ConversationScopedInput` (29-32): `workspacePath`, `conversationId`. `CreateConversationInput` (34-37): `workspacePath`, `title?`. `RenameConversationInput` (39-41) adds `title`; `SetConversationPinnedInput` (43-45) adds `pinned: boolean`; `SetConversationSharedInput` (47-49) adds `shared: boolean`.
- `ConversationDeleteResult` (51-54): `removedConversationId`, `activeConversationId: string | null`.
- **Sort order** `sortConversationSummaries` (56-63): pinned first; then `updatedAt` DESC (string compare); tiebreak `id` ASC (`localeCompare`). Real impl SQL equivalent: `ORDER BY pinned DESC, updated_at DESC, id ASC`.
- Input factory helpers at lines 65-106 (`conversationListInput`, `conversationScopedInput`, `createConversationInput`, `renameConversationInput`, `setConversationPinnedInput`, `setConversationSharedInput`).
- No revision/optimistic-concurrency field exists anywhere in this domain.

## 3. Mock Behavior (`src/services/MockConversationCatalogService.ts`)

Standalone in-memory catalog: `Map<workspacePath, ConversationStoreFixture>` (line 31). It does NOT share any chat-message store; no other service reads its data except `MockCronRunService` (see §8).

- **Constants**: `DEFAULT_PAGE_SIZE = 4`, `MAX_PAGE_SIZE = 50` (lines 27-28).
- **list** (49-71): validates workspacePath non-empty (`requireText`, VALIDATION_ERROR "workspace path is required"); `limit` must be integer 1..50 else `AppError('VALIDATION_ERROR', 'Conversation page limit must be between 1 and 50')`; **cursor is a stringified numeric offset** — `parseCursor` (173-181) accepts `undefined/null → 0`, otherwise must match `/^\d+$/` else `VALIDATION_ERROR 'Conversation cursor is invalid'`; if `offset > sorted.length` → `VALIDATION_ERROR 'Conversation cursor is outside the current catalog'`. Returns page with `nextCursor = String(offset+items.length)` when more remain else `null`, `total = sorted.length`, plus current `activeConversationId`.
- **select** (73-79): finds conversation (else `AppError('NOT_FOUND', 'Conversation not found: <id>')`), sets it active, **resets `unreadCount = 0`**.
- **create** (81-91): title defaults to `DEFAULT_CONVERSATION_TITLE` ('新建会话') when `undefined`, but explicit empty title is a VALIDATION_ERROR; new row: `preview = '从这里开始新的工作记录'`, `createdAt=updatedAt=now`, `pinned=false`, `unreadCount=0`, `shareState='private'`; becomes active. Unknown workspacePath silently gets an empty store (`ensureStore`, 136-144) — no error.
- **rename** (93-99): requires non-empty title; bumps `updatedAt`.
- **delete** (101-112): removes row; if it was active, new active = first item of re-sorted remainder or `null`; returns `ConversationDeleteResult`.
- **setPinned** (114-120) / **setShared** (122-128): set flag / `shareState = shared ? 'shared' : 'private'`; both bump `updatedAt`. All identifiers/ids trimmed via `requireText` (165-171).
- **ScenarioRuntime usage** `prepare()` (130-134): `runtime.logEvent(op)` → `runtime.maybeThrow(op)` → `runtime.delay(ms)`. Event names: `conversation.list|select|create|rename|delete` and **`conversation.pin` / `conversation.share`** (not setPinned/setShared). Delays: list 50, select 35, create 60, rename/delete 45, pin/share 40.
- Test `src/services/MockConversationCatalogService.test.ts:120` asserts `runtime.getEvents()).toEqual(['conversation.rename'])` — Mock-only test; Tauri impl needs its own transport tests instead.
- **Fixtures** (`src/mocks/fixtures/conversationFixtures.ts`): 3 workspaces — `/mock/workspace` (5 conversations, one pinned, one `shareState:'shared'`, active `conversation-architecture`), `/home/user/projects/posix-project` (1), `D:\\code\\WindowsProject` (empty, active null). Helper factories at lines 103-150.
- Errors use `AppError` from `src/shared/types` with codes `VALIDATION_ERROR`, `NOT_FOUND`.

## 4. DB Schema (chat_history DB)

Migrations `src-tauri/src/db/migrations/chat_history/`, registered in `src-tauri/src/db/migrations/mod.rs:3-18` (`chat_history_migrations()`, 12 entries; test at mod.rs:53 asserts `user_version == 12`). **Next free migration number: 013.**

- `001_chathistory.sql` — `chatHistory(id TEXT PK, title NOT NULL, provider_id NOT NULL, model NOT NULL, session_id, cwd, context_meta_json, active_segment_index INT DEFAULT 0, total_segment_count INT DEFAULT 0, total_message_count INT DEFAULT 0, is_pinned INT DEFAULT 0, pinned_at TEXT, created_at NOT NULL, updated_at NOT NULL)`; index `idx_chatHistory_cwd_updated_at (cwd, updated_at DESC)`.
- `002_chathistory_segment.sql` — `chatHistorySegment(conversation_id, segment_index, segment_id, summary_json, messages_json, message_count, created_at, updated_at)` PK `(conversation_id, segment_index)`, `FOREIGN KEY conversation_id REFERENCES chatHistory(id) ON DELETE CASCADE`.
- `003_chathistory_share.sql` — `chatHistoryShare(conversation_id PK, share_token NOT NULL UNIQUE, shared_at NOT NULL, expires_at, FK → chatHistory ON DELETE CASCADE)`. **Share semantics = presence of a row here**, not a chatHistory column.
- `004/005` FTS tables `chatHistoryMessageFts`, `chatHistorySegmentFts` (mod.rs test inserts show columns; FTS rows are NOT FK-cascaded — deletion needs explicit handling if the impl writes FTS; catalog delete currently would only cascade segment + share).
- `006-009` subagent tables (`subagentRun.parent_conversation_id` intentionally has **no** FK to chatHistory — see mod.rs:146-158).
- `012_workspace_cwd_key.sql` — adds `chatHistory.cwd_key TEXT` + index `idx_chatHistory_cwd_key_updated_at (cwd_key, updated_at DESC)` (and same for pipeline_ledger).
- **Missing vs domain**: no `preview`, `unread_count` columns; pin exists as `is_pinned`/`pinned_at`; share exists as chatHistoryShare row. `provider_id`/`model`/`title` are NOT NULL — create must supply values. Delete cascade needs `PRAGMA foreign_keys = ON` (tests enable it; verify `AppDatabase` connection settings in `src-tauri/src/db/`).
- `cwd` stores display path; `cwd_key` stores normalized key. `services/workspace/store.rs:361-425` `reconcile_fact_path_keys` backfills `cwd_key` from `cwd` for chatHistory + pipeline_ledger rows on `list_projects` (store.rs:89).

## 5. Rust Patterns to Copy

- **Store**: `src-tauri/src/services/ledger/store.rs` — struct holding `database_path` (25-27); `Serialize` DTO structs (29-75); every mutation opens `conn.transaction()` with `.context(...)`, validates via `require_non_empty` / `ensure_allowed` → `ServiceError::validation`, `updated == 0` → `ServiceError::not_found` (e.g. finish_pipeline 241-273). `create_pipeline` (88-132): `workspace_path_key(cwd)?` computed at write time and stored in `cwd_key` (line 96, 115-121); id = `Uuid::new_v4()`, `now_iso()` timestamps. Read path `query_active_pipelines` (325-403): optional cwd → `workspace_path_key` → `WHERE ... AND p.cwd_key = ?1`, `ORDER BY created_at DESC LIMIT 50`.
- **ServiceError** (`src-tauri/src/services/error.rs`): variants `Validation { field }`, `NotFound { resource }`, `Conflict { resource }` (per commands/error.rs:96-100).
- **Commands**: `src-tauri/src/commands/workspace.rs` — thin `#[tauri::command]` fns returning `CommandResult<T>`, body = lock guard (`lock_workspace`, 62-70, `Mutex<()>` in AppState) + one store call + `CommandError::from_anyhow("op_name", error)`.
- **CommandError** (`src-tauri/src/commands/error.rs`): codes `VALIDATION_ERROR|NOT_FOUND|CONFLICT|PERMISSION_DENIED|IO_ERROR|UNKNOWN_ERROR` (SCREAMING_SNAKE_CASE, 8-17); envelope `{code, message, context}` camelCase (19-26); `classify` (91-122): ServiceError → typed; io PermissionDenied → permission_denied; other io / rusqlite → io; else internal. No source text leaks.
- **Registration**: `src-tauri/src/lib.rs:55-70` `generate_handler![...]` (14 commands today); `AppState` (22-29) holds `db: AppDatabase`, stores, `workspace_guard`. New store would be constructed in `run()` like `PipelineLedgerStore::new(db.chat_history_path())` (line 39). Commands module: `src-tauri/src/commands/mod.rs`.

## 6. TS Boundary Patterns

- **IPC DTOs**: `src/adapters/tauri/ipc/workspace.ts` — plain interfaces, camelCase fields (`lastOpenedAt` etc.), args interfaces `extends Record<string, unknown>`.
- **Mapper**: `src/adapters/tauri/mappers/workspaceMapper.ts` — validates `unknown` via helpers, enum arrays with `as const satisfies readonly X[]` (line 15-16), per-item context strings.
- **Validation helpers**: `src/adapters/tauri/mappers/validation.ts` — `expectRecord/expectString/expectNumber/expectNullableString/expectArray/expectValueArray/expectEnum/invalidEnum`; failures throw `AppError('IPC_ERROR', ...)`. Note: no `expectBoolean` helper exists yet (would be needed for `pinned`).
- **Service**: `src/services/TauriWorkspaceService.ts` — `invoke<Dto>(command, args)` → mapper → catch `AppError.fromUnknown(error, 'IPC_ERROR')` (line 32-41).
- **Tests**: `src/services/TauriServices.test.ts` — `vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))`; asserts exact command name + camelCase args (e.g. lines 91-106 `expectedWorkspacePath`, `stagesSnapshotJson`), mapper failure → `IPC_ERROR` (152-157), structured backend errors preserved (`PERMISSION_DENIED`/`NOT_FOUND`/`CONFLICT`, 168-218), legacy string rejection compat (159-166). Payload fixtures in `src/test/tauriPayloadFixtures.ts`.
- Rust side serializes snake_case struct fields by default (PipelineRecord etc. are snake_case wire — mapped in TS mappers); ipc-convention: NEW DTOs should be camelCase (add `#[serde(rename_all = "camelCase")]` on new Rust DTOs; error envelope already camelCase).

## 7. Feature Routing (Task 0.6.1 procedure)

Spec: `.trellis/spec/backend/feature-routing.md` (steps 1-6 at lines 21-32; all in one change or `pnpm check:security` fails):

1. `src/app/runtimeConfig.ts`: add `conversationCatalog` to the **inline TypeLiteral** `RuntimeConfig.features` (lines 46-50) — the gate's `collectRuntimeFeatureKeys` (`scripts/security-capability-gate.mjs:50-63`) AST-parses exactly `interface RuntimeConfig { features: { ... } }`; also add to `RUNTIME_FEATURE_KEYS` (lines 27-31) and `createDefaultRuntimeConfig` features construction (lines 107-111, `satisfies Record<RuntimeFeatureKey, DataSource>`).
2. `scripts/security-capability-policy.json`: `tauri.runtimeFeatureKeys` (line 21, currently `["health","pipeline","workspace"]`) and `tauri.compositionImports` (lines 22-27) must gain `conversationCatalog` / `TauriConversationCatalogService`. Gate checks set equality (gate.mjs:243-248).
3. `src/app/createAppServices.ts`: currently `const conversationCatalogService = new MockConversationCatalogService(runtime)` at line 170, returned as slot `conversationCatalog` at line 275. Replace with one lazy ternary `isMock(config.features.conversationCatalog) ? new Mock... : new Tauri...`. Gate's composition inventory (gate.mjs:88-124) only maps slots whose binding resolves to a direct `NewExpression` variable declaration — conversationCatalog is not one of the 11 gated high-risk slots, so the ternary form used by health/pipeline/workspace is fine. Tauri import path must contain `/Tauri` to be inventoried (gate.mjs:74).
4. Tests: `runtimeConfig.test.ts`, `createAppServices.test.ts` (existing assertions at createAppServices.test.ts:84,139 expect `MockConversationCatalogService` — must be updated for routing), `App.test.tsx:41` asserts mock constructor name in browser env.
5. Run `pnpm check:security`, `pnpm test --run`, `pnpm build`.

## 8. Frontend Consumers

- `src/app/createAppServices.ts:104` — slot type `conversationCatalog: ConversationCatalogService`.
- `src/app/AppShell.tsx:386-387` — `new ConversationCatalogController(services.conversationCatalog)`.
- `src/features/conversations/ConversationCatalogController.ts` — wraps every call in `runScoped` (61-82): throws `AppError('VALIDATION_ERROR', 'Conversation request is outside the active workspace')` if `input.workspacePath !== activeWorkspacePath`; stale-epoch responses/errors return `null` (workspace-switch race guard). So the service always receives the active workspace's path.
- `src/services/MockCronRunService.ts:50,85-89` — injects a `ConversationCatalogService` (defaults to a fresh `MockConversationCatalogService`) and calls `create`/`select` for cron runs; behavior parity matters here too.
- Tests: `src/app/AppShell.test.tsx:1178-1183` spies on all mutation methods; `src/app/createAppServices.test.ts:84,139` and `src/App.test.tsx:41` assert Mock instance; `src/services/MockConversationCatalogService.test.ts` covers Mock semantics incl. `runtime.getEvents()` (line 120).

## 9. workspace/cwd Scoping

- Mock keys stores by the raw `workspacePath` string (trimmed only). Real impl must scope by `cwd_key`.
- `src-tauri/src/services/workspace/path.rs`: `workspace_path_key(raw)` (69-71) = `normalize_observed_path().path_key`; `normalize_observed_path` (56-67) requires absolute path (`ServiceError::validation("path", ...)`, 73-88), canonicalizes when the dir exists, strips `\\?\`/`\\?\UNC\` prefixes, backslash-normalizes and trims trailing separators on Windows (107-155), lowercases on Windows / identity on POSIX (157-167). Windows variants `E:\A`, `e:/a/`, `\\?\E:\A` share one key (test 176-183).
- Ledger precedent: store `cwd` (display) + `cwd_key` (normalized) at insert (ledger/store.rs:95-121); filter reads by `cwd_key` (330-334). WorkspaceStore reconciles stale `cwd_key`s on list (workspace/store.rs:83-89, 361-425) and already touches `chatHistory.cwd_key` (410-413).
- `WorkspaceStore` keeps `workspace_project.path_key` unique (config DB) and `resolve_active_workspace` (workspace/store.rs:263) yields the active project; catalog rows live in the chat_history DB keyed by `cwd_key` only (no FK across DBs).

## Caveats / Not Found

- No Tauri implementation, IPC DTO, mapper, or Rust command exists yet for conversations; no `expectBoolean` mapper helper.
- Domain has no revision/optimistic-concurrency field; delete result carries new active id — "active conversation" is currently Mock/in-memory state; the real impl needs a persistence decision (no `active_conversation` column exists; `workspace_state` table in config DB is workspace-active, not conversation-active — not inspected in depth).
- `chatHistory` lacks `preview`/`unread_count` columns and requires NOT NULL `provider_id`/`model`; a migration (013) or defaulting strategy is needed.
- FTS tables are not FK-cascaded; delete cascade covers `chatHistorySegment` + `chatHistoryShare` only.
- Whether `AppDatabase` connections enable `PRAGMA foreign_keys` was not verified (`src-tauri/src/db/mod.rs` not read in full).
