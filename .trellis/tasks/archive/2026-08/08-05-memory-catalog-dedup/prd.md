# Dedupe read/bump_catalog_revision between memory + memory_organizer

## Goal

Extract the duplicated `read_catalog_revision` and `bump_catalog_revision` helpers from `memory/store.rs` and `memory_organizer/store.rs` into a shared module. The two implementations are byte-equivalent in SQL and behavior — only the error context string differs ("Memory" vs "memory") and `bump_catalog_revision` differs in parameter type (`&Transaction` vs `&rusqlite::Connection`).

## Background

Audit memory flagged `read/bump_catalog_revision` as duplicated between `memory + memory_organizer` in the "shared-bottom duplication" P1 follow-up. Both functions target the same `memory_catalog_state` table with the same `WHERE key = 'singleton'` predicate. This is a clean dedup target unlike the `assert_revision × 5` case (which has different function shapes).

## Approach

1. Create `src-tauri/src/services/memory/catalog.rs` with `pub fn read_catalog_revision(conn: &Connection) -> Result<i64>` and `pub fn bump_catalog_revision(conn: &Connection) -> Result<()>`. Use lowercase "memory catalog revision" error context (matches memory_organizer's existing spelling).
2. Register `pub mod catalog;` in `src-tauri/src/services/memory/mod.rs`.
3. In `memory/store.rs`: delete local copies (lines 853-869), import from shared module. `&Transaction` auto-derefs to `&Connection` via rusqlite's Deref impl.
4. In `memory_organizer/store.rs`: delete local copies (lines 1213-1220, 1597-1604), import from shared module.

## Compatibility

- Same SQL, same behavior. No data migration.
- Transaction auto-deref: `&Transaction` coerces to `&Connection` via Rust's deref coercion because `rusqlite::Transaction: Deref<Target = Connection>`.
- `read_catalog_revision` is currently passed as a function pointer to `db.with_memory_index(read_catalog_revision)` in memory_organizer — signature must remain `fn(&Connection) -> Result<i64>`.

## Out of Scope

- `read_history_revision` in memory_organizer (separate table).
- `assert_revision × 5` dedup (different shapes, separate investigation).
- Path-name validation × 3 dedup (needs deeper investigation).

## Acceptance Criteria

- [ ] New file `src-tauri/src/services/memory/catalog.rs` with both functions.
- [ ] `pub mod catalog;` added to `src-tauri/src/services/memory/mod.rs`.
- [ ] Local copies deleted from both `memory/store.rs` and `memory_organizer/store.rs`.
- [ ] All call sites continue to work via imports from the shared module.
- [ ] All existing tests pass unchanged.
- [ ] `cargo fmt --check` + `cargo clippy --all-targets -- -D warnings` clean.
