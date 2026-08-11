# Design: Enforce MEMORY_QUERY_MIN_LENGTH=3

## Boundaries

This is a tightly scoped cross-stack validation contract change. No new module, no new IPC channel, no DB migration, no public API signature change on either side. Touch points:

1. **`src-tauri/src/services/memory/store.rs`** — add constant, extend `validate_browse_input`.
2. **`src/domain/memory.ts`** — add constant, extend `memoryBrowseInputValidationError`.
3. **Rust test module** (same file, `mod tests`) — one new unit test.
4. **TS test file** — locate the existing domain test file and add 1-2 cases.
5. **`BACKEND_ROADMAP.md`** — annotation only.

## Contracts

### Rust side

Add a private constant right under `QUERY_MAX_LENGTH`:

```rust
const QUERY_MAX_LENGTH: usize = 200;
const QUERY_MIN_LENGTH: usize = 3; // trigram FTS5 tokenizer needs ≥3 codepoints
```

Extend `validate_browse_input` (`src-tauri/src/services/memory/store.rs:1555`) with a min-length check slotted between the over-length check and the existing scope/type checks:

```rust
fn validate_browse_input(input: &MemoryBrowseInputDto) -> Result<()> {
    require_workspace_path(&input.workspace_path)?;
    if input.query.len() > QUERY_MAX_LENGTH {
        return Err(ServiceError::validation("query", "Memory query is too long").into());
    }
    if !input.query.is_empty() && input.query.chars().count() < QUERY_MIN_LENGTH {
        return Err(ServiceError::validation(
            "query",
            "Memory query must be at least 3 characters",
        )
        .into());
    }
    // …existing scope/type/limit checks unchanged…
}
```

**Why `chars().count()` and not `len()`?** `str::len()` is byte length. A CJK query like `"连接"` has 6 bytes (3 per char × 2) and would slip past a byte-based check, falsely succeeding the validation only to fail at FTS time. `chars().count()` is Unicode scalar value count, matching the TS array-spread length and matching the FTS5 trigram tokenizer's notion of "codepoint". `chars().count()` is O(n) in the query — acceptable because `QUERY_MAX_LENGTH = 200` bounds n.

**Why `!input.query.is_empty()` guard?** An empty query is the documented "browse all, no filter" sentinel (see `collect_browse_candidates` at line 957: empty → `collect_browse_no_query`, non-empty → FTS path). The Mock's `createMemoryMatch` also short-circuits empty at line 451. Empty must remain valid.

### TS Mock side

Add the constant next to `MEMORY_QUERY_MAX_LENGTH` in `src/domain/memory.ts:36`:

```typescript
export const MEMORY_QUERY_MAX_LENGTH = 200;
export const MEMORY_QUERY_MIN_LENGTH = 3;
```

Extend `memoryBrowseInputValidationError` (`src/domain/memory.ts:642-660`) with a min-length check between the existing query-shape check and the scope check:

```typescript
if (typeof value.query !== 'string'
  || value.query.length > MEMORY_QUERY_MAX_LENGTH
  || value.query !== normalizeMemoryQuery(value.query)) {
  return 'Memory query must be normalized and bounded';
}
if (value.query.length > 0 && [...value.query].length < MEMORY_QUERY_MIN_LENGTH) {
  return 'Memory query must be at least 3 characters';
}
```

**Why `[...value.query].length` and not `value.query.length`?** TS `string.length` is UTF-16 code unit count. CJK characters in the BMP (U+4E00–U+9FFF, where 连接池 lives) happen to be 1 UTF-16 unit each, so for our specific test inputs the two would agree. But astral-plane characters (emoji etc.) are 2 UTF-16 units and would drift. Using array-spread length keeps the contract "Unicode scalar values" — same as Rust's `chars().count()` — and removes a future footgun. (Slight caveat: array-spread on a string iterates UTF-16 code units *that are lone surrogates* — but normalized Memory queries cannot contain lone surrogates because `normalizeMemoryQuery` runs `.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')`, which is surrogate-safe.)

**Why `value.query.length > 0` and not just `value.query`?** Same intent as Rust's `!input.query.is_empty()`: empty string is the "browse all" sentinel and must pass through. Using `> 0` mirrors the Rust guard shape.

## Data Flow

```
UI → MemoryBrowserController.browse(input)
     → createMemoryBrowseInput(...)         // throws AppError('VALIDATION_ERROR', …) if invalid
                                            // ← NEW: 1-2 char rejection fires here in Mock mode
     → service.browse(input)                 // service is Mock or Tauri
        ├─ Mock: validate again (defensive) then in-memory substring match
        └─ Tauri: invoke('memory_browse', input)
                   → Rust memory::store::browse
                     → validate_browse_input ← NEW: 1-2 char rejection fires here
                     → collect_browse_candidates
                        ├─ empty query → collect_browse_no_query
                        └─ else → select_fts_match_slugs (trigram)
```

The new check is at the input-validation boundary on both stacks. The Mock's `createMemoryBrowseInput` (in `src/domain/memory.ts:239`) calls `memoryBrowseInputValidationError` directly, so the Mock path rejects before any storage access. The Tauri path rejects in `validate_browse_input` before `select_fts_match_slugs` is ever reached. Both rejections surface as the same `AppError('VALIDATION_ERROR', 'Memory query must be at least 3 characters')` to the UI.

## Trade-offs

**Rejecting at validation vs. accepting and returning empty.** Rejecting gives a deterministic, debuggable error. The alternative (silently returning empty) is exactly the current state and is what we're eliminating — a UI showing "no results" with no diagnostic is hostile to debugging.

**Why 3 and not "let the FTS5 tokenizer decide"?** The trigram tokenizer's minimum is fixed at 3 by SQLite's implementation; it is not configurable. Exposing 3 as a named constant on both sides makes the constraint discoverable and lets a future tokenizer change (e.g. switching to `unicode61` for prefix search) update one number per stack.

**Why not relax to "1 char is fine, just bypass FTS and do a full table scan"?** That would be a behavior change, not a parity fix. The PRD scope is to close the parity gap by enforcing the existing real-engine constraint, not to extend search capability. A full-scan path for short queries is a possible future enhancement but is out of scope.

## Compatibility

- **No IPC signature change.** The `MemoryBrowseInput` DTO and the `memory_browse` command signature are unchanged. Existing IPC callers see the same shape; only the rejection envelope differs.
- **No DB migration.** No schema change, no FTS rebuild.
- **No breaking change to Mock callers that pass valid queries.** Existing tests that pass queries of length ≥3 or `""` continue to pass.
- **Breaking change to Mock callers that pass 1-2 char queries.** These were silently returning (typically empty) results in production; they will now throw. Any test that relied on a 1-2 char Mock query returning matches is itself a parity bug and must be updated. (Audit step in implement.md.)
- **No frontend UI copy change required.** The error surfaces through the same `AppError('VALIDATION_ERROR', …)` channel the UI already handles. A future enhancement could add a client-side pre-check to avoid the round-trip; out of scope here.

## Rollout / Rollback

- **Rollout**: single PR. Constant + check + tests + roadmap annotation in one commit set.
- **Rollback**: revert the commit set. No data to migrate, no schema to undo.

## Test Plan

- **Rust unit** (`src-tauri/src/services/memory/store.rs` test module): new test `browse_rejects_query_below_min_length` that seeds a memory with `"连接池"` in its body, then calls `browse` with query `"连接"` (2 chars) and asserts the error is `ServiceError::validation("query", "Memory query must be at least 3 characters")`. Use the existing `ServiceError` field/message extraction helpers if present (match the pattern of the over-length test at line 2437).
- **Rust regression confirmation**: `browse_trigram_matches_chinese_substring` (line 2352) uses `"连接池"` (3 chars) and must continue to pass with no edit.
- **TS unit** (locate the existing `src/domain/memory.test.ts` or similar): add `memoryBrowseInputValidationError` cases for (a) `"a"` and `"ab"` returning the exact error string, (b) `""` returning null, (c) `"abc"` returning null. Use direct calls to `memoryBrowseInputValidationError` rather than going through `createMemoryBrowseInput` to keep the test narrow.
- **Cross-stack parity is enforced by the message constant being identical on both sides**; no shared test file is needed.
