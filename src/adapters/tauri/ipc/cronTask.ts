/**
 * Cron task catalog IPC wire types.
 *
 * These types document the transport shape only. The Tauri service projects
 * caller inputs onto the declared request DTOs and the mapper validates every
 * response from `unknown` before it becomes domain data.
 */

export interface CronHttpHeaderIpcDto {
  name: string;
  value: string;
}

export interface CronTaskActionIpcDto {
  kind: 'bash' | 'http' | 'prompt';
  script?: string;
  workingDirectory?: string | null;
  method?: string;
  url?: string;
  headers?: CronHttpHeaderIpcDto[];
  body?: string | null;
  prompt?: string;
}

export interface CronTaskIpcDto {
  id: string;
  revision: number;
  enabled: boolean;
  name: string;
  description: string | null;
  cronExpression: string;
  remainingRuns: number | null;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
  action: CronTaskActionIpcDto;
}

export interface CronTaskCapabilitiesIpcDto {
  adapter: string;
  persistence: string;
  scheduler: string;
  mutations: string;
  hostExecution: string;
  networkAccess: string;
  modelExecution: string;
  logs: string;
  results: string;
  promptHandoff: string;
}

export interface CronTaskSnapshotIpcDto {
  catalogRevision: number;
  capabilities: CronTaskCapabilitiesIpcDto;
  tasks: CronTaskIpcDto[];
}

export interface CronTaskMutationResultIpcDto {
  action: 'create' | 'update' | 'delete' | 'enable' | 'disable';
  taskId: string;
  snapshot: CronTaskSnapshotIpcDto;
}

/** Request wrapper: every mutation command takes one `input` argument. */
export interface CronTaskMutationIpcArgs extends Record<string, unknown> {
  input: Record<string, unknown>;
}
