# Enforce MEMORY_QUERY_MIN_LENGTH=3 across Rust + Mock

## Goal

Close the cross-stack divergence where 1-2 character Memory search queries silently return empty in the Rust backend (trigram FTS5 tokenizer requires ≥3 codepoints) while the TypeScript Mock returns substring matches for the same input. Surface the constraint as an explicit typed `VALIDATION_ERROR` so callers get a deterministic contract instead of an unexpected empty result.

## Background

The 2026-08-03 deep audit surfaced this as the first open P1 from the Phase 3 / Task 3.1.1 (Memory FTS dead code) fix:

- `memory_fts_tri` uses SQLite FTS5 with `tokenize='trigram'` (`src-tauri/src/db/migrations/memory/003_memory_fts_tri.sql`). The trigram tokenizer splits text into 3-character substrings, so any input shorter than 3 codepoints cannot match anything and yields an empty result set without error.
- The Mock (`src/domain/memory.ts:450` `createMemoryMatch` → `matchingExcerpt`) uses a plain `String.prototype.indexOf` substring match, which matches at any length.
- Current behavior: a 1-2 char query that visibly returns hits in the Mock returns zero hits in production with no error — a parity gap that breaks the swap-between-Mock-and-Tauri development model.

## Requirements

### R1 — Constant parity
- Add `MEMORY_QUERY_MIN_LENGTH = 3` to `src/domain/memory.ts` (alongside `MEMORY_QUERY_MAX_LENGTH`).
- Add `const QUERY_MIN_LENGTH: usize = 3;` to `src-tauri/src/services/memory/store.rs` (alongside `QUERY_MAX_LENGTH`).
- Both constants must carry the same numeric value and live next to their max-length siblings so future edits touch one place per stack.

### R2 — Validation rejection rule
- Empty query (`""`) remains valid: it means "no filter / browse all" and must continue to flow through the no-query path on both sides.
- A non-empty query whose `chars().count()` (Rust) / `[...str].length` (TS) is strictly less than `MIN_LENGTH` must be rejected with a `VALIDATION_ERROR` carrying `field = "query"` and a message that names the minimum.
- Length is measured in *Unicode scalar values* (Rust `chars().count()`, TS array-spread length on a string), not UTF-16 code units or bytes. This matters for CJK queries like `"连接"` (2 codepoints) and `"连接池"` (3 codepoints). The Mock's existing `createMemoryMatch` uses `indexOf` on the lowercased value; the new min-length check happens before any substring logic, so this measurement choice does not affect matching.

### R3 — Error message parity
- Rust: `ServiceError::validation("query", "Memory query must be at least 3 characters")`.
- TS: `memoryBrowseInputValidationError` returns `"Memory query must be at least 3 characters"`.
- Both surfaces map to the same string so a cross-stack parity test can assert byte-equality.

### R4 — Validation hook location
- Rust: extend `validate_browse_input` in `src-tauri/src/services/memory/store.rs` between the existing over-length check and the scope/type checks. Do **not** re-order existing checks.
- TS: extend `memoryBrowseInputValidationError` in `src/domain/memory.ts` between the existing query-shape check and the scope check. The browse-page validator (`memoryBrowsePageValidationError`) is for output sanity and must **not** gain a min check — the query it sees is the *normalized* echo, which by definition is already either empty or ≥ MIN_LENGTH if R2 holds on input.

### R5 — Tests
- Rust: at least one new unit test in the memory store test module that constructs a non-empty 2-char query and asserts the result is `Err` carrying `field = "query"`. The existing `browse_trigram_matches_chinese_substring` test already uses `"连接池"` (3 chars) and must continue to pass unchanged.
- TS: at least one new unit test (Vitest) covering both branches:
  - 1-char and 2-char non-empty queries produce the exact `'Memory query must be at least 3 characters'` error.
  - Empty query still validates as null (no error).
- Cross-stack parity: not gated on a single shared test file, but the two assertions must reference the same constant value and message string so a future drift would fail one side's test independently.

### R6 — Documentation
- Annotate `BACKEND_ROADMAP.md` Task 3.1.1 with a one-line P1 fix note pointing to this task, matching the style used for the publish_mutation and history_search annotations.

## Out of Scope

- Removing the dead `if input.query != normalize_query(...)` no-op block at `store.rs:1560-1562`. That is a separate finding (the block has no `return` and does nothing). Touching it would expand the diff; left for a future cleanup.
- Switching FTS tokenizer away from trigram. Trigram is the right choice for substring search; the fix is to reject too-short queries at the boundary, not to change the search engine.
- Performance optimizations (`idx_memory_meta_scope_type_updated_at` is already correct from the P0 fix).
- The `memoryBrowsePageValidationError` normalized-query echo check (output-side, separate concern).

## Acceptance Criteria

- [ ] `MEMORY_QUERY_MIN_LENGTH = 3` exported from `src/domain/memory.ts` next to `MEMORY_QUERY_MAX_LENGTH`.
- [ ] `QUERY_MIN_LENGTH: usize = 3` constant in `src-tauri/src/services/memory/store.rs` next to `QUERY_MAX_LENGTH`.
- [ ] `memoryBrowseInputValidationError` rejects non-empty queries shorter than 3 chars with the exact message `'Memory query must be at least 3 characters'`.
- [ ] `validate_browse_input` returns `Err(ServiceError::validation("query", "Memory query must be at least 3 characters"))` for the same input.
- [ ] Empty query still validates as `Ok`/`null` on both sides.
- [ ] New Rust unit test asserts the rejection path with a CJK 2-char query (e.g. `"连接"`).
- [ ] New TS unit test asserts both the 1-2 char rejection and the empty acceptance.
- [ ] Existing Rust tests (`browse_trigram_matches_chinese_substring`, `browse_trigram_matches_substring_inside_word`, the over-length test at line 2436) pass unchanged.
- [ ] `cargo fmt --check` and `cargo clippy -D warnings` clean.
- [ ] `pnpm typecheck` and `pnpm test --run` for the Memory domain pass (mentally filter the known `AppShell.test.tsx:4237` failure as pre-existing/unrelated per the audit memory).
- [ ] `BACKEND_ROADMAP.md` Task 3.1.1 annotated.

## Notes

- Pre-existing audit context lives in `C:\Users\wv23627\.claude\projects\E--AIProject-NonaCode\memory\project_backend_audit_p0_backlog.md` (entry #1, follow-up bullet).
- All 4 P0s and the first P1 (publish_mutation atomicity) are DONE; this is the second P1.
- Workflow: PRD → design → implement → user review → `task.py start` → per-step commits → verification subagent → archive.
