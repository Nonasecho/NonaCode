# Migration Upgrade And Recovery

## Scenario: SQLite upgrade and recovery evidence

### 1. Scope / Trigger

Apply this contract whenever a task adds or changes a SQLite migration, reads user data through a newer schema, coordinates writes across NonaCode databases, or changes release backup/restore behavior.

NonaCode owns three independent databases:

| Logical id | Relative path | Task 0.5.1 fixture | Current version |
|---|---|---:|---:|
| `chat_history` | `chat-history.sqlite3` | 11 | 18 |
| `config` | `config.sqlite3` | 1 | 13 |
| `memory_index` | `memory/memory-index.sqlite3` | 2 | 4 |

Task 0.5.1 provides a test-only executable harness in `src-tauri/src/db/recovery.rs`. It does not enable automatic startup backup, a user-facing restore command, or a cross-database transaction.

### 2. Signatures

The current test contract is:

```text
create_supported_fixture(data_dir: &Path) -> anyhow::Result<DatabaseVersions>
read/assert snapshot integrity(data_dir: &Path) -> anyhow::Result<DatabaseVersions>
create_backup_set(source_dir: &Path, backup_dir: &Path) -> anyhow::Result<DatabaseVersions>
restore_backup_set(backup_dir: &Path, restore_dir: &Path) -> anyhow::Result<DatabaseVersions>

DatabaseVersions {
  chat_history: i64,
  config: i64,
  memory_index: i64,
}
```

Internal test variants accept `fail_before_database: Option<usize>` to prove mid-operation cleanup and non-publication. Production migrations continue through `AppDatabase::open_at(data_dir) -> anyhow::Result<AppDatabase>` and the registered `Migrations::to_latest` lists.

There is no command/API payload and no environment-variable contract. Backup/restore remains an offline release/support procedure.

### 3. Contracts

Fixture contract:

- The previous supported version is the required compatibility boundary unless a product requirement names older versions. Never infer that every historical version remains supported.
- Fixtures are built programmatically from registered migrations. Do not commit `.sqlite3`, `-wal`, or `-shm` files.
- Chat v11, config v1, and memory v2 contain representative rows. The config v1 fixture includes workspace catalog/state rows so the v2 upgrade proves they survive while Provider/Model Settings tables and seeded state are added.
- Upgrade assertions cover representative data, new indexes/constraints/FTS behavior, and exact `PRAGMA user_version`.

Snapshot contract:

- Use SQLite Online Backup API, not `fs::copy` of the main file. NonaCode connections use WAL, and committed rows can exist outside the main file.
- Preserve the exact three relative paths above. The database list and paths are code-owned, not caller-provided.
- Write into `<target-name>.partial` in the same parent directory. Validate all three files before renaming staging to final.
- Open published evidence read-only. Each database must return exactly `ok` from `PRAGMA quick_check`, and its version must be recorded.
- Existing final or staging directories are conflicts. Never delete, merge, or overwrite them.
- Restore writes to a new directory. Operators preserve/rename failed live data before a later switch; this harness never replaces a live directory in place.
- New recovery evidence and runbook examples contain logical id, relative path, version, integrity status, stage, and count only. Do not include absolute paths, SQL, row payloads, secrets, or raw error chains.

Atomicity contract:

- `rusqlite_migration` makes one database's upward migration transactional. It does not make chat/config/memory startup atomic as a group.
- A three-database backup is not cross-database atomic even though every file snapshot is individually consistent. Stop application writers before the operational drill and run the repair checklist after restore.
- No down migrations exist. Rollback means verified backup restore to a fresh directory, compatible forward schema plus feature fallback, compensation, or repair.

### 4. Validation & Error Matrix

| Condition | Required behavior | Assertion point |
|---|---|---|
| Supported old fixture | Upgrade succeeds | Exact latest version plus data/index/constraint/FTS checks |
| Database version newer than registered migrations | Startup fails closed | Earlier databases may already be upgraded; do not claim group atomicity |
| Committed row remains in WAL | Online backup includes it | Keep writer open, disable auto-checkpoint, assert non-empty `-wal`, restore and query sentinel |
| Source snapshot is corrupt | Validation fails | Final target is never published |
| Final target exists | Conflict before writes | Existing sentinel content is unchanged |
| Staging target exists | Conflict before writes | Existing staging content is unchanged |
| Backup/restore failpoint at database N | Operation fails | Helper-created staging is removed; final target is absent |
| Backup created before later migration failure | Backup is immutable evidence | Read-only versions and main-file bytes remain unchanged |
| Restore source is valid | Restore to fresh target succeeds | `quick_check`, versions, representative data, and forward upgrade pass |
| Cross-database versions disagree | Repair required | Preserve failed live set; select one complete backup set; retry and verify all DBs |
| Request for down migration/in-place overwrite | Unsupported | Use fresh-target restore or compatible feature fallback |

### 5. Good/Base/Bad Cases

- Good: stop writers, create a staged Online Backup set, verify all files, publish once, restore to a fresh directory, run forward migrations and domain checks, then switch outside the harness.
- Base: a migration task constructs the immediately previous supported version, inserts representative rows, runs `to_latest`, and proves schema/data/version behavior plus a recovery path.
- Bad: copy only `*.sqlite3` while WAL writers are active; regenerate a fixture at latest; overwrite an existing backup; restore in place; treat chat/config/memory as one transaction; call a fictional `down()`.

### 6. Tests Required

- Fixture upgrade: chat v11 -> latest preserves chat/pipeline/message-FTS rows, creates both `cwd_key` indexes, applies the v13 `preview`/`unread_count` defaults plus `chatHistoryActiveConversation`, and guarantees `chatHistoryMessageFts.cwd_key`; the v17 -> v18 fixture adds `pipeline_lifecycle` (phase CHECK, revision, FK cascade) and proves existing pipeline rows survive. config v1 -> latest preserves workspace rows and adds valid seeded Provider/Model Settings state; memory v2 -> latest preserves metadata/FTS and supports trigram MATCH.
- Legacy schema repair: a v13 database whose message FTS predates the `cwd_key` column upgrades transactionally to v14, preserving FTS `rowid` and content; workspace initialization then recomputes normalized keys and makes the row searchable.
- WAL snapshot: a committed WAL-resident chat row survives backup and restore while its writer remains open.
- Publication: final/staging conflicts preserve sentinels; deterministic backup and restore failpoints remove helper-created staging and publish no final target.
- Partial startup: unknown memory version causes chat/config to reach latest before failure; the pre-failure backup retains original read-only versions and main-file bytes.
- Recovery retry: restore the complete old-version backup into a new directory, run `AppDatabase::open_at`, and re-run representative data and latest-version assertions.
- Full gates: Rust fmt/clippy/test, frontend tests/build, security gate, contract/roadmap verifiers, Trellis validation, and `git diff --check`.

Future migration tasks add focused assertions for their new objects. They do not need to duplicate the whole Task 0.5.1 harness unless they change backup layout or recovery semantics.

### 7. Wrong vs Correct

Wrong:

```rust
std::fs::copy("chat-history.sqlite3", "backup/chat-history.sqlite3")?;
// The committed row may still be in chat-history.sqlite3-wal.
```

Correct:

```rust
source.backup(
    rusqlite::DatabaseName::Main,
    staged_destination,
    None,
)?;
// Validate all staged databases before publishing the directory.
```

Wrong recovery claim:

```text
Rollback by migrating v12 down to v11 and overwriting the live database.
```

Correct recovery claim:

```text
Restore one verified backup set into a fresh directory, migrate it forward,
run integrity/domain/repair checks, and switch only after the application stops.
```

## Operational Drill

1. Stop the application and all writers. Preserve the current live directory if this is a failure investigation.
2. Create a backup set with the Online Backup harness/release equivalent. Never use main-file-only copy.
3. Record logical ids, relative paths, versions, and `quick_check`; do not record private rows or absolute user paths.
4. Keep the published backup immutable. A second run uses a different destination.
5. Restore the selected complete set into a new directory.
6. Open the restored set with the target application build so registered migrations run forward.
7. Run the cross-database repair checklist below. Switch directories only after every check passes.
8. If any step fails, leave the original backup unchanged and keep the failed live/restore directories separate.

## Cross-Database Repair Checklist

- [ ] Application writers are stopped; failed live data is preserved separately.
- [ ] All three logical database files are present at the expected relative paths.
- [ ] Each file passes read-only `PRAGMA quick_check`; versions are recorded together.
- [ ] Version differences are treated as partial progress, not corruption proof or group rollback evidence.
- [ ] The selected backup is one complete set and remains unchanged during restore.
- [ ] Restore target was new and staging was published only after all three files validated.
- [ ] `AppDatabase::open_at` reaches registered latest versions.
- [ ] Task-specific representative data, indexes, constraints, FTS, and workspace reconciliation pass.
- [ ] Cross-database coordination is retried idempotently; compensation/repair owner is recorded when it cannot self-heal.
- [ ] No down migration, in-place overwrite, raw SQL/row payload, or absolute private path is presented as recovery evidence.

## Quality Check

- [ ] The target migration list and previous supported version were read immediately before implementation.
- [ ] WAL-resident data is covered by Online Backup evidence.
- [ ] Backup and restore final/staging conflicts fail without modification.
- [ ] Partial cross-database success and forward retry are tested.
- [ ] Recovery documentation says fresh target, stopped writers, repair check, and no down migration.
