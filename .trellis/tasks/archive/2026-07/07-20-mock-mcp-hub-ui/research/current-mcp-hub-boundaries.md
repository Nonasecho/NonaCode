# Current MCP Hub Boundaries

## Scope Evidence

- `.trellis/tasks/07-17-frontend-mock-contracts/mock-first-task-roadmap.md:163` assigns M01 browse, search, category, and installation entry behavior.
- `.trellis/tasks/07-17-frontend-mock-contracts/liveagent-capability-inventory.md:84` names the public capability as MCP directory browsing, categories, search, and installation state behind `McpHubApi`.
- `.trellis/tasks/07-17-frontend-mock-contracts/continuation-handoff.md:45-50` repeats the M01 boundary and records F03/F06 as its completed dependencies.
- `src/components/Sidebar.tsx:99-103,126-130` already routes expanded and collapsed navigation to the `mcp` AppView.
- `src/app/AppShell.tsx:166,3538,3612-3632` defines the view but renders MCP through the shared coming-soon placeholder. There is no MCP domain, contract, fixture, store, service, controller, hook, or feature view yet.

M02 owns installed Server CRUD, enable/disable, testing, diagnostics, restart, and `tools/list`. K01-K03 own Skills behavior and K02 owns ClawHub. M01 therefore stops after a session-local installed catalog record is produced.

## Product Decisions

1. Installation is a complete deterministic Mock transition: `available -> installing -> installed`.
2. Successful installation creates an installed catalog record only. It does not create or configure an MCP Server.
3. Category taxonomy and membership are fixture-owned and referenced by stable IDs. React may render an `All` filter but must not infer categories from translated labels.
4. Search covers name, publisher, summary, and tags after trimming and case normalization. Category remains a separate composed filter.
5. M01 uses a bounded complete catalog. The result contract carries `total`, `hasMore: false`, and `nextCursor: null`; there is no cursor input or pagination UI. The roadmap and inventory never request cursors or load-more behavior, so pagination is deferred until a real registry requires it.
6. Ratings, reviews, accounts, billing, authentication, external registry links, and publisher management remain out of scope.

## Reusable Architecture Evidence

- `src/mocks/scenarioRuntime.ts:1-89` is the sole deterministic source for time, IDs, delays, injected errors, and event logs.
- `src/services/MockAgentSettingsService.ts:21-44` captures store generation around delayed operations and uses one operation name per runtime event.
- `src/mocks/MockAgentSettingsStore.ts:39-59,82-84,126-133,182-193` demonstrates generation guards, detached reads, optimistic revisions, no-op handling, and one revision increment per accepted mutation.
- `src/features/agent-settings/AgentSettingsController.ts:19-90` demonstrates independent request epochs, stale success/error suppression, input validation, and output correspondence checks.
- `src/features/history-search/HistorySearchController.ts:11-86` demonstrates normalized search inputs and scope/epoch invalidation.
- `src/app/createAppServices.ts:66-170` composes one canonical store and Mock service per app composition, sharing the same `ScenarioRuntime` without inventing a fake Tauri adapter.

M01 should follow the same layering:

```text
McpHubView
  -> useMcpHubState
  -> McpHubController
  -> McpHubService
  -> MockMcpHubService
  -> MockMcpHubStore
  -> fixture-owned catalog
```

## Integration and Verification Evidence

- `src/app/AppShell.tsx:3168-3181` centralizes navigation cancellation; the MCP hook can remain mounted at AppShell scope so session state survives navigation while stale reads are canceled.
- `src/app/AppShell.tsx:3482-3539` is the render branch where MCP must replace only its placeholder; Skills remains a placeholder for K01.
- `scripts/frontend-hardcoding-guard.mjs:7-15,45-100,177-188` scans UI/domain boundaries and rejects business object literals in UI, Mock nondeterminism, and Tauri imports outside approved boundaries.
- `src-tauri/tauri.conf.json:6-20` runs `pnpm build` before a debug Tauri build and defines the desktop window constraints.
- The required responsive checks are 1440x900 and 1024x768 with no root horizontal overflow or Header/Sidebar/content overlap.

Recommended gate order:

1. Focused domain, fixture/store, service, controller, hook, component, composition, and AppShell tests.
2. `pnpm check:hardcoding`.
3. `pnpm test --run`.
4. `pnpm build`.
5. `git diff --check`.
6. `python ./.trellis/scripts/task.py validate 07-20-mock-mcp-hub-ui`.
7. `pnpm tauri build --debug --no-bundle`.
8. Current-worktree browser verification at both required viewports.

## Remaining Questions

None. Repository evidence and the user's installation decision are sufficient to enter design review.
