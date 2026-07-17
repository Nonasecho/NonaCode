# Error Handling

## Current Product Pattern

- Internal backend setup and service code uses `anyhow::Result` for context-rich errors.
- Tauri command boundaries return `Result<T, String>` so failures serialize cleanly to the frontend.
- `health_check` maps internal errors with `err.to_string()`.
- Startup currently fails fast: `lib.rs` panics if database initialization or Tauri runtime startup fails.

## Rules

- Add context at filesystem, database open, and migration boundaries with `anyhow::Context`.
- Keep command errors user-readable and avoid leaking secrets.
- Do not panic inside Tauri commands; return `Err(String)` instead.
- Panics are only acceptable during application startup for unrecoverable initialization failures until a startup error screen exists.

## Anti-Patterns

- Do not call `unwrap()` / `expect()` in production command or service paths.
- Do not convert all database errors to generic text before adding path/schema context.
- Do not expose raw credentials, request bodies, or provider secrets in command errors.
