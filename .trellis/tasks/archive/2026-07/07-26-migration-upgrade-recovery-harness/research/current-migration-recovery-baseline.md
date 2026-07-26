# Current Migration And Recovery Baseline

## Source Facts

- `src-tauri/src/db/migrations/mod.rs` registers chat-history v12, config v1, and memory v3; every entry is `M::up`.
- `src-tauri/src/db/connection.rs` opens all three configured WAL connections, then migrates chat-history, config, and memory sequentially.
- `rusqlite_migration 1.3.1` applies one database's upward migrations in a transaction, but there is no transaction spanning the three files.
- Existing historical coverage is limited to chat-history v11 -> v12 in `services/workspace/store.rs`; config only has clean v0 creation and memory only has latest-schema creation.
- The v12 `cwd_key` migration adds nullable columns and indexes. Domain backfill happens later in `WorkspaceStore::initialize/list_projects`, not inside migration SQL.
- No database backup API, restore drill, WAL checkpoint/copy policy, `quick_check`, failure injection, or cross-DB repair implementation currently exists.

## Supported Fixture Decision

The backend spec defines the previous supported version as the required upgrade boundary. Task 0.5.1 therefore uses:

| Database | Fixture | Latest | Representative evidence |
|---|---:|---:|---|
| chat-history | 11 | 12 | `chatHistory`, `pipeline_ledger`, v12 columns/indexes |
| config | 0 | 1 | empty pre-schema DB, then constraint/write evidence |
| memory | 2 | 3 | `memory_meta`, `memory_fts`, v3 trigram FTS |

The repository does not promise all historical versions from zero as active support. Future tasks may add older fixtures only with an explicit compatibility requirement.

## Recovery Decision

- Use SQLite Online Backup API so committed WAL pages are included. Main-file-only copy is prohibited.
- Keep a WAL writer open with auto-checkpoint disabled during the drill and assert a committed sentinel survives backup/restore.
- Stop writers for a three-file recovery drill. Online Backup makes each file consistent but does not make the set cross-DB atomic.
- Publish backup and restore directories only after all files pass integrity/version checks.
- Never overwrite an existing backup or restore target; restore into a new directory and preserve the failed live set separately.
- Record read-only versions and main-file bytes for the completed backup; failure injection must not change either.
- No down migration exists. Recovery means restore backup, retry forward migration, run domain repair checks, or keep a compatible feature fallback.

## Required Repair Evidence

1. Record logical DB versions and `quick_check` status without absolute paths or row contents.
2. Detect partial startup migration by comparing all three versions.
3. Preserve the failed live directory for diagnosis.
4. Select one complete backup set and restore into a new directory.
5. Run `AppDatabase::open_at`, then verify versions, representative data, indexes/constraints/FTS, and workspace reconciliation where relevant.
6. Switch directories only outside this harness after the application is stopped; on any failure, retain the original backup unchanged.

## Deferred

- Production automatic backup, retention, UI/IPC, scheduled backup, cloud copy, and package-level release tooling.
- Crash-consistent cross-file snapshot coordination beyond stopped-writer procedure.
- Down migration and in-place destructive restore.
