# History Search Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code searches workspace message history, filters by conversation, applies paginated results, or navigates through a message locator. C02 is Mock-first and searches user messages only; no Rust FTS or storage contract exists yet.

## 2. Signatures

```typescript
interface HistorySearchService {
  search(input: HistorySearchInput): Promise<HistorySearchPage>;
  loadSegment(input: LoadHistorySegmentInput): Promise<HistoryMessageSegment>;
}
```

```text
HistorySearchInput:
  workspacePath, query, conversationId?, cursor?, limit?

HistorySearchResult:
  messageId, conversationId, conversationTitle, role='user', createdAt,
  snippet { text, matchStart, matchEnd },
  locator { conversationId, messageId, sequence }

LoadHistorySegmentInput:
  workspacePath, locator, radius?
```

## 3. Contracts

- Normalize surrounding query whitespace before service invocation. Blank queries return an empty page from the controller and never call the service.
- Filter `workspacePath`, `role === 'user'`, optional `conversationId`, and query match before pagination. Assistant matches must not consume cursor slots.
- Search is deterministic case-insensitive substring matching. Snippet range is `[matchStart, matchEnd)` relative to returned snippet text.
- UI treats cursor as opaque. The Mock adapter uses a non-negative offset string and returns `null` at the final page.
- Locator identity is the tuple `(workspacePath, conversationId, messageId, sequence)`. Segment loading validates all fields and must include `targetMessageId` in the returned messages.
- Loaded context may include assistant messages even though search results cannot; after C03, locator content uses the shared safe rich-message renderer without changing user-only search eligibility.
- In app composition, search reads the shared `MockChatMessageStore` on every request. C04 accepted user messages are immediately searchable/locatable; the published `/mock/workspace` `adapter` baseline remains six results before runtime sends.
- `HistorySearchController` uses separate search and locator epochs. Query/filter changes call `cancelSearch()` immediately, clear visible old results, then debounce 250 ms.
- Stale success/failure returns `null`. A stale request must not stop the loading state owned by a newer request.
- AppShell closes search and clears located context on workspace change; successful locate activates the C01 conversation before rendering the segment.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Blank query at controller | Empty page; service call count unchanged |
| Blank workspace/query in Mock service | `AppError` with `VALIDATION_ERROR` |
| Empty explicit conversation filter | `VALIDATION_ERROR` |
| Cursor is not a non-negative integer string | `VALIDATION_ERROR` |
| Limit outside 1-50 | `VALIDATION_ERROR` |
| Cursor exceeds filtered result count | `VALIDATION_ERROR` |
| Radius outside 0-10 | `VALIDATION_ERROR` |
| Locator tuple does not identify a message | `NOT_FOUND` |
| Request workspace differs from controller active path | `VALIDATION_ERROR`; service is not called |
| Search/query/filter/workspace epoch changes in flight | Resolve `null`; old results/error/loading completion is ignored |
| Runtime injected error | Preserve current app catalog/Pipeline/workspace; panel exposes retry |

## 5. Good / Base / Bad Cases

- Good: a debounced user-only query returns page one, load more appends a non-overlapping page, and locator opens the original segment with highlight/live feedback.
- Base: a valid query has no user matches; return an explicit empty page with `total=0` and `nextCursor=null`.
- Bad: assistant content matches the term but user content does not; return no result rather than filtering after pagination.
- Bad: query or conversation filter changes while an earlier request is pending; clear old results immediately and drop the late response/error.
- Bad: locator points to the right message ID but wrong sequence/workspace/conversation; reject it instead of loading approximate context.

## 6. Tests Required

- Mock service: user/assistant same-term exclusion, role-before-pagination, conversation/workspace filters, cursor progression, snippet range, locator context, validation, and injected errors/events.
- Controller: blank no-call, active-path rejection, stale success, stale failure, cancellation, and stale locator.
- Panel: 250 ms debounce, immediate old-result clearing, filter reset, load-more append, error/retry, locator selection, clear, close button, and Escape.
- Locator: scroll invocation, target highlight timeout, rich user/assistant context through `ChatMessageContent`, live status, and close action.
- AppShell: open from AppHeader, locate search result, synchronize active C01 conversation, close back to the active C03 transcript, and preserve Workspace/Pipeline surfaces.
- C04 integration: accepted user message appears in search/locator from the shared store while assistant eligibility and the pre-send six-result `adapter` baseline remain unchanged.
- Full gates and Playwright screenshots at 1440x900 and 1024x768 for both search and locator states.

## 7. Wrong vs Correct

Wrong: paginate all matching roles, then hide assistant rows in UI.

```typescript
const page = allMatches.slice(offset, offset + limit);
return page.filter((message) => message.role === 'user');
```

Correct: filter the contract-approved role before calculating total/cursor.

```typescript
const userMatches = messages
  .filter((message) => message.role === 'user')
  .filter((message) => matchesQuery(message, query));
return paginate(userMatches, cursor, limit);
```
