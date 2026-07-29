# Implementation Plan: Memory Organizer Settings And History (Task 3.2.1)

## 1. Freeze and verify baseline

- [ ] Re-read `src/contracts/MemoryOrganizerService.ts`, `src/domain/memoryOrganizer.ts` (validators + `calculateMemoryOrganizerNextRun` + `memoryQuotaLevel` + projection), `MockMemoryOrganizerService.ts`, `MockMemoryStore.ts` organizer methods, provider/agent settings Rust stores (patterns), `AppDatabase` (`with_config`/`with_config_mut`/`with_memory_index`), `lib.rs` AppState + handler, `commands/mod.rs`, `services/mod.rs`, composition + runtimeConfig, and Task 3.1.1 artifacts as the slice template.
- [ ] Confirm config DB current version = 6 and next free migration = 007.
- [ ] Confirm `memory_meta` v4 columns (scope, workspace_path, review_status, type) available for quota aggregation; no memory-index migration needed.

## 2. Migration

- [ ] Add `config/007_organizer_settings_history.sql` (settings singleton + run-history table + index + history_state singleton), pure-additive/idempotent, seeded with opt-in default.
- [ ] Register in `config_migrations()` after 006.
- [ ] Update config schema test (`config_migrations_create_*`) to assert version 7 + new tables/columns.
- [ ] Extend `db/recovery.rs` config upgrade fixture (v6 → v7) + assert provider/agent/skill state preserved; update the memory-organizer-related recovery assertions (none yet — add minimal v7 fixture).

## 3. Rust store (`services/memory_organizer/store.rs`)

- [ ] Define DTO structs: `MemoryOrganizerModelRefDto`, `MemoryOrganizerSettingsDto` (+ draft + model ref sub-DTOs), `MemoryQuotaSummaryDto` (+ row + scope key), `MemoryOrganizerHistorySnapshotDto` (+ run summary sub-DTO), `MemoryOrganizerRunDetailDto`, and input DTOs `MemoryOrganizerSettingsUpdateInputDto`, `MemoryQuotaReadInputDto`, `MemoryOrganizerHistoryInputDto`, `MemoryOrganizerRunReadInputDto`. All `#[serde(rename_all="camelCase")]`.
- [ ] Port validators: `validate_settings_draft`, `validate_settings`, `validate_settings_update_input`, `validate_quota_summary`, `validate_history_input`, `validate_history_snapshot`, `validate_run_read_input`, `validate_run_detail`, `validate_model_catalog`, `validate_model_ref` — mirroring the TS functions in `memoryOrganizer.ts`.
- [ ] Port `calculate_memory_organizer_next_run(draft, now)` with byte-identical ISO output (use `chrono` + `num_days_from_sunday`).
- [ ] Port `memory_quota_level(headroom)`.
- [ ] `MemoryOrganizerStore::new()` (holds provider store handle or loads snapshot via `ProviderModelSettingsStore`).
- [ ] `list_models(db)` → load provider snapshot → project enabled→enabled → `{id,providerId,label}[]` → validate catalog → detach.
- [ ] `read_settings(db)` → read singleton; if absent, insert opt-in default (revision 1) and return it; validate; detach.
- [ ] `update_settings(db, input)` → `with_config_mut` tx: load current + provider snapshot; assert revision; validate draft; assert non-null model available (null model accepted regardless of enabled); compute nextRunAt; build next (revision+1); no-op check; validate result; upsert; commit; return.
- [ ] `read_quota(db, input)` → `with_memory_index`: aggregate `memory_meta` (exclude daily) grouped by scope/workspace_path; add requested empty workspace row; compute rows + summary; validate; detach.
- [ ] `list_history(db, input)` → `with_config`: validate filter; SELECT summary cols (filter + ORDER BY started_at DESC LIMIT 40); read history_revision; assemble snapshot; validate; detach.
- [ ] `read_run(db, input)` → `with_config`: validate runId; SELECT summary + detail_json; if none → NotFound; else reconstruct `MemoryOrganizerRunDetail`; validate; detach.
- [ ] Focused Rust tests: listModels bounds/dup, readSettings first-read-default + persisted, updateSettings stale/unavailable-non-null-model/nextRunAt-parity/null-model-accepted/no-op, readQuota per-scope/empty-workspace/level/catalogRevision, listHistory empty+filter, readRun not-found, migration v6→v7, recovery fixture preservation.

## 4. Rust commands and registration

- [ ] Add `commands/memory_organizer.rs` with six thin commands returning typed DTOs.
- [ ] Register `memory_organizer_list_models`, `memory_organizer_read_settings`, `memory_organizer_update_settings`, `memory_organizer_read_quota`, `memory_organizer_list_history`, `memory_organizer_read_run` in `lib.rs generate_handler!`.
- [ ] Add `pub mod memory_organizer;` to `commands/mod.rs` and `services/mod.rs`.
- [ ] Wire `MemoryOrganizerStore` through `AppState` (construct in `run()`, like `AgentSettingsStore::new()`).

## 5. TypeScript IPC and service

- [ ] Add transport DTO shapes + runtime mappers in `ipc/memoryOrganizer.ts` + `mappers/memoryOrganizerMapper.ts` (mirror memory/agentSettings mappers; run domain validators before returning).
- [ ] Add `memoryOrganizerMapper.test.ts` (malformed scalar/object/array/enum/null + detached).
- [ ] Implement `TauriMemoryOrganizerService` (`src/services/`) with redacted transport errors.
- [ ] Add `memoryOrganizer` to `RuntimeConfig.features` (`RUNTIME_FEATURE_KEYS` + interface + `createDefaultRuntimeConfig`).
- [ ] Wire composition in `createAppServices.ts` with Mock fallback + browser guard.
- [ ] Add transport tests in `TauriServices.test.ts` (exact commands, camelCase args, poison fields, redaction, no unintended calls).
- [ ] Update composition tests (routing + rollback for `memoryOrganizer`).

## 6. Security policy + documentation + final verification

- [ ] Update `scripts/security-capability-policy.json`: add `memoryOrganizer` to `runtimeFeatureKeys`, `TauriMemoryOrganizerService` to `compositionImports`.
- [ ] Update BACKEND_ROADMAP.md: command count (40→52... recompute: 46 baseline + 6 = 52), Task 3.2.1 status (已完成), service matrix `memoryOrganizer` → IPC complete (read face), next-task pointer (→ Task 3.2.2).
- [ ] Run focused Rust/TS tests, then `pnpm test --run`, `pnpm check:hardcoding`, `pnpm check:security`, `pnpm build`, `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, `verify_contracts.mjs`, `verify_backend_roadmap.mjs`, `git diff --check`.
- [ ] Final requirement-by-requirement audit (R1–R7) before commit/archive.
