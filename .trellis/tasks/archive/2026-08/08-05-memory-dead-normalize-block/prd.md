# Remove dead no-op normalization block in validate_browse_input

## Goal

Delete the `if input.query != normalize_query(&input.query) && !input.query.is_empty() { /* comment only */ }` block in `validate_browse_input` (`src-tauri/src/services/memory/store.rs:1584-1586`). The block has no `return` and therefore does nothing — it's dead code that *looks* like a validation check but isn't, a latent landmine.

## Scope

- Pure dead-code removal. Zero behavior change.
- The `normalize_query` helper stays — it's still called from the browse flow at line 315 to normalize the query before FTS.

## Out of scope

- Implementing actual normalization validation (the Mock rejects un-normalized queries via `memoryBrowseInputValidationError`; Rust does not). That's a separate Mock-parity gap to track as its own P1.
- Aligning the over-length error message (`'Memory query is too long'` in Rust vs `'Memory query must be normalized and bounded'` in Mock). Separate parity gap.

## Acceptance Criteria

- [ ] The 3-line no-op block (lines 1584-1586) is removed.
- [ ] `normalize_query` still used (line 315 unaffected).
- [ ] All existing tests pass unchanged.
- [ ] `cargo fmt --check` + `cargo clippy --all-targets -- -D warnings` clean.
