# Current Terminal and Background Jobs Boundaries

## Authority

- `mock-first-task-roadmap.md` assigns Terminal sessions and Background Jobs to T02 after T01 and W01.
- `liveagent-capability-inventory.md` requires multiple Terminal sessions, input/output, resize, exit state, and Background Job list/log/status/stop behind `TerminalApi` and `BackgroundJobApi` directions.
- `continuation-handoff.md` records 43 approved atomic tasks, 28 complete, 15 remaining, and T02 as the next dependency-ready child.
- T04 SSH/SFTP, R01 Gateway, and R02 Remote WebUI are permanently excluded. T03 alone owns Local Tunnel.

## Verified Dependency State

- T01 is archived at `.trellis/tasks/archive/2026-07/07-20-mock-tool-dock-ui/task.json` with feature commit `9eb50fa9513af6faab774d592209dc1298bc8fe9`.
- W01 is completed at `.trellis/tasks/07-17-workspace-api-adapter/task.json` with commit `3a9d7f0`.
- `git merge-base --is-ancestor` confirms both commits are in current master.
- No prior T02 task directory or implementation existed before this task was created.

## Existing Integration Points

- `src/domain/toolDock.ts` currently exhausts `pipelines | tools` IDs/icons and `pipeline | launcher` kinds.
- `src/mocks/fixtures/capabilityFixtures.ts` publishes revision 1 with both T01 surfaces default open and Pipeline default active.
- `ToolDockView` already owns opener discovery, ARIA tabs/panels, close/reopen/reorder, collapsed rail, badges, and bounded width.
- `RightSidebar` exhaustively adapts only Pipeline and Tools. `AppShell` owns the Dock hook above workbench rendering and accepts capability revisions monotonically.
- `createAppServices` composes Mock-only feature ports directly and already uses shared stores for domains that need canonical cross-consumer state.

## Reusable Patterns

- Recent Mock features use camelCase domain DTOs, small service ports, a canonical session-memory store, `ScenarioRuntime` delay/error/event boundaries, detached clone helpers, optimistic revisions, and request-epoch controllers.
- Workspace changes clear visible projections and cancel UI epochs while allowing canonical old-scope Mock completion only when the store generation remains current.
- Authored user content stays component-local on failure; generic retry state carries only content-free actions.
- Dense desktop surfaces use lucide icon controls, bounded panes, local scroll, explicit loading/error/empty states, and no nested decorative cards.

## Planning Decisions

- Add two real Dock surfaces, `terminal` and `jobs`, at catalog revision 2. Both default closed so T01 open/order choices remain intact and discovery happens through the existing opener.
- Keep separate `TerminalService` and `BackgroundJobService` ports over one shared `MockTerminalJobsStore` with independent revisions.
- Use fixture-owned deterministic Terminal command recipes and seeded Job histories. No command or job starts a host process.
- Mount a feature hook in AppShell and keep RightSidebar as the surface adapter, avoiding another large block of feature state in AppShell.
- Use one T02-specific frontend contract plus direct updates to the existing Tool Dock/general frontend specs.
