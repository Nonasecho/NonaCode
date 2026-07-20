# Tool Dock Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code changes Tool Dock surface metadata, local tab state, workbench shell integration, the Pipeline/Terminal/Background Jobs Dock surfaces, or the Files/Git launchers. T01 owns the generic container. T02 owns Terminal and Background Jobs, Local Tunnel belongs to T03, and SSH/SFTP, Gateway, and Remote WebUI are permanently excluded.

The Tool Dock is a workbench-only presentation surface. It adds no process execution, network connection, filesystem or Git mutation, Tauri command, transport DTO, persistence, or global store.

## 2. Signatures

```typescript
type ToolDockSurfaceId = 'pipelines' | 'tools' | 'terminal' | 'jobs';
type ToolDockSurfaceKind = 'pipeline' | 'launcher' | 'terminal' | 'background-jobs';

interface ToolDockSurfaceDefinition {
  id: ToolDockSurfaceId;
  label: string;
  description: string;
  icon: 'pipelines' | 'tools' | 'terminal' | 'jobs';
  kind: ToolDockSurfaceKind;
  defaultOrder: number;
  defaultOpen: boolean;
  defaultActive: boolean;
}

interface ToolDockSurfaceCatalog {
  revision: number;
  surfaces: ToolDockSurfaceDefinition[];
}

interface ToolDockSnapshot {
  catalogRevision: number;
  openSurfaceIds: ToolDockSurfaceId[];
  activeSurfaceId: ToolDockSurfaceId | null;
  collapsed: boolean;
  width: number;
}

interface CapabilityService {
  getToolDockSurfaceCatalog(): Promise<ToolDockSurfaceCatalog>;
}

type ToolDockAction =
  | { type: 'reconcile'; catalog: ToolDockSurfaceCatalog }
  | { type: 'activate' | 'open' | 'close'; surfaceId: ToolDockSurfaceId }
  | { type: 'move'; surfaceId: ToolDockSurfaceId; toIndex: number }
  | { type: 'set-collapsed'; collapsed: boolean }
  | { type: 'set-width'; width: number; maximumWidth?: number };
```

The Tools launcher has two stable actions: `files -> files` and `git-review -> git`.

## 3. Contracts

### Catalog Boundary

The revision-2 Mock catalog contains `pipelines` (`pipeline`), `tools` (`launcher`), `terminal` (`terminal`), and `jobs` (`background-jobs`) in that order. The original two surfaces default open and `pipelines` remains the sole default-active surface. T02 surfaces default closed and are discovered through the opener. React keys behavior by stable IDs and never defines a translated-title surface registry.

`MockCapabilityService` records the operation, applies the `ScenarioRuntime` error/delay boundary, validates the fixture, and returns detached entries. AppShell cancels results from an obsolete capability adapter. Once a catalog is accepted, both the rendered catalog and `ToolDockSnapshot` advance monotonically: a lower revision from a replacement adapter is ignored by both, while an equal or newer revision may reconcile. This prevents a newer snapshot from being rendered against older surface definitions.

### Session-Local State

The revision-2 initial catalog-backed state is open order `pipelines, tools`, active `pipelines`, expanded, and 420 px wide. Reconciliation from revision 1 preserves existing open/order choices and does not force `terminal` or `jobs` open. The exhaustive reducer owns every state change:

- `activate` selects an open surface.
- `open` appends and activates a closed available surface; an open surface is only activated.
- `close` selects the next surface, otherwise the previous surface; final close yields `activeSurfaceId=null`.
- `move` reorders without changing active identity.
- `set-collapsed` preserves open order, active identity, and width.
- `set-width` rounds and clamps to the domain and viewport maximum.
- `reconcile` removes unavailable IDs, preserves relative order and user-closed choices, and uses defaults only at revision 0.

Changed snapshots own fresh arrays. Semantic no-ops return the same object. `useToolDockState` performs no I/O. AppShell owns the hook above the workbench branch, so navigation and workspace replacement do not reset Dock state.

### Shell, Interaction, and Layout

`RightSidebar` adapts `pipelines` to the existing Pipeline controller, `tools` to existing Files/Git navigation callbacks, and `terminal` / `jobs` to the shared T02 hook projection. The Jobs tab badge is the current validated workspace's running-job count. While the catalog is absent, the existing Pipeline surface remains visible in a stable 420 px fallback. Dock actions never mutate workspace selection, Terminal/Jobs, Pipeline history/lifecycle, Files, Git, Chat, Settings, execution coordination, platform ports, or fixtures.

Open surfaces have stable ARIA tab/panel relationships and roving focus. Arrow Left/Right wrap; Home/End jump; close restores focus to the selected fallback. Native drag and explicit move commands share the reducer transition. The plus opener lists only closed surfaces, supports Escape and trigger-focus restoration, and remains available in expanded, collapsed, and empty states. The 64 px rail activates a surface and expands the Dock.

Expanded width is bounded to 320-560 px. The effective maximum is `max(320, min(560, viewportWidth - 560))`: 560 px at 1440 and 464 px at 1024. The separator exposes numeric ARIA values; Arrow Left increases, Arrow Right decreases, Home selects minimum, and End selects maximum. The app root remains overflow-hidden and Dock content scrolls locally without layout shifts.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Catalog is not an object, has a non-positive revision, or has no surfaces | `AppError('VALIDATION_ERROR', ...)`; no accepted catalog or snapshot mutation |
| Surface ID/icon/kind is unsupported or duplicated | `VALIDATION_ERROR`; no accepted catalog or snapshot mutation |
| Label/description is non-canonical, order is negative/duplicated, or defaults are invalid | `VALIDATION_ERROR`; no accepted catalog or snapshot mutation |
| Replacement adapter resolves after it became obsolete | Result is ignored by the AppShell effect cleanup |
| Incoming catalog revision is lower than the accepted revision | Catalog and snapshot both retain the current generation |
| Reconcile removes the active surface | Select the first remaining open surface, otherwise `null` |
| Unknown target, invalid move, same-position move, non-finite width, or unchanged value | Return the same snapshot object |
| Final open surface is closed | Valid empty Dock with opener and `activeSurfaceId=null` |
| Catalog is still loading | Render the stable Pipeline fallback; do not invent catalog entries |

## 5. Good / Base / Bad Cases

- Good: close and reopen surfaces, reorder, resize, collapse, navigate to Files, replace the workspace, and return to the workbench with the same session-local Dock state and no business mutation calls.
- Good: reconcile a revision-1 user snapshot with revision 2, preserve `pipelines, tools`, keep both T02 surfaces closed, then open either from the opener.
- Good: accept revision 2, replace the capability adapter with a revision-1 response, and continue rendering the revision-2 catalog and snapshot together.
- Base: load the workbench before the catalog resolves and show the existing Pipeline fallback; close the final tab and retain reachable reopen/collapse controls.
- Base: reconcile a newer catalog that removes the active surface and select the first remaining open surface without reopening a user-closed surface.
- Bad: key tabs by translated labels, let a lower catalog revision replace only the rendered definitions, force T02 surfaces open during migration, or infer future Tunnel/remote surfaces in JSX.
- Bad: let Dock actions refresh or mutate Pipeline, workspace, Files, Git, Chat, Settings, execution, or platform state.

## 6. Tests Required

- Domain: catalog/snapshot validation, detached clones, every transition, identity no-ops, revision-zero initialization, stale revision rejection, close fallback, empty/reopen, reconcile removal, collapse, and width bounds.
- Service/composition: approved surfaces/actions only, revision-2 stable IDs/icons/kinds and defaults, replaceable Mock adapter, runtime event/error/delay behavior, validation, and detached returns.
- Component: tab/panel semantics, pointer and keyboard activation, focus after close/reorder, drag and explicit reorder, opener/empty/collapsed states, and pointer/keyboard resizing.
- AppShell: state survives view/workspace changes, replacement adapters cannot regress catalog revisions, Tools launches Files/Git, Terminal/Jobs open through the opener with a current running badge, Pipeline behavior remains intact, and all unrelated mutation boundaries stay untouched.
- Gates: focused Vitest, `pnpm check:hardcoding`, full Vitest, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug build, and current-worktree browser checks at 1440x900 and 1024x768.

## 7. Wrong vs Correct

Wrong: accept every asynchronous catalog and key behavior by display text.

```typescript
service.getToolDockSurfaceCatalog().then(setCatalog);
const active = surfaces.find((surface) => surface.label === selectedTitle);
```

Correct: cancel obsolete adapters, keep accepted revisions monotonic, and use stable IDs.

```typescript
service.getToolDockSurfaceCatalog().then((incoming) => {
  if (!current) return;
  setCatalog((accepted) => (
    accepted && incoming.revision < accepted.revision ? accepted : incoming
  ));
});

const active = surfaces.find((surface) => surface.id === snapshot.activeSurfaceId);
```
