/**
 * Cron run history IPC wire types.
 *
 * These types document the transport shape only. The Tauri service projects
 * caller inputs onto the declared request DTOs and the mapper validates every
 * response from `unknown` before it becomes domain data.
 */

export interface CronRunLogIpcDto {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface CronRunResultIpcDto {
  kind: 'bash' | 'http' | 'prompt';
  exitCode?: number;
  statusCode?: number;
  handoffAvailable?: boolean;
  summary: string;
}

export interface CronRunFailureIpcDto {
  code: 'SIMULATED_HTTP_FAILURE';
  message: string;
  retryable: boolean;
}

export interface CronRunHandoffIpcDto {
  workspacePath: string;
  conversationId: string;
  messageId: string;
  acceptedAt: string;
}

export interface CronRunIpcDto {
  id: string;
  taskId: string;
  taskRevision: number;
  attempt: number;
  trigger: 'manual' | 'retry';
  retryOf: string | null;
  status: 'succeeded' | 'failed';
  startedAt: string;
  completedAt: string;
  durationMs: number;
  logs: CronRunLogIpcDto[];
  result: CronRunResultIpcDto | null;
  failure: CronRunFailureIpcDto | null;
  handoff: CronRunHandoffIpcDto | null;
}

export interface CronRunCapabilitiesIpcDto {
  adapter: string;
  persistence: string;
  execution: string;
  logs: string;
  results: string;
  retry: string;
  promptHandoff: string;
  hostExecution: string;
  networkAccess: string;
  modelExecution: string;
}

export interface CronRunFilterIpcDto {
  taskId: string | null;
  status: 'succeeded' | 'failed' | null;
}

export interface CronRunSnapshotIpcDto {
  historyRevision: number;
  capabilities: CronRunCapabilitiesIpcDto;
  filter: CronRunFilterIpcDto;
  runs: CronRunIpcDto[];
  /** True when the bounded history dropped older runs; absent means complete. */
  hasMore?: boolean;
}

export interface CronRunMutationResultIpcDto {
  action: 'run' | 'retry';
  run: CronRunIpcDto;
  taskSnapshot: unknown;
  history: CronRunSnapshotIpcDto;
}

export interface CronRunHandoffResultIpcDto {
  run: CronRunIpcDto;
  history: CronRunSnapshotIpcDto;
  taskSnapshot: unknown;
  workspacePath: string;
  conversationId: string;
  messageId: string;
}

/** Request wrapper: every mutation command takes one `input` argument. */
export interface CronRunMutationIpcArgs extends Record<string, unknown> {
  input: Record<string, unknown>;
}
