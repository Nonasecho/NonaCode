# Design: Memory Organizer Settings And History (Task 3.2.1)

## Boundaries

- New Rust service `src-tauri/src/services/memory_organizer/{mod.rs,store.rs}` owns all organizer read/settings logic. It straddles two databases: **config** (settings singleton + run history) and **memory-index** (quota projection). This mirrors how `MemoryStore` uses `db.with_memory_index*` while `AgentSettingsStore`/`ProviderModelSettingsStore` use `db.with_config*`.
- Rust commands (`src-tauri/src/commands/memory_organizer.rs`) are thin, validate-free wrappers returning closed DTOs (typed snapshot style, like `agent_settings::agent_catalog_load`).
- TS IPC DTOs (`src/adapters/tauri/ipc/memoryOrganizer.ts`) + mappers (`src/adapters/tauri/mappers/memoryOrganizerMapper.ts`) decode wire payloads into existing domain types via the shared `validation.ts` helpers.
- `TauriMemoryOrganizerService` (`src/services/`) calls invoke with camelCase args and maps results.
- `RuntimeConfig.features` gains `memoryOrganizer`; `createAppServices` routes it; Mock fallback retained.

## Data model (additive config v7 migration)

Config DB is currently v6 (`006_skill_library_validation.sql`). Next free number is `007`. Migration `config/007_organizer_settings_history.sql` (pure-additive, idempotent) creates:

```sql
-- Organizer settings singleton (mirrors agent_settings_state shape)
CREATE TABLE IF NOT EXISTS memory_organizer_settings (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    model_id TEXT,
    model_provider_id TEXT,
    model_label TEXT,
    frequency TEXT NOT NULL CHECK (frequency IN ('none', 'daily', 'weekly')),
    local_time TEXT NOT NULL,                       -- 'HH:MM'
    weekday INTEGER,                                -- NULL unless weekly; 0-6 when weekly
    target_scope TEXT NOT NULL CHECK (target_scope IN ('all', 'global', 'projects', 'current-project')),
    mode TEXT NOT NULL CHECK (mode IN ('conservative', 'standard', 'aggressive')),
    next_run_at TEXT                                -- NULL when disabled/none
);
INSERT INTO memory_organizer_settings (
    singleton_id, revision, enabled,
    model_id, model_provider_id, model_label,
    frequency, local_time, weekday, target_scope, mode, next_run_at
) VALUES (1, 1, 0, NULL, NULL, NULL, 'none', '09:30', NULL, 'all', 'standard', NULL)
ON CONFLICT(singleton_id) DO NOTHING;

-- Run history (mirrors agent_settings_route ordered-row shape; summary columns + nested detail blob)
CREATE TABLE IF NOT EXISTS memory_organizer_run (
    id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'scheduled')),
    status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
    phase TEXT NOT NULL CHECK (phase IN ('scan', 'cluster', 'plan', 'gate', 'apply', 'completed', 'failed')),
    target_scope TEXT NOT NULL,
    workspace_path TEXT,
    mode TEXT NOT NULL,
    model_id TEXT NOT NULL,
    model_provider_id TEXT NOT NULL,
    model_label TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT,
    catalog_revision INTEGER NOT NULL,
    input_count INTEGER NOT NULL,
    final_count INTEGER NOT NULL,
    cluster_count INTEGER NOT NULL,
    compression_ratio REAL NOT NULL,               -- 0.0..1.0
    token_input INTEGER NOT NULL,
    token_output INTEGER NOT NULL,
    token_total INTEGER NOT NULL,
    quota_headroom_at_start INTEGER NOT NULL,
    review_note_count INTEGER NOT NULL,
    rejection_count INTEGER NOT NULL,
    applied_decision_count INTEGER NOT NULL,
    total_decision_count INTEGER NOT NULL,
    failure_message TEXT,
    detail_json TEXT NOT NULL                       -- full nested MemoryOrganizerRunDetail (decisions/rejectionBuckets/reviewNotes + counts mirror)
);
CREATE INDEX IF NOT EXISTS idx_memory_organizer_run_status_started
    ON memory_organizer_run (status, started_at DESC);

-- History revision singleton (for listHistory revision + future clearHistory in 3.2.2)
CREATE TABLE IF NOT EXISTS memory_organizer_history_state (
    key TEXT PRIMARY KEY DEFAULT 'singleton',
    history_revision INTEGER NOT NULL DEFAULT 1
);
INSERT INTO memory_organizer_history_state (key, history_revision)
    VALUES ('singleton', 1)
    ON CONFLICT(key) DO NOTHING;
```

The settings singleton is seeded with the opt-in default. The model columns are denormalized (id+provider_id+label) because the organizer pins a specific model ref at settings time and must display it even if the provider catalog later changes; validity is re-checked only on `updateSettings`. `detail_json` is the chat-history `messages_json` precedent: `listHistory` reads only summary columns (cheap filter+order), `readRun` reads summary + `detail_json` and reconstructs the full `MemoryOrganizerRunDetail`.

## nextRunAt parity (Rust port of TS)

TS `calculateMemoryOrganizerNextRun` (`src/domain/memoryOrganizer.ts:455`) uses `Date.parse`/`new Date`/`setUTCHours`/`getUTCDay`/`toISOString`. The Rust port must produce **byte-identical** ISO strings (`...Z`, 3-digit millis). Approach: parse `now` to a `chrono::DateTime<Utc>`; build the candidate `DateTime` by replacing the time-of-day from `local_time` (`HH:MM`); for `daily`, if candidate ≤ now add 1 UTC day; for `weekly`, compute days = `(weekday - candidate.weekday() + 7) % 7` (chrono `Weekday` as Mon=0 to match TS `getUTCDay` Sun=0 convention — **verify the TS weekday numbering**: TS `getUTCDay` returns 0=Sunday..6=Saturday, and `createMemoryOrganizerSettingsUpdateInput` allows weekday 0-6; the fixture uses `weekday: 1`. So 0=Sunday. chrono `num_days_from_sunday` gives 0=Sunday. Use that.) If days==0 and candidate ≤ now, days=7. Format with a fixed pattern producing `YYYY-MM-DDTHH:MM:SS.000Z` (chrono `format("%Y-%m-%dT%H:%M:%S.000Z")` on a `Utc` time, or `to_rfc3339_opts(SecondsFormat::Millis, true)` which yields `...Z`). A parity test pins exact strings for daily/weekly/disabled.

## readQuota projection

SQL aggregates `memory_meta` excluding `type='daily'`, grouping by `(scope, coalesce(workspace_path,''))`. Because `workspace_path` is NULL for global and non-null for project, global forms one group; each project path forms one. The requested `workspacePath` (when non-null) is added as a row even if it has zero memories (empty row, used=0, headroom=500, level=normal). `archivedCount=0` always (no archive tombstones until 3.2.2). `limit` is the domain constant 500. `level` from `memoryQuotaLevel(headroom)` Rust port (≤5 exhausted, ≤20 critical, ≤50 degraded, ≤100 notice, else normal). `oldestUnreviewedAgeDays` = `floor((now_ms - min(updated_at_ms of unreviewed in scope)) / 86400000)` or null. `catalogRevision` read from `memory_catalog_state`. `generatedAt` = now ISO. Aggregate `level` = max row level (by `MEMORY_QUOTA_LEVELS` index). `tightestScope` = min-headroom row (tie-break by `${scope}:${workspacePath ?? ''}` en-US localeCompare).

## updateSettings concurrency

Read current singleton + load provider snapshot (read) inside `db.with_config_mut` transaction. Assert `expectedRevision == current.revision` (else `validation("expectedRevision")`). Validate draft (Rust port of `memoryOrganizerSettingsDraftValidationError`). If `draft.model` non-null, assert it matches an enabled model (id+providerId+label) in the provider snapshot; a `null` model is accepted regardless of `enabled` (the domain and Mock decouple model-nullability from `enabled`; the model-required gate belongs to `runNow` in Task 3.2.2). Compute `nextRunAt` via the parity port. Build next settings (`revision = current+1`), validate with `memoryOrganizerSettingsValidationError` Rust port, upsert singleton, commit. No-op detection: if the resulting draft equals current draft AND nextRunAt unchanged, return current without bumping (mirror `AgentSettingsStore` no-op). Failure rolls back (transaction abort).

## Error classification

`ServiceError` (`src-tauri/src/services/error.rs`) variants → AppErrorCode: `Validation`→`VALIDATION_ERROR` (stale revision, invalid draft, unavailable model, disabled-without-model, quota/workspace invalid), `NotFound`→`NOT_FOUND` (missing run). No provider id/secret/path appears in error messages; command wraps with fixed per-command text (`CommandError::from_anyhow`). Quota/settings/run payloads are user-data; the organizer never persists secrets, so no redaction of body needed beyond fixed error text.

## ID/casing

- Settings singleton uses fixed `singleton_id=1`; no id generation.
- Run ids are generated by 3.2.2 (not this task); the table accepts any canonical id. `readRun` validates `runId` against the domain id grammar (`/^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/`, ≤128).
- All wire DTOs `#[serde(rename_all = "camelCase")]`; input DTOs end `InputDto`, output reads end `Dto`/`SnapshotDto`.

## Test plan

- Rust: `memory_organizer` store unit tests (listModels projection/bounds/dup, readSettings factory-default first-read + persisted, updateSettings stale/unavailable-model/disabled-without-model/nextRunAt parity/no-op, readQuota per-scope/empty-requested-workspace/level-consistency/catalogRevision, listHistory empty+filter, readRun not-found, migration v6→v7 + fixture preservation). All use temp `AppDatabase::open_at`.
- Parity tests: Rust `calculate_memory_organizer_next_run` and `memory_quota_level` outputs pinned against TS outputs for shared inputs (golden vectors in both Rust and TS test modules).
- TS: mapper malformed scalar/object/array/enum/null/detached for settings/quota/history/run/model-catalog; transport exact command names + camelCase + poison fields + redaction + no-unintended-calls; service closed DTO.
- Composition: `memoryOrganizer` routing + Mock fallback; shared provider snapshot between `listModels` and `providerModelSettings`.
- Recovery: config v6→v7 upgrade fixture preserves provider/agent/skill state; fresh-target restore drill.

## Compatibility

- Mock `MemoryOrganizerService` and `MockMemoryStore` unchanged except shared domain validation already present.
- `runNow`/`apply`/`clearHistory`/`clearMemory` remain Mock-only until 3.2.2; the `MemoryOrganizerService` contract is unchanged.
- `memoryOrganizer` feature key default: `mock` in browser, `tauri` in desktop (same as other memory keys), with Mock fallback preserved.

## Rollback

- Feature rollback: set `memoryOrganizer` feature to `mock` → composition uses `MockMemoryOrganizerService`; no data loss (config v7 tables simply go unread).
- Schema rollback: config migrations have no down path; rollback is "leave v7 tables in place, route to Mock". The v7 migration is pure-additive and idempotent, so a no-op re-run is safe.
