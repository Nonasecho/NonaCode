# Backend Development Guidelines

These guidelines describe the repository as it exists now. The project is in single-repo mode and does not yet contain product backend code.

## Current Scope

- No backend application package, API server, worker, ORM setup, migrations, or backend tests exist in the repository yet.
- Existing Python code is Trellis/Codex workflow infrastructure under `.trellis/scripts/` and `.codex/hooks/`.
- Use those files only as evidence for current repository tooling style. Do not treat them as product backend architecture.
- When product backend code is added, update these specs in the same task with real source paths and examples.

## Guidelines Index

| Guide | Description | Status |
|-------|-------------|--------|
| [Directory Structure](./directory-structure.md) | Current repository layout and boundaries for future backend code | Current-state guidance |
| [Database Guidelines](./database-guidelines.md) | Current persistence state and rules for introducing a database | No product database yet |
| [Error Handling](./error-handling.md) | Error handling patterns visible in current Python tooling | Tooling-only evidence |
| [Quality Guidelines](./quality-guidelines.md) | Quality expectations for backend or Python tooling changes | Current-state guidance |
| [Logging Guidelines](./logging-guidelines.md) | Current CLI/hook output conventions | Tooling-only evidence |

## Pre-Development Checklist

Before editing backend or Python tooling code:

- Read the task artifact first: `prd.md`, then `design.md` and `implement.md` if present.
- Read this index and the topic file that matches the change.
- Inspect the concrete source files named in the topic file before relying on a rule.
- If the change introduces product backend code, update the relevant backend spec file with the new real paths and examples.
- Do not add conventions for frameworks, databases, or package layouts that are not present in the repository.

## Current Evidence

- `AGENTS.md` defines Trellis as the project-level AI workflow source.
- `.trellis/config.yaml` has no active `packages:` configuration, so Trellis reports this as a single-repo project.
- `.trellis/scripts/common/paths.py` centralizes Trellis path constants and path resolution.
- `.trellis/scripts/common/io.py` centralizes JSON reads and writes for Trellis task metadata.
- `.codex/hooks/session-start.py` and `.codex/hooks/inject-workflow-state.py` are Python hook scripts generated for Codex integration.

## Language

All project spec documentation should stay in English.
