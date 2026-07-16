# Frontend Quality Guidelines

## Current State

The repository has no frontend build, lint, type-check, test, accessibility, or visual regression setup. There is no UI code to review yet.

Current quality rules are therefore process-based:

- Specs must describe repository reality, not desired future frameworks.
- New frontend conventions must be documented when the first real implementation appears.
- Verification commands must be added once package tooling exists.

## Required Practices For Future Frontend Work

When a task introduces frontend code:

- Define the app root and framework in `directory-structure.md`.
- Add component, state, hook, and type examples only after source files exist.
- Add actual build/lint/test/type-check commands to this file.
- Include accessibility expectations that match the chosen framework and UI surface.
- Keep user-facing UI work consistent with the repository's established design system once one exists.

## Current Verification

There are no frontend verification commands today because there is no frontend package.

For spec-only changes, search `.trellis/spec/` for generated-template markers before finishing.

When frontend tooling is introduced, replace this section with real commands from `package.json` or the chosen build system.

## Code Review Checklist

- Does the change avoid inventing frontend conventions before source exists?
- If frontend source was added, did the task update the relevant spec files?
- Are framework, styling, routing, and state claims backed by project files?
- Are build and test commands real and runnable in this repository?
- Does UI text and layout avoid overlap across expected viewports once UI exists?

## Anti-Patterns

- Do not claim lint, test, or accessibility coverage before the tools exist.
- Do not leave template wording in `.trellis/spec/frontend/`.
- Do not create frontend rules from `.codex/hooks/` Python files.
- Do not skip spec updates when introducing the first UI framework or design system.
