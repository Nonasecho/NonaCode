# Y01 Planning Evidence

## Authoritative Scope

- `.trellis/tasks/07-17-frontend-mock-contracts/mock-first-task-roadmap.md:169`
  defines Y01 as Mock Memory list, filter, read, and search on
  `feat/mock-memory-browser-ui`; lines 174-175 assign mutation and Organizer
  work to Y02 and Y03.
- `.trellis/tasks/07-17-frontend-mock-contracts/liveagent-capability-inventory.md:89`
  maps the visible Memory surface to a replaceable `MemoryApi`; lines 120-133
  require domain contracts, deterministic fixtures/adapters, async/error/race
  coverage, component tests, and no UI dependency on host/storage shapes.
- `.trellis/tasks/07-17-frontend-mock-contracts/prd.md:47` requires a Memory
  list/search/detail prototype and explicitly excludes real Memory Rust CRUD,
  reconcile, archive, database migration, and backend schema work.
- `.trellis/tasks/07-17-mock-memory-ui/prd.md:3` marks the old broad task as
  superseded. Its list/search/detail fields and relationship requirements remain
  useful history, while its mutation/quota actions belong to Y02/Y03.

## Future Backend Compatibility

- `.trellis/tasks/07-16-tiered-memory-architecture/design.md:44` establishes
  content as the truth source and indexes as disposable projections.
- The same design at lines 55-66 identifies global/project scopes; user,
  feedback, project, reference, and daily types; evidence; confidence; and
  supersedes/conflict relationships. Coding-stage records remain in Pipeline
  Ledger, not Memory.
- Lines 90-134 describe quota, Organizer, retention, and storage behavior. Those
  concepts constrain future compatibility but are intentionally absent from
  Y01 behavior.
- `.trellis/tasks/07-16-tiered-memory-architecture/prd.md:13` records a high
  confidence evidence rule, but the future schema is not finalized here.
  Y01 therefore displays typed confidence/evidence state without implementing
  extraction or downgrade policy.

## Existing Frontend Patterns

- `src/features/history-search/HistorySearchController.ts` demonstrates scoped
  query/detail epochs, blank-query handling, and stale success/failure
  suppression.
- `src/features/mcp-hub/useMcpHubState.ts` demonstrates committed filters,
  retained-data errors, retry identity, service replacement, and detached
  projections.
- `src/features/clawhub/ClawHubView.tsx` demonstrates the bounded responsive
  list/detail layout, accessible listbox selection, and local scrolling.
- `src/app/AppShell.tsx` owns first-class AppView state and mounts feature hooks
  above view selection so state survives temporary navigation.
- No Memory domain, service, fixture, store, controller, hook, or view currently
  exists under `src/`. Health metadata and Chat context `memory` sources are
  separate read models and must not become the Y01 store.

## Decisions

1. Y01 is workspace-aware and read-only: global plus active-project entries.
2. Search is deterministic Mock matching, not a claim of real BM25/FTS parity.
3. Relations are explicit typed references; conflict and supersedes are never
   flattened into a generic duplicate relation.
4. AppShell owns the mounted state; workspace/service replacement clears it.
5. No Tauri adapter is added until the real backend contract exists.

## Session History Note

`trellis mem` was unavailable in both Git Bash and the Windows command path on
2026-07-22. Planning therefore used the persisted Trellis artifacts and current
source as the authoritative history.
