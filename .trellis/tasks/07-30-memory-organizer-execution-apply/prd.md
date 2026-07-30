# Memory Organizer Execution And Apply (Task 3.2.2)

## Goal

Implement the remaining four lifecycle methods of `MemoryOrganizerService`: `runNow`, `apply`, `clearHistory`, `clearMemory`. This completes the Memory Organizer contract, enabling AI-driven memory consolidation, user review, selective application of decisions, and cleanup of obsolete data.

## Background

Task 3.2.1 delivered the read-side contract (`listModels`, `readSettings`, `updateSettings`, `readQuota`, `listHistory`, `readRun`) backed by config DB (settings singleton + run history) and memory-index DB (quota projection). The schema is ready: `memory_organizer_run` table can store runs with nested `detail_json`, `memory_organizer_history_state` tracks history revision. This task wires the execution plane.

### Confirmed facts from repository

- **Domain contracts** (`src/domain/memoryOrganizer.ts`):
  - `MemoryOrganizerRunInput`: `expectedSettingsRevision`, `workspacePath`
  - `MemoryOrganizerApplyInput`: `runId`, `expectedRunRevision`, `expectedCatalogRevision`, `decisionIds`, `acknowledgedDecisionIds`
  - `MemoryOrganizerHistoryClearInput`: `expectedHistoryRevision`
  - `MemoryOrganizerClearMemoryInput`: `expectedCatalogRevision`
  - Decision shape: `MemoryOrganizerDecision` (id, action={keep,merge-into,delete,mark-review,rewrite-hint}, risk, reason, affectedSlugs, sources, target, targetDraft, eligible, defaultSelected, requiresAcknowledgement, acknowledgementText, applyState)
  - Run phases: scan → cluster → plan → gate → apply → completed/failed
  - Apply states: pending → applied/invalidated/not-applicable

- **Mock baseline** (`src/services/MockMemoryOrganizerService.ts`):
  - `runNow` (lines 153-257): validates model-required (settings.enabled + settings.model non-null), asserts expectedSettingsRevision, simulates multi-phase execution returning fixture run detail
  - `apply` (lines 259-360): validates runId exists + status='completed' + phase='gate', asserts expectedRunRevision + expectedCatalogRevision, filters decisions to eligible+selected (acknowledged if requiresAcknowledgement), applies actions to memory store, updates run applyState, bumps catalog revision
  - `clearHistory` (lines 362-389): removes completed/failed runs, retains running, bumps history revision
  - `clearMemory` (lines 391-414): deletes all memories (excluding daily), invalidates pending decisions, bumps catalog revision

- **Existing precedents**:
  - Provider integration: `ProviderModelSettingsStore` already exists; no LLM invocation happens in 3.2.2 (AI execution deferred to Phase 5 when the full provider/agent runtime is ready). `runNow` creates a fixture run with mock decisions for now.
  - Optimistic concurrency: `AgentSettingsStore::mutate_catalog` pattern (transaction + revision guard + bump + persist + commit/rollback)
  - Multi-DB writes: `MemoryStore` methods already use `db.with_memory_index_mut` for memory mutations; organizer must coordinate config (run insert/update) + memory-index (memory CRUD during apply)
  - Cancellation: the Mock has no cancellation; the contract signature has no abort signal. Defer cancellation UX to Phase 5 (when long-running AI work exists).

## Requirements

### R1. runNow — create and execute organizer run

**Input validation:**
- `MemoryOrganizerRunInput`: expectedSettingsRevision >0, workspacePath null-or-canonical
- Load current settings; assert `expectedSettingsRevision == settings.revision` (else stale)
- Assert `settings.enabled && settings.model != null` (else VALIDATION_ERROR: "model required")

**Run creation:**
- Generate run id (canonical, ≤128 chars, unique — suggest `organizer_YYYYMMDD_HHMMSSmmm_<random-suffix>`)
- Build `MemoryOrganizerRunSummary` initial state:
  - `id`, `revision=1`, `trigger='manual'`, `status='running'`, `phase='scan'`
  - `targetScope` from settings (when workspacePath non-null, assert targetScope allows it)
  - `workspacePath` from input
  - `mode`, `model` from settings
  - `startedAt` = now ISO
  - `catalogRevision` from memory catalog
  - `quotaHeadroomAtStart` from readQuota tightest scope
  - All counts/ratios = 0, `completedAt=null`, `failureMessage=null`
- Insert initial run row (summary columns + empty `detail_json='{"settings":{},"reviewNotes":[],"rejectionBuckets":[],"decisions":[]}'`)
- Bump history revision

**Execution (Phase 5 placeholder):**
- For 3.2.2 MVP: create **fixture decisions** matching the Mock pattern:
  - Scan memories in target scope (excluding daily)
  - Generate 2-5 mock decisions (mix of keep/merge-into/delete/mark-review actions)
  - Each decision: id, action, risk=low/medium, reason text, affectedSlugs, sources (memory refs with id/slug/expectedRevision from memory_meta.id/slug/revision), target/targetDraft for merge-into, eligible=true, defaultSelected per action, requiresAcknowledgement for high-risk, applyState='pending'
- Update run to `status='completed'`, `phase='gate'`, `completedAt=now`, fill counts (inputCount, finalCount, clusterCount, compressionRatio, actionCounts, totalDecisionCount), persist full `detail_json`
- Failure path: catch errors, set `status='failed'`, `phase='failed'`, `failureMessage`, persist

**Concurrency:**
- Only one run may be `status='running'` at a time (check before insert; reject with VALIDATION_ERROR: "run already in progress")
- Run insert + history bump must be atomic (config transaction)

**Output:**
- Return full `MemoryOrganizerRunDetail` (validate before return)

### R2. apply — execute approved decisions and update memories

**Input validation:**
- `MemoryOrganizerApplyInput`: runId canonical, expectedRunRevision >0, expectedCatalogRevision >0, decisionIds array ≤40, acknowledgedDecisionIds array ≤40
- Load run; assert exists (else NOT_FOUND)
- Assert `run.status='completed' && run.phase='gate'` (else VALIDATION_ERROR: "run not in gate phase")
- Assert `expectedRunRevision == run.revision` (else stale)
- Assert `expectedCatalogRevision == catalogRevision` from memory catalog (else stale)

**Decision filtering:**
- Load decisions from `detail_json`
- Filter to `decisionIds ∩ {d | d.eligible && (d.defaultSelected || d.id ∈ decisionIds) && (!d.requiresAcknowledgement || d.id ∈ acknowledgedDecisionIds)}`
- Decisions already `applyState='applied'` are skipped (idempotent)

**Action execution (inside memory-index transaction):**
- For each decision, apply action:
  - **keep**: no-op (memory unchanged)
  - **delete**: delete source memories (MemoryStore delete for each source.id)
  - **merge-into**: update target memory with targetDraft, delete source memories (excluding target)
  - **mark-review**: update source memories review_status='unreviewed'
  - **rewrite-hint**: no memory mutation in MVP (hint stored in decision detail only)
- On success: set decision `applyState='applied'`
- On failure (e.g., memory not found, revision mismatch): set `applyState='invalidated'`
- Collect `updatedMemoryIds`, `deletedMemoryIds`
- Bump memory catalog revision

**Run update (inside config transaction, after memory success):**
- Recompute `appliedDecisionCount` from decisions where applyState='applied'
- Persist updated `detail_json` (with new applyStates)
- Bump `run.revision`
- If all decisions are now applied/invalidated, transition `phase='apply'` (gate → apply means "decisions executed")

**Output:**
- `MemoryOrganizerApplyResult`: updated `run` detail, new `catalogRevision`, `appliedDecisionIds`, `updatedMemoryIds`, `deletedMemoryIds`

**Idempotency:**
- Applying the same `decisionIds` twice is safe: already-applied decisions are skipped (applyState check)
- Stale `expectedRunRevision` / `expectedCatalogRevision` prevents accidental re-application on old state

### R3. clearHistory — remove completed/failed runs

**Input validation:**
- `MemoryOrganizerHistoryClearInput`: expectedHistoryRevision >0
- Load history revision; assert `expectedHistoryRevision == historyRevision` (else stale)

**Execution (config transaction):**
- DELETE FROM memory_organizer_run WHERE status IN ('completed','failed')
- Collect `removedRunIds` before delete
- Count `retainedActiveCount` = runs where status='running'
- Bump history revision

**Output:**
- `MemoryOrganizerHistoryClearResult`: new `historyRevision`, `removedRunIds`, `retainedActiveCount`

**Invariants:**
- Never delete `status='running'` runs (preserve in-flight state)
- History revision bump even if no runs removed (user intent recorded)

### R4. clearMemory — delete all organizer-managed memories

**Input validation:**
- `MemoryOrganizerClearMemoryInput`: expectedCatalogRevision >0
- Load catalog revision; assert `expectedCatalogRevision == catalogRevision` (else stale)

**Execution (memory-index transaction):**
- DELETE FROM memory_meta WHERE type != 'daily' (organizer never touches daily memories per domain rule)
- Count `deletedCount`
- Load all runs with `status='completed' && phase='gate'` (have pending decisions)
- For each: update `detail_json` to mark all `applyState='pending'` → `applyState='invalidated'`
- Count `invalidatedDecisionCount`
- Bump catalog revision

**Config coordination (after memory-index commit):**
- Persist updated runs with invalidated decisions (config transaction)
- Bump history revision (run states changed)

**Output:**
- `MemoryOrganizerClearMemoryResult`: new `catalogRevision`, `deletedCount`, `invalidatedDecisionCount`

**Safety:**
- Deleting memories invalidates any pending decisions referencing them (source/target refs become stale)
- Apply after clearMemory will find `applyState='invalidated'` and skip those decisions

## Acceptance Criteria

- [ ] **runNow** creates a run with fixture decisions; only one run may be `status='running'` at a time
- [ ] **apply** executes approved decisions (delete/merge-into/mark-review) and updates memory catalog atomically; idempotent (re-applying same decisionIds is safe)
- [ ] **clearHistory** removes completed/failed runs, retains running runs, bumps history revision
- [ ] **clearMemory** deletes all non-daily memories, invalidates pending decisions, bumps catalog revision
- [ ] Optimistic concurrency: stale `expectedSettingsRevision`/`expectedRunRevision`/`expectedCatalogRevision`/`expectedHistoryRevision` rejected with VALIDATION_ERROR
- [ ] Multi-DB coordination: memory-index mutations and config run updates are transactionally sound (memory commit before config update)
- [ ] Error paths: run failure sets `status='failed'` + `failureMessage`; apply failure invalidates affected decisions
- [ ] Mock fallback: `memoryOrganizer` feature key still supports `mock` route; Mock implementation unchanged
- [ ] Tests: Rust store unit tests (runNow concurrency/fixture, apply idempotency/invalidation, clearHistory retention, clearMemory invalidation); TS mapper + transport; composition routing
- [ ] Security policy: no new capabilities (memory organizer uses existing memory read/write, no network/filesystem)
- [ ] Roadmap: Task 3.2.2 marked complete; next pointer to Task 3.3.1

## Out of Scope

- **AI execution**: No LLM provider integration in 3.2.2. `runNow` generates fixture decisions. Phase 5 will wire the full agent/provider runtime for real clustering and planning.
- **Cancellation**: No abort signal in contract; no user-initiated cancellation. Running runs complete or fail naturally. Cancellation UX deferred to Phase 5.
- **Scheduled runs**: `trigger='scheduled'` exists in schema but no scheduler in 3.2.2. Only `trigger='manual'` (user-invoked `runNow`).
- **Real clustering/planning AI logic**: The fixture decisions are hardcoded mock data. Real semantic clustering, merge planning, and risk assessment are Phase 5 AI work.
- **Progress streaming**: No event/progress updates during `runNow`. The run is created, executes, and returns the completed detail synchronously (or fails).
- **Undo**: No `unapply` or revert after `apply`. Applied decisions are permanent (user must manually recreate deleted memories if needed).

## Notes

This is an **XL task** (8-15 person-days per roadmap). It requires:
- Complex multi-DB transaction coordination (config + memory-index)
- Optimistic concurrency across three revision axes (settings, run, catalog)
- Decision filtering and action dispatch logic
- Idempotency and failure compensation

Lightweight artifact strategy won't work here. This task needs:
- `prd.md` (this file)
- `design.md` — transaction boundaries, decision action dispatch, failure modes, coordination protocol
- `implement.md` — ordered checklist for store methods, command wiring, test plan

Sub-agent dispatch is recommended: curate `implement.jsonl` + `check.jsonl` before `task.py start`.
