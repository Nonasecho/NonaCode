# Design: Mock Tool Dock Interactions

## Boundaries

T01 replaces the structural behavior inside the existing workbench-only `RightSidebar`. It does not create new domain tools. The existing Pipeline panel remains one surface; a small Tools surface retains only navigation commands for the already implemented Files and Git views.

The implementation has four layers:

1. `src/domain/toolDock.ts` owns validated surface identities/catalogs, immutable snapshots, constants/bounds, cloning, and exhaustive transitions.
2. `CapabilityService` and `MockCapabilityService` expose the fixture-owned `ToolDockSurfaceCatalog` alongside existing capability data.
3. `src/features/tool-dock/` owns the session-local React hook and accessible Dock view. The hook reconciles catalog arrival but performs no I/O.
4. `AppShell` owns the hook so state survives workbench unmounts. `RightSidebar` adapts the existing Pipeline props and Files/Git navigation callbacks into surface content.

No Dock store, persistence adapter, IPC mapper, or asynchronous controller is added. Tab/order/width state is shell presentation state; `ScenarioRuntime` remains limited to loading the replaceable capability catalog.

## Domain Model

`ToolDockSurfaceId` is the stable union `pipelines | tools`. `ToolDockSurfaceDefinition` contains stable ID, display metadata, icon, kind, default order, and default-open/default-active flags. Validation requires unique IDs/order, exactly one default active surface, and an active default that is also open.

`ToolDockSnapshot` contains:

- catalog revision/signature used for reconciliation;
- ordered open surface IDs;
- active surface ID or `null`;
- `collapsed`;
- expanded width in pixels.

An exhaustive `ToolDockAction` union covers activate/open/close/move/set-collapsed/set-width/reconcile. Pure transition functions return the same snapshot object for semantic no-ops and return detached arrays for changes. Width is clamped by domain bounds first and by the view's computed viewport maximum before dispatch.

Catalog reconciliation is conservative: it removes IDs no longer present, preserves relative order and user-closed choices, and initializes defaults only before the first usable catalog. A later catalog addition does not force-open a surface.

## Capability Catalog

The existing title-keyed `ToolAction` entries are not Dock identities. T01 adds a dedicated surface catalog and gives launcher actions stable IDs/targets. Fixture ownership remains under `src/mocks/fixtures/` and service returns remain detached.

Approved fixtures:

- Dock surfaces: `pipelines`, `tools`.
- Tool launcher actions: Files view and Git review view only.

Terminal, Background Jobs, and Local Tunnel are absent until T02/T03 provide real contracts and surfaces. Canceled SSH/Gateway/Remote entries are removed.

## UI Composition

`ToolDockView` renders the outer aside, resizer, header/tab strip, active panel, collapsed rail, surface opener, and empty state. It receives typed catalog/snapshot plus callbacks and a `renderSurface(surfaceId)` function. It never imports Pipeline, Files, Git, capability fixtures, or AppShell navigation types.

`RightSidebar` remains the workbench adapter:

- `pipelines` renders the existing workspace label, errors, `PipelinePanel`, refresh, and create controls.
- `tools` renders the two typed launcher actions and calls `onNavigateToFiles` / `onNavigateToGit`.

The opener is an anchored menu controlled locally by the view. It lists only closed surfaces, closes on selection or Escape, and restores focus to its trigger. Native pointer drag carries only a surface ID and calls the same move transition used by explicit move buttons.

## Resize and Layout

Expanded width defaults to 420 px and has domain bounds 320-560 px. The view computes `effectiveMax = max(320, min(560, viewportWidth - 560))`, reserving space for the expanded left sidebar and a usable center column at 1024 px. Window resize clamps the snapshot when necessary.

The vertical separator uses `role="separator"`, pointer capture/window listeners during drag, and keyboard controls. Because the Dock is right-anchored, moving the pointer left increases width. Arrow Left increases, Arrow Right decreases, Home selects minimum, and End selects the effective maximum.

The root shell remains `overflow-hidden`; the Dock panel owns `min-h-0` and local `overflow-y-auto`. Header, tabs, resizer, and rail use fixed tracks so badges/content cannot resize the shell.

## Accessibility

- Tabs use `role=tablist`, stable IDs, `aria-controls`, `aria-selected`, and roving `tabIndex`.
- Arrow Left/Right wrap; Home/End jump; closing an active tab focuses the selected fallback tab when one remains.
- Close and move commands are icon buttons with accessible labels and titles.
- The opener exposes `aria-haspopup=menu` / `aria-expanded`; menu items are keyboard reachable and Escape dismisses.
- The resizer exposes orientation and numeric value metadata.
- Collapsed rail buttons expose surface labels and selected state; activating one expands the Dock.

## Compatibility and Rollback

Pipeline domain/services/controllers are unchanged. Files/Git navigation uses existing `AppView` transitions. The legacy `rightCollapsed` state migrates into the Dock snapshot while retaining current labels and behavioral tests.

Rollback is the single T01 feature commit. There is no migration, persistence, process, network, or external state to unwind.

## Verification

Add focused domain, capability service, ToolDockView, RightSidebar, and AppShell tests. Run the full frontend gate and hardcoding guard. Use real Chromium at 1440x900 and 1024x768 for all primary interactions and layout metrics, then run a Mock-backed Tauri debug build.
