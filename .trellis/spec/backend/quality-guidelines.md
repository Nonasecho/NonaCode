# Backend Quality Guidelines

## Required Commands

Run from `src-tauri/`:

```powershell
cargo fmt
cargo check
cargo test
cargo clippy -- -D warnings
```

## Current Tests

- Migration contract tests live in `src-tauri/src/db/migrations/mod.rs`.
- They validate `user_version`, core table creation, FTS role filtering, cascade behavior, and the intentional absence of chat-history FKs on subagent runs.

## Required Practices

- Keep migrations deterministic and testable on an in-memory SQLite connection.
- Add tests when changing schema, PRAGMAs, table names, or cross-task persistence contracts.
- Keep code scoped to the current task; avoid broad refactors of Trellis infrastructure.
- Preserve the LiveAgent IP boundary: cite behavior and paths only, do not copy source code.

## Anti-Patterns

- Do not leave `cargo clippy -- -D warnings` failures.
- Do not add schema without a migration test.
- Do not create product persistence outside `~/.nonacode/` without updating this spec.
