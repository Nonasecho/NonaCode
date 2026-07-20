# Mock Tool Dock Interactions

## Goal

Deliver the capability-driven right-side Tool Dock container: typed surface registration, open tabs, active-tab switching, close/reopen, ordering, collapse, and bounded resizing. T01 owns shell interaction only. It must preserve the existing Pipeline surface and provide access to already implemented Files and Git views without inventing Terminal, Background Job, Tunnel, SSH, Gateway, or Remote behavior.

## Background

- T01 depends on F03 typed capability catalogs and F06 App Shell; both are complete and merged.
- The current `RightSidebar` is a fixed 420 px Pipeline panel with a collapsed 64 px rail and a title-keyed list of four tool actions. It has no stable surface identity, tab lifecycle, ordering, or resize contract.
- The approved capability inventory assigns generic Dock behavior to T01, Terminal and Background Jobs to T02, and Local Tunnel behavior to T03. T04 SSH/SFTP, R01 Gateway, and R02 Remote WebUI are permanently excluded.
- The authoritative T01 defaults are two real container surfaces: `pipelines` renders the existing Pipeline panel and `tools` renders launch actions for the already implemented Files and Git views. Both start open in that order, with `pipelines` active. Closed surfaces remain available from the Dock opener.

## Requirements

### R1. Typed surface catalog

- Add stable Dock surface identities, labels, icons, default order/open state, and capability metadata to the replaceable capability boundary. React must not key Dock behavior by translated titles or own a business surface array.
- The Mock capability adapter returns detached catalog entries and uses the existing `ScenarioRuntime` event/delay/error boundary. Complete runtime validation rejects duplicate IDs/order, invalid defaults, and unsupported surface kinds.
- The T01 catalog contains only `pipelines` and `tools`. The tool launcher contains only Files and Git navigation actions. It contains no Terminal, Job, Tunnel, SSH, Gateway, or Remote placeholder.

### R2. Deterministic local Dock state

- Define a complete immutable Dock snapshot and exhaustive transitions for initialize/reconcile, activate, open, close, move, collapse/expand, and resize.
- Initial state is open order `pipelines`, `tools`; active `pipelines`; expanded; default width 420 px.
- Closing the active tab selects the next tab, otherwise the previous tab. Closing the final tab yields a valid empty Dock. Reopening appends the surface and activates it. Opening an already-open surface only activates it.
- Reordering never changes the active identity. Invalid/unknown actions and same-position moves are atomic no-ops. Catalog reconciliation removes unavailable IDs without silently reopening a user-closed surface.
- Dock layout is session-local shell state. It survives workbench-to-view navigation, collapse/expand, and workspace replacement, but is not persisted and never changes workspace, Pipeline, Files, Git, Chat, Settings, or execution-domain state.

### R3. Complete tab interaction

- Render one ARIA tab per open surface with stable tab/panel relationships and roving focus. Arrow Left/Right, Home, and End navigate open tabs with wrapping.
- Tabs support pointer activation, explicit close, pointer drag reorder, and accessible move-left/move-right commands. Focus remains predictable after close or reorder.
- A plus-icon opener lists only closed catalog surfaces, supports Escape dismissal, and is reachable in both expanded and collapsed Dock states. An empty Dock still exposes reopen and expand/collapse controls.

### R4. Bounded size and collapse

- Preserve the existing 64 px collapsed rail and replace the fixed expanded width with a session-local value bounded to 320-560 px and further clamped to the current viewport so the center workspace retains a usable width.
- Provide a vertical separator/resizer with pointer drag and keyboard Arrow Left/Right, Home, and End support, complete `aria-valuemin/max/now`, and no layout jump when content or badges change.
- Collapse does not close tabs or lose active/order/width state. Activating a rail tab expands the Dock and selects that surface.

### R5. App Shell integration and non-interference

- The Dock is mounted only for the workbench, as today. Leaving the workbench hides it without destroying its session state; returning restores the same tabs/order/width/collapse state.
- The `pipelines` surface retains all current refresh/create/detail/lifecycle behavior, errors, workspace scoping, and tests. The `tools` surface navigates to existing Files or Git views through AppShell callbacks.
- Remove the legacy canceled and future-domain tool actions from the current capability fixture. T02/T03 must be able to add real surfaces later by extending the catalog without rewriting Dock interaction code.

### R6. Accessibility and responsive layout

- All icon-only controls have accessible names and tooltips where needed. Close, move, resize, opener, collapse, and rail interactions are keyboard reachable with visible focus.
- Expanded and collapsed layouts use stable flex/grid dimensions, `min-w-0`, `min-h-0`, and local scrolling. Long workspace names, labels, counts, and errors wrap or truncate without resizing the shell.
- At 1440x900 and 1024x768, document/body/root horizontal overflow is zero, the center and Dock remain reachable, and Header/Sidebar/Dock content does not overlap.

### R7. Documentation and hard boundaries

- Add an English executable frontend Tool Dock contract and synchronize only directly affected frontend specs.
- Add no package dependency, Tauri command, Rust/IPC/database/schema code, persistence, filesystem/Git mutation, process execution, Terminal session, Background Job, Tunnel, SSH, Gateway, or Remote service.
- Keep the hardcoding guard at zero new and zero stale findings.

## Acceptance Criteria

- [x] Domain/catalog tests cover stable identities, complete validation, detached clones, defaults, every transition, atomic no-ops, close fallback, reopen, reorder, reconciliation, collapse, and width bounds.
- [x] Capability service/composition tests prove the Dock catalog is replaceable, detached, runtime-driven, and contains only the approved T01 surfaces/actions.
- [x] Component tests cover ARIA tab/panel relationships, keyboard traversal, pointer activation, close/reopen/empty state, drag and command reorder, collapsed rail behavior, and pointer/keyboard resize.
- [x] AppShell tests prove Dock state survives view/workspace changes and collapse/expand while Pipeline behavior and Files/Git navigation remain correct.
- [x] Regression tests prove T01 does not mutate Pipeline lifecycle/history, workspace selection, Files/Git data, Chat, Settings, A07 state, or platform state.
- [x] Real-browser checks at 1440x900 and 1024x768 cover switch, close/reopen, reorder, resize bounds, collapse/rail restore, Files/Git navigation, empty Dock, focus, overflow, and overlap.
- [x] Focused tests, `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, and Mock-backed Tauri debug build all pass.
- [ ] The branch contains exactly one final feature commit relative to its base, is ff-only merged to `master`, passes post-merge regression, is archived with its feature hash, and has a separate journal commit.

## Out of Scope

- Terminal sessions, terminal I/O, terminal sizing, exit state, PTY integration, or command execution.
- Background Job creation, process logs/status/stop, or any external process.
- Local Tunnel creation/status/URL/stop or Gateway behavior.
- SSH/SFTP, remote workspace, Gateway, Remote WebUI, remote session, synchronization, or reconnect.
- Embedding or duplicating full Files/Git domain views inside the Dock; T01 only launches their existing views.
- Durable layout preferences, cross-device sync, pop-out windows, multi-row tabs, or third-party drag/resize libraries.

## Notes

- Roadmap ID: T01.
- Branch: `feat/mock-tool-dock-ui`.
- Final feature commit: `feat(frontend): add mock tool dock interactions` with `Task-Id: T01`.
