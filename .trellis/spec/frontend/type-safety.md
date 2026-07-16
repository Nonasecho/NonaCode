# Type Safety

## Current State

No frontend type system is selected. The repository has no `package.json`, `tsconfig.json`, TypeScript source files, generated API types, validation schemas, or frontend runtime validation library.

Existing type-safety evidence is from Python tooling:

- `.trellis/scripts/common/paths.py` uses annotations such as `Path | None`.
- `.trellis/scripts/common/io.py` annotates JSON helpers with `dict | None` and `bool`.
- `.codex/hooks/session-start.py` uses type hints for hook helper functions.

These examples describe current Python tooling style, not frontend TypeScript conventions.

## Rules For Future Frontend Types

If the first frontend implementation uses TypeScript or another type system:

- Add the real config files and source paths to this spec.
- Document where shared types live and when types stay local to a component or feature.
- Document any runtime validation library only after it is installed and used.
- Add examples for API payloads, component props, form values, and state only when those patterns exist.
- Record verification commands such as type-check scripts once package tooling exists.

## Current Gaps

These are not established yet:

- TypeScript strictness settings.
- Prop type pattern.
- API response type generation.
- Runtime schema validation.
- Type assertion policy.

## Anti-Patterns

- Do not claim TypeScript is required before the project has TypeScript tooling.
- Do not add generic type rules that future source may immediately contradict.
- Do not copy Python type-hint patterns into frontend docs as if they were TypeScript conventions.
- Do not use unchecked runtime payloads in future frontend code without documenting the validation boundary.
