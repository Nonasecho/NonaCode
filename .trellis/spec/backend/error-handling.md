# Error Handling

## Current State

There is no product backend API yet, so the project has no application error model, HTTP error response shape, or domain exception hierarchy.

The only error-handling evidence comes from Trellis/Codex Python tooling.

## Current Tooling Patterns

Current scripts use different handling depending on whether an operation is required or optional:

- Required CLI validation fails fast with a non-zero return and a clear message. See `.trellis/scripts/common/task_store.py` for task creation and archive validation.
- Optional context loading degrades gracefully. `.codex/hooks/session-start.py` returns fallback strings for unavailable context instead of breaking hook startup.
- File and JSON helpers centralize expected read/write failures. `.trellis/scripts/common/io.py` catches missing files, invalid JSON, and OS errors and returns `None` or `False`.
- Config parsing warns and falls back to defaults for invalid optional settings. See `.trellis/scripts/common/config.py`.

## Rules For Python Tooling Changes

- Validate user-facing CLI arguments at the command boundary and return a non-zero status for invalid required input.
- Catch narrow expected exceptions around filesystem, JSON, subprocess, and config parsing work.
- Treat hook startup as best-effort when the data is optional; hooks should avoid crashing the host session for missing context.
- Keep fallback behavior visible when it affects user decisions, usually through stderr warnings for CLI commands.
- Preserve UTF-8-safe handling in hook code when reading or writing user-visible text.

## Product Backend Gaps

These conventions are not established yet:

- Domain exception classes.
- API error response format.
- Client-facing error codes.
- Request validation strategy.
- Error observability or tracing.

When product backend code is introduced, update this file with the first real patterns and response examples.

## Anti-Patterns

- Do not silently swallow required command failures.
- Do not add a product API error format without tests or examples.
- Do not use broad exception handling around required behavior unless the fallback is explicitly documented.
- Do not let optional hook failures emit malformed JSON to stdout.
