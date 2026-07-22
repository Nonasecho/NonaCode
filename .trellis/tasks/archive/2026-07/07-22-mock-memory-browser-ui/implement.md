# Implementation Plan: Mock Memory Browser

## 1. Planning and Baseline

- [x] Confirm clean `master` at the pushed K03 completion and create
  `feat/mock-memory-browser-ui`.
- [x] Persist Y01/Y02/Y03 boundaries, backend compatibility evidence, PRD,
  design, implementation plan, and task metadata.
- [x] Load `trellis-before-dev`, read every routed frontend spec, and capture
  focused/full/build/hardcoding baselines before product edits.

## 2. Domain and Mock Data Layer

- [x] Add Memory scopes, types, confidence/evidence, filters, summaries,
  matches, relations, detail, browse/read inputs, pages, bounds, catalogs,
  normalization, validation, cloning, and presentation helpers with domain
  tests.
- [x] Add the read-only `MemoryBrowserService` contract.
- [x] Add deterministic global/multi-workspace/empty/long/multilingual/evidence/
  relation fixtures without React-owned business arrays.
- [x] Implement a detached read-only `MockMemoryStore` with workspace visibility,
  intersecting filters, deterministic matching/order, pagination, detail,
  missing relation targets, and reset; cover it directly.
- [x] Implement `MockMemoryBrowserService` with scenario-controlled browse/read
  delay and failure behavior plus service tests.

## 3. Controller and State

- [x] Implement `MemoryBrowserController` with workspace validation, independent
  browse/read epochs, cancellation, strict result validation, and detached
  boundaries; test stale success/failure and scope replacement.
- [x] Implement `useMemoryBrowserState` with draft/committed intent, filters,
  list/detail state, selection, retained errors, retries, refresh, relation
  navigation, service/workspace reset, and stale callback suppression.
- [x] Cover initial load, filter/search/clear, empty/no-result, list/detail
  failures, retained data, retries, relation targets, navigation persistence,
  workspace isolation, and service replacement.

## 4. UI and Composition

- [x] Add a bounded accessible Memory master/detail view using lucide icons,
  domain-owned filter catalogs, listbox keyboard navigation, visible focus,
  live feedback, independent async/error states, and local wrapping/scrolling.
- [x] Extend `AppServices` and Mock composition with the canonical Memory store
  and service.
- [x] Add Memory to `AppView`, expanded/collapsed Sidebar navigation, and
  AppShell-mounted state/view wiring without crossing unrelated feature stores.
- [x] Add component and AppShell integration tests for navigation, persistence,
  workspace switch, stale reads, service replacement, and domain isolation.

## 5. Specs and Review

- [x] Add `.trellis/spec/frontend/memory-browser-contract.md` with scope,
  signatures, contracts, data flow, error matrix, tests, and forbidden patterns.
- [x] Update the frontend index and only the directly affected directory,
  component, hook, state, type-safety, and quality guidance where Y01 creates a
  reusable executable rule.
- [x] Run independent acceptance, architecture/atomicity, UI/accessibility,
  scope, and spec/test reviews; verify every material finding against code and
  resolve it on the feature branch.

## 6. Focused and Full Gates

```powershell
pnpm test --run <Y01 domain/store/service/controller/hook/view/AppShell tests>
pnpm check:hardcoding
pnpm exec tsc --noEmit --pretty false
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate 07-22-mock-memory-browser-ui
pnpm tauri build --debug --no-bundle
```

## 7. Browser Verification

At actual 1440x900 and 1024x768 in fresh Chrome:

1. Open Memory from expanded and collapsed Sidebar, navigate away/back, and
   verify same-workspace list/query/filter/selection restoration.
2. Exercise initial/background loading, all scope/type intersections, clear,
   empty fixture, and filtered/search no-result states.
3. Search long English and multilingual fixtures, inspect bounded excerpts, and
   verify selection plus full detail/evidence/aliases.
4. Traverse supersedes/conflict relations, including an unavailable target,
   without exposing mutation controls.
5. Exercise initial list failure, retained list failure, detail failure, explicit
   retries, late results, workspace switching, and service reset/replacement.
6. Verify pointer and keyboard list navigation, focus visibility, live status,
   local list/detail scrolling, actual viewport dimensions, zero document/root
   horizontal overflow, and zero Header/Sidebar/Memory overlap.

Persist task-specific screenshots, exact geometry, interaction flags, and error
logs under task research. Temporary harness/dependencies must be removed.

## 8. Delivery

- [x] Produce exactly one `feat(frontend): add mock memory browser` commit with
  `Task-Id: Y01`, fast-forward merge to `master`, rerun post-merge regression,
  archive separately, update continuation to 36/43 and 7 remaining with Y02
  next, record the journal separately, push, and delete the merged feature
  branch.

## Expected Files

```text
src/domain/memory.ts
src/domain/memory.test.ts
src/contracts/MemoryBrowserService.ts
src/mocks/fixtures/memoryFixtures.ts
src/mocks/fixtures/memoryFixtures.test.ts
src/mocks/MockMemoryStore.ts
src/mocks/MockMemoryStore.test.ts
src/services/MockMemoryBrowserService.ts
src/services/MockMemoryBrowserService.test.ts
src/features/memory/MemoryBrowserController.ts
src/features/memory/MemoryBrowserController.test.ts
src/features/memory/useMemoryBrowserState.ts
src/features/memory/useMemoryBrowserState.test.tsx
src/features/memory/MemoryBrowserView.tsx
src/features/memory/MemoryBrowserView.test.tsx
src/app/createAppServices.ts
src/app/createAppServices.test.ts
src/app/AppShell.tsx
src/app/AppShell.test.tsx
src/components/Sidebar.tsx
.trellis/spec/frontend/memory-browser-contract.md
.trellis/spec/frontend/index.md
```

## Risk and Rollback Points

- Do not reuse health counts, Chat context sources, History Search results, or
  Pipeline Ledger as the Memory truth source.
- Do not let read-only Y01 grow mutation, quota, Organizer, extraction,
  persistence, Rust, IPC, filesystem, or database behavior.
- Do not promise production search ranking or freeze a backend storage schema.
- AppShell and Sidebar changes are shared hotspots; keep them limited to the
  Memory AppView/service/state wiring and verify unrelated navigation.
- The rollback unit is the one Y01 feature commit.
