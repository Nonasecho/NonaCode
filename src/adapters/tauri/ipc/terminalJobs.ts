/**
 * Terminal And Background Job IPC wire types (Task 9.1.1).
 *
 * These types document the transport shape only. The Tauri services project
 * caller inputs onto the declared request DTOs and the mapper validates every
 * response from `unknown` before it becomes domain data.
 */

export interface TerminalCapabilitiesIpcDto {
  adapter: string;
  execution: string;
  persistence: string;
  hostExecution: string;
  scope: string;
}

export interface BackgroundJobCapabilitiesIpcDto {
  adapter: string;
  execution: string;
  persistence: string;
  hostExecution: string;
  scope: string;
}

export interface ProcessOutputLineIpcDto {
  sequence: number;
  kind: 'system' | 'input' | 'stdout' | 'stderr';
  text: string;
  timestamp: string;
}

export interface TerminalSessionIpcDto {
  id: string;
  label: string;
  status: 'running' | 'exited' | 'failed';
  columns: number;
  rows: number;
  createdAt: string;
  updatedAt: string;
  exitedAt: string | null;
  exitCode: number | null;
  lines: ProcessOutputLineIpcDto[];
}

export interface TerminalSnapshotIpcDto {
  workspacePath: string;
  revision: number;
  capabilities: TerminalCapabilitiesIpcDto;
  sessions: TerminalSessionIpcDto[];
}

export interface BackgroundJobIpcDto {
  id: string;
  command: string;
  status: 'running' | 'succeeded' | 'failed' | 'stopped';
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
  exitCode: number | null;
  logs: ProcessOutputLineIpcDto[];
}

export interface BackgroundJobSnapshotIpcDto {
  workspacePath: string;
  revision: number;
  capabilities: BackgroundJobCapabilitiesIpcDto;
  jobs: BackgroundJobIpcDto[];
}

/** Load commands take one closed `input` argument. */
export interface TerminalLoadIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
  };
}

export type TerminalMutationActionIpc =
  | 'create-session'
  | 'submit-input'
  | 'resize-session'
  | 'stop-session'
  | 'close-session';

/**
 * Shared Terminal mutation wire shape: `action` discriminates and only the
 * fields required by that action are present.
 */
export interface TerminalMutationIpcArgs extends Record<string, unknown> {
  input: {
    action: TerminalMutationActionIpc;
    workspacePath: string;
    expectedRevision: number;
    sessionId?: string;
    input?: string;
    columns?: number;
    rows?: number;
  };
}

/** Background Job load command takes one closed `input` argument. */
export interface BackgroundJobLoadIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
  };
}

export type BackgroundJobMutationActionIpc = 'start-job' | 'stop-job';

/**
 * Shared Background Job mutation wire shape: `action` discriminates and only
 * the fields required by that action are present.
 */
export interface BackgroundJobMutationIpcArgs extends Record<string, unknown> {
  input: {
    action: BackgroundJobMutationActionIpc;
    workspacePath: string;
    expectedRevision: number;
    jobId?: string;
    command?: string;
  };
}
