# Memory Browser Contract

## 1. Scope / Trigger

This contract applies when changing the Y01 Memory domain models, read service,
fixtures/store, controller, hook, view, Sidebar route, or AppShell composition.

Y01 is a deterministic, read-only, Mock-only browser. It combines global Memory
with project Memory owned by the active workspace and supports list, intersecting
filters, bounded search, cursor pagination, detail reads, and relationship
tracing. It does not own Memory mutation, Organizer/quota/history, extraction,
persistence, Markdown files, SQLite/FTS, Rust, Tauri IPC, Chat history, context
compaction, or Pipeline Ledger records.

The ownership chain is:

```text
MemoryBrowserView
  -> useMemoryBrowserState
    -> MemoryBrowserController
      -> MemoryBrowserService
        -> MockMemoryBrowserService
          -> MockMemoryStore
            -> deterministic Memory fixtures
```

## 2. Signatures

The replaceable public port is read-only:

```typescript
export interface MemoryBrowserService {
  browse(input: MemoryBrowseInput): Promise<MemoryBrowsePage>;
  read(input: MemoryReadInput): Promise<MemoryDetail>;
}
```

The AppShell-owned hook is:

```typescript
useMemoryBrowserState(
  service: MemoryBrowserService,
  workspacePath: string | null,
  active: boolean,
): MemoryBrowserState
```

`MemoryBrowserState` exposes draft/committed query, scope/type filters, the
detached page, `loading`, `loadingMore`, retained browse error/retry state,
selection, detached detail, independent detail loading/error/retry state, and
typed commands for search/filter/clear/refresh/pagination/selection/relation
navigation/retry. `AppServices.memoryBrowser` is always a
`MockMemoryBrowserService` until a real backend contract is approved.

The stable domain values are:

```typescript
type MemoryScope = 'global' | 'project';
type MemoryType = 'user' | 'feedback' | 'project' | 'reference' | 'daily';
type MemoryConfidence = 'low' | 'medium' | 'high';
type MemoryRelationKind = 'supersedes' | 'conflicts-with';
type MemoryScopeFilter = 'all' | MemoryScope;
type MemoryTypeFilter = 'all' | MemoryType;
```

## 3. Contracts

### Browse Input and Result

- `workspacePath` is a non-empty, trimmed opaque identity up to 512 characters.
- `query` is normalized by trimming, collapsing whitespace, and deterministic
  case folding; it is at most 200 characters.
- Scope and type filters intersect. `all` is a filter value, not a stored scope
  or type.
- `cursor` is `null` or a non-negative decimal offset. `limit` is 1-50 and
  defaults to 20.
- Results echo workspace, normalized query, and both filters. Items are unique,
  visible in the requested workspace, filter-compatible, detached, and stably
  ordered.
- A current result contains no more than `input.limit` items. Its next cursor is
  exactly `offset + items.length` while more results exist, otherwise `null`.
  A non-final page cannot be empty or return a non-advancing cursor.
- Search checks slug, description, aliases, body, and source quote with
  deterministic case-insensitive containment. A search result has one bounded
  plain-text match field/excerpt; unfiltered results have `match: null`.

### Workspace Visibility

```typescript
visible = memory.scope === 'global'
  || memory.workspacePath === requestedWorkspacePath;
```

Project Memory from another workspace is never listed or read. A statically
`available` relation must be visible everywhere its source is visible:

- global -> global is allowed;
- project -> global is allowed;
- project -> project is allowed only inside the same workspace;
- global -> project is forbidden because another workspace could see the source
  but not open the target.

Unavailable targets use `availability: 'missing'` and `targetId: null`. They stay
visible in detail and never become an enabled navigation control.

### State and Race Semantics

- AppShell mounts the hook above view routing. Temporary navigation cancels
  visible requests but keeps same-workspace query, filters, page, selection, and
  detail. Returning refreshes the committed intent.
- Workspace or service identity replacement increments the service epoch,
  cancels controller epochs, clears every projection/ref/pending/error/retry
  value synchronously, and loads the replacement scope only when active.
- A new browse invalidates the prior browse and detail read. A new detail read
  invalidates only the previous detail read. Stale success and stale failure
  both resolve as ignored UI work.
- A failed initial browse exposes focused retry. A failed refresh retains a
  valid prior page and exact retry input. Detail failure never removes the list.
- `loadingMore` distinguishes append pagination from first-page replacement.
  Pagination locks Load More; search, filters, and clear remain able to submit a
  newer intent that invalidates the older request. Repeated replace refresh is
  locked while a replace request is pending.
- `MockMemoryBrowserService.reset()` is a store/test primitive that advances the
  generation and rejects in-flight store reads. Application-level scenario reset
  must rebuild AppServices and replace `memoryBrowser` identity so mounted React
  state observes and clears the reset. `ScenarioRuntime.reset()` alone is not a
  UI-state notification mechanism.

### View Contract

- Memory is a first-class expanded and collapsed Sidebar destination.
- The view is a bounded master/detail work surface with local list/detail scroll,
  `min-width: 0`, and `min-height: 0`; root horizontal overflow is forbidden.
- Filter catalogs and labels come from `src/domain/memory.ts`, never JSX-owned
  business arrays or translated-string comparisons.
- Rows are buttons with `role="option"`, `aria-selected`, one roving tab stop,
  visible focus, and ArrowUp/ArrowDown/Home/End navigation. Native button
  Enter/Space activation selects the row.
- Scope, type, confidence, evidence, aliases, body, timestamps, and separate
  supersedes/conflict groups render as plain text. Search excerpts never use
  injected HTML.
- The view contains no write, update, delete, accept, resolve, Organizer, quota,
  clear-store, persistence, or host-execution control.

## 4. Validation & Error Matrix

| Condition | Boundary | Required result |
|---|---|---|
| Invalid workspace/query/filter/cursor/limit | Domain input factory | `AppError('VALIDATION_ERROR', ...)` before service work |
| Malformed fixture, duplicate ID/slug, inconsistent available relation | `MockMemoryStore` construction | Throw before exposing the store |
| Cursor exceeds filtered total | `MockMemoryStore.browse` | `VALIDATION_ERROR`; store unchanged |
| Page echo, visibility, filters, limit, progress, or next cursor mismatches input | `MemoryBrowserController` | `AppError('IPC_ERROR', ...)` for the current request |
| Detail ID or workspace visibility mismatches input | `MemoryBrowserController` | `AppError('IPC_ERROR', ...)` |
| Entry not visible in requested workspace | `MockMemoryStore.read` | `AppError('NOT_FOUND', ...)` |
| Older browse/read succeeds or fails | Controller/hook epoch or token check | Return/commit `null` behavior; no current UI mutation |
| Initial browse fails | Hook/view | No page; focused error and exact retry |
| Refresh browse fails after success | Hook/view | Retain page; inline alert and exact retry |
| Detail fails | Hook/view | Keep list; independent detail alert/retry |
| Workspace/service identity changes | Hook effect | Clear page, intent, selection, detail, pending, errors, and retry before replacement load |

Error UI may render the typed error string but must choose retained/initial/retry
behavior from typed state, never by parsing message text.

## 5. Good / Base / Bad Cases

- Good: `/mock/workspace` returns global plus only its six project entries;
  intersecting `project + reference + 检索边界` returns the matching project
  reference with `field: 'alias'` and a bounded plain-text excerpt.
- Good: a newer search is submitted while Load More is pending. The older append
  completion is ignored and the new first page becomes current.
- Base: an unfiltered workspace with no fixtures returns `{ items: [], total: 0,
  nextCursor: null }` and renders a true empty-store state.
- Base: a relation with `availability: 'missing'` renders its slug/description and
  an unavailable marker without calling `read`.
- Bad: returning `nextCursor: null` after two of nine results for a first-page
  limit of two. The controller rejects this as `IPC_ERROR`.
- Bad: marking global -> workspace-project as `available`. Fixture loading rejects
  it because the target is not visible in every source scope.
- Bad: resetting only `ScenarioRuntime` and expecting mounted Memory state to
  clear. Replace the injected service composition for application reset.

## 6. Tests Required

- Domain tests: normalization, labels, match fields/excerpts, validation, clone,
  merge, cursor bounds, and malformed objects.
- Fixture/store tests: every scope/type/confidence, global + active-project
  projection, cross-workspace exclusion, filter intersection, multilingual
  search, stable pagination, missing/available relations, detached reads, reset,
  empty store, inconsistent/cross-visibility relation rejection.
- Service tests: cloned inputs/results, scenario event/error/delay behavior, and
  reset generation invalidating pending work.
- Controller tests: active-workspace guard, newest browse/read wins, browse
  invalidates detail, malformed echoes/detail/pagination become `IPC_ERROR`,
  detached values, cancel, and workspace replacement.
- Hook tests: initial list/detail, filters/search/clear, preserved visible
  selection, pagination append, initial/retained browse failure, detail retry,
  navigation persistence, workspace isolation, service replacement, unmount
  cleanup, and stale success/failure suppression. Assert reset of
  draft/committed intent, retries, errors, pending flags, selection, and detail.
- Component tests: all async/empty/error states, domain catalogs, read-only detail,
  available/missing relations, retained detail, loading locks, row click and
  ArrowUp/ArrowDown/Home/End focus, local overflow classes, and no mutation UI.
- AppShell tests: expanded/collapsed navigation, same-workspace restoration,
  workspace replacement, injected service replacement, current replacement
  service calls, and no unrelated mutation calls.
- Final gates: hardcoding, TypeScript, full Vitest, production build, task
  validation, diff check, Tauri debug no-bundle, and fresh-browser 1440x900 plus
  1024x768 geometry/interaction evidence.

## 7. Wrong vs Correct

### Wrong

```typescript
// UI owns storage-like fixtures and accepts any service cursor.
const entries = [{ scope: 'project', database_row_id: 1 }];
setPage(await service.browse(input));
```

This leaks a backend shape into React, bypasses workspace/filter/pagination
correspondence, and lets stale or malformed results become current.

### Correct

```typescript
const result = await controller.browse(createMemoryBrowseInput(
  workspacePath,
  committedQuery,
  scopeFilter,
  typeFilter,
));

if (result !== null && requestIsCurrent) {
  setPage(result); // validated, detached, and scope-corresponding
}
```

React consumes the typed service/controller boundary, while fixtures, visibility,
matching, pagination, validation, and cancellation stay with their owners.
