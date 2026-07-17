# Backend Directory Structure

## Current Product Layout

```text
src-tauri/
├── Cargo.toml
├── build.rs
├── tauri.conf.json
├── capabilities/
├── icons/
└── src/
    ├── main.rs
    ├── lib.rs
    ├── commands/
    ├── db/
    │   ├── connection.rs
    │   └── migrations/
    └── services/
        ├── ledger/
        └── memory/
```

## Module Boundaries

- `src-tauri/src/lib.rs`: application startup only. It initializes tracing, opens `AppDatabase`, creates store instances, manages `AppState`, and registers IPC commands.
- `src-tauri/src/commands/`: Tauri command boundary. Convert internal errors to command-safe `Result<_, String>` here.
- `src-tauri/src/db/`: SQLite connection setup and migrations only. Do not put domain CRUD here unless it is migration/bootstrap logic.
- `src-tauri/src/services/`: domain logic and store APIs. Memory and Pipeline Ledger stores live here.
- `src-tauri/src/db/migrations/<domain>/NNN_name.sql`: one numbered SQL migration per schema step.

## Naming Conventions

- Rust module files use `snake_case.rs`.
- SQLite schema names currently follow the compatibility names in the task artifacts: `chatHistory`, `chatHistorySegment`, `chatHistoryMessageFts`, etc.
- New product tables should prefer `snake_case` unless they intentionally mirror an existing compatibility contract, as `pipeline_ledger` does.

## Anti-Patterns

- Do not place product backend code under `.trellis/`, `.codex/`, or `.agents/`.
- Do not bypass `AppDatabase` for product SQLite access.
- Do not combine unrelated schema changes into one migration file.
- Do not copy code from `LiveAgent-main/`; use it only as behavior/design evidence.
