# Logging Guidelines

## Current State

No product backend logging stack exists. There is no application logger, structured log schema, tracing setup, or log aggregation convention.

Current evidence is limited to Trellis CLI output and Codex hook output.

## Current Tooling Output Patterns

- `.trellis/scripts/common/log.py` defines small helpers for terminal output: `log_info`, `log_success`, `log_warn`, and `log_error`.
- `.trellis/scripts/common/task_store.py` prints warnings and operational messages to stderr, while command results such as task paths are printed to stdout for scripting.
- `.codex/hooks/session-start.py` and `.codex/hooks/inject-workflow-state.py` emit JSON to stdout for Codex hook protocols.
- Hook scripts prefer silent no-op behavior when Trellis is disabled or unavailable.

## Rules For Python Tooling Changes

- Keep machine-readable hook output on stdout as valid JSON.
- Put warnings and user-facing operational diagnostics on stderr for CLI commands.
- Reuse `.trellis/scripts/common/log.py` helpers for Trellis script terminal output when a shared helper is appropriate.
- Keep optional hook setup failures quiet unless surfacing them is necessary for user action.
- Do not print secrets, environment values, tokens, or full raw hook payloads.

## Product Backend Gaps

These conventions are not established yet:

- Runtime logging library.
- Log levels for product events.
- Structured log fields.
- Request IDs or trace IDs.
- Sensitive-data redaction rules beyond the general rule not to log secrets.

When backend runtime code is added, update this file with the real logger configuration and examples.

## Anti-Patterns

- Do not mix debug prints into hook stdout where JSON output is expected.
- Do not invent a structured logging standard before a product runtime exists.
- Do not log raw request bodies, credentials, tokens, or user secrets.
- Do not duplicate logging helpers for Trellis scripts without checking `.trellis/scripts/common/log.py`.
