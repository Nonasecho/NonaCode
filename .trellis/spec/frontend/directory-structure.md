# Frontend Directory Structure

## Current State

There is no product frontend directory yet. The repository currently contains only Trellis/Codex workflow infrastructure and the root `AGENTS.md` file.

Current top-level layout:

```text
AGENTS.md
.agents/
.codex/
.trellis/
```

No frontend-specific directories or files exist, including:

- `src/`
- `app/`
- `pages/`
- `components/`
- `public/`
- `assets/`
- `package.json`
- `tsconfig.json`

## Boundary Rules

- Do not place frontend application code under `.trellis/`, `.codex/`, or `.agents/`.
- If a frontend is introduced, create an explicit app root and update `.trellis/config.yaml` if the project becomes package-based.
- Update this file with the real directory tree after the first frontend structure exists.
- Keep generated workflow hooks separate from frontend source.

## Naming Conventions

No frontend naming convention is established yet. Do not assume:

- File extension (`.tsx`, `.jsx`, `.vue`, `.svelte`, etc.).
- Component naming style.
- Route directory convention.
- Asset placement.
- CSS or styling file convention.

When the first frontend implementation lands, document the actual convention with source paths.

## Examples

There are no product frontend examples in the repository yet.

Current non-frontend evidence:

- `AGENTS.md` documents Trellis workflow usage for AI assistants.
- `.codex/hooks/session-start.py` is a Python Codex hook, not a frontend entry point.

## Anti-Patterns

- Do not infer a framework from the presence of `.codex/hooks/`.
- Do not add empty frontend directories without source code that uses them.
- Do not document a component or routing layout before it exists.
- Do not mix product frontend files into workflow configuration directories.
