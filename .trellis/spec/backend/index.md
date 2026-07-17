# Backend Development Guidelines

The product backend now exists under `src-tauri/` as a Tauri 2 desktop backend written in Rust.

## Current Scope

- Runtime entry: `src-tauri/src/main.rs` calls `nonacode_lib::run()`.
- Application setup: `src-tauri/src/lib.rs` initializes tracing, opens SQLite databases, builds `AppState`, and registers Tauri commands.
- Persistence: `src-tauri/src/db/` owns SQLite connections and migrations.
- Commands: `src-tauri/src/commands/` exposes Tauri IPC.
- Services: `src-tauri/src/services/` owns domain-level stores such as Memory and Pipeline Ledger.
- Pipeline Ledger IPC is exposed through `src-tauri/src/commands/ledger.rs` and registered in `src-tauri/src/lib.rs`.

## Guidelines Index

| Guide | Description | Status |
|-------|-------------|--------|
| [Directory Structure](./directory-structure.md) | Rust/Tauri backend module boundaries | Active |
| [Database Guidelines](./database-guidelines.md) | SQLite files, migrations, schema contracts, health checks | Active |
| [Error Handling](./error-handling.md) | Tauri command and startup error behavior | Active |
| [Quality Guidelines](./quality-guidelines.md) | Rust formatting, tests, clippy, and build checks | Active |
| [Logging Guidelines](./logging-guidelines.md) | `tracing-subscriber` runtime logging setup | Active |

## Pre-Development Checklist

Before editing backend code:

- Read the active task artifact: `prd.md`, then `design.md` and `implement.md` if present.
- Read this index and the topic file that matches the change.
- Keep product backend code under `src-tauri/src/`; do not place app code in `.trellis/`, `.codex/`, or `.agents/`.
- For SQLite schema changes, add numbered migration SQL and update `src-tauri/src/db/migrations/mod.rs`.
- Add or update Rust tests for migration contracts when tables, indexes, or PRAGMAs change.
- Run `cargo fmt`, `cargo test`, and `cargo clippy -- -D warnings` from `src-tauri/`.

## Current Evidence

- `src-tauri/Cargo.toml`
- `src-tauri/src/db/connection.rs`
- `src-tauri/src/db/migrations/mod.rs`
- `src-tauri/src/commands/mod.rs`
- `src-tauri/src/commands/ledger.rs`
- `src-tauri/src/services/memory/`
- `src-tauri/src/services/ledger/`

## Language

All project spec documentation should stay in English.
