# Memory Organizer Settings And History (Task 3.2.1)

## Goal

Make the read-side of `MemoryOrganizerService` (`src/contracts/MemoryOrganizerService.ts`) usable through the real desktop/Tauri route, backed by the `config.sqlite3` aggregate (organizer settings singleton + run history) and the `memory/memory-index.sqlite3` catalog (quota projection). The Mock implementation and its shared store stay unchanged and remain the fallback. Execution (`runNow`, `apply`, `clearHistory`, `clearMemory`) is explicitly out of scope (Task 3.2.2).

## Confirmed Boundary

- In-scope contract methods: `listModels`, `readSettings`, `updateSettings`, `readQuota`, `listHistory`, `readRun`. No `runNow`/`apply`/`clearHistory`/`clearMemory` (Task 3.2.2).
- Database ownership (verified): organizer settings + run history live in **config.sqlite3** (next free migration `007`, after `006_skill_library_validation.sql`); quota + catalogRevision read from **memory-index.sqlite3** (`memory_meta` + `memory_catalog_state`, v4). No new memory-index migration.
- Factory-default settings singleton (opt-in, decided): `enabled=false`, `model=null`, `frequency='none'`, `mode='standard'`, `targetScope='all'`, `localTime='09:30'`, `weekday=null`, `revision=1`, `nextRunAt=null`. Created on first `readSettings` when no row exists. This diverges from the Mock fixture (`enabled=true, weekly, claude-sonnet`) on purpose — a real backend must not auto-schedule a token-consuming AI run against an unconfigured provider (default-deny, §2.4).
- `listModels` projects the provider model settings snapshot (enabled provider → enabled model → `{id, providerId, label}[]`, ≤100, unique). Reuses `ProviderModelSettingsStore::load_settings` (`src-tauri/src/services/provider_model_settings/store.rs:247`); the 3-field projection is replicated in Rust (no existing public Rust projector returns the triple without `description`).
- `updateSettings` validates `expectedRevision` + draft, checks the selected model against the live provider snapshot (when non-null, id+providerId+label must match an enabled model — `assertAvailableModel(required=false)`, mirroring `MockMemoryOrganizerService.ts:255`), bumps revision, recomputes `nextRunAt` via a Rust port of `calculateMemoryOrganizerNextRun(draft, now)` (`src/domain/memoryOrganizer.ts:455`), and persists atomically (optimistic concurrency, mirrors `AgentSettingsStore::mutate_catalog`). A `null` model is allowed in settings regardless of `enabled` (the domain does not couple them; the model-required check belongs to `runNow` in Task 3.2.2).
- `readQuota` computes per-scope rows (global + each project workspace_path + the requested `workspacePath` even when empty), excluding `daily` memories, with `used`/`limit=500`/`headroom`/`unreviewedCount`/`archivedCount`/`oldestUnreviewedAgeDays`/`level`, plus `catalogRevision`/`generatedAt`/`tightestScope`/aggregate `level`. `archivedCount` is always `0` in 3.2.1 (no organizer has archived memory; archive state is a Task 3.2.2 concern).
- `listHistory` reads the run-history table filtered by `statusFilter`, bounded to `MEMORY_ORGANIZER_MAX_HISTORY=40`, ordered newest-first, returning `{revision, statusFilter, runs[]}`. `readRun` returns the full `MemoryOrganizerRunDetail` by id, or `NOT_FOUND` when absent. **No run is ever created in 3.2.1** (no `runNow`), so the history table is empty and `readRun` returns `NOT_FOUND`; the full run-detail nested schema is designed now so 3.2.2 can write into it without a further migration.
- Run-detail storage shape: a `memory_organizer_run` row stores the flat `MemoryOrganizerRunSummary` columns (for cheap status-filter/pagination) plus a `detail_json` TEXT column holding the full nested detail (decisions/rejectionBuckets/reviewNotes) — the chat-history `messages_json` precedent. `listHistory` reads summary columns; `readRun` reads summary + `detail_json`.
- No new Tauri plugins, filesystem plugins, network, or process execution. `memoryOrganizer` is a low-risk config/memory read+settings route; it needs only a feature key + composition import in the security policy (like `skillLibrary`), no `serviceGate`.

## Requirements

### R1. listModels — provider model projection

- Validate nothing on input (no args); load the provider snapshot via the existing provider store.
- Project enabled providers' enabled models to `{id, providerId, label}[]`; reject (VALIDATION_ERROR) if the projected catalog fails `memoryOrganizerModelCatalogValidationError` (>100, duplicate ids, invalid ref). Mirrors `MockMemoryOrganizerService.listModels` (`src/services/MockMemoryOrganizerService.ts:65`).
- Return a detached clone (no internal handles).

### R2. readSettings — settings singleton

- Read the organizer settings singleton from config DB; if absent, lazily create the opt-in factory default row (revision 1) and return it.
- Validate the read settings with `memoryOrganizerSettingsValidationError`; return detached.

### R3. updateSettings — optimistic settings mutation

- Validate `MemoryOrganizerSettingsUpdateInput` (expectedRevision positive; draft: enabled bool, model null-or-valid ref, frequency enum, localTime `HH:MM`, weekday rule, targetScope enum, mode enum) — Rust port of `memoryOrganizerSettingsUpdateInputValidationError` (`src/domain/memoryOrganizer.ts:564`).
- Load provider snapshot; assert selected model (when non-null) is an enabled model matching id+providerId+label; reject otherwise (VALIDATION_ERROR). A `null` model is accepted regardless of `enabled` (domain decouples them; the model-required gate belongs to `runNow` in Task 3.2.2).
- In one config transaction: assert `expectedRevision == current.revision` (else stale), apply draft, `revision += 1`, recompute `nextRunAt` via Rust `calculate_memory_organizer_next_run(draft, now)` with `now = chrono::Utc::now()`, validate the result, persist (upsert singleton), commit. Failure rolls back.
- Correspondence: returned `revision == expectedRevision + 1`; returned draft fields equal input draft (`memoryOrganizerSettingsUpdateCorrespondenceError`).

### R4. readQuota — per-scope memory projection

- Validate `MemoryQuotaReadInput` (workspacePath null or canonical text).
- Over `memory_meta` (excluding `type='daily'`): group by `(scope, workspace_path)`. Build rows for global (workspace_path NULL) + every project workspace_path present + the requested workspacePath (even if it has zero memories). `used` = count, `limit=500`, `headroom=500-used`, `unreviewedCount` = count where `review_status='unreviewed'`, `archivedCount=0`, `oldestUnreviewedAgeDays` = floor((now - min(updated_at of unreviewed)) / day) or null, `level` = Rust port of `memoryQuotaLevel(headroom)`.
- `catalogRevision` from `memory_catalog_state`; `generatedAt` = now ISO; `tightestScope` = min-headroom row (tie-break by scope:workspacePath en-US); aggregate `level` = max row level.
- Validate the summary with `memoryQuotaSummaryValidationError`; return detached.

### R5. listHistory / readRun — history read face (empty until 3.2.2)

- `listHistory`: validate `statusFilter` enum; SELECT summary columns WHERE (filter='all' OR status=filter) ORDER BY started_at DESC LIMIT 40; return `{revision=history_revision, statusFilter, runs[]}`. Empty table ⇒ empty runs, revision 1.
- `readRun`: validate `runId`; SELECT summary + detail_json WHERE id=?; if no row → NOT_FOUND; else reconstruct full `MemoryOrganizerRunDetail` and validate.
- Both must work against an empty table (the 3.2.1 state) and remain correct once 3.2.2 writes runs.

### R6. Route, capabilities, mapper, rollout

- Add thin Rust commands `memory_organizer_list_models`, `memory_organizer_read_settings`, `memory_organizer_update_settings`, `memory_organizer_read_quota`, `memory_organizer_list_history`, `memory_organizer_read_run`; register in `generate_handler!`.
- Add explicit camelCase wire DTOs + unknown-to-domain mappers (`ipc/memoryOrganizer.ts`, `mappers/memoryOrganizerMapper.ts`) using the `expectRecord/expectString/...` helpers, running the domain validators (`memoryOrganizerSettingsValidationError`, `memoryQuotaSummaryValidationError`, `memoryOrganizerHistorySnapshotValidationError`, `memoryOrganizerRunDetailValidationError`, `memoryOrganizerModelCatalogValidationError`) before returning. Redacted transport errors (no provider/secret/path leakage).
- Implement `TauriMemoryOrganizerService`; add `memoryOrganizer` to `RuntimeConfig.features` (`RUNTIME_FEATURE_KEYS` + `createDefaultRuntimeConfig`); wire `createAppServices` with Mock fallback. Capability reporting advertises real persistence; Mock capability values unchanged.
- Update `scripts/security-capability-policy.json`: add `memoryOrganizer` to `runtimeFeatureKeys` and `TauriMemoryOrganizerService` to `compositionImports` (the gate 3.1.1 missed — do it in-task).

### R7. Recovery, documentation, verification

- Add config `007_organizer_settings_history.sql` (settings singleton + run-history tables + history_revision singleton), mirroring `agent_settings_state`/`agent_settings_route`. Register in `config_migrations()`. Extend config recovery fixtures (v6 → v7) and tests; preserve existing state.
- Update BACKEND_ROADMAP.md: command count (+6 → 52), Task 3.2.1 status, service matrix (`memoryOrganizer` → IPC complete), next-task pointer (→ Task 3.2.2). Only after gates green.
- Run focused Rust/TS tests, then `pnpm test --run`, `pnpm check:hardcoding`, `pnpm check:security`, `pnpm build`, `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, `verify_contracts.mjs`, `verify_backend_roadmap.mjs`, `git diff --check`.

## Acceptance Criteria

- [ ] `listModels` projects enabled providers' enabled models to a bounded (≤100), unique-id `{id,providerId,label}[]` matching the provider snapshot.
- [ ] `readSettings` returns the opt-in factory default (disabled, model null, frequency none, revision 1, nextRunAt null) on first read, and the persisted singleton thereafter.
- [ ] `updateSettings` bumps revision, recomputes `nextRunAt` exactly matching the TS `calculateMemoryOrganizerNextRun` for shared inputs (parity test), rejects stale revision / unavailable (non-null) model / invalid draft without partial writes, and accepts a `null` model regardless of `enabled` (matching the domain + Mock).
- [ ] `readQuota` returns per-scope rows (global + projects + requested workspace) with consistent used/limit/headroom/level, `archivedCount=0`, correct `catalogRevision`, and a valid aggregate `level`/`tightestScope`; requested empty workspace still appears as a row.
- [ ] `listHistory` returns an empty (revision 1) snapshot against the empty table and respects `statusFilter`; `readRun` returns NOT_FOUND for any id (no runs exist in 3.2.1) and would reconstruct a full detail once 3.2.2 writes rows.
- [ ] Rust store/command tests, TS mapper/transport tests, composition tests, and config v6→v7 migration recovery tests cover success and denial paths; a Mock-vs-Tauri parity test pins `calculateMemoryOrganizerNextRun` and `memoryQuotaLevel` outputs.
- [ ] `memoryOrganizer` feature key + `TauriMemoryOrganizerService` composition import are in the security policy and `pnpm check:security` passes.
- [ ] BACKEND_ROADMAP.md records Task 3.2.1 as completed only after every contract method, route, mapper, composition, fallback, and recovery test is present and gates are green.

## Out Of Scope

- Organizer execution: `runNow`, `apply`, `clearHistory`, `clearMemory` (Task 3.2.2).
- Seeding fixture run history into the real config DB (real backend starts empty; Mock retains fixtures).
- Real archived-memory tombstones (`archivedCount` stays 0 until 3.2.2).
- New memory types, relation kinds, model sources, or capability values beyond the current domain.
- Network, export/download, cross-DB transactions, or changes to Mock behavior beyond shared validation needed for transport coherence.
