# Type Safety

## Current Pattern

- TypeScript is strict via `tsconfig.json`.
- JSX uses `react-jsx`.
- Module resolution uses `Bundler`.
- IPC response types are declared locally next to the consuming component when not reused.
- Icon props can use the concrete lucide component type until a shared UI type module exists.

## IPC Contract: `health_check`

Current frontend type:

```typescript
type HealthStatus = {
  app: string;
  data_dir: string;
  chat_history_db: string;
  memory_index_db: string;
  memory_root: string;
  memory_global_dir: string;
  memory_projects_dir: string;
  ledger_db: string;
  chat_history_user_version: number;
  memory_index_user_version: number;
  chat_history_table_count: number;
  memory_entry_count: number;
  memory_limits: {
    max_body_bytes: number;
    max_daily_body_bytes: number;
    daily_near_limit_bytes: number;
    max_scope_entries: number;
    default_daily_retention_days: number;
    recent_days_limit: number;
  };
};
```

## IPC Contract: Pipeline Ledger

Current frontend type:

```typescript
type PipelineSummary = {
  pipeline_id: string;
  cwd: string;
  task_summary: string;
  pipeline_status: string;
  stages_snapshot_json: string | null;
  created_at: string;
  finished_at: string | null;
  last_stage_id: string | null;
  last_model: string | null;
  last_outcome: string | null;
  last_started_at: string | null;
  entry_count: number;
};
```

Frontend commands currently used by `src/App.tsx`:

```typescript
invoke<PipelineSummary[]>("query_active_pipelines", { cwd: activeWorkspace.path });
invoke<string>("create_pipeline", {
  cwd,
  taskSummary,
  stagesSnapshotJson,
});
invoke<void>("start_pipeline", { pipelineId });
invoke<number>("append_stage_entry", {
  pipelineId,
  stageId,
  subagentRunId,
  providerId,
  model,
});
```

Command argument object keys must use Tauri's camelCase names for Rust snake_case parameters.
The UI must keep nullability explicit for optional backend strings instead of converting missing
values to empty strings at the IPC boundary.

## Rules

- Use `invoke<ExpectedType>()` for Tauri commands.
- Keep local response types synchronized with Rust `Serialize` structs.
- Move shared IPC types into a feature-level module once a second consumer appears.
- Run `pnpm build` after changing TypeScript types.

## Anti-Patterns

- Do not call `invoke()` without a generic response type for structured payloads.
- Do not cast unknown IPC responses with `as` unless a runtime validation boundary exists.
