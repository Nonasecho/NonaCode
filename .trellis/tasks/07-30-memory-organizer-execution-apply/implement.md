# Implementation Plan: Memory Organizer Execution And Apply (Task 3.2.2)

## 1. Freeze and verify baseline

- [ ] Re-read `MemoryOrganizerService` contract, `memoryOrganizer` domain (RunInput/ApplyInput/HistoryClearInput/ClearMemoryInput + validators), MockMemoryOrganizerService run/apply/clear methods, MemoryStore delete/update signatures, 3.2.1 store.rs (existing read methods + helpers + DTOs).
- [ ] Confirm no migration needed (3.2.1 v7 schema supports run writes).
- [ ] Confirm MemoryStore public API: `delete(db, MemoryDeleteInputDto)`, `update(db, MemoryUpdateInputDto)` signatures + input shapes.

## 2. Rust store — new DTOs + input validators

- [ ] `MemoryOrganizerRunInputDto` (expectedSettingsRevision, workspacePath) Deserialize.
- [ ] `MemoryOrganizerApplyInputDto` (runId, expectedRunRevision, expectedCatalogRevision, decisionIds, acknowledgedDecisionIds) Deserialize.
- [ ] `MemoryOrganizerHistoryClearInputDto` (expectedHistoryRevision) Deserialize.
- [ ] `MemoryOrganizerClearMemoryInputDto` (expectedCatalogRevision) Deserialize.
- [ ] Output DTOs: `MemoryOrganizerApplyResultDto` (run: RunDetailDto, catalogRevision, appliedDecisionIds, updatedMemoryIds, deletedMemoryIds), `MemoryOrganizerHistoryClearResultDto` (historyRevision, removedRunIds, retainedActiveCount), `MemoryOrganizerClearMemoryResultDto` (catalogRevision, deletedCount, invalidatedDecisionCount).
- [ ] Nested DTOs for decisions: `MemoryOrganizerDecisionDto`, `MemoryOrganizerEntryRefDto`, `MemoryOrganizerRejectionBucketDto`, `MemoryOrganizerTokenUsageDto`, `MemoryOrganizerActionCountsDto` (Serialize+Deserialize for detail_json round-trip).
- [ ] Port validators: `validate_run_input`, `validate_apply_input`, `validate_history_clear_input`, `validate_clear_memory_input`, `validate_decision`, `validate_run_detail` (Rust ports of TS validators).

## 3. Rust store — run_now

- [ ] Validate input (expectedSettingsRevision, workspacePath).
- [ ] with_config tx: load settings, assert expectedSettingsRevision, assert enabled+model (model-required).
- [ ] Assert no run with status='running' exists (concurrency guard).
- [ ] Read memory catalog (with_memory_index): memories in scope (exclude daily), catalogRevision, quotaHeadroomAtStart.
- [ ] Generate fixture decisions (keep per memory + merge-into + delete for >5).
- [ ] Build MemoryOrganizerRunDetail (status=running, phase=scan initially → then completed/phase=gate).
- [ ] Insert run row (summary cols + detail_json), bump history_revision, commit.
- [ ] Return run detail.
- [ ] Failure path: catch, set status=failed/phase=failed/failureMessage, persist, return... actually runNow returns the completed detail; on failure throw (the run row may still be inserted as failed). Decision: insert running row, generate, update to completed; if generation fails, update to failed then return error.

## 4. Rust store — apply

- [ ] Validate input.
- [ ] with_config: load run (assert exists → NotFound), assert status=completed+phase=gate, assert expectedRunRevision, read decisions from detail_json.
- [ ] with_memory_index: read catalogRevision, assert expectedCatalogRevision.
- [ ] Filter decisions (eligible + selected + ack).
- [ ] Dispatch actions (delete via MemoryStore::delete, merge-into via MemoryStore::update + delete, mark-review direct UPDATE, keep/rewrite-hint no-op).
- [ ] Track applyState per decision, updatedMemoryIds, deletedMemoryIds.
- [ ] Bump catalog_revision (memory-index tx commit).
- [ ] with_config: update run detail_json (new applyStates, appliedDecisionCount), bump run revision, transition phase if all terminal, bump history_revision, commit.
- [ ] Return ApplyResult.

## 5. Rust store — clear_history / clear_memory

- [ ] clear_history: validate, with_config tx: delete completed/failed runs, collect removedRunIds, count retained, bump history_revision, commit. Return result.
- [ ] clear_memory: validate (expectedCatalogRevision), with_memory_index tx: delete non-daily memories, count, bump catalog_revision, commit. Then with_config tx: load completed/gate runs, invalidate pending decisions in detail_json, persist, bump history_revision, commit. Return result.

## 6. Rust commands + registration

- [ ] Add 4 commands to `commands/memory_organizer.rs`.
- [ ] Register in `lib.rs generate_handler!`.

## 7. TypeScript — IPC + mapper + service

- [ ] Add input/output DTO shapes to `ipc/memoryOrganizer.ts` (RunNow/Apply/Clear args + result DTOs).
- [ ] Add mappers: `mapMemoryOrganizerRunDetailIpc` (already exists from 3.2.1 — verify), `mapMemoryOrganizerApplyResultIpc`, `mapMemoryOrganizerHistoryClearResultIpc`, `mapMemoryOrganizerClearMemoryResultIpc`.
- [ ] Replace `TauriMemoryOrganizerService` unsupported stubs with real invoke calls.

## 8. Tests

- [ ] Rust store tests: runNow (concurrency, model-required, stale, fixture decisions shape), apply (idempotent, ineligible, ack, merge/delete/mark-review, stale, invalidation), clearHistory (retains running), clearMemory (invalidates pending), multi-DB.
- [ ] TS mapper tests: apply result / clear results malformed + valid.
- [ ] TS transport tests: 4 new commands exact names + camelCase + poison + redaction.
- [ ] Run focused gates: `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, `pnpm test --run`, `pnpm check:security`, `pnpm build`, `verify_contracts`, `verify_backend_roadmap`, `git diff --check`.

## 9. Roadmap + commit

- [ ] Update BACKEND_ROADMAP.md: Task 3.2.2 status → 已完成, next pointer → Task 3.3.1.
- [ ] Update service matrix if needed (memoryOrganizer already IPC complete from 3.2.1; no change).
- [ ] Commit.
