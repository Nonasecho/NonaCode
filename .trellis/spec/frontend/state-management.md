# State Management

## Current State

There is no frontend application state because there is no frontend application yet. No state library, server-state cache, URL-state pattern, form-state approach, or derived-state convention exists.

Current repository state is workflow metadata:

- `.trellis/tasks/*/task.json` stores task state.
- `.trellis/workspace/Master/journal-1.md` stores session notes.
- `.trellis/config.yaml` stores workflow configuration.

That state belongs to Trellis, not to a product frontend.

## Rules For Future Frontend State

If frontend state is introduced:

- Document whether state is local component state, URL state, server state, or shared application state.
- Record the selected library only after it appears in project source or configuration.
- Add source examples for the first repeated state pattern.
- Update `type-safety.md` if state introduces shared types, schemas, or runtime validation.
- Avoid global state until the project has a real cross-screen or cross-feature need.

## Current Non-Examples

Do not treat these files as frontend state-management examples:

- `.trellis/tasks/00-bootstrap-guidelines/task.json`
- `.trellis/config.yaml`
- `.codex/hooks/session-start.py`

They are workflow state and host integration code.

## Anti-Patterns

- Do not select Redux, Zustand, Pinia, React Query, SWR, or another library without source-backed need.
- Do not duplicate Trellis task state into product frontend state.
- Do not document server-state caching before a frontend server-data layer exists.
- Do not hide persistent product state in arbitrary JSON files.
