# Frontend Development Guidelines

These guidelines describe the repository as it exists now. The project does not yet contain product frontend code.

## Current Scope

- No frontend application package, framework, component tree, routing setup, styling system, or frontend tests exist yet.
- Existing files under `.codex/hooks/` are Python lifecycle hooks, not frontend hooks.
- Do not infer React, Vue, Svelte, Next.js, Vite, Tailwind, or TypeScript conventions until source files establish them.
- When product frontend code is added, update these specs in the same task with real source paths and examples.

## Guidelines Index

| Guide | Description | Status |
|-------|-------------|--------|
| [Directory Structure](./directory-structure.md) | Current repository layout and boundaries for future frontend code | Current-state guidance |
| [Component Guidelines](./component-guidelines.md) | Component conventions once a frontend framework exists | Not established yet |
| [Hook Guidelines](./hook-guidelines.md) | Frontend hook conventions once a hook-based framework exists | Not established yet |
| [State Management](./state-management.md) | State ownership once frontend state exists | Not established yet |
| [Quality Guidelines](./quality-guidelines.md) | Frontend quality expectations and current gaps | Current-state guidance |
| [Type Safety](./type-safety.md) | Frontend type system conventions once selected | Not established yet |

## Pre-Development Checklist

Before editing frontend code:

- Confirm that frontend code actually exists or that the task is introducing it.
- Read the task artifact first: `prd.md`, then `design.md` and `implement.md` if present.
- Read the relevant topic file in this directory.
- If the task creates the first frontend implementation, update these specs with the chosen framework, layout, examples, and verification commands.
- Do not use `.codex/hooks/` as evidence for frontend hooks or component patterns.

## Current Evidence

- `AGENTS.md` is the only root project document outside Trellis/Codex infrastructure.
- `.trellis/config.yaml` has no active `packages:` configuration.
- `.codex/hooks/session-start.py` and `.codex/hooks/inject-workflow-state.py` are Python hook scripts for Codex integration.
- No `package.json`, `src/`, `app/`, `pages/`, `components/`, `vite.config.*`, `next.config.*`, or `tsconfig.json` exists in the current repository.

## Language

All project spec documentation should stay in English.
