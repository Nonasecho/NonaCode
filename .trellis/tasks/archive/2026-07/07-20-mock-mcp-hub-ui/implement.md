# Implementation Plan: Mock MCP Hub

## Delivery Context

- Roadmap ID: M01
- Branch: `feat/mock-mcp-hub-ui`
- Base: `master@fc081a6` plus planning-only Trellis files on this branch
- Dependencies: F03 typed capability catalogs and F06 App Shell are complete
- Unlocks: M02 Mock MCP Server management
- Final feature commit:

  ```text
  feat(frontend): add mock mcp hub browsing

  Task-Id: M01
  ```

## Ordered Implementation

- [x] Run the PRD convergence pass, validate all planning artifacts, present them for user review, and activate only after approval with `task.py start`.
- [x] Load `trellis-before-dev` and the frontend/domain/reuse specs before editing product code.
- [x] Add `src/domain/mcpHub.ts` plus tests for bounds, DTO validation, status/timestamp invariants, normalized inputs, exact `total`/`hasMore: false`/`nextCursor: null` metadata, detached clones, and presentation projections.
- [x] Add original deterministic categories/catalog fixtures and tests for unique stable IDs, category references, canonical order, searchable fields, multi-category entries, initial available/installed states, and long content.
- [x] Add `McpHubService`, `MockMcpHubStore`, and store tests for composed search/category filtering, blank/all filters, complete bounded results, instance isolation, reset generation, one-at-a-time transient installation, success/failure rollback, revision rules, duplicate/stale/concurrent operations, and detached state.
- [x] Add `MockMcpHubService` and tests for one operation-name-only event per invocation, delay/error behavior, generation protection, runtime operation IDs/timestamps, input/output detachment, rejected-call immutability, and the observable `available -> installing -> installed` flow.
- [x] Add `McpHubController`, `useMcpHubState`, and tests for browse/install epochs, input/output correspondence, stale success/failure, retained data, retry, service replacement, active-view navigation, filter changes during installation, and session restoration.
- [x] Add `McpHubView` and component tests for accessible search submit/clear, fixture categories, result summary, initial loading, background refresh, empty/no-result, no-data and retained-data error/retry, available/installing/installed presentation, global pending lock, install failure/retry/success, keyboard focus, and long content.
- [x] Compose the MCP store/service in `createAppServices`, mount the hook at AppShell scope, replace only the MCP placeholder branch/test, and extend composition/AppShell tests for expanded/collapsed navigation, state restoration, service replacement, all-Mock/all-Tauri/mixed always-Mock MCP injection, and unrelated-domain non-interference.
- [x] Add `.trellis/spec/frontend/mcp-hub-contract.md`; update the frontend index and only directly affected general frontend specs.
- [x] Run focused tests and hardcoding/type/build gates, then load `trellis-check`, resolve every finding, and complete the full-scope review.
- [x] Run current-worktree browser checks at 1440x900 and 1024x768 plus the Mock-backed Tauri debug build; capture task-specific DOM/state and overflow/overlap evidence.
- [x] Produce exactly one M01 feature commit, ff-only merge it to `master`, rerun post-merge regression, archive with the feature hash, update the continuation handoff, record the journal separately, push, and remove the local feature branch.

## Expected Files

```text
src/domain/mcpHub.ts
src/domain/mcpHub.test.ts
src/contracts/McpHubService.ts
src/mocks/fixtures/mcpHubFixtures.ts
src/mocks/fixtures/mcpHubFixtures.test.ts
src/mocks/MockMcpHubStore.ts
src/mocks/MockMcpHubStore.test.ts
src/services/MockMcpHubService.ts
src/services/MockMcpHubService.test.ts
src/features/mcp-hub/McpHubController.ts
src/features/mcp-hub/McpHubController.test.ts
src/features/mcp-hub/useMcpHubState.ts
src/features/mcp-hub/useMcpHubState.test.tsx
src/features/mcp-hub/McpHubView.tsx
src/features/mcp-hub/McpHubView.test.tsx
src/app/createAppServices.ts
src/app/createAppServices.test.ts
src/app/AppShell.tsx
src/app/AppShell.test.tsx
.trellis/spec/frontend/mcp-hub-contract.md
.trellis/spec/frontend/index.md
```

Additional general frontend spec files may change only when implementation proves their executable guidance is directly affected.

## Focused Test Gate

```powershell
pnpm test --run src/domain/mcpHub.test.ts src/mocks/fixtures/mcpHubFixtures.test.ts src/mocks/MockMcpHubStore.test.ts src/services/MockMcpHubService.test.ts src/features/mcp-hub/McpHubController.test.ts src/features/mcp-hub/useMcpHubState.test.tsx src/features/mcp-hub/McpHubView.test.tsx src/app/createAppServices.test.ts src/app/AppShell.test.tsx
```

## Full Gates

```powershell
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate 07-20-mock-mcp-hub-ui
pnpm tauri build --debug --no-bundle
```

## Browser Verification Matrix

At both 1440x900 and 1024x768:

1. Open MCP from expanded and collapsed Sidebar navigation.
2. Verify initial deterministic browse and installed/available states.
3. Filter by category, search across each approved field, submit blank input, clear, and verify no-result versus empty-catalog copy.
4. Exercise successful install and observe available, pending installing, and installed states.
5. Inject browse and install failures, retry, and verify retained data/input/focus.
6. Navigate away during browse and installation, return, and verify stale suppression plus session restoration.
7. Verify keyboard reachability, visible focus, accessible status feedback, long-content fit, zero root horizontal overflow, and zero shell overlap.

## Risk and Rollback Points

- AppShell is a shared integration point. Keep MCP state inside its feature hook and change only service injection, hook mounting, render routing, and the placeholder type boundary.
- `installing` is transient while catalog revision changes only on successful completion. Store/service tests must lock down rollback, reset generation, duplicate calls, and exactly-one revision advancement.
- Search/category filtering is business logic. Keep it in the domain/store/service path; React renders the returned projection and must not own catalog arrays or translated-label comparisons.
- A late installation may complete after filters or navigation change, but an obsolete browse/result must not overwrite the current projection. Service replacement/reset must isolate old work.
- Mock runtime events must not include query text or catalog business data. Fixtures own all content and ordering.
- Rollback is the one M01 feature commit. No host, network, package, process, filesystem, database, IPC, or remote state requires cleanup.
