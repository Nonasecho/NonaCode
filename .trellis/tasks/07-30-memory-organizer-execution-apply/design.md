# Design: Memory Organizer Execution And Apply (Task 3.2.2)

## Boundaries

- Extends `MemoryOrganizerStore` (`src-tauri/src/services/memory_organizer/store.rs`) with four new methods: `run_now`, `apply`, `clear_history`, `clear_memory`.
- Four new commands in `commands/memory_organizer.rs`: `memory_organizer_run_now`, `memory_organizer_apply`, `memory_organizer_clear_history`, `memory_organizer_clear_memory`.
- `TauriMemoryOrganizerService` replaces the four `AppError.unsupported(...)` stubs with real invoke calls.
- No contract change (the four methods already exist in `MemoryOrganizerService`); no new feature key; no security policy change (memoryOrganizer already routed in 3.2.1).
- No new migration: the `memory_organizer_run` + `memory_organizer_history_state` schema from 3.2.1 already supports writing runs (summary columns + `detail_json`).

## Multi-DB transaction coordination

The organizer straddles **config** (run rows, history revision) and **memory-index** (memory_meta, catalog revision). SQLite cannot atomically commit across databases. The protocol:

```
apply / clearMemory:
  1. memory-index transaction (with_memory_index_mut):
     - perform memory mutations (delete/update/mark-review)
     - bump catalog_revision
     - COMMIT  ← memory changes are permanent here
  2. config transaction (with_config_mut):
     - update run detail_json (applyStates)
     - bump run revision + history revision
     - COMMIT
```

If step 2 fails after step 1 committed: memory is changed but run shows stale `applyState='pending'`. Compensation: re-applying is idempotent — already-deleted memories cause the decision to flip to `applyState='invalidated'` (source not found), which is a safe terminal state. The user re-runs apply; it reconciles. This is documented as a known non-atomicity, consistent with the cross-DB repair checklist (§2.2: "跨库流程必须可重试，并提供补偿或 repair check").

`runNow` is config-only (no memory mutation): insert run + bump history revision in one config transaction. The "execution" (fixture decision generation) reads memory (read-only) but writes only to config.

## Run id generation

`organizer-run-<timestamp>-<6hex>` where timestamp = `Utc::now()` formatted `YYYYMMDDTHHMMSSmmm` (lowercased, no separators to match id grammar) + 6 hex chars from a counter+slug hash (mirror MemoryStore's discriminator). Must satisfy `/^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/` ≤128. Example: `organizer-run-20260730t143000123-a1b2c3`.

## runNow — fixture decision generation (Phase 5 placeholder)

No LLM runtime exists (Phase 5). `runNow` generates deterministic fixture decisions from the real memory catalog, exercising the scan path:

1. Read memories in target scope (global + requested workspacePath; exclude daily). Cap input at `min(memories.len(), 8)` for fixture realism.
2. Generate decisions:
   - For each memory: a `keep` decision (eligible, defaultSelected, low risk, applyState=pending).
   - If ≥2 memories share a confidence level: one `merge-into` decision (merge sources into the first, with a targetDraft synthesized from the sources' description/body).
   - If >5 memories: one `delete` decision for the oldest (by updated_at) — eligible, requiresAcknowledgement, medium risk.
3. Build `MemoryOrganizerActionCounts` from generated decisions.
4. Compute `compressionRatio` = `finalCount / inputCount` (fixture: `finalCount = inputCount - deleteCount - mergeSourceCount`).
5. `tokenUsage` = zero (no LLM called; honest).
6. `reviewNotes` = `["Fixture run: no LLM invocation in Task 3.2.2; real clustering deferred to Phase 5."]`.
7. `rejectionBuckets` = empty.

Decision shape per `MemoryOrganizerDecision`: id (`decision-<index>`), action, risk, reason (fixture text), affectedSlugs (from sources), sources (memory refs: `{id, slug, expectedRevision}` from memory_meta), target/targetDraft (merge-into only), eligible=true, defaultSelected (keep=true, delete=false, merge=true), requiresAcknowledgement (delete=true, others=false), acknowledgementText (delete only), applyState=pending.

## apply — decision action dispatch

Filter: `selected = decisionIds ∩ {d | d.eligible}`; require `acknowledgedDecisionIds ⊆ selected` for `requiresAcknowledgement` decisions (else VALIDATION_ERROR). Skip decisions where `applyState='applied'` (idempotent).

Per action (inside memory-index tx):
- **keep**: no memory mutation. applyState→applied.
- **delete**: for each source memory, `MemoryStore::delete(source.id, expectedCatalogRevision, source.expectedRevision)`. On NotFound/revision-mismatch → applyState→invalidated. On success → applied.
- **merge-into**: `MemoryStore::update(target.id, targetDraft, expectedMemoryRevision=target.expectedRevision)`; then delete source memories (excluding target). If update fails → invalidated. If delete fails → invalidated (target already updated, sources remain — acceptable partial state, documented).
- **mark-review**: direct `UPDATE memory_meta SET review_status='unreviewed' WHERE id=?` for each source (MemoryStore has no mark-unreviewed method; the organizer is the designated memory-coordinating service and may write review_status within its tx for organizer-initiated review). applyState→applied.
- **rewrite-hint**: no memory mutation (hint is advisory, stored in decision detail only). applyState→applied.

After all decisions: bump catalog_revision. Collect updatedMemoryIds/deletedMemoryIds. Then config tx: update run detail_json (new applyStates), recompute appliedDecisionCount, bump run revision. If all decisions terminal (applied/invalidated), transition phase gate→apply.

## clearHistory / clearMemory

- `clearHistory` (config tx): `DELETE FROM memory_organizer_run WHERE status IN ('completed','failed')`; collect removedRunIds; retainedActiveCount = COUNT(status='running'); bump history_revision. Never deletes running runs.
- `clearMemory` (memory-index tx then config tx): `DELETE FROM memory_meta WHERE type <> 'daily'`; deletedCount; load completed/gate runs, mark their pending decisions applyState→invalidated in detail_json; invalidatedDecisionCount; bump catalog_revision. Then config tx: persist invalidated runs, bump history_revision.

## Error classification

- VALIDATION_ERROR: stale revision (settings/run/catalog/history), run not in gate phase, run already running, ineligible/ack-required-without-ack decisions, model-required for runNow.
- NOT_FOUND: runId not found in apply.
- IPC_ERROR: detail_json decode failure (corrupt run row).
- No secret/path leakage; failure messages are fixture/revision text only.

## Test plan

- Rust store: runNow (concurrency single-running, fixture decisions, model-required, stale settings, failure path), apply (idempotent re-apply, ineligible filter, ack-required, merge-into, delete, mark-review, stale run/catalog, invalidated-on-missing-source), clearHistory (retains running, bumps revision), clearMemory (deletes non-daily, invalidates pending), multi-DB coordination (memory commit before config).
- TS: mapper for run detail/apply result/clear results (malformed + valid); transport (exact commands, camelCase, poison fields, redaction); service (closed DTO, unsupported methods now real).
- Composition: memoryOrganizer routing unchanged (already Tauri in 3.2.1).

## Compatibility

- Mock `MemoryOrganizerService` unchanged; `memoryOrganizer` feature key + Mock fallback retained (3.2.1 wiring).
- Real `runNow` produces fixture decisions (no LLM) — diverges from Mock's fixture run only in data, not shape. Documented as known difference.
- Cancellation, scheduled runs, progress streaming, and real AI clustering deferred to Phase 5/7.

## Rollback

- Feature rollback: `memoryOrganizer` → mock (3.2.1 wiring). No data loss.
- Schema: no migration in 3.2.2; 3.2.1's v7 tables already support writes.
