# Technical Design: Mock MCP Server Management

## 1. Architecture and Ownership

M02 adds a new application-scoped MCP Server domain beside M01. It does not
extend `McpHubService` with unrelated lifecycle methods and does not reuse C06
chat tool-call DTOs.

```text
McpWorkspaceView
  ├─ Hub panel     -> useMcpHubState -> McpHubService -> MockMcpHubStore
  └─ Servers panel -> useMcpServerState -> McpServerService
                                      -> MockMcpServerStore
                                           └─ read-only installed-entry reader
                                              backed by MockMcpHubStore.read()
```

`createAppServices` constructs one `MockMcpHubStore`, injects it into
`MockMcpHubService`, and passes `() => mcpHubStore.read()` into
`MockMcpServerStore`. The callback executes for each relevant load/mutation; it
must not capture the construction-time snapshot. M02 may validate/reference
installed catalog entries but cannot mutate installation state. Every app
composition receives fresh Hub and Server stores; Mock, Tauri, and mixed
configurations expose the Mock Server service until a real adapter is approved.

No Tauri adapter, IPC DTO, Rust command, database schema, filesystem/config
write, process, package manager, or network implementation is added.

## 2. Domain Contracts

### 2.1 Capabilities and identities

`src/domain/mcpServer.ts` owns all bounds, discriminated unions, validation,
clone/projection helpers, labels, retry projections, and correspondence checks.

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

interface McpServerCapabilities {
  adapter: 'mock-scenario';
  persistence: 'session-only';
  transports: 'stdio-streamable-http-sse';
  mutations: 'simulated';
  lifecycle: 'simulated';
  connectionTest: 'simulated';
  diagnostics: 'fixture';
  toolDiscovery: 'fixture';
  toolExecution: 'disabled';
  hostExecution: 'disabled';
  networkAccess: 'disabled';
  scope: 'application';
}
```

Stable Server, diagnostic-check, configured-value, and tool IDs use bounded
lowercase protocol IDs. Display names and descriptions are bounded canonical
text. Collections are bounded, ordered, unique, and returned detached.

### 2.2 Transport configuration and redaction

Canonical transport configuration is a discriminated union:

```typescript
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

interface McpServerConfiguredValue {
  name: string;
  status: 'configured' | 'needs-attention';
  updatedAt: string;
}
```

Environment/header values are always treated as sensitive. Mutation drafts use
explicit `set | keep` changes; omitting an existing name removes it. `set`
carries a transient value, while `keep` is valid only for an already configured
name during update. Create accepts only `set`. The store converts accepted
values into status metadata immediately. Raw values, masked derivatives,
digests, or suffixes never enter canonical state, results, events, errors,
notifications, generic retry, fixtures, DOM after success, or files.

Create/update inputs are authored and potentially secret-bearing, so they are
never generic retry inputs. The component keeps its own draft for explicit
resubmission. A retry projection may retain only content-free delete, enable,
disable, and restart inputs.

### 2.3 Snapshot and revisions

```typescript
interface McpServerSnapshot {
  catalogRevision: number;
  capabilities: McpServerCapabilities;
  installedSources: McpServerSourceOption[];
  servers: McpServer[];
}

interface McpServer {
  id: string;
  revision: number;
  sortOrder: number;
  name: string;
  description: string | null;
  sourceEntryId: string | null;
  transport: McpServerTransport;
  lifecycleStatus: McpServerLifecycleStatus;
  healthStatus: McpServerHealthStatus;
  createdAt: string;
  updatedAt: string;
  lastStartedAt: string | null;
  lastRestartedAt: string | null;
  lastTest: McpServerConnectionTestReceipt | null;
  lastDiagnostics: McpServerDiagnosticReport | null;
}
```

`catalogRevision` advances only when list membership/order changes (create or
delete). Every existing Server has an independent `revision` advanced by an
accepted update, lifecycle completion, connection-test receipt, or diagnostic
report. This prevents unrelated Servers from invalidating one another and lets
their operations run concurrently.

Create/delete carry `expectedCatalogRevision`; delete also carries the target
Server revision. Update/lifecycle/test/diagnostics/tools-list carry
`expectedServerRevision`. Result variants echo the exact action and target so a
controller can reject malformed or non-corresponding output. `tools/list`
captures the revision/status before delay and rechecks both immediately before
return; a concurrent config/lifecycle/test/diagnostic change rejects the stale
read and returns no new tools result.

### 2.4 Diagnostics and tools

A connection test stores a typed `healthy | unhealthy` receipt with fixture
summary and runtime timestamp. It is allowed while disabled so configuration can
be checked before enablement. Diagnostics return a bounded report containing
ordered checks with stable ID, `pass | warning | fail` severity, summary, detail,
and runtime timestamp. Test and diagnostic business outcomes are data; injected
service/runtime failure is an `AppError` and exposes explicit retry.

`tools/list` is a non-mutating bounded-complete result:

```typescript
interface McpServerToolsResult {
  serverId: string;
  serverRevision: number;
  toolsRevision: number;
  tools: McpServerToolDefinition[];
  total: number;
  hasMore: false;
  nextCursor: null;
}
```

Each tool has stable identity/order/name/description plus a restricted typed
object input schema (`properties`, `required`, `additionalProperties: false`)
and optional read-only/destructive hints. The result never creates
`ChatToolCallSnapshot`, requests approval, executes a tool, appends a message, or
changes the turn queue.

## 3. Store and Service Transactions

### 3.1 Fixture and canonical store

`createMcpServerFixture(installedSources)` provides all three transports,
disabled/running/error states, healthy/unhealthy/untested examples, long
content, one Server sourced from the first fixture-owned currently installed
Hub entry, diagnostics, and zero/multiple tool lists. Tests obtain that source
ID from the Hub snapshot rather than duplicate a cross-task literal. Values are
original fixture content and contain no raw secret.

`MockMcpServerStore` owns:

- catalog revision and ordered Server state;
- reset generation;
- one global membership transaction for create/delete;
- one active operation per Server, keyed by stable Server ID;
- fixture-backed diagnostic/tool registries;
- read-only access to the current installed Hub projection.

Operations on different Servers may overlap. A second operation on the same
Server fails atomically. Create/delete serialize membership changes; target
delete also acquires/checks the same per-Server operation lock, so it cannot race
an update/lifecycle/test/diagnostic/tools request for that Server. None of these
locks block operations on unrelated Servers.

### 3.2 Mutation legality

| Action | Legal source | Success | Current failure |
|---|---|---|---|
| create | valid draft + current catalog revision | append disabled Server, catalog +1 | no Server, catalog unchanged |
| update | disabled + current Server revision | replace config, clear health/test/diagnostics, Server +1 | prior Server unchanged |
| delete | disabled + current catalog/Server revisions | remove Server, catalog +1 | prior list unchanged |
| enable | disabled or error | `enabling -> running`, health untested, Server +1 | rollback prior stable status |
| disable | running or error | `disabling -> disabled`, Server +1 | rollback prior stable status |
| restart | running | `restarting -> running`, clear stale health, Server +1 | rollback running and expose retry |
| test | disabled/running/error | store healthy/unhealthy receipt, Server +1 | prior receipt/state unchanged |
| diagnose | disabled/running/error | store report, Server +1 | prior report/state unchanged |
| tools/list | running only + unchanged expected Server revision | detached complete definitions, no revision change | no new result; prior hook-local tools may be retained and marked stale/error |

Transient lifecycle states are written before the service delay without a
revision increment, making them observable in store tests and reloads. Complete
success advances exactly once. Rollback applies only when operation ID,
generation, target, and expected revision still match.

### 3.3 Runtime operations

`MockMcpServerService` first validates input shape. For every well-formed call it
logs exactly one operation name before business revision/status/ownership
checks, captures generation, obtains IDs/timestamps from `ScenarioRuntime`,
applies delay/error injection, and completes or rolls back the matching store
transaction. Structurally invalid input logs no event. Operation keys are:

```text
mcpServer.load
mcpServer.create
mcpServer.update
mcpServer.delete
mcpServer.enable
mcpServer.disable
mcpServer.restart
mcpServer.test
mcpServer.diagnose
mcpServer.listTools
```

Events contain no Server/config/source/tool/diagnostic/error business data.

## 4. Controller, Hook, and UI Flow

### 4.1 Controller and hook

`McpServerController` owns independent load/catalog-operation epochs and
per-Server operation epochs. After stale checks it validates complete output,
action/target/revision correspondence, installed-source references, and tools
ownership. Obsolete success/failure resolves `null`; malformed current output
throws `IPC_ERROR`.

`useMcpServerState(service, confirmPort, active)` stays mounted at AppShell scope
and owns detached snapshot, selection, loading/retained-data errors,
per-Server pending/error/safe-retry state, selected tools result, and success
feedback. The component owns create/edit field drafts and detail-tab state. The
hook exposes a `draftResetVersion` that changes only on service replacement;
the component uses it to clear authored fields while ordinary section/view
navigation preserves them. Service replacement clears all old projection,
selection, intent, pending, errors, retry, tools, and feedback immediately.

Leaving the Servers panel cancels reads and visible follow-up callbacks but does
not cancel an already accepted canonical Mock operation. Returning reloads the
canonical store. Selection is retained only while its stable ID still exists.
Delete confirmation is obtained through `PlatformPort.confirm`; cancellation
calls no M02 service and starts no pending state.

### 4.2 MCP workspace surface

AppShell adds `activeMcpSection: 'hub' | 'servers'` and mounts both feature hooks
above routing. `McpWorkspaceView` renders shared local tabs and keeps both panels
mounted with only the inactive panel hidden, preserving component-local drafts
and Hub/Server state across section switches and temporary app navigation.

Installed Hub cards gain `Configure Server`, and the M01 copy is revised to say
Hub installation itself does not auto-create a Server while configuration is
available in the Servers section. Available and installing cards never expose
the action. The callback records a one-shot
source intent, activates the Servers section, opens a create form with that
installed source selected, and consumes the intent. It never calls create
automatically.

The Servers panel uses a bounded responsive master/detail layout:

- server list, status/transport badges, refresh, and create entry;
- selected overview with lifecycle controls and transport summary;
- create/edit form with transport-specific fields and status-only sensitive
  entry handling;
- connection-test and diagnostic actions/results;
- tools panel with loading/no-tools/error-retained/retry/complete states;
- explicit delete confirmation and disabled-state guard copy.

At 1024x768 the columns may stack inside the feature scroll container. Long
commands, arguments, URLs, IDs, configured-value names, diagnostics, schemas,
timestamps, and errors wrap or scroll locally; the root never overflows or
overlaps Header/Sidebar.

## 5. Validation and Error Matrix

| Condition | Boundary result |
|---|---|
| invalid ID/text/order/URL/command/argument/configured-value/tool/schema/timestamp/capability/status | `VALIDATION_ERROR`; no canonical commit |
| `keep` references an absent configured value, or create contains `keep` | `VALIDATION_ERROR`; raw draft remains component-local |
| source entry missing, `available`, transiently `installing`, lacks `installedAt`, or changes during delay | `VALIDATION_ERROR`; Hub and Server stores unchanged |
| stale catalog/Server revision | `VALIDATION_ERROR`; refresh before resubmission |
| missing Server | `NOT_FOUND` |
| update/delete while enabled, restart while not running, tools/list while not running | `VALIDATION_ERROR` |
| second operation on same Server | `VALIDATION_ERROR`; first operation remains current |
| delete races an existing target operation, or target operation starts after delete lock | later call is rejected; no missing-target partial completion |
| reset/delete/replacement during delay | generation/transaction mismatch; no stale commit |
| refresh observes transient lifecycle state with unchanged revision | valid snapshot; pending status is rendered without inventing a revision |
| business test/diagnostic unhealthy/fail result | accepted typed data, not thrown service failure |
| malformed or non-corresponding current service output | controller `IPC_ERROR` |
| stale callback after panel/view/service/selection replacement | resolves `null`; current UI untouched |
| create/update service failure | component retains authored draft; no generic retry input |
| content-free operation failure | prior state retained; exact safe retry action exposed |

## 6. Compatibility, Spec, and Rollback

- M01 browse/search/install semantics and service remain source-compatible.
- C06 tool approval/queue code is not imported or mutated by M02.
- Existing AppView identity remains `mcp`; no capability, Sidebar, Dock, remote,
  Skills, or Settings route is added.
- Add `.trellis/spec/frontend/mcp-server-management-contract.md` and update the
  frontend index plus only directly affected state/component/hook/type/directory
  guidance.
- The rollback unit is the single M02 feature commit. No external state or host
  resource requires cleanup.

## 7. Verification Strategy

Domain/fixture/store/service/controller/hook/component/composition/AppShell tests
cover the full mutation matrix, all three transports, redaction, installed-source
validation, independent revisions/operations, transient lifecycle observation,
rollback/reset, unhealthy-as-data, diagnostics, tools correspondence, stale
results, service replacement, navigation, confirmation, long content, and
unrelated-domain non-interference.

Final gates include focused tests, hardcoding, full tests, production build,
task validation, `git diff --check`, Mock-backed Tauri debug no-bundle, and
Chrome evidence at 1440x900 and 1024x768.
