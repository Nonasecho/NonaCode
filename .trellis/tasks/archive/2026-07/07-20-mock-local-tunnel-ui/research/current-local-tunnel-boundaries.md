# Current Local Tunnel Boundaries

## Authority

- `mock-first-task-roadmap.md` assigns create, status, public URL inspection, and stop to T03 after T01.
- `liveagent-capability-inventory.md` names a replaceable `TunnelApi` direction and requires domain contract, deterministic Mock adapter/fixture/scenario, component coverage, race handling where applicable, and no UI-to-native coupling.
- T04 SSH/SFTP, R01 Gateway, and R02 Remote WebUI are permanently excluded and are not T03 acceptance gaps.

## Current Repository Evidence

- T01 is complete at `9eb50fa9513af6faab774d592209dc1298bc8fe9`; its generic Dock supports stable catalog IDs, closed-surface discovery, ordering, collapse, resize, and conservative revision reconciliation.
- T02 is complete at `8f51e574afba13759db40b737aebd0de63c928f0`; it demonstrates the approved workspace-scoped domain/port/fixture/store/service/controller/hook/Dock-surface pattern and no-host-execution boundary.
- `src/domain/toolDock.ts` and `src/mocks/fixtures/capabilityFixtures.ts` currently define revision 2 with `pipelines`, `tools`, `terminal`, and `jobs`.
- `src/app/createAppServices.ts`, `src/app/AppShell.tsx`, and `src/components/RightSidebar.tsx` are the only required composition path. There is no existing Tunnel domain, service, fixture, store, controller, hook, UI, Tauri command, Rust implementation, or persistence contract.

## Planning Decisions

- Model one current Tunnel per workspace because the approved task asks for one create/status/stop workflow and does not ask for history or concurrent Tunnel management.
- Use a user-authored integer local port. Do not prefill a business port in JSX.
- Use a fixture-owned reserved `.invalid` HTTPS origin for deterministic public URLs. Displaying the URL is inspection only and performs no request.
- Keep active/stopped/failed as validated entity states. Runtime operation failures remain focused read/mutation errors and do not fabricate a failed canonical Tunnel.
- Use an independent optimistic revision and a two-epoch controller. T03 does not share the T02 store or revision because it is independently replaceable and must not create cross-domain coupling.
- Advance the Tool Dock to revision 3 and append a default-closed `tunnel` surface. Existing revision-2 snapshots retain user choices; no migration reopens or reorders surfaces.
