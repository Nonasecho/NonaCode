# Hook Guidelines

## Current Pattern

- React built-in hooks are used in `src/App.tsx`.
- `useEffect` performs the initial `health_check` IPC call.
- `useState` holds loading result and error state.
- `src/features/tool-dock/useToolDockState.ts` owns session-local Tool Dock presentation state. It reconciles validated catalog arrival and delegates every transition to the pure domain reducer; it performs no I/O or persistence.
- `src/features/terminal-jobs/useTerminalJobsState.ts` owns the workspace-scoped T02 projection over separate Terminal and Background Job ports. It delegates scope/race validation to a four-epoch controller while the shared Mock store remains canonical.

## Rules

- Keep IPC side effects inside `useEffect` or a future feature hook.
- Type `invoke<T>()` with the expected response shape.
- Store command errors as displayable strings at the component boundary.
- Extract a custom hook only when the same IPC/state pattern repeats.
- Keep presentation hooks such as `useToolDockState` feature-local, typed, and free of service calls when their state is purely synchronous UI state.
- Mount `useTerminalJobsState` above Dock surface selection so closing, reordering, or switching surfaces does not reset canonical session-memory state.
- On workspace/service replacement, clear old Terminal and Job projection immediately, cancel all four epochs, then load both domains independently. A late success or failure must not update the replacement scope.
- Keep Terminal and Job read/mutation pending and errors independent. Keep authored Terminal input and Job commands in their components; the hook retains no command text for generic retry.
- Components clear authored drafts on `workspacePath` replacement. Enable create/start/mutations only after a complete snapshot exists, and keep same-domain refresh and mutation controls mutually locked.

## Anti-Patterns

- Do not apply these React hook rules to `.codex/hooks/` Python host hooks.
- Do not create generic data-fetching hooks before multiple commands share the pattern.
