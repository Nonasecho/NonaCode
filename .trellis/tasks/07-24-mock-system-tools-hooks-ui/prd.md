# Mock System Tools and Hooks Settings

## Goal

Deliver the S02 application-settings surface named by the approved 43-task
roadmap: a deterministic Mock catalog of system-tool permissions and lifecycle
Hook toggles. The surface is application-scoped and session-only. It describes
what a future adapter could request, but never runs a shell, filesystem,
network, MCP, provider, or host operation.

## Background

- The approved roadmap lists S02 as `Mock System Tools and Hooks` and depends on
  F03 platform ports, F06 AppShell/navigation, and C06 tool approval.
- The public capability inventory names `HookApi` and
  `SystemToolSettingsApi` for Hooks configuration, system-tool switches,
  capability explanations, and permissions.
- C06 deliberately leaves persistent `allow-always`/`deny` policy, the system
  tool catalog/settings, Hooks, and permission management to S02. C06 remains
  the owner of one-shot approval and tool-call lifecycle.
- S01 established the application-scoped Settings tab, shared Mock store
  composition, controller/hook/view separation, and session-only boundary that
  this task must extend without a second global store.

## Requirements

### S02-R1: Typed system-tool settings contract

- Define a framework-independent camelCase domain contract for a complete,
  detached system-tool snapshot with a positive optimistic revision.
- The catalog is fixture-owned and contains stable IDs for workspace inspection,
  filesystem read, filesystem write, terminal execution, network requests, and
  MCP calls. Entries include bounded label, description, category, capability
  explanation, and current permission.
- Permissions are exhaustive: `ask`, `allow-always`, and `deny`. Every accepted
  mutation carries `expectedRevision`; stale or malformed input leaves the
  canonical snapshot unchanged.
- Snapshot capabilities explicitly state that policy is Mock/session-only and
  does not execute or persist an operation. Every read and mutation returns a
  complete detached clone.

### S02-R2: Typed Hook contract

- Define a separate replaceable `HookService` port and complete detached Hook
  snapshot with an independent positive revision.
- The fixture contains four stable lifecycle Hooks: before user message,
  before tool call, after tool call, and after assistant response. Each entry
  has bounded label, event, description, capability explanation, and `enabled`.
- `set-enabled` and `reset` mutations are exhaustive optimistic-revision
  transactions. Hooks only project configuration; they never invoke a command,
  run a script, or alter Chat/C06 state.

### S02-R3: Deterministic Mock services and privacy

- `createAppServices` creates one `MockSystemToolsStore`; the system-tool and
  Hook services share it and the existing `ScenarioRuntime` while keeping
  revisions and locks independent.
- Runtime events contain operation names only (`systemTools.load`,
  `systemTools.setPermission`, `systemTools.reset`, `hooks.load`,
  `hooks.setEnabled`, `hooks.reset`). Delay and injected-error scenarios are
  deterministic and roll back atomically.
- No operation may call Tauri, `PlatformPort`, a child process, filesystem,
  network, MCP, provider, timer, persistence, or installer. No authored command,
  path, environment value, or raw fixture object enters generic retry/error
  state.

### S02-R4: Settings UI

- Add a stable `tools` Settings tab and `settings-panel-tools` panel while
  retaining the existing Header/workspace shell. The current-worktree marker is
  `data-testid="system-tools-view" data-system-tools-version="s02"`.
- The view exposes two local tabs, `工具权限` and `Hooks`. It renders every
  validated catalog entry, permission selection, Hook toggle, capability copy,
  reset controls, and a visible Mock/session-only/no-execution boundary.
- Cover initial and retained-data loading errors, empty/unavailable state,
  pending locks, mutation failure/retry, success feedback, service replacement,
  and late-result suppression. Settings and Hooks domains remain independently
  usable when the other domain is pending or failed.
- Controls use typed callbacks, Lucide icons, accessible names, local bounded
  overflow, and stable panel dimensions. Long descriptions and errors wrap at
  1440x900 and 1024x768 without root horizontal overflow or overlap.

### S02-R5: State and lifecycle boundaries

- Mount one controller and hook above Settings-section selection. Activate
  visible reads only for `settings/tools`; leaving the section cancels visible
  work while preserving accepted canonical session state.
- Settings and Hook reads/mutations use independent epochs and same-domain
  mutual exclusion. Replacing either service clears both old projections,
  pending/error/retry/feedback state, invalidates every epoch, and reloads both
  domains independently.
- Retried mutations retain only stable target/action/value plus the captured
  revision. A retry whose revision no longer corresponds is cleared rather than
  replayed. Reset requires explicit confirmation and does not affect C06 calls,
  Composer, queue, or unrelated Settings sections.

### S02-R6: Composition and compatibility

- Mock and Tauri runtime configurations expose the same typed ports; both use
  the session-only Mock implementation until a future real adapter exists. No
  Rust command, IPC DTO, database schema, or dependency is added.
- C06 one-shot approval remains authoritative for an active tool call. Changing
  a policy setting does not retroactively approve/reject a pending call, mutate
  a tool snapshot, or start a tool execution.
- Existing Provider, Agent, Stage, Execution, Cron, and App Settings sections,
  Composer, Workbench, and Dock behavior remain unchanged.

## Acceptance Criteria

- [ ] Domain, fixture, shared store, two service ports, and services validate
  complete detached snapshots, bounds, capabilities, permissions, Hook entries,
  revisions, and atomic stale/error behavior.
- [ ] System-tool permission and Hook mutations commit one revision atomically;
  stale, malformed, injected-error, and reset cases preserve or restore the
  canonical snapshot as specified.
- [ ] Runtime events are operation-name-only and no host/network/Tauri/timer/
  persistence/install call occurs.
- [ ] AppShell exposes the `tools` tab and preserves all existing Settings
  sections; the S02 marker, local sub-tabs, and service replacement behavior are
  present.
- [ ] UI covers loading, empty/unavailable, retained error/retry, available,
  pending/disabled, success, failure/retry, reset confirmation, and late-result
  states with bounded accessible controls.
- [ ] Focused tests, hardcoding guard, both existing TypeScript checks, full
  Vitest, production build, Mock-backed Tauri debug no-bundle, task validation,
  browser geometry checks, and `git diff --check` pass.

## Out of Scope

- Real shell, terminal, filesystem, network, MCP, provider, notification,
  browser, process, or script execution.
- Reading or writing Hook files, command paths, environment variables, secrets,
  OS policy, config files, database, keychain, or any persistent storage.
- Changing C06 approval decisions, creating tool calls, running Hooks in
  response/queue state, or adding background timers.
- A new top-level AppView, new Sidebar destination, full product translation,
  remote synchronization, or I01 cross-feature acceptance fixes.
