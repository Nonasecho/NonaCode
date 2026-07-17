# State Management

## Current Pattern

- State is local React component state in `src/App.tsx`.
- `health` stores the latest `health_check` response.
- `error` stores a displayable command error string.
- `activeWorkspacePath` stores the selected workspace; `activeWorkspace` is derived from the static workspace catalog.
- `pipelines`, `pipelinesLoading`, and `pipelineError` store the selected workspace's `query_active_pipelines` result for the right sidebar.
- `draft` and `creatingPipeline` store the composer text and in-flight create/start/append Pipeline Ledger workflow.
- There is no global store or server-state cache.

## Rules

- Prefer local state until state is shared across multiple screens or workflows.
- Keep IPC response data typed and immutable from the rendering perspective.
- Workspace selection must drive both the `query_active_pipelines` filter and the `cwd` used by new pipeline creation.
- Derive display-only values in render unless the computation becomes expensive or repeated.
- Add a shared state library only with a source-backed need and update this spec in the same task.

## Anti-Patterns

- Do not add Redux, Zustand, React Query, SWR, or similar tooling preemptively.
- Do not persist product UI state in arbitrary JSON files.
