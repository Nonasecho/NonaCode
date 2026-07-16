# Component Guidelines

## Current State

The project has no frontend components and no selected frontend framework. There is no component file, props pattern, styling approach, accessibility helper, or composition convention to document yet.

No current files demonstrate:

- React, Vue, Svelte, Solid, or another component model.
- Component props or event contracts.
- CSS modules, Tailwind, styled-components, vanilla CSS, or design-system usage.
- Accessibility patterns for interactive UI.

## Rules For Future Component Work

If a task introduces the first frontend components:

- Document the chosen framework and component file locations in this spec.
- Add real component examples with source paths.
- Record how props, events, children/slots, styling, and accessibility are handled.
- Add verification commands for build, lint, tests, and accessibility checks once those tools exist.
- Update `directory-structure.md` if the task creates a component directory.

## Current Non-Examples

Do not use these as component examples:

- `.codex/hooks/session-start.py`
- `.codex/hooks/inject-workflow-state.py`
- `.trellis/scripts/*`

Those files are Python workflow tooling.

## Anti-Patterns

- Do not assume React conventions without React source files.
- Do not create reusable UI abstractions before the project has repeated UI patterns.
- Do not add styling rules that are not backed by source files.
- Do not claim accessibility coverage before there is UI and a verification method.
