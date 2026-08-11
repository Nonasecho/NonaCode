# Design: Restore aliases parity

## Change

Replace the fixed-size `[(&str, &str); 5]` candidate array in `compute_field_priority_match` (`src-tauri/src/services/memory/store.rs:1076`) with iteration that walks all aliases.

## Approach

Keep the function signature unchanged. Use explicit ordered checks rather than building a `Vec` (avoids heap allocation in the hot path):

```rust
fn compute_field_priority_match(
    row: &MemoryRow,
    body: &str,
    aliases: &[String],
    normalized_query: &str,
) -> Option<(String, String)> {
    // Field priority MUST stay aligned with MEMORY_MATCH_FIELDS in
    // src/domain/memory.ts and the Mock's createMemoryMatch candidates.
    // Order: slug → description → body → each alias → source-quote.
    let static_candidates: [(&str, &str); 3] = [
        ("slug", &row.slug),
        ("description", &row.description),
        ("body", body),
    ];
    for (field, value) in static_candidates {
        if !value.is_empty() {
            if let Some(excerpt) = matching_excerpt(value, normalized_query) {
                return Some((field.to_string(), excerpt));
            }
        }
    }
    for alias in aliases {
        if !alias.is_empty() {
            if let Some(excerpt) = matching_excerpt(alias, normalized_query) {
                return Some(("alias".to_string(), excerpt));
            }
        }
    }
    if let Some(source_quote) = row.source_quote.as_deref() {
        if !source_quote.is_empty() {
            if let Some(excerpt) = matching_excerpt(source_quote, normalized_query) {
                return Some(("source-quote".to_string(), excerpt));
            }
        }
    }
    None
}
```

## Why this shape

- Three explicit blocks (static-prefix, alias iteration, source-quote suffix) mirror the field-priority contract directly. Reading the code top-to-bottom answers "what's the priority order?" without leaving the function.
- Avoids `Vec` allocation per row — matters because this runs inside the FTS-row iteration loop (up to 1000 rows per browse).
- Each block uses the same `is_empty()` + `matching_excerpt` pattern as the original, so behavior for slug/description/body/source-quote is byte-identical to before. Only the alias branch changes.

## Compatibility

- Function signature unchanged → no caller changes needed (the single caller at line 1063 still works).
- Field name `"alias"` is unchanged in the output (Mock contract uses `'alias'` for all alias matches, regardless of which alias hit).
- Excerpt computation is unchanged (`matching_excerpt` reused).
- Empty-handling preserved: empty aliases skipped via `is_empty()` check.

## Test Plan

New Rust test next to the other `browse_*` tests:

```rust
#[test]
fn browse_alias_priority_picks_non_first_alias() {
    let (store, db, _root) = setup();
    // Aliases include "beta" as the second entry; slug/description/body
    // do not contain "beta". Pre-fix: Rust returned no match for this row
    // (aliases.first() = "alpha" did not match "beta"). Post-fix: Rust
    // returns field="alias", excerpt containing "beta".
    create_with_aliases(
        &store, &db, "alias-target", "global", "/mock/workspace",
        "alias description",          // description
        "alias body content",         // body
        vec!["alpha".to_string(), "beta".to_string(), "gamma".to_string()],
        1,
    );
    let page = store.browse(&db, &MemoryBrowseInputDto {
        workspace_path: "/mock/workspace".to_string(),
        query: "beta".to_string(),
        scope_filter: "all".to_string(),
        type_filter: "all".to_string(),
        cursor: None,
        limit: 50,
    }).expect("browse must succeed");
    assert_eq!(page.items.len(), 1, "found exactly the alias-target row");
    let matched = page.items[0].match.as_ref().expect("match metadata required");
    assert_eq!(matched.field, "alias");
    assert!(matched.excerpt.contains("beta"), "excerpt contains the alias hit; got: {}", matched.excerpt);
}
```

If a `create_with_aliases` helper doesn't exist, add one (or inline-construct the DTO using the existing `make_editable` + manually setting aliases).
