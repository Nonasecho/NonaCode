# Y03 Planning Evidence

Date: 2026-07-22

## Approved Local Sources

- `../07-17-frontend-mock-contracts/mock-first-task-roadmap.md` assigns Y03 the
  branch `feat/mock-memory-organizer-ui`, dependency Y02, and final commit
  `feat(frontend): add mock memory organizer controls`.
- `../07-17-frontend-mock-contracts/liveagent-capability-inventory.md` separates
  `MemoryOrganizerApi` settings/history/manual run/apply/quota/clear from Y01/Y02
  `MemoryApi` and requires typed domain, deterministic Mock, UI tests, adapter
  replaceability, and original implementation.
- `../07-16-tiered-memory-architecture/design.md` records the 500 ordinary-entry
  per-scope limit, daily exclusion/retention, organizer scan-to-apply lifecycle,
  merge/delete semantics, and content/index separation. Y03 models visible
  behavior only and does not implement this backend architecture.
- Archived Y01/Y02 PRDs assign Organizer, quota, history, apply, and bulk clear to
  Y03 while excluding real extraction, persistence, Rust/IPC, trash, and restore.
- Current `src/domain/memory.ts`, `src/mocks/MockMemoryStore.ts`, and app composition
  establish one canonical revisioned store, browse/mutation separation, locks,
  reset generation, and shared service injection.
- Current Rust code exposes only Memory limits/health and no Organizer command.

## Public Capability Semantics

Reference: <https://github.com/Stack-Cairn/LiveAgent/blob/main/docs/features/memory.md>

Only observable capability names and invariants were used:

- settings include Model, enabled schedule, frequency/time/weekday, scope, mode,
  next run, Run Now, history, quota warning, and clear;
- quota reports used/limit/headroom/archived/unreviewed/oldest unreviewed age,
  excludes daily, and uses 100/50/20/5 headroom thresholds;
- organizer uses scan -> cluster -> plan -> gate -> apply with keep, merge, delete,
  mark-review, and rewrite-hint actions;
- manual runs retain decisions for explicit review/apply, while history exposes
  status, trigger, metrics, notes, rejection buckets, and clear behavior;
- run reports preserve input/final counts, compression, deterministic usage, and
  starting quota headroom.

No external source code, component tree, styling, asset, test structure, or
product wording is copied. NonaCode's contracts, store transactions, UI, fixtures,
and tests are independently designed around its existing Y01/Y02 architecture.

## Resolved Decisions

- Use a separate Organizer port and the existing shared canonical Mock store.
- Manual Run Now stages a deterministic plan and never mutates Memory implicitly.
- Explicit apply is atomic, revision guarded, and merge-before-delete.
- Implement both completed-history clear and confirmed canonical Memory clear.
- Model scheduled configuration/next-run and seeded scheduled history without a
  host timer or background execution claim.
- Keep Organizer state mounted beside Browse state and preserve navigation state.
- No blocking product-intent question remains.

## Pre-Implementation Baseline

- Task validation: passed; optional inline manifests are absent and skipped.
- `git diff --check`: passed.
- Focused Memory: 10 files / 87 tests.
- Focused AppShell Memory: 2 tests, 89 skipped.
- Clean-master full suite from the immediately preceding Y02 post-merge gate:
  154 files / 1021 tests; production build passed.
