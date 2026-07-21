# MCP Server Management Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code reads or mutates Mock MCP Server
configurations, controls their simulated lifecycle, records connection tests or
diagnostics, discovers `tools/list` definitions, links an installed MCP Hub
entry, or changes the Hub/Servers workspace integration.

M02 is application-scoped, session-only, deterministic, and Mock-first. It adds
no real MCP transport, process, package manager, filesystem/config write,
credential persistence, network request, Tauri/Rust/IPC command, database, SSH,
Gateway, Remote WebUI, or remote workspace behavior. `tools/list` is discovery
metadata only and never invokes a C06 chat tool.

## 2. Signatures

```typescript
type McpServerTransportKind = 'stdio' | 'streamable-http' | 'sse';
type McpServerLifecycleStatus =
  | 'disabled'
  | 'enabling'
  | 'running'
  | 'disabling'
  | 'restarting'
  | 'error';
type McpServerHealthStatus = 'untested' | 'healthy' | 'unhealthy';

type McpServerConfiguredValueChange =
  | { name: string; action: 'set'; value: string }
  | { name: string; action: 'keep' };

type McpServerTransport =
  | {
      kind: 'stdio';
      command: string;
      arguments: string[];
      workingDirectory: string | null;
      environment: McpServerConfiguredValue[];
    }
  | {
      kind: 'streamable-http' | 'sse';
      url: string;
      headers: McpServerConfiguredValue[];
    };

interface McpServerSnapshot {
  catalogRevision: number;
  capabilities: McpServerCapabilities;
  installedSources: McpServerSourceOption[];
  servers: McpServer[];
}

interface McpServerService {
  getCapabilities(): McpServerCapabilities;
  load(): Promise<McpServerSnapshot>;
  create(input: McpServerCreateInput): Promise<McpServerCreateResult>;
  update(input: McpServerUpdateInput): Promise<McpServerUpdateResult>;
  delete(input: McpServerDeleteInput): Promise<McpServerDeleteResult>;
  enable(input: McpServerEnableInput): Promise<McpServerEnableResult>;
  disable(input: McpServerDisableInput): Promise<McpServerDisableResult>;
  restart(input: McpServerRestartInput): Promise<McpServerRestartResult>;
  testConnection(input: McpServerTestConnectionInput): Promise<McpServerTestConnectionResult>;
  diagnose(input: McpServerDiagnoseInput): Promise<McpServerDiagnoseResult>;
  listTools(input: McpServerListToolsInput): Promise<McpServerToolsResult>;
}
```

Create and delete carry `expectedCatalogRevision`; delete also carries the
target `expectedServerRevision`. Every other existing-target operation carries
only `expectedServerRevision`. Canonical mutation results echo their action and
target. `McpServerToolsResult` echoes `serverId`, `serverRevision`, and
`toolsRevision`, and is one bounded complete result with `total === tools.length`,
`hasMore === false`, and `nextCursor === null`.

Capabilities are exact literals: Mock scenario adapter, session-only
persistence, three transports, simulated mutations/lifecycle/connection tests,
fixture diagnostics/tool discovery, disabled tool/host execution and network
access, and application scope.

## 3. Contracts

### Canonical ownership and composition

- `src/domain/mcpServer.ts` owns bounds, discriminated DTOs, complete validation,
  cloning, input factories, legal-action helpers, merge logic, presentation
  labels/tones, retry projection, and request/result correspondence.
- `src/domain/mcpServerForm.ts` owns the UI-neutral create/edit form model and its
  conversion to a validated domain draft. `src/shared/mcpServerState.ts` owns
  pure tools/target-operation state factories and the typed hook-state assembly;
  neither file performs I/O or owns canonical Server data.
- `MockMcpServerStore` owns canonical Server state, catalog and Server revisions,
  fixture diagnostic/tool catalogs, reset generation, one membership lock, and
  one target lock per Server ID. Fixtures, stores, services, controllers, and
  projections return detached nested values.
- Every `createAppServices` call creates one fresh `MockMcpHubStore` and one
  fresh `MockMcpServerStore`. The Server store receives only
  `() => mcpHubStore.read()` and projects currently installed entries on every
  relevant read or completion. It cannot mutate Hub state.
- Mock, Tauri, and mixed composition modes inject `MockMcpServerService` until a
  real adapter is separately approved.

### Revisions, transactions, and runtime

- `catalogRevision` changes exactly once for accepted create/delete membership
  changes. Each Server has an independent revision advanced exactly once for an
  accepted update, lifecycle completion, test receipt, or diagnostic report.
  `tools/list` changes no canonical revision.
- Create/delete serialize membership. Delete also acquires the target lock.
  Different Server IDs may operate concurrently; a second operation for the same
  ID fails atomically.
- Lifecycle begin writes an observable `enabling | disabling | restarting`
  status without a revision increment. Current success advances once; current
  failure rolls back the matching transaction. Reset or transaction mismatch
  prevents delayed work from committing into replacement state.
- Every structurally valid service call logs exactly one operation-name-only
  event before business checks: `mcpServer.load`, `create`, `update`, `delete`,
  `enable`, `disable`, `restart`, `test`, `diagnose`, or `listTools`. Invalid
  input shape logs no event. IDs, time, delay, injected failure, reset generation,
  and operation events come only from `ScenarioRuntime`.

### Configuration and sensitive values

- Canonical configuration is exactly one transport branch. `stdio` owns command,
  arguments, optional working directory, and environment metadata; HTTP/SSE own
  URL and header metadata. Fields from another branch are invalid.
- Environment/header values are transient mutation input only. Canonical state
  stores name, `configured | needs-attention`, and `updatedAt`. A raw value,
  suffix, digest, or masked derivative must never enter fixtures, snapshots,
  results, runtime events, errors, notifications, generic retry, persisted files,
  or post-success DOM.
- Create accepts only `set`. Update may use `keep` only for an existing unchanged
  configured name. Omitting an existing name removes it. Secret-bearing
  create/update drafts remain component-local for explicit resubmission and are
  never generic retry input. Only delete/enable/disable/restart are retriable
  canonical inputs.
- An optional `sourceEntryId` must resolve, both before and after delay, to the
  same currently installed Hub entry with a non-null installation timestamp.
  Hub install and Server CRUD remain independent.

### Lifecycle, checks, diagnostics, and tools

| Action | Legal source | Accepted result |
|---|---|---|
| create | valid draft + current catalog revision | append one disabled Server |
| update | disabled + current Server revision | replace config and clear health/test/diagnostics |
| delete | disabled + current catalog/Server revisions | remove one Server |
| enable | disabled or error | running, health invalidated |
| disable | running or error | disabled |
| restart | running | running with a new restart timestamp and invalidated health |
| test | disabled, running, or error | healthy/unhealthy receipt as data |
| diagnose | disabled, running, or error | bounded fixture report |
| tools/list | running + unchanged revision/status | detached bounded definitions |

Connection-test unhealthy outcomes and diagnostic warnings/failures are accepted
business data. Injected runtime/service failures are retryable errors. A
configuration or lifecycle change invalidates prior health/check projections as
defined by the domain. A stale `tools/list` completion yields no new result;
hook-local prior tools may remain visible as retained/stale data.

Tool definitions have stable unique IDs, names, and order plus a restricted
object input schema. Discovery never constructs `ChatToolCallSnapshot`, requests
approval, appends a transcript row, executes a tool, or changes the turn queue.

### Controller, hook, and MCP workspace

- `McpServerController` owns load, catalog, and per-Server epochs. It suppresses
  obsolete success/failure, then validates complete output and request/result
  correspondence before returning a detached value. Malformed current output is
  `IPC_ERROR`.
- `useMcpServerState` stays mounted at AppShell scope. It owns the detached
  snapshot, stable selection, initial/retained load errors, catalog pending,
  per-Server pending/error/safe retry, delete-confirmation intent, selected tools,
  source intent, success feedback, and `draftResetVersion`.
- Leaving the Servers panel cancels visible projections but not an already
  accepted canonical Mock operation. Returning reloads canonical state. Service
  replacement cancels all epochs, clears old projection/selection/pending/error/
  retry/tools/source intent immediately, and increments `draftResetVersion`.
- `McpServerManagementView` owns create/edit fields and detail-tab state. Drafts
  survive Hub/Servers and temporary AppView switches because both MCP panels stay
  mounted. A service replacement clears them; selection replacement closes only
  a mismatched edit form. Success clears authored data, failure retains it.
- An installed Hub card may call `requestCreateForSource(entryId)` and then open
  Servers. The view consumes that one-shot intent into a preselected create form.
  The action never submits or creates a Server automatically, and available or
  installing Hub entries never expose it.
- Delete awaits `PlatformPort.confirm`; cancellation calls no M02 service and
  starts no pending state. Controls have accessible names, visible focus,
  keyboard submission/cancel paths, tabs with arrow-key focus, and live status or
  alert semantics. Dynamic content wraps or scrolls locally at 1440x900 and
  1024x768 without root overflow or shell overlap.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Invalid ID, text, URL, command, ordering, transport branch, configured-value change, timestamp, capability, diagnostic, tool, or schema | `VALIDATION_ERROR`; no event for malformed service input and no canonical commit |
| Unknown Server or source | `NOT_FOUND` for a missing Server; invalid source fails atomically |
| Stale catalog/Server revision | `VALIDATION_ERROR`; refresh before resubmission |
| Create uses `keep`, or update keeps an absent/renamed value | `VALIDATION_ERROR`; component draft remains local |
| Source is available/installing, lacks `installedAt`, or changes during delay | `VALIDATION_ERROR`; Hub and Server stores remain unchanged |
| Update/delete while enabled, restart while not running, or tools/list while not running | `VALIDATION_ERROR` |
| Same-target operation or delete/target race | Later call is rejected; current transaction remains authoritative |
| Reset, deletion, selection, navigation, or service replacement makes a callback obsolete | No replacement projection update or delayed stale commit |
| Business unhealthy/failing check | Accepted typed result, not a thrown service failure |
| Current service output has wrong action/target/revision/content | Controller `IPC_ERROR` |
| Create/update service failure | Preserve authored component draft; expose no generic retry input |
| Content-free operation failure | Preserve prior canonical projection and expose explicit safe retry |
| Delete confirmation is cancelled | Return false; call no Server service |

## 5. Good / Base / Bad Cases

- Good: open an installed Hub entry, receive a source-prefilled form, author a
  Server without automatic submission, navigate away and back, then accept one
  revisioned create with status-only configured values.
- Good: run lifecycle/check/tool operations on different Servers concurrently,
  reject a duplicate operation on one target, and retain a prior tools result as
  stale when that Server revision changes.
- Base: create an independent disabled Server, test and diagnose it before
  enablement, then enable it and discover zero or multiple fixture tools.
- Bad: persist a header/environment value, retry a secret-bearing draft through
  hook state, infer lifecycle legality in JSX, create a Server during Hub install,
  call a real MCP endpoint/process, or turn `tools/list` into a chat tool call.

## 6. Tests Required

- Domain/fixtures assert every transport and status union, bounds, ordering,
  redaction, `set | keep`, legal actions, detached clones, correspondence, long
  content, empty inventory, and zero/multiple tools.
- Store/service tests assert independent revisions and target locks, delete races,
  transient lifecycle visibility, rollback/reset, current Hub reads and source
  races, event names only, no event for malformed shape, privacy, runtime
  determinism, stale tools, and instance isolation.
- Controller/hook tests assert independent epochs, malformed current output,
  retained data, navigation cancellation/restoration, accepted background
  completion, selection, safe retry, confirmation, source intent, tools retention,
  same-revision transient refresh, service replacement, and draft reset version.
- Component/workspace tests assert create/edit/delete, all transport forms,
  status-only values, lifecycle/check/diagnostic/tool states, errors/retry, local
  mounted drafts, source-prefill without auto-create, keyboard/focus/live regions,
  empty/long content, and locally bounded overflow.
- Composition/AppShell tests assert Mock/Tauri/mixed Mock injection, the live Hub
  reader, composition isolation, expanded/collapsed navigation, Hub-to-Server
  intent, AppView restoration, Server replacement, confirmation cancel/accept,
  and unrelated-domain non-interference.
- Run the focused M02 suite, `pnpm check:hardcoding`, `pnpm test --run`,
  `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug
  build, and current-worktree Chrome checks at 1440x900 and 1024x768.

## 7. Wrong vs Correct

Wrong: keep sensitive input in canonical state or couple Hub installation to
Server creation.

```typescript
await hub.install(entryId);
servers.push({ sourceEntryId: entryId, headers: { Authorization: token } });
setRetryInput(createInput); // retains token
```

Correct: share only the Hub store's current read, keep the authored draft local,
and route one explicit revisioned mutation through the Server service.

```typescript
const serverStore = new MockMcpServerStore(() => hubStore.read());
const input = createMcpServerCreateInput(snapshot.catalogRevision, localDraft);
const result = await controller.create(input);
if (result) applyCanonicalResult(result); // returned configuration is status-only
```
