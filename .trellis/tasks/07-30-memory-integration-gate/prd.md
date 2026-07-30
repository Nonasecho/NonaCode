# Memory Integration Gate (Task 3.3.1)

## Goal

Verify the Memory subsystem's three real stores — `MemoryStore` (browser/mutation), `MemoryOrganizerStore` (settings/run/apply/clear) — share one coherent data set across the full lifecycle: create → organize → apply → search → clear. This closes Phase 3 by proving the slices (3.1.1 + 3.2.1 + 3.2.2) integrate against the real config + memory-index databases, not just in isolation.

## Confirmed Boundary

- In-scope: one Rust integration test module `src-tauri/src/services/memory_integration_tests.rs` (mirrors `chat_history_integration_tests.rs` pattern) that drives the real stores end-to-end through a migrated `AppDatabase`.
- No new production code, no new commands, no migration, no contract change. This is a verification gate.
- Mock rollback is already covered by `createAppServices.test.ts` (memoryOrganizer → mock when `isTauri=false`); this gate adds the real-store flow only.
- Dependencies: Task 3.1.1 ✓, Task 3.2.2 ✓.

## Requirements

### R1. End-to-end real-store flow

A single `#[test]` (or a small set) that, against a temp `AppDatabase::open_at`:

1. **create**: enable organizer settings (enabled + model), then `MemoryStore::create` 3 global ordinary memories (reviewed). Assert catalog revision bumps + browse sees them.
2. **organize**: `MemoryOrganizerStore::run_now` (expectedSettingsRevision, workspacePath=null). Assert a completed run in gate phase with fixture decisions referencing the created memories (keep per memory).
3. **apply**: `MemoryOrganizerStore::apply` the keep decisions. Assert decisions → applied, phase gate→apply, memories unchanged, catalog revision unchanged (keep is no-op).
4. **search**: `MemoryStore::browse` (global scope) + `MemoryStore::read` one memory. Assert all 3 memories still present and readable (apply was a no-op keep).
5. **clear**: `MemoryOrganizerStore::clear_memory` (expectedCatalogRevision). Assert non-daily memories deleted, pending decisions invalidated, catalog + history revision bumped.
6. Post-clear browse asserts the catalog is empty (only daily-type would remain, and none were created).

### R2. Cross-store revision coherence

- The run's `catalogRevision` (snapshot at runNow) equals the catalog revision after create.
- `apply`'s returned `catalogRevision` matches the live memory catalog revision (threaded through MemoryStore::delete calls).
- `clearMemory` rejects stale `expectedCatalogRevision` (already covered by 3.2.2 unit tests; the gate re-confirms end-to-end).

### R3. Mock rollback (already covered, re-confirmed)

- The existing `createAppServices.test.ts` already asserts `memoryOrganizer` routes to Mock in browser and Tauri in desktop. No new TS test needed; the gate documents that Mock rollback is covered by prior composition tests.

## Acceptance Criteria

- [ ] The integration test exercises create → organize → apply → search → clear against real stores sharing one migrated DB, and passes.
- [ ] Cross-store revision coherence asserted at each step.
- [ ] No new production code, commands, migrations, or contract changes.
- [ ] All gates still green: `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, `pnpm test --run`, `pnpm build`, `pnpm check:security`, verifiers, `git diff --check`.
- [ ] BACKEND_ROADMAP.md: Task 3.3.1 marked complete; Phase 3 (Memory) fully done; next pointer → Task 4.1.1.

## Out of Scope

- New production behavior (none — this is a gate).
- TS integration tests (Mock rollback already covered by composition tests).
- Performance/load testing.
