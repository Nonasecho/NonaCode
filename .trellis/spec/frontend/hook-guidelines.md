# Hook Guidelines

## Current State

There are no frontend hooks in this project. The word "hook" currently appears only in workflow infrastructure for Codex/Trellis lifecycle scripts.

Current hook-related files:

- `.codex/hooks/session-start.py`
- `.codex/hooks/inject-workflow-state.py`
- `.codex/hooks.json`

These are Python host integration hooks, not React or frontend hooks.

## Rules For Future Frontend Hooks

If a frontend framework with hooks is introduced:

- Document the framework and hook model in this file.
- Add source-backed examples of custom hooks after they exist.
- Record naming, input/output, data fetching, cleanup, dependency, and testing patterns.
- Distinguish frontend hooks from Codex/Trellis lifecycle hooks.

## Current Lifecycle Hook Pattern

For Codex/Trellis hook changes only:

- Hook entry points live under `.codex/hooks/`.
- Hook scripts emit host-protocol JSON to stdout.
- Optional setup failures are handled defensively to avoid breaking the AI host session.
- Windows UTF-8 stream handling is configured in the hook files.

Reference files:

- `.codex/hooks/session-start.py`
- `.codex/hooks/inject-workflow-state.py`

## Anti-Patterns

- Do not apply React hook rules to `.codex/hooks/` Python scripts.
- Do not introduce a frontend hook abstraction before a frontend framework exists.
- Do not document data-fetching hooks until a data-fetching pattern exists.
- Do not let debug output corrupt Codex hook JSON stdout.
