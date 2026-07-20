# Design: Mock Terminal Sessions and Background Jobs

## Boundaries

T02 adds two real Dock product surfaces without changing the generic T01 container. The complete data flow is:

```text
TerminalJobsDockSurface
  -> useTerminalJobsState
  -> TerminalJobsController
  -> TerminalService / BackgroundJobService
  -> MockTerminalJobsService
  -> MockTerminalJobsStore
  -> fixture command recipes and workspace seeds
```

React owns only selected IDs, authored drafts, loading/error/pending projection, and calls into the controller. The store owns canonical workspace state and revisions. The service owns deterministic runtime boundaries. No layer imports Tauri, Node process APIs, host path/process libraries, or wire DTOs.

## Domain and Service Contracts

`src/domain/terminalJobs.ts` owns shared output/log lines plus separate Terminal and Job snapshots and mutation inputs.

```typescript
type ProcessOutputKind = 'system' | 'input' | 'stdout' | 'stderr';
type TerminalSessionStatus = 'running' | 'exited' | 'failed';
type BackgroundJobStatus = 'running' | 'succeeded' | 'failed' | 'stopped';

interface TerminalWorkspaceSnapshot {
  workspacePath: string;
  revision: number;
  sessions: TerminalSession[];
}

interface BackgroundJobWorkspaceSnapshot {
  workspacePath: string;
  revision: number;
  jobs: BackgroundJob[];
}
```

Terminal inputs cover load, create, submit input, resize, stop, and close. Job inputs cover load, start, and stop. Every mutation carries `workspacePath` and `expectedRevision`; entity mutations also carry the stable entity ID. Domain helpers own normalization, validation, cloning, running-count projection, and presentation catalogs used by React.

`TerminalService` and `BackgroundJobService` remain separate replaceable ports. Each exposes synchronous capabilities and asynchronous operations. `MockTerminalJobsService` implements both over one shared store, matching the existing multi-port service composition pattern without coupling the contracts.

## Canonical Store and Determinism

`MockTerminalJobsStore` keeps a map keyed by canonical workspace path. Each workspace state contains separate Terminal and Job revisions. Mutating one domain leaves the other object graph and revision unchanged.

The default `/mock/workspace` fixture contains multiple Terminal sessions and running/succeeded/failed jobs. Other known or dynamically added workspaces begin with valid empty state. Fixture factories return fresh values, and the store validates before accepting them.

The injected `ScenarioRuntime` is the sole clock and ID source. Terminal command recipes are fixture data, not JSX or controller branches. A recipe contains canonical command matching, deterministic output entries, and optional session exit metadata. Unknown input appends an input line plus a Mock-only stderr diagnostic and keeps the session running. Starting a job creates a simulated running item and initial log; it does not auto-complete. Stop writes the terminal/job exit metadata and code 130.

Store mutations follow validate -> clone -> exhaustive transition -> validate complete state -> commit -> detached return. Revision mismatch, unknown IDs, status-incompatible actions, bounds violations, and capacity limits throw before committing. Store reset increments a generation and clears all workspace maps; services capture the generation before delay so a reset during flight cannot commit stale work.

## Controller and Hook State

`TerminalJobsController` owns four independent epochs: Terminal read/mutation and Job read/mutation. It validates the active workspace before calls and validates complete current-scope results after stale checks. A stale canonical completion may remain in its original workspace store but returns `null` to the replaced UI.

`useTerminalJobsState` is mounted in `AppShell` above workbench surface selection. It:

- creates a stable controller from the injected services;
- switches/clears scope when the active workspace changes;
- loads Terminal and Job snapshots independently;
- preserves selected IDs only while they remain available;
- exposes focused read retry and mutation commands;
- keeps independent pending/error state so one surface cannot lock or erase the other;
- derives the running-job Dock badge from the validated Job snapshot.

Authored command text remains component-local and is resubmitted explicitly after failure. The hook stores no secret or host process handle.

## Dock Catalog Migration

The capability catalog advances from revision 1 to revision 2 and appends:

| ID | Kind | Icon | Default open |
|---|---|---|---|
| `terminal` | `terminal` | `terminal` | false |
| `jobs` | `background-jobs` | `jobs` | false |

`pipelines` and `tools` keep their IDs, order, flags, and behavior. A revision-0 snapshot opens only the original two defaults. Reconciliation from revision 1 preserves current open/order choices and leaves the newly added surfaces closed. The plus opener is the discovery path. `ToolDockView` adds exhaustive lucide icon mapping only; all surface metadata remains fixture-owned.

`RightSidebar` adapts the two new IDs to `TerminalJobsDockSurface`, passes the current workspace and hook state, and exposes the running-job badge. It does not own store or service logic.

## UI Composition

### Terminal

- Header: Terminal icon, workspace name, visible simulated/session-only status, refresh and create commands.
- Session rail: accessible stable session selection with close controls and status markers.
- Transcript: dark, locally scrollable monospace output with typed line styling and `aria-live` for appended output.
- Controls: rows/columns numeric inputs with explicit resize command; bounded command input with submit; stop for running sessions.
- States: workspace unavailable, loading, load error/retry, valid empty/create, mutation error/resubmit, running, exited, failed, and long output.

### Background Jobs

- Header: Jobs icon, workspace name, simulated/session-only status and refresh.
- Start form: bounded command input and one clear start command.
- Job list: stable selection, status label, timestamps, and running count.
- Detail: command, exit metadata, locally scrollable ordered logs, and stop only while running.
- States: workspace unavailable, loading, load error/retry, valid empty/start, mutation error/resubmit, running/succeeded/failed/stopped, and long content.

The Dock width remains governed by T01. Both surfaces use `min-w-0`, `min-h-0`, stable grid/flex tracks, and local overflow. They do not create nested decorative cards.

## Compatibility, Testing, and Rollback

Existing Pipeline and Tools props/data flow remain unchanged. T02 adds no runtime-config switch because both new ports are Mock-only in the approved roadmap; composition always injects their Mock implementation, as current Chat/Settings Mock-only ports do.

Testing proceeds domain/store/service/controller before React integration, then Dock/capability/composition/AppShell regression. Browser and Mock-backed Tauri smoke verify the current worktree. Rollback is the single T02 feature commit; there is no migration, process, persisted data, filesystem state, or external cleanup.
