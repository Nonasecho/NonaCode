import { AppError } from '../shared/types';

export const PROCESS_OUTPUT_KINDS = ['system', 'input', 'stdout', 'stderr'] as const;
export type ProcessOutputKind = (typeof PROCESS_OUTPUT_KINDS)[number];

export const TERMINAL_SESSION_STATUSES = ['running', 'exited', 'failed'] as const;
export type TerminalSessionStatus = (typeof TERMINAL_SESSION_STATUSES)[number];

export const BACKGROUND_JOB_STATUSES = ['running', 'succeeded', 'failed', 'stopped'] as const;
export type BackgroundJobStatus = (typeof BACKGROUND_JOB_STATUSES)[number];

export const TERMINAL_WORKSPACE_PATH_MAX_LENGTH = 4_096;
export const TERMINAL_SESSION_MAX_COUNT = 12;
export const TERMINAL_SESSION_ID_MAX_LENGTH = 96;
export const TERMINAL_SESSION_LABEL_MAX_LENGTH = 80;
export const TERMINAL_OUTPUT_MAX_LINES = 500;
export const TERMINAL_OUTPUT_TEXT_MAX_LENGTH = 2_000;
export const TERMINAL_COMMAND_MAX_LENGTH = 512;
export const TERMINAL_COLUMNS_MIN = 40;
export const TERMINAL_COLUMNS_MAX = 240;
export const TERMINAL_ROWS_MIN = 10;
export const TERMINAL_ROWS_MAX = 80;
export const BACKGROUND_JOB_MAX_COUNT = 50;
export const BACKGROUND_JOB_ID_MAX_LENGTH = 96;
export const BACKGROUND_JOB_LOG_MAX_LINES = 500;
export const BACKGROUND_JOB_LOG_TEXT_MAX_LENGTH = 2_000;

export interface TerminalCapabilities {
  adapter: 'mock-scenario' | 'tauri';
  execution: 'simulated';
  persistence: 'session-only' | 'config';
  hostExecution: 'disabled';
  scope: 'workspace';
}

export interface BackgroundJobCapabilities {
  adapter: 'mock-scenario' | 'tauri';
  execution: 'simulated';
  persistence: 'session-only' | 'config';
  hostExecution: 'disabled';
  scope: 'workspace';
}

export interface ProcessOutputLine {
  sequence: number;
  kind: ProcessOutputKind;
  text: string;
  timestamp: string;
}

export interface TerminalSession {
  id: string;
  label: string;
  status: TerminalSessionStatus;
  columns: number;
  rows: number;
  createdAt: string;
  updatedAt: string;
  exitedAt: string | null;
  exitCode: number | null;
  lines: ProcessOutputLine[];
}

export interface BackgroundJob {
  id: string;
  command: string;
  status: BackgroundJobStatus;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
  exitCode: number | null;
  logs: ProcessOutputLine[];
}

export interface TerminalWorkspaceSnapshot {
  workspacePath: string;
  revision: number;
  capabilities: TerminalCapabilities;
  sessions: TerminalSession[];
}

export interface BackgroundJobWorkspaceSnapshot {
  workspacePath: string;
  revision: number;
  capabilities: BackgroundJobCapabilities;
  jobs: BackgroundJob[];
}

export interface TerminalWorkspaceState {
  revision: number;
  sessions: TerminalSession[];
}

export interface BackgroundJobWorkspaceState {
  revision: number;
  jobs: BackgroundJob[];
}

export interface LoadTerminalSessionsInput {
  workspacePath: string;
}

export interface CreateTerminalSessionInput {
  action: 'create-session';
  workspacePath: string;
  expectedRevision: number;
}

export interface SubmitTerminalInputInput {
  action: 'submit-input';
  workspacePath: string;
  expectedRevision: number;
  sessionId: string;
  input: string;
}

export interface ResizeTerminalSessionInput {
  action: 'resize-session';
  workspacePath: string;
  expectedRevision: number;
  sessionId: string;
  columns: number;
  rows: number;
}

export interface StopTerminalSessionInput {
  action: 'stop-session';
  workspacePath: string;
  expectedRevision: number;
  sessionId: string;
}

export interface CloseTerminalSessionInput {
  action: 'close-session';
  workspacePath: string;
  expectedRevision: number;
  sessionId: string;
}

export type TerminalMutationInput =
  | CreateTerminalSessionInput
  | SubmitTerminalInputInput
  | ResizeTerminalSessionInput
  | StopTerminalSessionInput
  | CloseTerminalSessionInput;

export interface LoadBackgroundJobsInput {
  workspacePath: string;
}

export interface StartBackgroundJobInput {
  action: 'start-job';
  workspacePath: string;
  expectedRevision: number;
  command: string;
}

export interface StopBackgroundJobInput {
  action: 'stop-job';
  workspacePath: string;
  expectedRevision: number;
  jobId: string;
}

export type BackgroundJobMutationInput = StartBackgroundJobInput | StopBackgroundJobInput;

export interface TerminalJobsWorkspaceState {
  terminal: TerminalWorkspaceState;
  jobs: BackgroundJobWorkspaceState;
}

export const terminalCapabilities: TerminalCapabilities = {
  adapter: 'mock-scenario',
  execution: 'simulated',
  persistence: 'session-only',
  hostExecution: 'disabled',
  scope: 'workspace',
};

export const backgroundJobCapabilities: BackgroundJobCapabilities = {
  adapter: 'mock-scenario',
  execution: 'simulated',
  persistence: 'session-only',
  hostExecution: 'disabled',
  scope: 'workspace',
};

/**
 * Tauri 真实路由的能力投影（Task 9.1.1）：config DB per-workspace 持久化的
 * 确定性模拟 supervisor（adapter=tauri、persistence=config），process 面仍为
 * simulated、hostExecution 保持 disabled。与 Rust
 * `terminal_jobs::store::{terminal_capabilities, background_job_capabilities}`
 * 一致，由 `TauriTerminalService`/`TauriBackgroundJobService.getCapabilities()`
 * 同步返回。
 */
export const terminalTauriCapabilities: TerminalCapabilities = {
  adapter: 'tauri',
  execution: 'simulated',
  persistence: 'config',
  hostExecution: 'disabled',
  scope: 'workspace',
};

export const backgroundJobTauriCapabilities: BackgroundJobCapabilities = {
  adapter: 'tauri',
  execution: 'simulated',
  persistence: 'config',
  hostExecution: 'disabled',
  scope: 'workspace',
};

export function normalizeTerminalJobsWorkspacePath(value: string): string {
  return value.trim();
}

export function normalizeTerminalCommand(value: string): string {
  return value.trim();
}

export function createTerminalSessionInput(
  workspacePath: string,
  expectedRevision: number,
): CreateTerminalSessionInput {
  return validatedTerminalMutation({ action: 'create-session', workspacePath, expectedRevision });
}

export function submitTerminalInputInput(
  workspacePath: string,
  expectedRevision: number,
  sessionId: string,
  input: string,
): SubmitTerminalInputInput {
  return validatedTerminalMutation({
    action: 'submit-input',
    workspacePath,
    expectedRevision,
    sessionId,
    input: normalizeTerminalCommand(input),
  });
}

export function resizeTerminalSessionInput(
  workspacePath: string,
  expectedRevision: number,
  sessionId: string,
  columns: number,
  rows: number,
): ResizeTerminalSessionInput {
  return validatedTerminalMutation({
    action: 'resize-session',
    workspacePath,
    expectedRevision,
    sessionId,
    columns,
    rows,
  });
}

export function stopTerminalSessionInput(
  workspacePath: string,
  expectedRevision: number,
  sessionId: string,
): StopTerminalSessionInput {
  return validatedTerminalMutation({
    action: 'stop-session',
    workspacePath,
    expectedRevision,
    sessionId,
  });
}

export function closeTerminalSessionInput(
  workspacePath: string,
  expectedRevision: number,
  sessionId: string,
): CloseTerminalSessionInput {
  return validatedTerminalMutation({
    action: 'close-session',
    workspacePath,
    expectedRevision,
    sessionId,
  });
}

export function startBackgroundJobInput(
  workspacePath: string,
  expectedRevision: number,
  command: string,
): StartBackgroundJobInput {
  return validatedBackgroundJobMutation({
    action: 'start-job',
    workspacePath,
    expectedRevision,
    command: normalizeTerminalCommand(command),
  });
}

export function stopBackgroundJobInput(
  workspacePath: string,
  expectedRevision: number,
  jobId: string,
): StopBackgroundJobInput {
  return validatedBackgroundJobMutation({
    action: 'stop-job',
    workspacePath,
    expectedRevision,
    jobId,
  });
}

export function terminalSessionIsRunning(session: TerminalSession): boolean {
  return session.status === 'running';
}

export function terminalSessionWasStopped(session: TerminalSession): boolean {
  return session.status === 'exited' && session.exitCode === 130;
}

export function backgroundJobIsRunning(job: BackgroundJob): boolean {
  return job.status === 'running';
}

export function backgroundJobWasStopped(job: BackgroundJob): boolean {
  return job.status === 'stopped' && job.exitCode === 130;
}

export function cloneProcessOutputLine(line: ProcessOutputLine): ProcessOutputLine {
  return { ...line };
}

export function cloneTerminalSession(session: TerminalSession): TerminalSession {
  return { ...session, lines: session.lines.map(cloneProcessOutputLine) };
}

export function cloneBackgroundJob(job: BackgroundJob): BackgroundJob {
  return { ...job, logs: job.logs.map(cloneProcessOutputLine) };
}

export function cloneTerminalWorkspaceState(state: TerminalWorkspaceState): TerminalWorkspaceState {
  return { revision: state.revision, sessions: state.sessions.map(cloneTerminalSession) };
}

export function cloneBackgroundJobWorkspaceState(state: BackgroundJobWorkspaceState): BackgroundJobWorkspaceState {
  return { revision: state.revision, jobs: state.jobs.map(cloneBackgroundJob) };
}

export function cloneTerminalJobsWorkspaceState(state: TerminalJobsWorkspaceState): TerminalJobsWorkspaceState {
  return {
    terminal: cloneTerminalWorkspaceState(state.terminal),
    jobs: cloneBackgroundJobWorkspaceState(state.jobs),
  };
}

export function cloneTerminalWorkspaceSnapshot(snapshot: TerminalWorkspaceSnapshot): TerminalWorkspaceSnapshot {
  return {
    workspacePath: snapshot.workspacePath,
    revision: snapshot.revision,
    capabilities: { ...snapshot.capabilities },
    sessions: snapshot.sessions.map(cloneTerminalSession),
  };
}

export function cloneBackgroundJobWorkspaceSnapshot(
  snapshot: BackgroundJobWorkspaceSnapshot,
): BackgroundJobWorkspaceSnapshot {
  return {
    workspacePath: snapshot.workspacePath,
    revision: snapshot.revision,
    capabilities: { ...snapshot.capabilities },
    jobs: snapshot.jobs.map(cloneBackgroundJob),
  };
}

export function cloneTerminalMutationInput<T extends TerminalMutationInput>(input: T): T {
  return { ...input };
}

export function cloneBackgroundJobMutationInput<T extends BackgroundJobMutationInput>(
  input: T,
): T {
  return { ...input };
}

export function runningBackgroundJobCount(snapshot: BackgroundJobWorkspaceSnapshot | null): number {
  return snapshot?.jobs.filter((job) => job.status === 'running').length ?? 0;
}

export function processOutputKindLabel(kind: ProcessOutputKind): string {
  switch (kind) {
    case 'system': return '系统';
    case 'input': return '输入';
    case 'stdout': return '输出';
    case 'stderr': return '诊断';
    default: return assertNever(kind);
  }
}

export function terminalSessionStatusLabel(status: TerminalSessionStatus): string {
  switch (status) {
    case 'running': return '运行中';
    case 'exited': return '已退出';
    case 'failed': return '失败';
    default: return assertNever(status);
  }
}

export function backgroundJobStatusLabel(status: BackgroundJobStatus): string {
  switch (status) {
    case 'running': return '运行中';
    case 'succeeded': return '成功';
    case 'failed': return '失败';
    case 'stopped': return '已停止';
    default: return assertNever(status);
  }
}

export function assertTerminalWorkspaceSnapshot(value: unknown): asserts value is TerminalWorkspaceSnapshot {
  const error = terminalWorkspaceSnapshotValidationError(value);
  if (error) throw new AppError('VALIDATION_ERROR', error);
}

export function assertBackgroundJobWorkspaceSnapshot(
  value: unknown,
): asserts value is BackgroundJobWorkspaceSnapshot {
  const error = backgroundJobWorkspaceSnapshotValidationError(value);
  if (error) throw new AppError('VALIDATION_ERROR', error);
}

export function terminalLoadInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Terminal load input must be an object';
  return workspacePathValidationError(value.workspacePath);
}

export function terminalMutationValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Terminal mutation must be an object';
  const baseError = mutationBaseValidationError(value);
  if (baseError) return baseError;
  switch (value.action) {
    case 'create-session':
      return null;
    case 'submit-input':
      return sessionIdValidationError(value.sessionId)
        ?? commandValidationError(value.input, 'Terminal input');
    case 'resize-session':
      return sessionIdValidationError(value.sessionId)
        ?? dimensionsValidationError(value.columns, value.rows);
    case 'stop-session':
    case 'close-session':
      return sessionIdValidationError(value.sessionId);
    default:
      return 'Terminal mutation action is invalid';
  }
}

export function backgroundJobLoadInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Background Job load input must be an object';
  return workspacePathValidationError(value.workspacePath);
}

export function backgroundJobMutationValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Background Job mutation must be an object';
  const baseError = mutationBaseValidationError(value);
  if (baseError) return baseError;
  switch (value.action) {
    case 'start-job':
      return commandValidationError(value.command, 'Background Job command');
    case 'stop-job':
      return jobIdValidationError(value.jobId);
    default:
      return 'Background Job mutation action is invalid';
  }
}

export function terminalWorkspaceStateValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Terminal workspace state must be an object';
  if (!isPositiveInteger(value.revision)) return 'Terminal revision must be positive';
  if (!Array.isArray(value.sessions) || value.sessions.length > TERMINAL_SESSION_MAX_COUNT) {
    return 'Terminal session count is invalid';
  }
  const ids = new Set<string>();
  for (const candidate of value.sessions) {
    const error = terminalSessionValidationError(candidate);
    if (error) return error;
    const id = (candidate as TerminalSession).id;
    if (ids.has(id)) return 'Terminal session IDs must be unique';
    ids.add(id);
  }
  return null;
}

export function backgroundJobWorkspaceStateValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Background Job workspace state must be an object';
  if (!isPositiveInteger(value.revision)) return 'Background Job revision must be positive';
  if (!Array.isArray(value.jobs) || value.jobs.length > BACKGROUND_JOB_MAX_COUNT) {
    return 'Background Job count is invalid';
  }
  const ids = new Set<string>();
  for (const candidate of value.jobs) {
    const error = backgroundJobValidationError(candidate);
    if (error) return error;
    const id = (candidate as BackgroundJob).id;
    if (ids.has(id)) return 'Background Job IDs must be unique';
    ids.add(id);
  }
  return null;
}

export function terminalWorkspaceSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Terminal workspace snapshot must be an object';
  const workspaceError = workspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  const stateError = terminalWorkspaceStateValidationError({
    revision: value.revision,
    sessions: value.sessions,
  });
  if (stateError) return stateError;
  if (!capabilitiesEqual(value.capabilities, terminalCapabilities)) return 'Terminal capabilities are invalid';
  return null;
}

export function backgroundJobWorkspaceSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Background Job workspace snapshot must be an object';
  const workspaceError = workspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  const stateError = backgroundJobWorkspaceStateValidationError({
    revision: value.revision,
    jobs: value.jobs,
  });
  if (stateError) return stateError;
  if (!capabilitiesEqual(value.capabilities, backgroundJobCapabilities)) {
    return 'Background Job capabilities are invalid';
  }
  return null;
}

export function terminalSessionValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Terminal session must be an object';
  const shapeError = idValidationError(value.id, TERMINAL_SESSION_ID_MAX_LENGTH, 'Terminal session ID')
    ?? textValidationError(value.label, TERMINAL_SESSION_LABEL_MAX_LENGTH, 'Terminal session label')
    ?? enumValidationError(value.status, TERMINAL_SESSION_STATUSES, 'Terminal session status')
    ?? dimensionsValidationError(value.columns, value.rows)
    ?? timestampValidationError(value.createdAt, 'Terminal session createdAt')
    ?? timestampValidationError(value.updatedAt, 'Terminal session updatedAt')
    ?? nullableTimestampValidationError(value.exitedAt, 'Terminal session exitedAt')
    ?? nullableExitCodeValidationError(value.exitCode, 'Terminal session exitCode')
    ?? outputLinesValidationError(
      value.lines,
      TERMINAL_OUTPUT_MAX_LINES,
      TERMINAL_OUTPUT_TEXT_MAX_LENGTH,
      'Terminal session output',
    );
  if (shapeError) return shapeError;
  return timestampOrderValidationError(
    value.createdAt as string,
    value.updatedAt as string,
    value.exitedAt as string | null,
    'Terminal session',
  ) ?? terminalExitConsistencyError(value as Partial<TerminalSession>);
}

export function backgroundJobValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Background Job must be an object';
  const shapeError = idValidationError(value.id, BACKGROUND_JOB_ID_MAX_LENGTH, 'Background Job ID')
    ?? commandValidationError(value.command, 'Background Job command')
    ?? enumValidationError(value.status, BACKGROUND_JOB_STATUSES, 'Background Job status')
    ?? timestampValidationError(value.createdAt, 'Background Job createdAt')
    ?? timestampValidationError(value.updatedAt, 'Background Job updatedAt')
    ?? nullableTimestampValidationError(value.finishedAt, 'Background Job finishedAt')
    ?? nullableExitCodeValidationError(value.exitCode, 'Background Job exitCode')
    ?? outputLinesValidationError(
      value.logs,
      BACKGROUND_JOB_LOG_MAX_LINES,
      BACKGROUND_JOB_LOG_TEXT_MAX_LENGTH,
      'Background Job logs',
    );
  if (shapeError) return shapeError;
  return timestampOrderValidationError(
    value.createdAt as string,
    value.updatedAt as string,
    value.finishedAt as string | null,
    'Background Job',
  ) ?? backgroundJobExitConsistencyError(value as Partial<BackgroundJob>);
}

function terminalExitConsistencyError(value: Partial<TerminalSession>): string | null {
  if (value.status === 'running' && (value.exitedAt !== null || value.exitCode !== null)) {
    return 'Running Terminal sessions cannot have exit metadata';
  }
  if (value.status !== 'running' && (value.exitedAt === null || value.exitCode === null)) {
    return 'Exited Terminal sessions require exit metadata';
  }
  if (value.status === 'failed' && value.exitCode === 0) {
    return 'Failed Terminal sessions require a non-zero exit code';
  }
  return null;
}

function backgroundJobExitConsistencyError(value: Partial<BackgroundJob>): string | null {
  if (value.status === 'running' && (value.finishedAt !== null || value.exitCode !== null)) {
    return 'Running Background Jobs cannot have exit metadata';
  }
  if (value.status !== 'running' && (value.finishedAt === null || value.exitCode === null)) {
    return 'Finished Background Jobs require exit metadata';
  }
  if (value.status === 'succeeded' && value.exitCode !== 0) {
    return 'Succeeded Background Jobs require exit code 0';
  }
  if (value.status === 'failed' && value.exitCode === 0) {
    return 'Failed Background Jobs require a non-zero exit code';
  }
  if (value.status === 'stopped' && value.exitCode !== 130) {
    return 'Stopped Background Jobs require exit code 130';
  }
  return null;
}

function outputLinesValidationError(
  value: unknown,
  maximumLines: number,
  maximumTextLength: number,
  label: string,
): string | null {
  if (!Array.isArray(value) || value.length > maximumLines) return `${label} line count is invalid`;
  let previousTimestamp = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < value.length; index += 1) {
    const line = value[index];
    if (!isRecord(line)) return `${label} line is invalid`;
    if (line.sequence !== index + 1) return `${label} sequence must be contiguous`;
    if (!Number.isInteger(line.sequence) || (line.sequence as number) <= 0) return `${label} sequence is invalid`;
    const kindError = enumValidationError(line.kind, PROCESS_OUTPUT_KINDS, `${label} kind`);
    if (kindError) return kindError;
    if (typeof line.text !== 'string' || line.text.length === 0 || line.text.length > maximumTextLength) {
      return `${label} text is invalid`;
    }
    if (line.text.includes('\n') || line.text.includes('\r')) return `${label} text must be one line`;
    const timestampError = timestampValidationError(line.timestamp, `${label} timestamp`);
    if (timestampError) return timestampError;
    const timestamp = Date.parse(line.timestamp as string);
    if (timestamp < previousTimestamp) return `${label} timestamps must be ordered`;
    previousTimestamp = timestamp;
  }
  return null;
}

function capabilitiesEqual(
  value: unknown,
  expected: TerminalCapabilities | BackgroundJobCapabilities,
): boolean {
  if (!isRecord(value)) return false;
  // The adapter/persistence fields vary by implementation (Mock vs Tauri,
  // Task 9.1.1); every other field is fixed across variants.
  return (value.adapter === 'mock-scenario' || value.adapter === 'tauri')
    && (value.persistence === 'session-only' || value.persistence === 'config')
    && value.execution === expected.execution
    && value.hostExecution === expected.hostExecution
    && value.scope === expected.scope;
}

function validatedTerminalMutation<T extends TerminalMutationInput>(input: T): T {
  const error = terminalMutationValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

function validatedBackgroundJobMutation<T extends BackgroundJobMutationInput>(input: T): T {
  const error = backgroundJobMutationValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

function mutationBaseValidationError(value: Record<string, unknown>): string | null {
  return workspacePathValidationError(value.workspacePath)
    ?? (isPositiveInteger(value.expectedRevision) ? null : 'Expected revision must be positive');
}

function workspacePathValidationError(value: unknown): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value === value.trim()
    && value.length <= TERMINAL_WORKSPACE_PATH_MAX_LENGTH
    ? null
    : 'Workspace path is required, trimmed, and bounded';
}

function sessionIdValidationError(value: unknown): string | null {
  return idValidationError(value, TERMINAL_SESSION_ID_MAX_LENGTH, 'Terminal session ID');
}

function jobIdValidationError(value: unknown): string | null {
  return idValidationError(value, BACKGROUND_JOB_ID_MAX_LENGTH, 'Background Job ID');
}

function idValidationError(value: unknown, maximum: number, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximum
    && value === value.trim()
    && /^[a-zA-Z0-9._:-]+$/.test(value)
    ? null
    : `${label} is invalid`;
}

function textValidationError(value: unknown, maximum: number, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximum
    && value === value.trim()
    ? null
    : `${label} is invalid`;
}

function commandValidationError(value: unknown, label: string): string | null {
  const textError = textValidationError(value, TERMINAL_COMMAND_MAX_LENGTH, label);
  if (textError) return textError;
  return (value as string).includes('\n') || (value as string).includes('\r')
    ? `${label} must be one line`
    : null;
}

function dimensionsValidationError(columns: unknown, rows: unknown): string | null {
  if (!Number.isInteger(columns) || (columns as number) < TERMINAL_COLUMNS_MIN || (columns as number) > TERMINAL_COLUMNS_MAX) {
    return 'Terminal columns are out of bounds';
  }
  if (!Number.isInteger(rows) || (rows as number) < TERMINAL_ROWS_MIN || (rows as number) > TERMINAL_ROWS_MAX) {
    return 'Terminal rows are out of bounds';
  }
  return null;
}

function timestampValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
    ? null
    : `${label} is invalid`;
}

function nullableTimestampValidationError(value: unknown, label: string): string | null {
  return value === null ? null : timestampValidationError(value, label);
}

function nullableExitCodeValidationError(value: unknown, label: string): string | null {
  return value === null
    || (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 255)
    ? null
    : `${label} is invalid`;
}

function timestampOrderValidationError(
  createdAt: string,
  updatedAt: string,
  finishedAt: string | null,
  label: string,
): string | null {
  const created = Date.parse(createdAt);
  const updated = Date.parse(updatedAt);
  if (updated < created) return `${label} updatedAt cannot precede createdAt`;
  if (finishedAt !== null) {
    const finished = Date.parse(finishedAt);
    if (finished < created || finished > updated) return `${label} exit timestamp is inconsistent`;
  }
  return null;
}

function enumValidationError<T extends readonly string[]>(
  value: unknown,
  values: T,
  label: string,
): string | null {
  return typeof value === 'string' && values.includes(value as T[number]) ? null : `${label} is invalid`;
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled terminal/jobs value: ${String(value)}`);
}
