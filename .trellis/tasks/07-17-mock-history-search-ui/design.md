# Design: Mock History Search and Navigation

## Boundaries

```text
AppHeader -> HistorySearchPanel -> HistorySearchController -> HistorySearchService
                                                          -> MockHistorySearchService -> typed fixtures
search result -> locator -> loadSegment -> LocatedHistorySegment -> scroll/highlight
```

- `src/domain/historySearch.ts` owns query/page/result, snippet range, locator, message role, and loaded segment DTOs plus input factories.
- `src/contracts/HistorySearchService.ts` exposes `search(input)` and `loadSegment(input)`.
- `src/mocks/fixtures/historySearchFixtures.ts` owns deterministic user/assistant messages aligned to C01 conversation/workspace IDs.
- `src/services/MockHistorySearchService.ts` filters user messages, applies workspace/conversation/query filters, paginates, builds snippets/locators, and loads context segments.
- `src/features/history-search/HistorySearchController.ts` owns active workspace plus independent search/locator epochs; stale success and failure resolve `null`.
- `HistorySearchPanel.tsx` owns debounced query/filter/result UI state and emits a loaded segment when a result is selected.
- `LocatedHistorySegment.tsx` renders only plain message context required for navigation. C03 will replace this renderer without changing locator/service DTOs.
- `AppShell.tsx` composes the Mock service/controller, opens the panel from AppHeader, switches the center from welcome to located context, and synchronizes the selected conversation.

## Search Contract

```text
search({ workspacePath, query, conversationId?, cursor?, limit? }) -> HistorySearchPage
loadSegment({ workspacePath, locator, radius? }) -> HistoryMessageSegment
```

Search normalizes surrounding whitespace, performs deterministic case-insensitive substring matching, excludes non-user roles before pagination, and returns an explicit `[matchStart, matchEnd)` range in `snippet`. The cursor is opaque to UI; the Mock implementation uses an offset string.

Each result includes a locator containing `conversationId`, `messageId`, and `sequence`. Segment loading validates all three fields against the requested workspace and returns messages around the target, including assistant context where present. The target ID must exist in the returned segment.

## Query and Race Handling

The panel waits 250 ms after query/filter changes. Blank normalized queries clear results without invoking the service. Each search increments `searchEpoch`; each locate increments `locatorEpoch`. Workspace changes invalidate both. The panel appends only a current page whose normalized query/filter still match.

Search errors remain in the panel and retry replays the current normalized request. Locator errors do not clear existing catalog/Pipeline/workspace data. Closing the panel invalidates pending search UI application but does not remove an already located segment.

## UI and Accessibility

- AppHeader search button toggles a full-height, max-380px unframed side sheet inside the center workspace.
- Input uses a search icon, clear button, and native conversation select.
- Results are stable-height buttons with conversation title, timestamp, and marked snippet range.
- Load more appends pages; empty/error/loading states keep panel dimensions stable.
- Located segment scrolls the target row into view after render, applies a temporary highlight, and announces the target through `aria-live`.
- At narrow desktop widths, the panel uses the full center width and does not overlap the left/right sidebars.

## Compatibility and Rollback

- C01 Conversation Catalog contract and Mock state remain the source of conversation identity/selection.
- Existing Workspace/Pipeline behavior and the right sidebar are unchanged.
- No Rust, IPC, schema, global state library, or rich-message dependency is added.
- The task rolls back as one C02 feature commit.

## Verification

- Service tests: user-only matching, assistant exclusion, filter, cursor, snippets, locator validation, segment context, injected errors.
- Controller tests: blank query no-call, stale query success/failure, stale locator, workspace validation.
- Panel tests: debounce, filter, loading/empty/error/retry, load more, result selection, keyboard close.
- Locator/AppShell tests: segment render, scroll invocation, temporary highlight/live status, open/close search, selection handoff.
- Full gates and 1440x900/1024x768 screenshots.
