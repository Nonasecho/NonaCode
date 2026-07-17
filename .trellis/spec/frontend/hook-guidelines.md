# Hook Guidelines

## Current Pattern

- React built-in hooks are used in `src/App.tsx`.
- `useEffect` performs the initial `health_check` IPC call.
- `useState` holds loading result and error state.
- No custom frontend hooks exist yet.

## Rules

- Keep IPC side effects inside `useEffect` or a future feature hook.
- Type `invoke<T>()` with the expected response shape.
- Store command errors as displayable strings at the component boundary.
- Extract a custom hook only when the same IPC/state pattern repeats.

## Anti-Patterns

- Do not apply these React hook rules to `.codex/hooks/` Python host hooks.
- Do not create generic data-fetching hooks before multiple commands share the pattern.
