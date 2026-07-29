# Implementation Plan: Memory Browser And Mutation Vertical Slice (Task 3.1.1)

## 1. Freeze and verify baseline

- [ ] Re-read memory domain (memory.ts), MockMemoryStore, MockMemoryBrowserService, MockMemoryMutationService, existing Rust memory store/schema/paths/mod, AppDatabase, commands/conversation.rs (pattern), lib.rs AppState wiring, and composition.
- [ ] Re-check `mod.rs` memory migration list; confirm next contiguous number is 004.
- [ ] Confirm `memory_meta` v3 schema gaps (id/revision/workspace_path/review_status/confidence_auto_downgraded/catalog_revision).

## 2. Migration

- [ ] Add `memory/004_memory_catalog.sql` additive migration (columns + `memory_catalog_state` singleton).
- [ ] Register in `memory_migrations()`.
- [ ] Extend `db/recovery.rs` memory upgrade fixtures (v2→v4, v3→v4) and tests.

## 3. Rust store

- [ ] Define DTO structs (summary, detail, browse page/item/match, relation, mutation inputs/results) and input validators mirroring the TS domain validators.
- [ ] Implement scope canonicalization + visibility helper.
- [ ] Implement `browse` (filters, FTS/trigram search, cursor pagination, excerpt).
- [ ] Implement `read` (full detail + relation availability + corrupt-body quarantine).
- [ ] Implement `create` (capacity/slug/relation checks, stage body, atomic meta+FTS insert, catalogRevision bump, failure compensation).
- [ ] Implement `update` (revision check, relation re-resolve, atomic meta+body+FTS update, inbound revalidation).
- [ ] Implement `delete` (revision/catalog checks, atomic meta+FTS+body removal, catalogRevision bump, restore on failure).
- [ ] Implement `accept` (daily/reviewed rejection, reviewStatus flip, revision bump).
- [ ] Implement ID generation ({slug}-{discriminator}).
- [ ] Add focused Rust tests: browse, read, create, update, delete, accept, migration, failure-compensation, corrupt-body, scope isolation.

## 4. Rust commands and registration

- [ ] Add `commands/memory.rs` with six thin commands returning DTOs.
- [ ] Register `memory_browse`, `memory_read`, `memory_create`, `memory_update`, `memory_delete`, `memory_accept` in `lib.rs generate_handler!`.
- [ ] Wire `MemoryStore` methods through `AppState` (already present; add method calls).

## 5. TypeScript IPC and service

- [ ] Add transport DTO shapes + runtime mappers in `ipc/memory.ts` + `mappers/memoryMapper.ts`.
- [ ] Implement `TauriMemoryBrowserService` + `TauriMemoryMutationService` with redacted transport errors.
- [ ] Add `memoryBrowser`/`memoryMutation` to `RuntimeConfig.features` (`runtimeConfig.ts` RUNTIME_FEATURE_KEYS + createDefaultRuntimeConfig).
- [ ] Wire composition in `createAppServices.ts` with Mock fallback + browser guard.
- [ ] Expand mapper tests (malformed scalar/object/array/enum/null, detached result) and transport tests (exact commands, camelCase, poison fields, redaction, no unintended calls).
- [ ] Update composition tests (routing + rollback for both keys; shared canonical store).

## 6. Documentation and final verification

- [ ] Update BACKEND_ROADMAP.md command counts (memory commands), Task 3.1.1 status, service matrix (memoryBrowser/memoryMutation → IPC complete), next-task pointer.
- [ ] Run focused Rust/TS tests, then `pnpm test --run`, `pnpm check:hardcoding`, `pnpm check:security`, `pnpm build`, `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, contract verifier, roadmap verifier, Trellis validation, `git diff --check`.
- [ ] Final requirement-by-requirement audit before commit/archive.
