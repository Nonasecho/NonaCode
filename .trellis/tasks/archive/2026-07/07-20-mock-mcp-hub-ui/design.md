# Design: Mock MCP Hub

## Boundaries

M01 replaces the MCP placeholder with one global, session-local catalog surface and one replaceable Mock service boundary:

```text
McpHubView
  -> useMcpHubState
  -> McpHubController
  -> McpHubService
  -> MockMcpHubService
  -> MockMcpHubStore
  -> mcpHubFixtures
```

React owns search/category intent and the visible asynchronous projection. The store owns canonical catalog content, installation state, revision, and reset generation. The service owns ScenarioRuntime delay/error/event behavior. The controller validates correspondence and suppresses stale results. No layer imports Tauri, Rust/IPC/database DTOs, Node process/network APIs, filesystem adapters, remote-service contracts, or package managers.

M01 is global rather than workspace-scoped. Changing workspace, Pipeline, Chat, Files, Git, Settings, Tool Dock, Jobs, Terminal, or Tunnel must not mutate MCP state. M02 will consume installed catalog records later but is not implemented by this task.

## Domain and Service Contract

`src/domain/mcpHub.ts` owns bounded text constants, DTOs, input constructors, validators, clone helpers, search normalization, and presentation-safe status labels.

```typescript
type McpInstallationStatus = 'available' | 'installing' | 'installed';

interface McpHubCategory {
  id: string;
  label: string;
  description: string | null;
}

interface McpHubCatalogEntry {
  id: string;
  name: string;
  publisher: string;
  summary: string;
  tags: string[];
  categoryIds: string[];
  installationStatus: McpInstallationStatus;
  installedAt: string | null;
}

interface McpHubBrowseInput {
  query: string;
  categoryId: string | null;
}

interface McpHubBrowseResult {
  revision: number;
  capabilities: McpHubCapabilities;
  categories: McpHubCategory[];
  entries: McpHubCatalogEntry[];
  normalizedQuery: string;
  categoryId: string | null;
  total: number;
  hasMore: false;
  nextCursor: null;
}

interface McpHubInstallInput {
  entryId: string;
  expectedRevision: number;
}

interface McpHubInstallResult {
  revision: number;
  entry: McpHubCatalogEntry;
}
```

`McpHubCapabilities` identifies a fixture-backed directory, simulated installation, and bounded complete results. It must not advertise real network, package, server-management, or tool-discovery support.

`McpHubService` exposes `browse(input)` and `install(input)`. Browse returns the complete filtered result. Install returns the accepted entry plus the new canonical revision; it never creates a Server. Inputs and outputs are detached and runtime-validated. A Tauri implementation is intentionally absent: Mock, Tauri, and mixed application configurations all receive the Mock service until a real capability is approved.

## Fixtures, Store, and Search

`mcpHubFixtures.ts` owns all original catalog entries, category labels, category membership, canonical order, initial installation states, and optional test factories. Fixtures include enough available and installed entries, categories, multi-category membership, and long content to exercise every state without copying another product's catalog or presentation.

The store preserves fixture order. Search trims the query and performs case-insensitive matching over name, publisher, summary, and tags. Category matching uses stable IDs. Query and category compose as an intersection and never reorder the filtered result. A blank query means category-only browsing; a null category means all categories.

The catalog is intentionally bounded and returned in one result. `total` equals the filtered entry count, `hasMore` is always false, and `nextCursor` is always null. There is no cursor or page-size input, load-more action, or pagination state in M01.

Construction and reset validate positive revision, unique category and entry IDs, non-empty canonical text, unique tags/category IDs, valid category references, deterministic order, timestamp/status correspondence, and complete result metadata. Reads and nested collections are cloned. Each app composition gets an isolated store instance.

## Installation Transaction and Determinism

Installation follows one store-backed transaction:

1. Capture store generation and log one `mcpHub.install` event for the service invocation.
2. Validate the entry ID, expected revision, current `available` state, absence of another installation, and store generation; create an internal ScenarioRuntime operation ID.
3. Mark the entry transiently `installing` without advancing the catalog revision, then apply injected failure behavior and await the ScenarioRuntime delay.
4. Recheck generation and transaction identity.
5. Commit `installed`, set `installedAt` from `ScenarioRuntime.isoNow()`, and advance the catalog revision exactly once.
6. On a current failure, atomically restore `available` with no revision advance. A reset invalidates the old transaction and owns the replacement state.

The transient state makes `installing` observable to the active view and to a concurrent browse while retaining one catalog revision increment for the successful mutation. M01 accepts one installation operation at a time; the hook disables all other Install actions while pending. Direct concurrent, duplicate, stale-revision, already-installing, or already-installed calls return `VALIDATION_ERROR`, retain state/revision, and still leave exactly the one operation-name-only event logged for that service invocation.

An injected current failure restores the entry to `available`, leaves revision and `installedAt` unchanged, and permits retry using the same entry and revision. A successful record contains only `installationStatus: installed` and `installedAt`; it has no Server ID, configuration, lifecycle, diagnostics, or tools projection.

The service captures generation before mutation and checks it after delay, following existing Mock store conventions. Runtime events are limited to `mcpHub.browse` and `mcpHub.install`; they contain no entry names, publishers, tags, query text, IDs, or error copy. Ambient clocks, randomness, timers, network access, and generated business content are forbidden.

## Controller and Hook

`McpHubController` owns independent browse and install epochs. It normalizes/validates inputs before service calls, rejects malformed service results as IPC errors, checks query/category/result correspondence, and accepts only an install result whose entry ID and revision match the request. New browse intent suppresses older browse success and failure. Service replacement cancels both epochs.

Installation is a global session mutation rather than a query mutation. Changing query/category or navigating away does not undo an accepted installation; stale projections are ignored and the current/next browse observes the canonical installed record. Only service replacement/reset invalidates the transaction from the UI's perspective.

`useMcpHubState` is mounted once at AppShell scope so query, category, catalog data, and installation results survive temporary navigation away and back. It creates a stable controller per injected service, clears state on service replacement, and loads only when MCP is active. Leaving MCP cancels browse projection but preserves data and does not cancel a current installation.

The hook exposes draft/committed query, selected category, result, initial/refresh loading, browse error/retry, installing entry ID, install error/retry, and success feedback. It sets the selected entry to `installing` immediately, disables every Install action until completion, then replaces it with the validated installed result or restores it to `available` on current failure.

An initial failure without a prior result renders the no-data error state. A current refresh/filter failure after successful data retains the last successful result, marks it as retained rather than current, and exposes inline retry. Stale errors cannot clear or replace either projection.

Search uses an explicit submit/clear workflow rather than an ambient debounce timer. Category changes commit immediately. Refresh and retry reuse the committed filter.

## AppShell and UI Composition

`createAppServices` adds one `mcpHub` service slot and constructs a fresh `MockMcpHubStore` plus `MockMcpHubService` with the canonical ScenarioRuntime. All-Mock, all-Tauri, and mixed runtime configurations receive this same Mock-only MCP boundary; there is no MCP runtime flag or Tauri adapter. Existing service identities and runtime configuration branches remain unchanged.

AppShell mounts `useMcpHubState(services.mcpHub, activeView === 'mcp')` beside other feature hooks. The render switch sends only `activeView === 'mcp'` to `McpHubView`; `PlaceholderView` narrows to Skills until K01. Existing expanded/collapsed Sidebar routing remains unchanged.

The MCP surface contains:

- A title and explicit Mock/session-only explanation.
- A labelled search form with submit and clear actions.
- Fixture-backed category controls plus a structural `All` filter.
- Result summary, refresh, and current status feedback.
- A responsive catalog list/grid with name, publisher, summary, tags, categories, and installation state/action.
- Distinct initial loading, empty catalog, filtered no-result, retained-data error/retry, installation pending, action failure/retry, and success states.

Installed entries render a non-action status. Installing disables repeated actions and exposes an accessible busy state. All controls have accessible names, visible focus, keyboard reachability, and `aria-live` feedback where state changes without focus movement. Dynamic copy uses local `min-w-0`, wrapping/truncation, and scoped scrolling so 1440x900 and 1024x768 have no root horizontal overflow or shell overlap.

## Compatibility, Testing, and Rollback

Tests proceed domain/fixtures/store/service/controller/hook/component, then service composition and AppShell integration. Race tests cover stale browse success/failure, query/category replacement, service replacement, delayed installation, reset during installation, action failure rollback, and navigation restoration. Non-interference tests capture unrelated service/store state before and after MCP operations.

The executable spec is `.trellis/spec/frontend/mcp-hub-contract.md`; only the frontend index and directly affected directory/component/hook/state/type-safety guidance may be synchronized. The hardcoding guard must remain at zero new and zero stale findings.

Rollback is the single M01 feature commit. The feature creates no durable data, network package, server configuration, process, filesystem artifact, IPC command, database row, or external cleanup obligation.
