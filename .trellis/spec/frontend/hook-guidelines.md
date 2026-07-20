# Hook Guidelines

## Current Pattern

- React built-in hooks are used in `src/App.tsx`.
- `useEffect` performs the initial `health_check` IPC call.
- `useState` holds loading result and error state.
- `src/features/tool-dock/useToolDockState.ts` owns session-local Tool Dock presentation state. It reconciles validated catalog arrival and delegates every transition to the pure domain reducer; it performs no I/O or persistence.

## Rules

- Keep IPC side effects inside `useEffect` or a future feature hook.
- Type `invoke<T>()` with the expected response shape.
- Store command errors as displayable strings at the component boundary.
- Extract a custom hook only when the same IPC/state pattern repeats.
- Keep presentation hooks such as `useToolDockState` feature-local, typed, and free of service calls when their state is purely synchronous UI state.

## Anti-Patterns

- Do not apply these React hook rules to `.codex/hooks/` Python host hooks.
- Do not create generic data-fetching hooks before multiple commands share the pattern.
