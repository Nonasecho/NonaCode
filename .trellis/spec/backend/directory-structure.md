# Backend Directory Structure

## Current State

There is no product backend directory yet. The repository currently contains Trellis and Codex workflow infrastructure only:

```text
AGENTS.md
.agents/
.codex/
.trellis/
```

Relevant current files:

- `AGENTS.md` points AI assistants to `.trellis/workflow.md`, `.trellis/spec/`, `.trellis/workspace/`, and `.trellis/tasks/`.
- `.trellis/config.yaml` does not declare `packages:`, so this is currently a single-repo Trellis project.
- `.trellis/scripts/common/paths.py` defines Trellis directory and file constants such as `DIR_WORKFLOW`, `DIR_TASKS`, `DIR_SPEC`, and `FILE_TASK_JSON`.
- `.codex/hooks/session-start.py` and `.codex/hooks/inject-workflow-state.py` are Codex integration hooks, not product backend modules.

## Boundary Rules

- Do not place product backend code under `.trellis/`, `.codex/`, or `.agents/`. Those directories are workflow/tooling infrastructure.
- If a backend application is introduced, create an explicit application root such as a top-level backend directory or a configured package path.
- If the project becomes a monorepo, declare real package paths in `.trellis/config.yaml` and update this file with the new layout.
- Keep generated Trellis workflow files separate from product code unless the task is explicitly about Trellis customization.

## Current Tooling Organization

The existing Python tooling is organized by responsibility:

- `.trellis/scripts/common/` contains shared helpers such as path handling, config loading, JSON I/O, task storage, and logging.
- `.trellis/scripts/` contains command entry points such as `get_context.py` and `task.py`.
- `.codex/hooks/` contains Codex hook entry points.

Follow this pattern only when modifying Trellis/Codex tooling. It is not a backend application structure.

## Naming Conventions

Current Python tooling uses:

- `snake_case.py` filenames for Python modules.
- `snake_case` functions.
- `UPPER_CASE` constants for stable directory and file names.
- `Path` objects from `pathlib` for filesystem paths.

Examples:

- `.trellis/scripts/common/paths.py`
- `.trellis/scripts/common/task_store.py`
- `.trellis/scripts/common/io.py`

## Anti-Patterns

- Do not infer an API or service directory structure from the Trellis scripts.
- Do not scatter future backend code across workflow directories.
- Do not add empty directories or framework scaffolding just to satisfy this spec.
- Do not document a backend layout until source files using that layout exist.
