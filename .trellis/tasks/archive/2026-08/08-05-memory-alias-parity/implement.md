# Implement: Restore aliases parity

## Steps

### Step 1 — Refactor `compute_field_priority_match`

File: `src-tauri/src/services/memory/store.rs:1076`

Replace the fixed-size array with three sequential blocks: static-prefix (slug/description/body), alias iteration, source-quote suffix. See `design.md` for the exact code.

**Verify**: `cd src-tauri && cargo check`

**Commit**: `fix(memory): iterate all aliases in compute_field_priority_match`

### Step 2 — Add unit test

File: `src-tauri/src/services/memory/store.rs` test module

Add `browse_alias_priority_picks_non_first_alias`. Need to construct a memory with multiple aliases — check whether `create_with_editable` allows aliases via `MemoryEditableDraftDto.aliases: Vec<String>` (yes per line 2125). Reuse `create_with_editable` and pass a draft with `aliases: vec!["alpha".to_string(), "beta".to_string(), "gamma".to_string()]`.

**Verify**: `cd src-tauri && cargo test --lib browse_alias_priority_picks_non_first_alias`

**Commit**: `test(memory): cover alias iteration beyond aliases.first()`

### Step 3 — Roadmap annotation

File: `BACKEND_ROADMAP.md` Task 3.1.1 section

Add a one-line P1 annotation referencing this task. Style matches existing 2026-08-05 P1 follow-up annotation.

**Commit**: `docs(backend-roadmap): annotate Task 3.1.1 with alias-iteration parity fix`

### Step 4 — Quality gates

```bash
cd src-tauri && cargo fmt --check
cd src-tauri && cargo clippy --all-targets -- -D warnings
cd src-tauri && cargo test --lib
```

### Step 5 — Verification subagent + archive

Standard pattern.
