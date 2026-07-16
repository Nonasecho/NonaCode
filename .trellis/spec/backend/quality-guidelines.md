# Backend Quality Guidelines

## Current State

The repository has no product backend test suite, lint configuration, type-check command, package manifest, or CI configuration. Quality guidance is therefore based on the existing Python workflow tooling and Trellis process.

## Current Python Tooling Patterns

Existing Trellis/Codex Python files commonly use:

- `from __future__ import annotations`.
- `pathlib.Path` for filesystem work.
- Type hints on public helpers.
- Small shared helpers under `.trellis/scripts/common/`.
- Narrow command entry points under `.trellis/scripts/` and `.codex/hooks/`.
- Standard-library-only parsing for workflow scripts where possible.

Reference files:

- `.trellis/scripts/common/paths.py`
- `.trellis/scripts/common/io.py`
- `.trellis/scripts/common/config.py`
- `.codex/hooks/session-start.py`

## Required Practices

- Read the relevant spec and task artifact before editing backend or Python tooling.
- Search for existing constants, helpers, and values before changing a repeated string or adding a utility.
- Prefer existing helpers such as `.trellis/scripts/common/io.py`, `.trellis/scripts/common/log.py`, and `.trellis/scripts/common/paths.py` when working inside Trellis tooling.
- Keep changes scoped to the current task and avoid broad refactors of generated workflow infrastructure.
- Add or update specs when a task introduces the first real backend convention.

## Verification

For current Trellis-only changes, useful smoke checks include:

```powershell
python .\.trellis\scripts\get_context.py
python .\.trellis\scripts\get_context.py --mode packages
python -m py_compile .\.trellis\scripts\get_context.py .\.trellis\scripts\task.py
```

When product backend code is added, replace or extend this section with the real lint, type-check, test, and migration checks.

## Code Review Checklist

- Does the change describe repository reality instead of template advice?
- Does it preserve Trellis/Codex workflow boundaries?
- Are filesystem paths handled with `Path` objects rather than string concatenation?
- Are user-facing failures clear and are optional failures safe?
- Were template markers and stale index statuses removed from `.trellis/spec/`?

## Anti-Patterns

- Do not add backend quality rules for tools that are not installed.
- Do not modify generated Trellis internals as part of unrelated product work.
- Do not duplicate shared helpers without first searching for existing ones.
- Do not mark a spec complete if it still contains template text.
