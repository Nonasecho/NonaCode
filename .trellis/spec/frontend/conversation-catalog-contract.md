# Conversation Catalog Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code lists or mutates workspace conversations, renders the left-sidebar catalog, or builds C02/C03 features on conversation identity. C01 is Mock-first: no Rust command, SQLite schema, or real sharing backend exists yet.

## 2. Signatures

```typescript
interface ConversationCatalogService {
  list(input: ConversationListInput): Promise<ConversationPage>;
  select(input: ConversationScopedInput): Promise<ConversationSummary>;
  create(input: CreateConversationInput): Promise<ConversationSummary>;
  rename(input: RenameConversationInput): Promise<ConversationSummary>;
  delete(input: ConversationScopedInput): Promise<ConversationDeleteResult>;
  setPinned(input: SetConversationPinnedInput): Promise<ConversationSummary>;
  setShared(input: SetConversationSharedInput): Promise<ConversationSummary>;
}
```

`ConversationSummary` contains `id`, `workspacePath`, `title`, `preview`, `createdAt`, `updatedAt`, `pinned`, `unreadCount`, and `shareState`. `ConversationPage` additionally contains `activeConversationId`, `nextCursor`, and `total`.

## 3. Contracts

- Conversation identity is scoped by `workspacePath` plus `conversationId`; stores and active selection never cross workspace boundaries.
- Domain values are camelCase and detached copies. Components do not construct storage/transport objects.
- List order is pinned first, then `updatedAt` descending, then ID for deterministic ties.
- Cursor values are opaque to UI. The Mock adapter currently encodes an offset string and returns `nextCursor: null` at the end.
- Create selects the new conversation. Select clears unread count. Deleting the active conversation selects the first item in the sorted remainder or `null` when empty.
- Rename, pin, share, create, and delete can change order or count. AppShell refreshes page one after these mutations instead of patching a stale paginated array.
- `ConversationCatalogController` rejects paths outside the active workspace and returns `null` for stale fulfilled or rejected requests after an epoch/path change.
- Mock business objects and factory functions stay in `src/mocks/fixtures/conversationFixtures.ts`; adding hardcoding baseline entries is not allowed.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Empty workspace path, conversation ID, or rename title | `AppError` with `VALIDATION_ERROR` |
| Cursor is not a non-negative integer string | `VALIDATION_ERROR` |
| Page limit is outside 1-50 | `VALIDATION_ERROR` |
| Cursor offset exceeds current catalog size | `VALIDATION_ERROR` |
| Conversation is absent in the requested workspace | `NOT_FOUND` |
| Runtime injects an operation error | Original stable `AppError`; store remains unchanged |
| Controller path differs from active workspace | `VALIDATION_ERROR`; service is not called |
| Workspace/epoch changes while request is pending | Controller resolves `null`; AppShell state is untouched |

## 5. Good / Base / Bad Cases

- Good: list page loads for the active workspace, pinned items lead, a mutation succeeds, and page one refreshes with the new total/cursor.
- Base: a workspace has no fixture rows; list returns an explicit empty page and creation establishes its active conversation.
- Bad: a previous workspace list or mutation resolves after selection changes; the controller drops both success and failure.
- Bad: a paginated list is patched locally after delete or pin; the old cursor can skip/repeat records. Refresh page one instead.
- Bad: a mutation throws after error injection; the visible catalog is retained and retry remains available.

## 6. Tests Required

- Mock service: ordering, multi-page cursor progression, empty workspace, isolation, all seven operations, deterministic event log, reset, validation, injected failure, and active-delete fallback.
- Controller: active-path validation, stale success, stale failure, stale mutation, and delegation.
- Panel: loading/empty/error/retry, create/refresh/load-more controls, keyboard rename, selection, pin/share/delete menu actions, accessible names, and long-title truncation.
- AppShell: composition uses `MockConversationCatalogService`, initial catalog renders, create selects the new row, and Workspace/Pipeline surfaces remain intact.
- Full gates: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, plus desktop screenshots at 1440x900 and 1024x768.

## 7. Wrong vs Correct

Wrong: inline business objects and local pagination patches in UI.

```typescript
setConversations((items) => items.filter((item) => item.id !== deletedId));
setCursor(previousCursor);
```

Correct: use typed input factories/controller, then refresh the first page after ordering/count mutations.

```typescript
await controller.delete(conversationScopedInput(workspacePath, conversationId));
await refreshConversations(workspacePath);
```
