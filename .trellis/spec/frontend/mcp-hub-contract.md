# MCP Hub Frontend Contract

## 1. Scope / Trigger

Use this contract for the M01 MCP Hub catalog surface, its domain/service port,
deterministic Mock fixture/store/service, controller/hook, and AppShell
composition. M01 provides application-scoped browsing, fixture categories,
trimmed search, installation state, and the complete simulated transition
`available -> installing -> installed` for the current application session.

M01 does not create or configure an MCP Server. Server CRUD, enable/disable,
restart, health tests, diagnostics, logs, and `tools/list` belong to M02. It also
adds no registry request, package manager, filesystem/process mutation,
persistence, Tauri/Rust/IPC adapter, Skills, ClawHub, SSH/SFTP, Gateway, or
Remote WebUI behavior.

After M02, an installed entry may expose `Configure Server` as navigation and a
one-shot source intent only. It never submits or auto-creates a Server; available
and installing entries never expose the action. Server source validation reads
the current Hub snapshot through a detached callback, while Hub installation
state remains independent and cannot be mutated by Server CRUD.

## 2. Signatures

```typescript
type McpHubInstallationStatus = 'available' | 'installing' | 'installed';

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
  action: 'install';
  entryId: string;
  expectedRevision: number;
}

interface McpHubInstallResult {
  revision: number;
  entry: McpHubCatalogEntry;
}

interface McpHubService {
  getCapabilities(): McpHubCapabilities;
  browse(input: McpHubBrowseInput): Promise<McpHubBrowseResult>;
  install(input: McpHubInstallInput): Promise<McpHubInstallResult>;
}
```

The domain is camelCase and framework-independent. The capability literals are
exactly Mock scenario, fixture catalog, simulated installation, session-only
persistence, disabled network access, unavailable server management/tool
discovery, bounded-complete pagination, and application scope.

## 3. Contracts

### Catalog and Browse

- Fixtures own stable category/entry IDs, labels, descriptions, membership,
  sort order, names, publishers, summaries, tags, and initial installation
  state. React must not author business arrays or compare translated labels.
- Categories and entries have unique stable IDs and strictly increasing unique
  sort orders. Entries reference only known categories and have unique bounded
  tags/category IDs. Text is non-empty, trimmed, and bounded.
- Search trims and case-folds with the `en-US` locale, then matches only name,
  publisher, summary, and tags. Category matching uses stable IDs. The filters
  compose as an intersection without changing fixture order.
- Every browse result is one complete bounded result: `total === entries.length`,
  `hasMore === false`, and `nextCursor === null`. M01 has no cursor input,
  load-more command, or pagination UI.
- Fixtures, stores, services, controllers, and clone/projection helpers return
  detached objects and nested collections.

### Installation Transaction and Determinism

`MockMcpHubStore` is the canonical session-memory owner. One installation may
run at a time:

```text
log operation -> validate revision/state/generation -> mark installing ->
ScenarioRuntime failure/delay -> revalidate transaction ->
set installedAt -> increment revision exactly once -> return detached result
```

The transient `installing` state is observable without a revision increment.
Success records only `installationStatus: installed` and the
`ScenarioRuntime.isoNow()` timestamp; it creates no Server ID or lifecycle/tool
projection. A current failure rolls the entry back to `available`, preserves the
revision, and allows explicit retry. Reset increments the store generation and
prevents delayed work from committing into replacement state.

`MockMcpHubService` obtains delay, injected errors, operation IDs, timestamps,
and event logging only from `ScenarioRuntime`. Events are operation names only:
`mcpHub.browse` and `mcpHub.install`. They must not contain query text, entry or
category IDs, names, publishers, tags, or error copy.

### Controller, Hook, and AppShell

`McpHubController` owns independent browse/install epochs. It validates input,
suppresses obsolete success and failure, checks result metadata plus actual
entry membership against the requested query/category, and rejects malformed or
non-corresponding current output as `IPC_ERROR`.

`useMcpHubState` is mounted once at AppShell scope and receives
`activeView === 'mcp'`. Search/category/result/install state survives temporary
navigation away and back. Leaving MCP cancels only browse projection; an
accepted installation may finish canonically. Service replacement cancels all
epochs and immediately clears the old projection, filters, pending/error/retry,
and feedback before loading the replacement service.

The hook distinguishes initial loading, background refresh, no-data error,
retained-data error, empty catalog, filtered no-result, install pending, install
failure/retry, and visible success feedback. A current browse failure retains a
prior successful result and labels it as retained; a stale failure changes
nothing. One pending install disables all Install actions.

`createAppServices` creates a fresh `MockMcpHubStore` and
`MockMcpHubService` for every composition. Mock, Tauri, and mixed runtime
configurations all use that Mock boundary until a real adapter is approved.
MCP is one Sidebar AppView with local Hub and Servers sections, not a Tool Dock
surface. Both panels remain mounted for temporary navigation state, while their
services and canonical stores stay separate. Skills is a separate K01
application-scoped Mock library and shares no MCP canonical state.

Search, categories, refresh/retry, cards, and install actions require accessible
names, visible focus, keyboard reachability, and live status semantics. Dynamic
names, publishers, summaries, tags, timestamps, and errors wrap or scroll
locally; the root must not overflow horizontally at 1440x900 or 1024x768.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Invalid ID/text/order/category reference/status/timestamp/revision or inconsistent complete-result metadata | Reject before React consumes the value; fixture construction fails or the current boundary returns `VALIDATION_ERROR` / `IPC_ERROR` as appropriate |
| Unknown category input | `VALIDATION_ERROR`; no state or revision change |
| Stale revision, concurrent install, already installing/installed entry, repeated action, or missing entry | Exactly one operation-name event for a valid service invocation; atomic failure; state and revision remain unchanged |
| Injected current install failure | Roll back `installing -> available`, keep the revision and `installedAt`, expose retry for the same entry |
| Store reset during delayed work | Generation/transaction check rejects commit; replacement fixture remains canonical |
| Browse result metadata or entries do not correspond to the requested query/category | Current controller call rejects as `IPC_ERROR`; no projection update |
| Browse/install resolves after a newer request, navigation cancellation, or service replacement | Controller/hook ignores obsolete success and failure; current UI state remains unchanged |
| Initial browse failure with no result | Focused no-data error and retry |
| Current browse failure after a successful result | Retain the last result, mark it retained, and expose inline retry |

## 5. Good / Base / Bad Cases

- Good: filter by stable category ID, search a publisher/tag, install an
  available entry, observe `installing`, navigate away, return to the installed
  record, and keep every unrelated product service unchanged.
- Good: replace the service while a browse is pending, clear the old query and
  result immediately, then accept only the replacement catalog.
- Base: load the complete fixture catalog, clear a blank search back to the
  current category, and render installed entries as non-action status.
- Bad: put catalog entries in JSX, infer category membership from Chinese copy,
  advertise a real package download, create a Server record, use ambient time or
  timers, add a fake Tauri MCP adapter, or accept a stale result after service
  replacement.

## 6. Tests Required

- Domain/fixture/store tests assert bounds, ordering, category references,
  searchable fields, complete metadata, detached clones, installation
  invariants, one-at-a-time transactions, rollback, reset, revisions, and
  instance isolation.
- Service tests assert operation-only events, runtime delay/error/ID/time,
  observable pending state, rejected-call immutability, retry, detached output,
  and reset during delay.
- Controller/hook tests assert query/category/result correspondence, browse and
  install epochs, stale success/failure, retained data, navigation restoration,
  service replacement, optimistic projection, failure rollback, and retry.
- Component/AppShell/composition tests assert every asynchronous UI state,
  accessible controls, long-content containment, expanded/collapsed navigation,
  always-Mock injection for Mock/Tauri/mixed configurations, installation,
  restoration, service replacement, and unrelated-domain non-interference.
- Run the focused MCP suite, `pnpm check:hardcoding`, `pnpm test --run`,
  `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug
  build, and current-worktree browser checks at 1440x900 and 1024x768.

## 7. Wrong vs Correct

Wrong: make React own catalog data and installation state.

```typescript
const entries = [{ id: 'repo', category: '开发工具', installed: false }];
setEntries(entries.map((entry) => entry.id === id
  ? { ...entry, installed: true }
  : entry));
```

Correct: render validated service output and route the transition through the
revisioned Mock boundary.

```typescript
const input = createMcpHubInstallInput(entry.id, result.revision);
const installed = await controller.install(input);
if (installed) {
  setResult((current) => current
    ? mergeMcpHubInstallResult(current, installed)
    : current);
}
```
