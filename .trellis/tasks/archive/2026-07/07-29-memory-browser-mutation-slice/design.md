# Design: Memory Browser And Mutation Vertical Slice (Task 3.1.1)

## Boundaries

- Rust store (`src-tauri/src/services/memory/store.rs`) owns all memory read/mutation logic against `memory_index` SQLite + body files under `data_dir/memory`.
- Rust commands (`src-tauri/src/commands/memory.rs`) are thin, validate-free wrappers around the store, returning closed DTOs.
- TS IPC DTOs (`src/adapters/tauri/ipc/memory.ts`) + mappers (`src/adapters/tauri/mappers/memoryMapper.ts`) decode wire payloads into the existing domain types.
- `TauriMemoryBrowserService` / `TauriMemoryMutationService` (`src/services/`) call invoke with camelCase args and map results.
- `RuntimeConfig.features` gains `memoryBrowser` and `memoryMutation` keys; `createAppServices` routes them; Mock fallback retained.

## Data model (additive memory v4 migration)

`memory_meta` v3 lacks columns the domain needs. Migration `004_memory_catalog.sql` (next contiguous number after re-checking `mod.rs`) adds:

```sql
ALTER TABLE memory_meta ADD COLUMN id TEXT NOT NULL DEFAULT '';
ALTER TABLE memory_meta ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE memory_meta ADD COLUMN workspace_path TEXT;
ALTER TABLE memory_meta ADD COLUMN review_status TEXT NOT NULL DEFAULT 'reviewed';
ALTER TABLE memory_meta ADD COLUMN confidence_auto_downgraded INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS memory_catalog_state (
    key TEXT PRIMARY KEY DEFAULT 'singleton',
    catalog_revision INTEGER NOT NULL DEFAULT 1
);
INSERT INTO memory_catalog_state (key, catalog_revision)
    VALUES ('singleton', 1)
    ON CONFLICT(key) DO NOTHING;
```

`id` is backfilled from `slug` for legacy rows; `workspace_path` stays NULL for global rows. Existing `body_path` stores the per-memory body file path relative to memory root. The v4 migration is pure-additive and idempotent; recovery tests extend from memory v2/v3.

## ID generation

Backend-generated memory id = `{slug}-{8-hex-discriminator}` derived from a stable counter + slug, lowercased, matching `/^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/`. Discriminator guarantees uniqueness across same-slug recreations. Generated in the store, not the command.

## Scope visibility

`workspace_path` is canonicalized (no-follow, normalized separators) before comparison. Visible set = global-scope rows (workspace_path NULL) ∪ project rows whose canonical workspace_path equals the request's. `daily` type is global-scoped. Browse filters apply scope/type after visibility.

## Search

- Empty query: stable slug-ascending order, `match: null`.
- Non-empty query: trigram `memory_fts_tri` for substring + unicode61 `memory_fts` for token ranking; union of slug/description/body/aliases matches, ranked by best field; `MemoryMatch { field, excerpt }` with bounded excerpt (≤180, centered on match, ellipsized). Query normalized via `normalizeMemoryQuery` (trim, lowercase en-US).

## Pagination

Cursor = `{catalogRevision}:{offset}`. Browse computes filtered total, slices `[offset, offset+limit]`, returns `nextCursor` only if `offset+limit < total`. A cursor whose catalogRevision ≠ current catalogRevision is rejected (stale).

## Mutations

- **create**: validate draft → check capacity/slug/relation targets → stage body file (temp name, no-follow write) → insert meta row + FTS rows in one `with_memory_index_mut` transaction → on success bump catalogRevision, return revision-1 reviewed detail. Failure: delete staged body, no meta row.
- **update**: validate + expectedMemoryRevision → re-resolve relations → update meta + body + FTS in transaction → bump record revision. No catalogRevision change. Inbound relation sources revalidated when description changes.
- **delete**: validate + expectedCatalogRevision + expectedMemoryRevision → delete meta + FTS + body file in transaction → bump catalogRevision. Failure restores.
- **accept**: validate + expectedMemoryRevision → reject if type=daily or reviewStatus≠'unreviewed' → set reviewStatus='reviewed', bump record revision. No catalogRevision change.

Relations stored in `supersedes`/`conflicts_with` columns (slug-targeted); `MemoryRelation.availability` resolved at read time by checking target slug existence.

## Body files

One file per memory under `memory/bodies/{id}.md`, written atomically (write-temp + rename, no-follow), bounded to `MAX_BODY_BYTES`. Read validates size and UTF-8; corrupted body quarantined (renamed to `.corrupt`) and reported as `needs-attention`/`NOT_FOUND` without leaking path.

## Error classification

Store returns typed errors mapped to: `VALIDATION_ERROR` (stale revision/catalog, invalid draft, capacity, collision, bad relation), `NOT_FOUND` (missing/out-of-scope memory), `IO_ERROR` (body file failure), `IPC_ERROR` (mapper/decode). No body/reasoning/path appears in error messages; command wraps with fixed per-command text.

## Test plan

- Rust: store unit tests (browse filter/scope/pagination/search, read missing/corrupt, create capacity/collision/relation/failure-compensation, update stale/relation, delete, accept daily/reviewed rejection, migration v2→v4 + v3→v4). All use a temp `AppDatabase::open_at`.
- TS: mapper malformed scalar/object/array/enum/null, transport exact command names + camelCase + poison fields + redaction, service closed DTO.
- Composition: per-feature routing + rollback for `memoryBrowser`/`memoryMutation`; shared canonical store across browser+mutation (reuse existing test, extend assertions).

## Compatibility

- Mock `MemoryBrowserService`/`MemoryMutationService` and `MockMemoryStore` unchanged except shared domain validation already present.
- `MemoryOrganizer` (Mock) reads `MockMemoryStore`; real organizer slice (3.2.1) will add a real read path later — store exposes read helpers but no organizer state here.
