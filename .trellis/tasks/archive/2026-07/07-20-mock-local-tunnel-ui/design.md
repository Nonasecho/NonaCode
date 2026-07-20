# Design: Mock Local Tunnel

## Boundaries

T03 adds one real Tool Dock product surface and one replaceable Mock-only port. The data flow is:

```text
TunnelDockSurface
  -> useTunnelState
  -> TunnelController
  -> TunnelService
  -> MockTunnelService
  -> MockTunnelStore
  -> tunnel fixture and public-URL factory
```

React owns only the local-port draft and load/mutation projection. The store owns canonical workspace state and revision. The service owns the deterministic runtime boundary. No layer imports Tauri, Node process/network APIs, filesystem/Git adapters, database DTOs, or remote-service contracts.

## Domain and Service Contract

`src/domain/tunnel.ts` owns all DTOs, bounds, validation, clone helpers, input constructors, status presentation, and the active-count projection.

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
```

`CreateTunnelInput` and `StopTunnelInput` are discriminated mutations carrying a canonical workspace path and positive expected revision. Create adds a bounded integer port; stop adds the stable Tunnel ID. `TunnelService` exposes capabilities plus `load`, `create`, and `stop` operations.

The status invariant is exhaustive. Active records require a public URL and no terminal metadata. Stopped records retain their URL and require `stoppedAt`. Failed records require `failureMessage`, have no URL, and use no stop timestamp. All timestamps are ordered and URLs must be canonical bounded HTTPS values.

## Canonical Store and Determinism

`MockTunnelStore` keeps a `Map<string, TunnelWorkspaceState>` keyed by the canonical workspace path. `/mock/workspace` starts with one active fixture so the product surface is inspectable on first open. Other workspaces start valid and empty unless a test injects a stopped or failed fixture.

Creation calls the fixture-owned public URL factory with a runtime-generated stable ID. The factory uses a reserved `.invalid` HTTPS origin and performs no network request. A new active record replaces only an absent, stopped, or failed record; an active record blocks another create. Stop preserves the ID, port, and URL while recording deterministic stop/update time.

Mutations follow validate -> detached clone -> exhaustive transition -> complete-state validation -> commit -> detached snapshot. The revision increments exactly once per accepted mutation. Generation increments on reset; the service captures generation before runtime delay so delayed work cannot commit after reset.

`ScenarioRuntime` is the sole clock, ID, delay, error, and event source. Events are only `tunnel.load`, `tunnel.create`, and `tunnel.stop`; they never contain workspace paths, ports, IDs, URLs, or failure text.

## Controller and Hook

`TunnelController` owns independent read and mutation epochs plus one active workspace. Read and mutation stale checks happen before complete result validation. A mutation invalidates the read epoch so an older refresh cannot overwrite its result. Scope mismatch rejects before calling the service.

`useTunnelState` is mounted in AppShell beside `useTerminalJobsState`, above Tool Dock surface selection. It creates a stable controller from the injected service, clears projection on workspace/service replacement, loads the current scope, and exposes `refresh`, `createTunnel(localPort)`, and `stopTunnel(id)`.

The hook requires a complete snapshot before mutation. It exposes independent read and mutation pending/error state and derives `activeTunnelCount` from the validated snapshot. The component retains failed authored port input for explicit resubmission and clears it only on accepted creation or scope replacement.

## Dock Catalog Migration

The catalog advances to revision 3 and appends:

| ID | Kind | Icon | Order | Default open |
|---|---|---|---:|---|
| `tunnel` | `local-tunnel` | `tunnel` | 4 | false |

Existing IDs, kinds, icons, flags, and order stay unchanged. Revision-zero initialization still opens `pipelines, tools`. Reconciliation from revision 2 preserves current open/order/active/collapse/width state and leaves Tunnel closed. The plus opener is its discovery path. `ToolDockView` adds only the exhaustive lucide icon mapping and updates its current-version marker.

`RightSidebar` maps `tunnel` to `TunnelDockSurface`, passes the current workspace and hook state, and reports an active badge of one. The generic Dock container remains unchanged.

## UI Composition

The surface uses one unframed, vertically scrollable operational layout:

- Header: Tunnel icon, title, explicit Mock/session-only/no-network copy, and refresh command.
- Empty state: numeric local-port form and create command.
- Current record: typed status, port, stable ID, timestamps, wrapped public URL or failure detail, and stop only while active.
- Recovery: focused load retry plus retained create draft and explicit resubmit after mutation failure.
- Scope states: unavailable workspace, loading, empty, active, stopped, failed, and pending locks.

Dynamic text uses `min-w-0`, `break-all` or `break-words`, and local overflow. Buttons use lucide icons, accessible names, and title tooltips. The surface adds no nested decorative card hierarchy and does not resize the Dock.

## Compatibility, Testing, and Rollback

T03 adds no runtime-config switch because the approved task is Mock-only, matching existing Mock-only settings/tool ports. `createAppServices` always injects a fresh `MockTunnelStore` and `MockTunnelService` for an app composition. Existing service identities and Dock behavior remain unchanged.

Tests proceed domain/store/service/controller/hook/component, then capability/Dock/composition/AppShell integration. Browser and Mock-backed Tauri smoke use current-worktree markers. Rollback is the one T03 feature commit; no network, process, persisted data, host resource, or external cleanup exists.
