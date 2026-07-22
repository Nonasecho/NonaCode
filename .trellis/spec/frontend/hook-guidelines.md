# Hook Guidelines

## Current Pattern

- React built-in hooks are used in `src/App.tsx`.
- `useEffect` performs the initial `health_check` IPC call.
- `useState` holds loading result and error state.
- `src/features/tool-dock/useToolDockState.ts` owns session-local Tool Dock presentation state. It reconciles validated catalog arrival and delegates every transition to the pure domain reducer; it performs no I/O or persistence.
- `src/features/terminal-jobs/useTerminalJobsState.ts` owns the workspace-scoped T02 projection over separate Terminal and Background Job ports. It delegates scope/race validation to a four-epoch controller while the shared Mock store remains canonical.
- `src/features/tunnel/useTunnelState.ts` owns the workspace-scoped T03 projection over `TunnelService`. It delegates independent read/mutation epochs to `TunnelController` while `MockTunnelStore` remains canonical.
- `src/features/mcp-hub/useMcpHubState.ts` owns the application-scoped M01 catalog projection. It delegates browse/install epochs and result correspondence to `McpHubController` while `MockMcpHubStore` remains canonical.
- `src/features/mcp-management/useMcpServerState.ts` owns the application-scoped M02 Server projection. It delegates load/catalog/per-Server epochs and result correspondence to `McpServerController` while `MockMcpServerStore` remains canonical.
- `src/features/skills/useSkillLibraryState.ts` owns the application-scoped K01/K03 library projection. It delegates load/preview/import/create/validate/package/delete and per-Skill epochs to `SkillLibraryController` while `MockSkillLibraryStore` remains canonical, import paths remain transient hook-only retry input, and deletion confirmation uses `ConfirmPort` before any service event.
- `src/features/clawhub/useClawHubState.ts` owns the application-scoped K02 catalog/detail/mutation projection. It delegates independent browse/detail and per-entry mutation epochs to `ClawHubController` while the injected K01 store remains the only installed-Skill owner.
- `src/features/memory/useMemoryBrowserState.ts` owns the workspace-aware Y01/Y02 list/detail/mutation projection. It delegates browse/read correspondence to `MemoryBrowserController`, mutation correspondence to `MemoryMutationController`, and delete confirmation to `ConfirmPort`; separately injected read/write services share one canonical `MockMemoryStore`.
- `src/features/memory/useMemoryOrganizerState.ts` owns Y03 settings drafts, live Models, quota, filtered history/report selection, decision selection, mutation/retry/feedback, and both clear workflows. It delegates correspondence and epochs to `MemoryOrganizerController`, destructive confirmation to `ConfirmPort`, and canonical Browse reconciliation to an AppShell callback over the same store.

## Rules

- Keep IPC side effects inside `useEffect` or a future feature hook.
- Type `invoke<T>()` with the expected response shape.
- Store command errors as displayable strings at the component boundary.
- Extract a custom hook only when the same IPC/state pattern repeats.
- Keep presentation hooks such as `useToolDockState` feature-local, typed, and free of service calls when their state is purely synchronous UI state.
- Mount `useTerminalJobsState` above Dock surface selection so closing, reordering, or switching surfaces does not reset canonical session-memory state.
- On workspace/service replacement, clear old Terminal and Job projection immediately, cancel all four epochs, then load both domains independently. A late success or failure must not update the replacement scope.
- Keep Terminal and Job read/mutation pending and errors independent. Keep authored Terminal input and Job commands in their components; the hook retains no command text for generic retry.
- Components clear authored drafts on `workspacePath` replacement. Enable create/start/mutations only after a complete snapshot exists, and keep same-domain refresh and mutation controls mutually locked.
- Mount `useTunnelState` above Dock surface selection. On workspace/service replacement, clear the old Tunnel snapshot and pending/error projection immediately, cancel both epochs, and load the replacement scope.
- Keep Tunnel read/mutation pending and errors independent. Derive the active badge from the validated snapshot, retain no authored port in the hook, and require a complete current snapshot before create or stop.
- Mount `useMcpHubState` once at AppShell scope and pass whether MCP is active. Leaving MCP cancels only browse projection and preserves query/category/result/install state; returning refreshes canonical data. Service replacement cancels both epochs and immediately clears every old projection before loading the replacement.
- Keep browse and install pending/error/retry state independent. Retain a successful result on a current browse failure, project one selected entry as `installing`, lock every Install action while pending, roll current failures back to `available`, and retry only the stable failed entry ID.
- Mount `useMcpServerState` once at AppShell scope beside the Hub hook and pass whether the Servers section is active. Leaving the section cancels visible callbacks while mounted panels preserve authored drafts; returning reloads canonical state. Service replacement cancels every epoch, clears old projection/selection/intent/pending/errors/retry/tools, and advances `draftResetVersion`.
- Keep catalog create state and per-Server operation state independent. Different Server IDs may be pending concurrently, but one target is locked. Retain successful data on refresh failure, retain prior tools as stale when appropriate, and keep secret-bearing create/update drafts out of hook retry state.
- Mount both Skills hooks once at AppShell scope and pass the active subtab. Navigation cancels visible reads but not accepted canonical mutations. Pass `clawHubState.libraryMutationVersion` to the Library so active K01/K03 state reloads immediately after a non-blocked K02 completion.
- Keep Skill load, preview, import, create, and per-target enable/validate/package/delete pending/error/retry state independent. Retain detached authored create input only for the current service, retain validation reports and artifacts only while their Skill/revisions correspond, and confirm every delete intent before constructing its mutation input. Mirror retained preview data in a ref rather than making the preview loader depend on `preview.data`, which would retrigger the selection effect after every successful preview object replacement.
- Increment `libraryMutationVersion` after import, create, validation, or delete so an active Stage projection captures current membership/health. Do not increment it for packaging. AppShell loads Stage state while either Settings/Stages or Skills/Library is active; a successful Stage mutation immediately replaces the Library binding projection.
- Keep ClawHub browse, detail, and per-entry mutation/error/retry state independent. Retain only stable entry/action/version/policy retry intent, confirm overwrite before the service call, and clear projection/intent/library signal on service replacement.
- Mount `useMemoryBrowserState` once at AppShell scope and keep the Memory view mounted/hidden across temporary navigation. Pass both service ports, the active available workspace, Memory-view activity, and `ConfirmPort`. Temporary navigation preserves query/page/selection/detail and component-local drafts; workspace or either service identity replacement clears projections, refs, pending/error/retry state, advances `draftResetVersion`, and then loads the replacement.
- Keep browse, detail, and mutation errors independent. One global mutation token locks only conflicting writes; browsing remains available. Mutation success reconciles through the read port, and a failed reconciliation exposes browse retry without replaying the committed mutation.
- Create/update retain no generic retry input because their authored content remains in the mounted dialog. Accept/delete retain an exact descriptor only for non-`AppError` runtime exceptions or `NETWORK_ERROR | IPC_ERROR | UNKNOWN_ERROR`; validation, stale revision, and not-found failures do not. Clear exact retry when service/workspace/projection changes or its captured revisions no longer match.
- Mount `useMemoryOrganizerState` beside the Browser hook and keep both modes mounted. Temporary mode/view navigation preserves same-workspace settings/history/report selection; workspace or Organizer-service replacement clears projections, pending state, exact retry, and authored settings through `draftResetVersion` before loading the replacement.
- Organizer settings/run/apply retries retain only detached revision-bound descriptors for recoverable errors. Confirmation cancel starts no service work. Apply/Memory-clear success refreshes quota/history and signals Browser reconciliation; a later read failure must never replay the committed mutation.

## Anti-Patterns

- Do not apply these React hook rules to `.codex/hooks/` Python host hooks.
- Do not create generic data-fetching hooks before multiple commands share the pattern.
