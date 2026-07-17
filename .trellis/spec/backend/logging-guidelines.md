# Logging Guidelines

## Current Product Pattern

- Runtime logging is initialized in `src-tauri/src/lib.rs` through `tracing_subscriber::fmt()`.
- Log filtering reads the standard `RUST_LOG` environment variable through `EnvFilter`.
- Default level is `info` when `RUST_LOG` is not set.

## Rules

- Use `tracing` macros for product backend diagnostics.
- Do not use `println!` in backend runtime paths except temporary local debugging that is removed before finish.
- Do not log provider API keys, tokens, raw user prompts, or full message bodies.
- Prefer logging stable identifiers and counts over raw payloads.

## Anti-Patterns

- Do not invent another logger alongside `tracing`.
- Do not log raw database rows containing user content.
- Do not make command responses depend on log output.
