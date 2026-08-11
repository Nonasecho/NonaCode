# Implement: Enforce MEMORY_QUERY_MIN_LENGTH=3

## Execution Checklist

Ordered steps with review gates. Each step is one commit-sized chunk. Validation commands at the bottom.

### Step 1 — Rust constant + validation

**File**: `src-tauri/src/services/memory/store.rs`

1. Add the constant immediately under `QUERY_MAX_LENGTH` (line 803):
   ```rust
   const QUERY_MAX_LENGTH: usize = 200;
   /// Trigram FTS5 tokenizer requires ≥3 codepoints to produce any token.
   /// Keep in sync with MEMORY_QUERY_MIN_LENGTH in src/domain/memory.ts.
   const QUERY_MIN_LENGTH: usize = 3;
   ```
2. Extend `validate_browse_input` (line 1555) with the min-length check between the over-length check and the (currently no-op) normalize check:
   ```rust
   if !input.query.is_empty() && input.query.chars().count() < QUERY_MIN_LENGTH {
       return Err(ServiceError::validation(
           "query",
           "Memory query must be at least 3 characters",
       )
       .into());
   }
   ```
   Insert immediately after the `if input.query.len() > QUERY_MAX_LENGTH { ... }` block.

**Verify locally**:
```bash
cd src-tauri && cargo check
```

**Commit**: `feat(memory): enforce QUERY_MIN_LENGTH in Rust validate_browse_input`

---

### Step 2 — Rust unit test

**File**: `src-tauri/src/services/memory/store.rs` (test module)

Add a new test next to the existing over-length test (around line 2436):

```rust
#[test]
fn browse_rejects_query_below_min_length() {
    // CJK query "连接" is 2 codepoints; the trigram tokenizer would
    // silently return no matches for it. Surface a typed error instead.
    let db = setup_test_db();
    let store = MemoryStore::new(Arc::clone(&db));
    create_with_editable(
        &store,
        &db,
        "cjk-target",
        "global",
        "/mock/workspace",
        make_editable("description", "连接池 is the body content"),
        1,
    );
    let err = store
        .browse(
            &db,
            &MemoryBrowseInputDto {
                workspace_path: "/mock/workspace".to_string(),
                query: "连接".to_string(),
                scope_filter: "all".to_string(),
                type_filter: "all".to_string(),
                cursor: None,
                limit: 50,
            },
        )
        .expect_err("sub-min-length query must produce an Err");
    assert!(
        matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, message })
                if field == "query"
                    && message == "Memory query must be at least 3 characters"
        ),
        "expected validation('query', min-length message), got: {err:?}"
    );
}
```

**Note**: verify the actual `ServiceError` variant shape — it may be `ServiceError::validation(field, message)` returning `ServiceError::Validation { field, message }` or similar. Match the assertion shape used by the over-length test at line 2437 (read it before writing the final assertion).

**Verify locally**:
```bash
cd src-tauri && cargo test --lib browse_rejects_query_below_min_length
cd src-tauri && cargo test --lib browse_trigram_matches_chinese_substring
```

**Commit**: `test(memory): cover QUERY_MIN_LENGTH rejection`

---

### Step 3 — TS constant + validation

**File**: `src/domain/memory.ts`

1. Add the constant next to `MEMORY_QUERY_MAX_LENGTH` (line 36):
   ```typescript
   export const MEMORY_QUERY_MAX_LENGTH = 200;
   /**
    * Trigram FTS5 tokenizer requires ≥3 codepoints; the Rust backend rejects
    * shorter queries with a typed error. The Mock must produce the same error.
    */
   export const MEMORY_QUERY_MIN_LENGTH = 3;
   ```
2. Extend `memoryBrowseInputValidationError` (line 642-660) with the min-length check between the query-shape check and the scope check:
   ```typescript
   if (value.query.length > 0 && [...value.query].length < MEMORY_QUERY_MIN_LENGTH) {
     return 'Memory query must be at least 3 characters';
   }
   ```
   Insert immediately after the existing `if (typeof value.query !== 'string' || ...)` block (after line 650).

**Verify locally**:
```bash
pnpm typecheck
```

**Commit**: `feat(memory): enforce MEMORY_QUERY_MIN_LENGTH in Mock validator`

---

### Step 4 — TS unit tests

**File**: `src/domain/memory.test.ts`

1. Add `MEMORY_QUERY_MIN_LENGTH` and `memoryBrowseInputValidationError` to the imports from `./memory` (lines 2-32).
2. Add a new `describe` block (or extend the existing "normalizes and validates browse/read inputs" block) with cases:
   ```typescript
   it('rejects Memory queries shorter than MEMORY_QUERY_MIN_LENGTH', () => {
     // Empty is the "browse all" sentinel — must pass validation.
     expect(memoryBrowseInputValidationError({
       workspacePath: WORKSPACE,
       query: '',
       scopeFilter: 'all',
       typeFilter: 'all',
       cursor: null,
       limit: 20,
     })).toBeNull();

     // 1-char and 2-char non-empty queries must reject with the exact message.
     for (const short of ['a', 'ab', '连']) {
       expect(memoryBrowseInputValidationError({
         workspacePath: WORKSPACE,
         query: short,
         scopeFilter: 'all',
         typeFilter: 'all',
         cursor: null,
         limit: 20,
       })).toBe('Memory query must be at least 3 characters');
     }

     // 3-char queries (boundary) pass through.
     expect(memoryBrowseInputValidationError({
       workspacePath: WORKSPACE,
       query: 'abc',
       scopeFilter: 'all',
       typeFilter: 'all',
       cursor: null,
       limit: 20,
     })).toBeNull();
   });
   ```

**Verify locally**:
```bash
pnpm test --run src/domain/memory.test.ts
```

**Commit**: `test(memory): cover MEMORY_QUERY_MIN_LENGTH rejection and empty boundary`

---

### Step 5 — Backward-compatible audit of existing short-query callers

**Goal**: confirm no existing test or controller path passes a 1-2 char query that previously returned matches. If any do, they are themselves parity bugs and must be updated.

**Commands**:
```bash
# Find existing callers/tests passing short queries
grep -rn "createMemoryBrowseInput\|memoryBrowseInputValidationError\|MockMemoryBrowserService\|TauriMemoryBrowserService" src/ src-tauri/src/ 2>/dev/null | grep -v test.ts | head -20
```

Then look for any caller using a hardcoded 1-2 char query string. Document findings in the verification step.

**Commit (only if changes are needed)**: `chore(memory): align short-query callers with new min-length contract`

If no callers need changes (most likely outcome — UI controllers pass user-typed strings, not literals), skip this step.

---

### Step 6 — Roadmap annotation

**File**: `BACKEND_ROADMAP.md`

Find the Task 3.1.1 section (Memory FTS dead code fix area) and add a one-line P1 note matching the style of the existing annotations (publish_mutation, history_search). Example shape (read the surrounding context first to match exact format):

```markdown
> [P1 follow-up · DONE 2026-08-05] `MEMORY_QUERY_MIN_LENGTH = 3` contract enforced on both stacks; 1-2 char queries now reject with a typed validation error instead of silently returning empty in Rust. See task `08-05-memory-query-min-length`.
```

**Commit**: `docs(backend-roadmap): annotate Task 3.1.1 with P1 min-length fix`

---

### Step 7 — Final quality gates

Run all of:

```bash
cd src-tauri && cargo fmt --check
cd src-tauri && cargo clippy --all-targets -- -D warnings
cd src-tauri && cargo test --lib
pnpm typecheck
pnpm test --run src/domain/memory.test.ts
pnpm test --run
```

**Mental filter when reading the `pnpm test --run` output**: the pre-existing `AppShell.test.tsx:4237` failure (Git UI + README draft persistence) is unrelated to backend work and must not block this task. (Source: `project_backend_audit_p0_backlog.md`.)

If any *new* test fails, fix and re-run.

---

### Step 8 — Verification subagent

Spawn a verification agent (subagent_type="verification") with:
- the original user task ("Enforce MEMORY_QUERY_MIN_LENGTH=3 across Rust + Mock"),
- list of files changed (the 5 touch points),
- this plan file path.

Expectation: PASS. PARTIAL is acceptable *only* if a unix-only test can't run on Windows (not applicable here — all tests are cross-platform).

---

### Step 9 — Archive

```bash
py -3 ./.trellis/scripts/task.py archive 08-05-memory-query-min-length --no-commit
git add .trellis/tasks/
git commit -m "chore(task): archive 08-05-memory-query-min-length"
```

---

## Validation Commands Summary

| Step | Command | Expected |
|------|---------|----------|
| 1 | `cd src-tauri && cargo check` | clean |
| 2 | `cd src-tauri && cargo test --lib browse_rejects_query_below_min_length` | 1 passed |
| 2 | `cd src-tauri && cargo test --lib browse_trigram_matches_chinese_substring` | 1 passed (regression) |
| 3 | `pnpm typecheck` | clean |
| 4 | `pnpm test --run src/domain/memory.test.ts` | all pass |
| 7 | `cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings` | clean |
| 7 | `cd src-tauri && cargo test --lib` | all pass |
| 7 | `pnpm test --run` | all pass except known `AppShell.test.tsx:4237` |

## Rollback Points

- **After Step 1**: revert the constant + check commit. Backend returns to over-length-only validation.
- **After Step 3**: revert Rust and TS commits independently — the two sides are decoupled at the commit level, but *deploying only one side re-opens the parity gap*. Always land both Step 1 and Step 3 together (or in immediate succession).
- **After Step 8 (verification FAIL)**: address the verifier's specific concerns. If concerns are about the contract itself (not the implementation), escalate to the user before re-running.

## Review Gates

- **Gate A (before Step 1)**: User reviews PRD + design + implement. Implementation waits for explicit "继续".
- **Gate B (after Step 2)**: Rust tests green before touching the Mock side. Catch contract mismatches early.
- **Gate C (after Step 4)**: Both stacks green before annotating the roadmap. Roadmap annotation is the "task is done" signal.
- **Gate D (Step 8)**: Independent verification before archiving.
