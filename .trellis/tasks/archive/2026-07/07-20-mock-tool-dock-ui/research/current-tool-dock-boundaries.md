# Current Tool Dock Boundaries

## Authority

- `mock-first-task-roadmap.md` assigns tabs, switching, close, ordering, and size to T01; T02 owns Terminal/Background Jobs and T03 owns Local Tunnel.
- `liveagent-capability-inventory.md` names the contract direction `DockApi` and `ToolSurfaceCatalog` and permanently excludes SSH/SFTP, Gateway, and Remote surfaces.
- F03/F06 are complete; current shell and capability catalogs are the integration baseline.

## Current Source

- `src/components/RightSidebar.tsx` renders a fixed 420 px expanded aside or 64 px collapsed rail, the existing `PipelinePanel`, and `toolActions.slice(0, 4)`.
- `src/domain/capability.ts` gives `ToolAction` only title/subtitle/icon, so title is currently used as an unstable React key.
- `src/mocks/fixtures/capabilityFixtures.ts` contains Terminal, Tunnel, SSH, and Job actions owned by later or canceled tasks. They are not an authoritative T01 surface catalog.
- `src/app/AppShell.tsx` mounts the right sidebar only on the workbench and owns the existing collapse state, which makes it the correct owner for persistent session-local Dock state.

## Existing Patterns

- `SettingsSectionTabs` and `ExecutionCoordinationView` provide roving tab focus with Arrow Left/Right, Home, and End.
- Shell panels consistently require `min-h-0`, `min-w-0`, root `overflow-hidden`, and local scroll containers.
- There is no existing drag/split resize primitive or third-party dependency. T01 must provide a small native implementation and retain explicit accessible move controls.
- Existing async feature controllers use epochs for stale results, but T01 layout state performs no I/O and does not need a store/service/controller epoch layer.

## Planning Decision

T01 registers only `pipelines` and `tools` Dock surfaces. The Tools surface contains Files and Git navigation actions because those product views already exist. T02/T03 will register their real surfaces later. No placeholder claims future behavior.
