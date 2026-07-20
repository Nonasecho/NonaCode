# Mock Local Tunnel Create, Status, and Stop

## Goal

Deliver one workspace-scoped deterministic Mock Local Tunnel surface inside the capability-driven Tool Dock. Users can create a simulated HTTP tunnel for a local port, inspect its public URL and status, and stop it while the product clearly states that no network exposure or host process exists.

## Background

- The approved Mock-first roadmap contains 43 atomic tasks. T02 is complete at `8f51e574afba13759db40b737aebd0de63c928f0`, so 29 tasks are complete and T03 plus 13 later tasks remain before this task starts.
- T03 depends on T01. T01 is complete at `9eb50fa9513af6faab774d592209dc1298bc8fe9` and owns generic Dock tab lifecycle, ordering, collapse, resize, and the closed-surface opener.
- The current Tool Dock catalog is revision 2 with `pipelines`, `tools`, `terminal`, and `jobs`. T02 surfaces default closed, and revision reconciliation preserves user choices.
- The approved capability inventory assigns HTTP service exposure, public URL, status, and stop to a replaceable `TunnelService` direction. It requires a deterministic Mock fixture/service/UI boundary before any real adapter.
- T04 SSH/SFTP, R01 Gateway, and R02 Remote WebUI are permanently excluded. This task must not recreate them through Tunnel controls or copy.

## Requirements

### R1. Typed replaceable Tunnel boundary

- Add a camelCase Tunnel domain contract with explicit workspace scope, positive optimistic revision, stable identity, bounded local port, public URL, status, timestamps, and Mock capability literals.
- Expose a dedicated `TunnelService` port for load, create, and stop. React depends only on this port, the feature controller/hook, and domain values.
- Validate every input and complete returned snapshot at runtime. Fixtures, store, service, controller, and clone helpers return detached values.
- Capabilities identify `mock-scenario`, `simulated`, `session-only`, disabled host execution, disabled network exposure, and workspace scope so a future real adapter can replace the port without changing the UI.

### R2. One current Tunnel per workspace

- Each canonical non-empty workspace path owns one current Tunnel record or a valid empty state. T03 does not add Tunnel history or concurrent Tunnel lists.
- Creation accepts an integer local port from 1 through 65535 and requires the current positive revision. It atomically replaces an absent, stopped, or failed record with a new active Tunnel.
- Creation while the current Tunnel is active fails atomically. Stop requires the current revision and matching stable Tunnel ID, and transitions only an active Tunnel to stopped.
- Statuses are `active | stopped | failed`. Active fixtures and successful creation have a bounded HTTPS public URL and no stop/failure metadata. Stopped records retain their inspectable public URL and require a stop timestamp. Failed fixture records require a bounded failure message and no public URL.
- Public URLs and seeded ports live in deterministic fixture/domain boundaries, never in JSX. Generated IDs, timestamps, delays, failures, and event ordering come only from `ScenarioRuntime`.

### R3. Deterministic Mock store and service

- A session-memory Mock store is the only canonical Tunnel state owner. It isolates state and revisions by workspace, validates before commit, and returns detached snapshots.
- Store mutations follow validate -> clone -> exhaustive transition -> validate complete state -> commit -> detached return. Stale revisions, invalid ports, missing/mismatched IDs, and illegal statuses commit nothing.
- The service records content-free operation names, applies injected errors and controlled delay, and captures store generation before delay so reset invalidates in-flight work before commit.
- No authored port, workspace path, URL, fixture failure message, or Tunnel ID appears in runtime events, generic errors, or notifications.

### R4. Scope, races, and recovery

- A feature controller owns independent read and mutation epochs, validates the active workspace before calls, drops obsolete success/failure, and validates complete current-scope results and mutation correspondence after stale checks.
- The AppShell-mounted hook clears old snapshot, loading/error/pending projection immediately on workspace or service replacement, then loads the replacement scope.
- Returning to a workspace reloads its canonical session-memory Tunnel. A late operation may complete canonically in its original workspace but cannot update the replacement UI.
- Load errors expose focused retry. A failed create retains the component-local port draft for explicit resubmission; successful create clears it. Stop retries use the latest complete snapshot rather than retaining authored data.

### R5. Tool Dock revision 3 integration

- Advance the capability catalog monotonically from revision 2 to revision 3 and append stable `tunnel` ID/icon/kind metadata after `jobs`.
- The Tunnel surface defaults closed and inactive. Revision-0 initialization still opens only `pipelines` and `tools`; revision-2 reconciliation preserves existing open/order choices and leaves Tunnel discoverable through the opener.
- Preserve T01/T02 Pipeline, Tools, Terminal, and Jobs behavior. The Tunnel badge is `1` only when the current validated workspace snapshot is active.
- `RightSidebar` exhaustively adapts the new stable ID to the Tunnel surface; no title-based registry or placeholder remote surface is added.

### R6. Operational Tunnel Dock UI

- Render a compact local-port create form, refresh command, status summary, local port, stable Tunnel ID, created/updated/stopped timestamps, public URL inspection, failure detail, and stop command only for an active record.
- Copy must state Mock, session-only, no host execution, and no network exposure. It must not imply that the displayed public URL is reachable.
- Render unavailable workspace, loading, read error/retry, valid empty, create validation, mutation error/resubmit, active, stopped, failed, pending, and long-content states.
- Icon-only commands use lucide icons with accessible names and tooltips. The port input has a visible label and numeric bounds. Dynamic IDs, URLs, paths, and errors wrap or scroll locally.
- At 1440x900 and 1024x768, content stays within the 320-560 px Dock and causes no root horizontal overflow, Header/Sidebar overlap, or layout shift.

### R7. Scope and quality gates

- Add an English executable Tunnel frontend contract and update only directly affected frontend specs.
- Add no dependency, Tauri/Rust/IPC/database/schema code, persistence, native process code, filesystem/Git mutation, network call, clipboard side effect, polling loop, or global state library.
- Keep the hardcoding guard at zero new and zero stale findings.

## Acceptance Criteria

- [ ] Domain/store/service tests cover complete validation, detached values, active/stopped/failed consistency, workspace isolation/restoration, optimistic revisions, every mutation, invalid/stale/illegal inputs, atomic failures, deterministic ID/time/public URL, event privacy, reset during delay, and fixture isolation.
- [ ] Controller/hook tests cover independent read/mutation epochs, workspace and service replacement, obsolete success/failure suppression, create/stop correspondence, loading/error/pending reset, canonical restoration, and current-revision retry behavior.
- [ ] Tunnel component tests cover unavailable/loading/error/retry/empty, port validation, create success/failure/resubmit, public URL/status inspection, active stop, stopped/failed records, long content, accessible controls, and same-domain pending locks.
- [ ] Capability/Dock tests prove revision 3, stable Tunnel ID/icon/kind, default-closed migration from revision 2, opener access, active badge, and unchanged T01/T02 surfaces/actions.
- [ ] AppShell/composition tests prove replaceable service injection, workspace isolation/restoration, service replacement races, and no calls across Pipeline, Terminal/Jobs, Files/Git, Chat, Settings, execution coordination, platform, Tauri, or native boundaries.
- [ ] Current-worktree browser checks at 1440x900 and 1024x768 exercise create, URL inspection, stop, reopen, and workspace replacement with zero root overflow or incoherent overlap.
- [ ] Focused tests, `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, and Mock-backed Tauri debug build all pass.
- [ ] The branch contains exactly one final T03 feature commit, is ff-only merged to `master`, passes post-merge regression, is archived with the feature hash, records the journal separately, and updates the continuation handoff to the next dependency-ready task.

## Out of Scope

- Real port binding, HTTP proxying, reverse proxy or relay traffic, DNS/TLS/certificate management, authentication, bandwidth accounting, request logs, polling, or reachability checks.
- Multiple concurrent Tunnels, Tunnel history, custom public host/subdomain, protocol selection, headers, access policy, sharing, QR code, clipboard integration, or persistence across app restart.
- Host process execution, Tauri/Rust commands, Node networking/process APIs, filesystem, Git, database, config-file, credential, or notification behavior.
- Terminal or Background Job changes beyond preserving T02 behavior.
- SSH/SFTP, Gateway, Remote WebUI, remote workspace, synchronization, reconnect, or internet exposure.

## Delivery

- Roadmap ID: T03.
- Branch: `feat/mock-local-tunnel-ui` from `master@4c53b50`.
- Final feature commit: `feat(frontend): add mock local tunnel flows` with trailer `Task-Id: T03`.
