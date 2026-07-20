# Local Tunnel Frontend Contract

## 1. Scope

Use this contract for the T03 Local Tunnel surface, its domain and service
ports, Mock fixture/store/service, controller/hook, and Tool Dock/AppShell
composition. T03 provides one current simulated HTTP Tunnel per workspace.
It does not bind a port, proxy traffic, expose a host process, make a network
request, persist state, or add a Tauri/Rust/IPC adapter.

SSH/SFTP, Gateway, and Remote WebUI are excluded roadmap items. Do not use
Tunnel controls to recreate any of those surfaces.

## 2. Signatures

```typescript
type TunnelStatus = 'active' | 'stopped' | 'failed';

interface LocalTunnel {
  id: string;
  localPort: number;
  publicUrl: string | null;
  status: TunnelStatus;
  createdAt: string;
  updatedAt: string;
  stoppedAt: string | null;
  failureMessage: string | null;
}

interface TunnelWorkspaceSnapshot {
  workspacePath: string;
  revision: number;
  capabilities: TunnelCapabilities;
  tunnel: LocalTunnel | null;
}

interface TunnelService {
  getCapabilities(): TunnelCapabilities;
  load(input: LoadTunnelInput): Promise<TunnelWorkspaceSnapshot>;
  create(input: CreateTunnelInput): Promise<TunnelWorkspaceSnapshot>;
  stop(input: StopTunnelInput): Promise<TunnelWorkspaceSnapshot>;
}
```

The domain is camelCase and framework-independent. React imports only the
service port, feature hook/controller, and domain presentation helpers. A
future real adapter must remain assignable to the same port.

## 3. Contracts

### Canonical State and Invariants

- Workspace paths are trimmed, non-empty, and bounded. Each workspace owns one
  current record or an empty state; there is no history or concurrent list.
- Local ports are integer values from 1 through 65535. Creation requires the
  current positive revision and atomically replaces an absent, stopped, or
  failed record. An active record rejects another create without changing
  state.
- Stop requires the current revision and matching Tunnel ID. It changes only an
  active record to `stopped`, retaining ID, port, and public URL.
- Active records require a canonical HTTPS URL and no terminal metadata.
  Stopped records retain the URL and require `stoppedAt`. Failed records have
  no URL, require a bounded failure message, and have no stop timestamp.
- Timestamps are parseable and ordered. IDs, URLs, ports, and failure messages
  are validated at every returned boundary.
- Capabilities are the exact literals `mock-scenario`, `simulated`,
  `session-only`, disabled host execution, disabled network exposure, and
  workspace scope.

### Mock Determinism

`MockTunnelStore` is the only canonical session-memory owner. It isolates
revisions by workspace and returns detached values. Mutations follow:

```text
validate input -> clone input -> exhaustive transition ->
validate complete state -> commit -> return detached snapshot
```

`MockTunnelService` obtains IDs, timestamps, delays, errors, and operation
events only from the injected `ScenarioRuntime`. Events are the operation names
`tunnel.load`, `tunnel.create`, and `tunnel.stop`; they must not contain a
workspace path, port, Tunnel ID, URL, or authored failure text. Store reset
increments a generation; delayed work captures the generation and cannot commit
after reset.

The fixture owns the reserved `.invalid` HTTPS origin used for inspection-only
public URLs. It must never be fetched or checked for reachability.

### Controller and Hook

`TunnelController` owns the active workspace and independent read/mutation
epochs. It rejects scope mismatches before calling the service, invalidates a
read epoch when a mutation starts, drops obsolete success/failure, and
validates complete current-scope results after stale checks.

`useTunnelState` is mounted above Tool Dock surface selection in AppShell. On
workspace or service replacement it immediately clears the old snapshot,
loading/error/pending projection, cancels epochs, and loads the new scope.
Returning to a workspace reloads its canonical session-memory record. A late
operation may finish in its original workspace but cannot update the current
UI scope.

Read and mutation pending/error state is independent. A failed create keeps the
component-local port draft for explicit resubmission; accepted create clears it.
Stop retries use the latest complete snapshot and stable ID rather than
retaining authored data. `activeCount` is 1 only for a validated active record,
otherwise 0.

### Tool Dock and UI

The capability catalog is revision 3. It appends stable ID `tunnel`, kind
`local-tunnel`, icon key `tunnel`, and default order 4 after the revision-2
Terminal and Jobs surfaces. Tunnel is default closed and is discoverable only
through the existing opener. Revision reconciliation preserves user open/order,
active, collapse, and width choices.

`RightSidebar` maps the stable ID exhaustively to `TunnelDockSurface` and
projects the active badge only when `activeCount` is 1. The generic Dock owns
layout, tabs, focus, resize, and opener behavior; Tunnel owns no Dock state.

The surface renders unavailable, loading, read error/retry, empty, validation,
mutation error/resubmit, active, stopped, failed, pending, and long-content
states. It shows local port, status, ID, timestamps, inspection-only public URL
or failure detail, and a stop command only for an active record. Copy must say
Mock/session-only/no host execution/no network exposure and must not imply that
the `.invalid` URL is reachable. Dynamic values wrap or scroll locally inside
the 320-560 px Dock at supported desktop viewports.

Icon-only commands use lucide icons with accessible names and title tooltips.
The port control is a labelled numeric input with bounds 1 and 65535. No
clipboard side effect, polling loop, notification mutation, global store, or
business fixture is authored in JSX.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Empty or oversized workspace, non-integer/out-of-range port, non-positive revision, or invalid Tunnel ID | `VALIDATION_ERROR` before the service call; no canonical state change |
| Unsupported capability/status, malformed URL/timestamp, wrong workspace, wrong result revision, or mutation-result mismatch | Reject the complete result as `IPC_ERROR`; do not project it into React state |
| Create while active, stop while absent/stopped/failed, stale revision, or mismatched stable ID | Atomic service failure; the store retains its prior revision and record |
| Store generation changes while a delayed mutation is in flight | Reject before commit; reset state remains canonical |
| Read or mutation resolves after workspace/service replacement or a newer same-domain request | Controller returns `null` for stale success and failure; current UI state is unchanged |
| Workspace is unavailable | Render the unavailable state and disable load/mutation commands |

## 5. Good / Base / Bad Cases

- Good: stop the seeded active record, switch to an empty workspace, create a
  new record, return to the first workspace, and restore its stopped canonical
  state without leaking a late result across scopes.
- Good: replace the injected service while a read is pending, accept only the
  replacement snapshot, and keep the revision-3 Dock catalog and active badge
  aligned with that snapshot.
- Base: load a valid empty workspace, reject an invalid port locally, then
  create from the retained draft after an explicit resubmit.
- Bad: bind a host port, fetch the inspection URL, log authored workspace/port/
  URL data, retain a stale result after scope replacement, or place fixture
  values and transitions directly in JSX.

## 6. Tests Required

- Domain/store/service tests cover complete validation, detached values,
  workspace isolation, revisions, transitions, atomic failures, deterministic
  IDs/times/URLs, private events, and reset during delay.
- Controller/hook tests cover independent epochs, scope/service replacement,
  stale result suppression, pending/error reset, canonical restoration, and
  current-revision retries.
- Component/Dock/AppShell tests cover all UI states, accessibility, revision-3
  migration, opener access, active badge, create/status/stop, workspace return,
  service replacement, and non-interference with other services.
- Run focused and full Vitest, `pnpm check:hardcoding`, `pnpm build`,
  `git diff --check`, task validation, Mock-backed Tauri debug smoke, and
  current-worktree browser checks at 1440x900 and 1024x768. Root horizontal
  overflow must remain zero.

## 7. Wrong vs Correct

Wrong: let a component accept every asynchronous service result directly.

```typescript
useEffect(() => {
  service.load({ workspacePath }).then(setSnapshot);
}, [service, workspacePath]);
```

Correct: route reads through the scope-aware controller and treat `null` as an
obsolete result that must not replace current UI state.

```typescript
controller.setActiveWorkspace(workspacePath);
const snapshot = await controller.refresh();
if (snapshot) setSnapshot(snapshot);
```
