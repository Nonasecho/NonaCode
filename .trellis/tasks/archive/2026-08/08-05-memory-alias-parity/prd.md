# Restore aliases parity in compute_field_priority_match

## Goal

Close the Mock/Rust parity gap in Memory browse excerpt selection: Rust's `compute_field_priority_match` only checks the first alias when deciding which field's excerpt to display, while the TS Mock iterates all aliases. If a memory has aliases `["alpha", "beta"]` and the user searches for "beta" (and "beta" doesn't appear in slug/description/body), Rust shows no match for that memory while the Mock shows an alias match.

## Background

Surfaced as concern (a) in the P0 #1 (Memory FTS dead code) verification report. The indexed FTS layer still finds the row (because aliases are part of the indexed text payload — `upsert_fts_rows`), so this is a *display* parity issue, not a missing-row issue. But once a row is found, the Rust excerpt picker silently produces no match metadata when the matching alias is non-first, which means the IPC result has `match: null` for a row that should have `match: { field: 'alias', excerpt: '...' }`. The Mock would produce the alias match.

## Requirements

### R1 — Iterate all aliases in priority order

The Rust picker must check slug → description → body → **each alias in storage order** → source-quote, returning the first hit. Currently only `aliases.first()` is checked.

### R2 — Preserve field priority

Alias iteration must happen between body and source-quote (matching `MEMORY_MATCH_FIELDS = ['slug', 'description', 'body', 'alias', 'source-quote']` and the Mock's candidate array at `src/domain/memory.ts:455-461`).

### R3 — Preserve empty-skip behavior

Empty alias strings are skipped (the current code skips empty values via `if value.is_empty() { continue; }`).

### R4 — Test

Add a Rust unit test where:
- Memory has aliases `["alpha", "beta", "gamma"]`
- Body/description/slug do NOT contain "beta"
- Query "beta" returns a match with `field: "alias"` and an excerpt containing "beta"

Existing tests (`browse_trigram_matches_chinese_substring`, `browse_trigram_matches_substring_inside_word`, etc.) must continue to pass unchanged.

## Out of Scope

- The Mock side (`src/domain/memory.ts` `createMemoryMatch`) is already correct — no TS change.
- The FTS index does not need to change (already indexes all aliases via `upsert_fts_rows`).
- The `MemoryRow.aliases: String` (JSON-encoded) field is unchanged.
- Pre-existing parity concerns in other fields (e.g. description empty handling).

## Acceptance Criteria

- [ ] `compute_field_priority_match` iterates all aliases, not just `aliases.first()`.
- [ ] Field priority is preserved (slug → description → body → aliases in order → source-quote).
- [ ] New Rust unit test `browse_alias_priority_picks_non_first_alias` confirms the fix.
- [ ] Existing Rust tests in the memory module pass unchanged.
- [ ] `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` clean.
- [ ] BACKEND_ROADMAP.md Task 3.1.1 annotated.
