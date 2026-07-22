# Design: Mock Memory Browser

## 1. Architecture and Boundaries

Y01 follows the existing frontend flow:

```text
MemoryView
  -> useMemoryBrowserState
    -> MemoryBrowserController
      -> MemoryBrowserService
        -> MockMemoryBrowserService
          -> MockMemoryStore
            -> deterministic memory fixtures + scenario runtime
```

`AppShell` owns the mounted hook and passes the active workspace path into it.
The view consumes only domain DTOs and typed callbacks. There is no Tauri
fallback, IPC mapper, database DTO, filesystem read, or React-owned fixture.

The canonical Y01 data is separate from health Memory counts, Chat context
source summaries, History Search, and Pipeline Ledger. Those consumers can use
a future real backend independently; Y01 does not synchronize or mutate them.

## 2. Domain Contract

`src/domain/memory.ts` owns:

- `MemoryScope`: `global | project`.
- `MemoryType`: `user | feedback | project | reference | daily`.
- `MemoryConfidence`: `low | medium | high`, plus explicit evidence/downgrade
  presentation fields rather than implicit string parsing.
- typed scope/type filter values and domain-owned option catalogs.
- `MemorySummary`, `MemoryMatch`, `MemoryRelation`, `MemoryDetail`,
  `MemoryBrowseInput`, `MemoryBrowsePage`, and `MemoryReadInput`.
- bounds, normalization, comparison, cloning, validation, excerpt, and
  presentation helpers.

Summary identity uses a stable opaque `id` plus the user-visible `slug`.
Project entries carry a workspace path internally for scoping; global entries
carry no project path. `MemoryDetail` adds full body, reasoning, aliases, and
typed relation references. A relation includes its kind, target identity/slug,
display description when known, and availability, so a missing target remains
representable.

Browse input includes workspace path, committed query, scope/type filters,
cursor, and bounded limit. Browse output echoes normalized filters, contains a
stable page, total, and next cursor. Search matches expose exactly one bounded
plain-text excerpt plus the matched field; UI never inserts match HTML.

## 3. Fixture, Store, and Service

Fixtures provide fixed IDs/timestamps and cover:

- global and per-workspace project records;
- every Memory type and confidence level;
- long multilingual text, aliases, optional evidence/reasoning;
- supersedes and conflict chains, an available relation, and a missing target;
- a workspace with no project entries and a completely empty fixture set.

`MockMemoryStore` owns immutable source snapshots and returns detached clones.
It performs workspace visibility, filter intersection, deterministic matching,
stable relevance/update ordering, cursor pagination, detail lookup, and reset.
No write operation is exposed.

`MockMemoryBrowserService` composes the store with the deterministic scenario
runtime. Browse and read use separate operation keys so delay/failure/late
result behavior is independently injectable. Service output is validated before
crossing the public boundary.

## 4. Controller and Async Semantics

`MemoryBrowserController` owns the active workspace and independent browse/read
epochs. It validates and clones inputs before calling the service and validates
and clones outputs before returning them.

- Workspace change increments both epochs and makes all prior results stale.
- A new browse invalidates prior browse and read requests.
- A new detail read invalidates only the prior detail read.
- `cancelBrowse`, `cancelRead`, and `cancelAll` suppress both late success and
  late failure by returning `null`.
- A scope mismatch throws a typed validation error before service invocation.
- Result workspace/filter echoes, pagination, identities, and detail target are
  checked at the boundary.

## 5. Hook State

`useMemoryBrowserState` is mounted at AppShell scope. It separates draft query
from committed query and stores active filters, page, selection/detail,
independent loading/error state, retained-data state, and retry metadata.

- Initial activation loads the unfiltered first page.
- Submit/filter/clear starts a new browse. If valid prior data exists, a failure
  retains it and reports a background error; initial failure shows a focused
  retry state.
- A successful page keeps the selected entry when still visible; otherwise it
  selects the first item and loads detail. No result clears detail.
- Relation navigation can load an available target even when it is outside the
  current filtered page.
- Refresh preserves committed intent and valid selection where possible.
- Workspace or service identity replacement immediately clears all state,
  cancels controller epochs, and loads the new workspace.
- Hook-local symbols/service epochs prevent stale callbacks from committing
  after a React effect cleanup even when a service ignores cancellation.

## 6. UI Composition

Memory becomes a first-class `AppView` and Sidebar icon destination. The active
surface is a full-height work panel, not a marketing or nested-card layout.

The top toolbar contains search, scope filter, type filter, clear, and refresh.
Below it, a bounded responsive master/detail grid provides:

- an accessible selectable result list with count, metadata, match excerpt,
  initial/retained error, loading, empty-store, and no-result states;
- a locally scrolling detail pane with body, evidence, aliases, confidence,
  timestamps, and separate conflict/supersedes relation groups;
- independent detail loading/error/retry and missing-target states;
- roving keyboard selection with Arrow keys, Home/End, and Enter, plus visible
  focus and `aria-live` status messages.

At narrow supported widths, tracks remain bounded and text wraps locally. Both
panes use `min-width: 0`, `min-height: 0`, and local scroll so the document root
does not overflow.

## 7. Error and Reset Matrix

| Boundary | Initial failure | Retained failure | Stale result | Reset/replacement |
|---|---|---|---|---|
| Browse | focused error + retry | keep page + inline retry | ignore success/failure | clear page, intent, pending, errors |
| Detail | list remains + detail retry | keep prior detail only for same ID | ignore success/failure | clear selection/detail |
| Workspace | explicit unavailable/empty state | n/a | old workspace ignored | load global + new project view |
| Relation target | missing reference stays visible | n/a | older target ignored | clear with detail |

Errors use the existing typed `AppError` surface. UI chooses retry behavior from
typed state and never parses service error text.

## 8. Compatibility and Trade-offs

- The frontend contract models user-visible behavior, not SQLite rows. A future
  Tauri adapter can map body files/index metadata without changing the view.
- Deterministic substring/token matching is sufficient to verify UI search
  behavior. Implementing BM25/trigram in JavaScript would add false parity and
  unnecessary complexity.
- Y01 includes relationship reading because it is part of understanding an
  entry, but it exposes no accept/resolve action; those remain Y02.
- No shared global state library is introduced. AppShell ownership matches
  current feature conventions and supports navigation persistence.

## 9. Rollback

Y01 is one frontend feature commit. Rollback removes the Memory AppView,
AppServices field, domain/service/mock/feature files, tests, and Memory spec.
No storage, Rust, IPC, package, or migration rollback is required.
