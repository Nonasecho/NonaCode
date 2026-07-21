# Implementation Plan: Mock MCP Server Management

## Delivery Context

- Roadmap ID: M02
- Branch: `feat/mock-mcp-management-ui`
- Base: `master@64a7f1e`
- Dependencies: M01 Mock MCP Hub and C06 Chat tool approval/queue are complete
- Final feature commit:

  ```text
  feat(frontend): add mock mcp server management

  Task-Id: M02
  ```

## Ordered Implementation

- [x] Converge the PRD/design/implementation artifacts, validate the task, and activate M02 through `task.py start` using the current goal session identity.
- [x] Load `trellis-before-dev`, the frontend index, MCP Hub/provider credential contracts, and the cross-layer/reuse guidance before product edits.
- [x] Add `src/domain/mcpServer.ts` and tests for bounds, all three transport unions, sensitive-value redaction/update rules, capabilities, catalog/Server revisions, lifecycle/test/diagnostic/tool invariants, complete result correspondence, retry projection, detached clones, and presentation labels.
- [x] Add original MCP Server/diagnostic/tool fixtures and tests for unique stable identity/order, all transport/status/health cases, deriving the source ID from the current installed Hub fixture, long content, zero/multiple tools, and no raw secret values.
- [x] Add `MockMcpServerStore` and tests for a per-operation current Hub read callback, create/update/delete legality, independent catalog/Server revisions, per-Server concurrency, delete-versus-target-operation locking, transient lifecycle refresh with unchanged revision, rollback, reset generation, Hub installing/reset source races, test/diagnostic retention and invalidation, tools ownership/stale revision, detachment, and instance isolation.
- [x] Add `McpServerService` plus `MockMcpServerService` and tests for one operation-name-only event per well-formed invocation (including business rejection), no event for invalid shape, runtime IDs/timestamps/delay/error, secret-free events/errors/results, generation protection, business failure as data, current rollback, and cross-Server parallelism.
- [x] Add `McpServerController`, `useMcpServerState`, and tests for independent load/catalog/per-Server epochs, output correspondence, retained data, safe content-free retry, authored-draft exclusion, confirmation, selection, navigation, accepted background completion, source intent, hook-local tools retention, transient same-revision refresh, service replacement, and draft-reset version.
- [x] Add shared MCP local tabs plus `McpServerManagementView` tests for master/detail, create/edit/delete, three transport forms, status-only values, lifecycle controls, test/diagnostics/tools states, error/retry, keyboard/focus/live regions, responsive stacking, and long content.
- [x] Extend `McpHubView` only with revised no-auto-create copy and the installed-entry `Configure Server` action; keep it hidden for available/installing entries, add `McpWorkspaceView`, keep Hub/Server panels mounted, and preserve all M01 browse/install behavior and tests.
- [x] Compose one shared Hub store plus the new Server store/service in `createAppServices`; mount both hooks at AppShell scope and extend composition/AppShell tests for Mock/Tauri/mixed injection, Hub-to-Server intent, expanded/collapsed navigation, navigation restoration, service replacement, confirmation cancel/accept, and unrelated-domain non-interference.
- [x] Add `.trellis/spec/frontend/mcp-server-management-contract.md`; update the frontend index and only directly affected general frontend specs.
- [x] Run focused tests and hardcoding/type/build gates, load `trellis-check`, fix every verified finding, and repeat until the full-scope review is green.
- [x] Run current-worktree browser checks at 1440x900 and 1024x768 plus the Mock-backed Tauri debug build; persist DOM/state and overflow/overlap evidence under `research/`.
- [x] Produce exactly one M02 feature commit, ff-only merge it to `master`, rerun post-merge regression, archive with the feature hash, update the continuation handoff to 32/43 and 11 remaining, record the journal separately, push, and remove the local feature branch.

## Expected Files

```text
src/domain/mcpServer.ts
src/domain/mcpServer.test.ts
src/domain/mcpServerForm.ts
src/contracts/McpServerService.ts
src/mocks/fixtures/mcpServerFixtures.ts
src/mocks/fixtures/mcpServerFixtures.test.ts
src/mocks/MockMcpServerStore.ts
src/mocks/MockMcpServerStore.test.ts
src/services/MockMcpServerService.ts
src/services/MockMcpServerService.test.ts
src/features/mcp-management/McpServerController.ts
src/features/mcp-management/McpServerController.test.ts
src/features/mcp-management/useMcpServerState.ts
src/features/mcp-management/useMcpServerState.test.tsx
src/shared/mcpServerState.ts
src/features/mcp-management/McpServerManagementView.tsx
src/features/mcp-management/McpServerManagementView.test.tsx
src/features/mcp-hub/McpHubView.tsx
src/features/mcp-hub/McpHubView.test.tsx
src/features/mcp/McpWorkspaceView.tsx
src/features/mcp/McpWorkspaceView.test.tsx
src/app/createAppServices.ts
src/app/createAppServices.test.ts
src/app/AppShell.tsx
src/app/AppShell.test.tsx
.trellis/spec/frontend/mcp-server-management-contract.md
.trellis/spec/frontend/index.md
```

Additional general frontend spec files may change only when executable guidance
is directly affected.

## Focused Test Gate

```powershell
pnpm test --run src/domain/mcpServer.test.ts src/mocks/fixtures/mcpServerFixtures.test.ts src/mocks/MockMcpServerStore.test.ts src/services/MockMcpServerService.test.ts src/features/mcp-management/McpServerController.test.ts src/features/mcp-management/useMcpServerState.test.tsx src/features/mcp-management/McpServerManagementView.test.tsx src/features/mcp/McpWorkspaceView.test.tsx src/features/mcp-hub/McpHubView.test.tsx src/app/createAppServices.test.ts src/app/AppShell.test.tsx
```

## Full Gates

```powershell
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate 07-20-mock-mcp-management-ui
pnpm tauri build --debug --no-bundle
```

## Browser Verification Matrix

At both 1440x900 and 1024x768:

1. Open MCP from expanded and collapsed Sidebar navigation; switch Hub/Servers and verify both panels retain state.
2. Use an installed Hub card to open a prefilled Server create form without auto-creation.
3. Create and edit `stdio`, `streamable-http`, and `sse` Servers; verify sensitive values become status-only after success and remain local after failure.
4. Exercise selection, refresh, validation errors, retained-data retry, delete cancel/accept, and valid empty state.
5. Enable, disable, restart, test, and diagnose; observe pending, success, business-unhealthy, injected failure, retry, and independent operations on different Servers.
6. Load zero and multiple tool definitions, inject tools failure, retry, and verify no Chat transcript/approval/queue mutation.
7. Navigate away during reads and accepted operations, return, replace services, and verify canonical restoration plus stale suppression.
8. Verify keyboard reachability, visible focus, live feedback, long-content containment, zero root horizontal overflow, and zero Header/Sidebar overlap.

## Risk and Rollback Points

- AppShell and MCP routing are shared integration points. Keep new state in the dedicated hook and alter only service composition, hook mounting, local MCP section routing, confirmation, and source intent.
- Never merge M01 and M02 services. Share only a read callback to the same Hub store so source validation is current and one-directional.
- Secret-bearing create/update inputs must not enter generic retry, notifications, errors, events, snapshots, fixtures, tests snapshots, or journal evidence.
- Catalog and per-Server revisions have different ownership. Create/delete use catalog revision; every existing-target operation uses only that Server revision.
- `tools/list` definitions are not C06 tool executions. No C06 DTO, message store, approval service, streaming service, or queue code should change.
- The rollback unit is the one M02 feature commit; there is no host, network, package, process, filesystem, database, IPC, or remote cleanup.
