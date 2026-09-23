import type {
  CronTask,
  CronTaskId,
  CronTaskKind,
  CronTaskSnapshot,
} from './cronTask';
import { cloneCronTaskSnapshot, cronTaskSnapshotValidationError } from './cronTask';
import { AppError } from '../shared/types';

export const CRON_RUN_STATUSES = ['succeeded', 'failed'] as const;
export const CRON_RUN_TRIGGERS = ['manual', 'retry'] as const;
export const CRON_RUN_LOG_LEVELS = ['info', 'warn', 'error'] as const;
export const CRON_RUN_FAILURE_CODES = ['SIMULATED_HTTP_FAILURE'] as const;

export const CRON_RUN_BOUNDS = {
  logMessage: 240,
  logs: 20,
  resultSummary: 240,
  failureMessage: 240,
} as const;

export type CronRunStatus = (typeof CRON_RUN_STATUSES)[number];
export type CronRunTrigger = (typeof CRON_RUN_TRIGGERS)[number];
export type CronRunLogLevel = (typeof CRON_RUN_LOG_LEVELS)[number];
export type CronRunFailureCode = (typeof CRON_RUN_FAILURE_CODES)[number];

export interface CronRunLog {
  timestamp: string;
  level: CronRunLogLevel;
  message: string;
}

export interface CronBashRunResult {
  kind: 'bash';
  exitCode: 0;
  summary: string;
}

export interface CronHttpRunResult {
  kind: 'http';
  statusCode: 503;
  summary: string;
}

export interface CronPromptRunResult {
  kind: 'prompt';
  handoffAvailable: boolean;
  summary: string;
}

export type CronRunResult = CronBashRunResult | CronHttpRunResult | CronPromptRunResult;

export interface CronRunFailure {
  code: CronRunFailureCode;
  message: string;
  retryable: boolean;
}

export interface CronRunHandoff {
  workspacePath: string;
  conversationId: string;
  messageId: string;
  acceptedAt: string;
}

export interface CronRun {
  id: string;
  taskId: CronTaskId;
  taskRevision: number;
  attempt: number;
  trigger: CronRunTrigger;
  retryOf: string | null;
  status: CronRunStatus;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  logs: CronRunLog[];
  result: CronRunResult | null;
  failure: CronRunFailure | null;
  handoff: CronRunHandoff | null;
}

export interface CronRunFilter {
  taskId: CronTaskId | null;
  status: CronRunStatus | null;
}

export function createCronRunFilter(
  taskId: string | null = null,
  status: CronRunStatus | null = null,
): CronRunFilter {
  const filter: CronRunFilter = { taskId, status };
  const error = cronRunFilterValidationError(filter);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...filter };
}

export interface CronRunCapabilities {
  adapter: 'mock-scenario' | 'tauri';
  persistence: 'session-only' | 'config';
  execution: 'simulated';
  logs: 'simulated';
  results: 'simulated';
  retry: 'simulated';
  promptHandoff: 'simulated';
  hostExecution: 'disabled';
  networkAccess: 'disabled';
  modelExecution: 'disabled';
}

export const CRON_RUN_CAPABILITIES: CronRunCapabilities = Object.freeze({
  adapter: 'mock-scenario',
  persistence: 'session-only',
  execution: 'simulated',
  logs: 'simulated',
  results: 'simulated',
  retry: 'simulated',
  promptHandoff: 'simulated',
  hostExecution: 'disabled',
  networkAccess: 'disabled',
  modelExecution: 'disabled',
});

export interface CronRunSnapshot {
  historyRevision: number;
  capabilities: CronRunCapabilities;
  filter: CronRunFilter;
  runs: CronRun[];
  /**
   * True when the bounded history dropped older runs. `runs.length` counts only
   * the returned page, so this flag is the single "there is more" signal.
   *
   * Optional so the Mock store, fixtures, and every existing construction site
   * keep compiling; the mapper defaults an absent flag to false.
   */
  hasMore?: boolean;
}

export interface CronRunInput {
  action: 'run';
  taskId: CronTaskId;
  expectedCatalogRevision: number;
  expectedTaskRevision: number;
  trigger: 'manual';
}

export interface CronRunRetryInput {
  action: 'retry';
  taskId: CronTaskId;
  expectedCatalogRevision: number;
  expectedTaskRevision: number;
  originalRunId: string;
  trigger: 'retry';
}

export type CronRunMutationInput = CronRunInput | CronRunRetryInput;

export interface CronRunMutationResult {
  action: 'run' | 'retry';
  run: CronRun;
  taskSnapshot: CronTaskSnapshot;
  history: CronRunSnapshot;
}

export interface CronRunHandoffInput {
  action: 'handoff';
  runId: string;
  expectedHistoryRevision: number;
  workspacePath: string;
  conversationId: string | null;
}

export interface CronRunHandoffResult {
  run: CronRun;
  history: CronRunSnapshot;
  taskSnapshot: CronTaskSnapshot;
  workspacePath: string;
  conversationId: string;
  messageId: string;
}

export function createCronRunInput(task: Pick<CronTask, 'id' | 'revision'>, expectedCatalogRevision: number): CronRunInput {
  return validatedRunInput({
    action: 'run',
    taskId: task.id,
    expectedCatalogRevision,
    expectedTaskRevision: task.revision,
    trigger: 'manual',
  }) as CronRunInput;
}

export function createCronRunRetryInput(
  task: Pick<CronTask, 'id' | 'revision'>,
  expectedCatalogRevision: number,
  originalRunId: string,
): CronRunRetryInput {
  return validatedRunInput({
    action: 'retry',
    taskId: task.id,
    expectedCatalogRevision,
    expectedTaskRevision: task.revision,
    originalRunId,
    trigger: 'retry',
  }) as CronRunRetryInput;
}

export function createCronRunHandoffInput(
  runId: string,
  expectedHistoryRevision: number,
  workspacePath: string,
  conversationId: string | null,
): CronRunHandoffInput {
  const input: CronRunHandoffInput = {
    action: 'handoff',
    runId,
    expectedHistoryRevision,
    workspacePath,
    conversationId,
  };
  const error = cronRunHandoffInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function cloneCronRunLog(log: CronRunLog): CronRunLog {
  return { ...log };
}

export function cloneCronRunResult(result: CronRunResult): CronRunResult {
  switch (result.kind) {
    case 'bash': return { ...result };
    case 'http': return { ...result };
    case 'prompt': return { ...result };
  }
}

export function cloneCronRunFailure(failure: CronRunFailure): CronRunFailure {
  return { ...failure };
}

export function cloneCronRunHandoff(handoff: CronRunHandoff): CronRunHandoff {
  return { ...handoff };
}

export function cloneCronRun(run: CronRun): CronRun {
  return {
    ...run,
    logs: run.logs.map(cloneCronRunLog),
    result: run.result ? cloneCronRunResult(run.result) : null,
    failure: run.failure ? cloneCronRunFailure(run.failure) : null,
    handoff: run.handoff ? cloneCronRunHandoff(run.handoff) : null,
  };
}

export function cloneCronRunFilter(filter: CronRunFilter): CronRunFilter {
  return { ...filter };
}

export function cloneCronRunSnapshot(snapshot: CronRunSnapshot): CronRunSnapshot {
  return {
    historyRevision: snapshot.historyRevision,
    capabilities: { ...snapshot.capabilities },
    filter: cloneCronRunFilter(snapshot.filter),
    runs: snapshot.runs.map(cloneCronRun),
    // Carried through explicitly: the controller clones every snapshot, so
    // dropping it here would silently hide the truncation notice.
    hasMore: snapshot.hasMore,
  };
}

export function cloneCronRunMutationInput(input: CronRunMutationInput): CronRunMutationInput {
  return { ...input } as CronRunMutationInput;
}

export function cloneCronRunHandoffInput(input: CronRunHandoffInput): CronRunHandoffInput {
  return { ...input };
}

export function cloneCronRunMutationResult(result: CronRunMutationResult): CronRunMutationResult {
  return {
    action: result.action,
    run: cloneCronRun(result.run),
    taskSnapshot: cloneCronTaskSnapshot(result.taskSnapshot),
    history: cloneCronRunSnapshot(result.history),
  };
}

export function cloneCronRunHandoffResult(result: CronRunHandoffResult): CronRunHandoffResult {
  return {
    ...result,
    run: cloneCronRun(result.run),
    history: cloneCronRunSnapshot(result.history),
    taskSnapshot: cloneCronTaskSnapshot(result.taskSnapshot),
  };
}

export function cronRunInputValidationError(value: unknown): string | null {
  if (!isRecord(value) || (value.action !== 'run' && value.action !== 'retry')) {
    return 'Cron run action is invalid';
  }
  if (cronIdValidationError(value.taskId, 'Cron task ID')) return cronIdValidationError(value.taskId, 'Cron task ID');
  if (positiveIntegerValidationError(value.expectedCatalogRevision, 'Cron catalog revision')) {
    return positiveIntegerValidationError(value.expectedCatalogRevision, 'Cron catalog revision');
  }
  if (positiveIntegerValidationError(value.expectedTaskRevision, 'Cron task revision')) {
    return positiveIntegerValidationError(value.expectedTaskRevision, 'Cron task revision');
  }
  if (value.action === 'run' && value.trigger !== 'manual') return 'Cron run trigger is invalid';
  if (value.action === 'retry') {
    if (value.trigger !== 'retry') return 'Cron retry trigger is invalid';
    return cronIdValidationError(value.originalRunId, 'Cron original run ID');
  }
  return null;
}

export function cronRunHandoffInputValidationError(value: unknown): string | null {
  if (!isRecord(value) || value.action !== 'handoff') return 'Cron handoff action is invalid';
  return cronIdValidationError(value.runId, 'Cron run ID')
    ?? positiveIntegerValidationError(value.expectedHistoryRevision, 'Cron history revision')
    ?? requiredTextValidationError(value.workspacePath, 'Cron handoff workspace path')
    ?? nullableTextValidationError(value.conversationId, 'Cron handoff conversation ID');
}

export function cronRunValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Cron run must be an object';
  const identityError = cronIdValidationError(value.id, 'Cron run ID')
    ?? cronIdValidationError(value.taskId, 'Cron task ID')
    ?? positiveIntegerValidationError(value.taskRevision, 'Cron run task revision')
    ?? positiveIntegerValidationError(value.attempt, 'Cron run attempt')
    ?? enumValidationError(CRON_RUN_TRIGGERS, value.trigger, 'Cron run trigger')
    ?? enumValidationError(CRON_RUN_STATUSES, value.status, 'Cron run status')
    ?? isoTimestampValidationError(value.startedAt, 'Cron run start timestamp')
    ?? isoTimestampValidationError(value.completedAt, 'Cron run completion timestamp')
    ?? nonNegativeIntegerValidationError(value.durationMs, 'Cron run duration');
  if (identityError) return identityError;
  if (value.retryOf !== null && cronIdValidationError(value.retryOf, 'Cron original run ID')) {
    return 'Cron original run ID is invalid';
  }
  if (value.trigger === 'manual' && value.retryOf !== null) return 'Manual Cron run retry relation is invalid';
  if (value.trigger === 'retry' && value.retryOf === null) return 'Cron retry relation is invalid';
  if (!Array.isArray(value.logs) || value.logs.length > CRON_RUN_BOUNDS.logs) return 'Cron run logs are invalid';
  for (const log of value.logs) {
    const error = cronRunLogValidationError(log);
    if (error) return error;
  }
  const resultError = value.result === null ? null : cronRunResultValidationError(value.result);
  if (resultError) return resultError;
  const failureError = value.failure === null ? null : cronRunFailureValidationError(value.failure);
  if (failureError) return failureError;
  if (value.status === 'succeeded' && (value.result === null || value.failure !== null)) {
    return 'Successful Cron run result is invalid';
  }
  if (value.status === 'failed' && (value.result !== null || value.failure === null)) {
    return 'Failed Cron run detail is invalid';
  }
  if (value.handoff !== null) {
    const handoffError = cronRunHandoffValidationError(value.handoff);
    if (handoffError) return handoffError;
    if (!isRecord(value.result) || value.result.kind !== 'prompt') return 'Only Prompt runs can be handed off';
  }
  return null;
}

export function cronRunSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Cron run snapshot must be an object';
  if (positiveIntegerValidationError(value.historyRevision, 'Cron history revision')) {
    return positiveIntegerValidationError(value.historyRevision, 'Cron history revision');
  }
  // The truncation flag is optional (the Mock store and fixtures omit it), but a
  // present one must be a boolean so a malformed payload cannot reach the UI.
  if (value.hasMore !== undefined && typeof value.hasMore !== 'boolean') {
    return 'Cron run history truncation flag is invalid';
  }
  const capabilityError = cronRunCapabilitiesValidationError(value.capabilities);
  if (capabilityError) return capabilityError;
  const filterError = cronRunFilterValidationError(value.filter);
  if (filterError) return filterError;
  const typedFilter = value.filter as CronRunFilter;
  if (!Array.isArray(value.runs)) return 'Cron run history is invalid';
  const ids = new Set<string>();
  let previous: CronRun | null = null;
  for (const run of value.runs) {
    const error = cronRunValidationError(run);
    if (error) return error;
    const typedRun = run as CronRun;
    if (ids.has(typedRun.id)) return 'Cron run IDs must be unique';
    if (typedFilter.taskId !== null && typedRun.taskId !== typedFilter.taskId) {
      return 'Cron run history task filter does not match';
    }
    if (typedFilter.status !== null && typedRun.status !== typedFilter.status) {
      return 'Cron run history status filter does not match';
    }
    if (previous
      && (previous.completedAt.localeCompare(typedRun.completedAt) < 0
        || (previous.completedAt === typedRun.completedAt && previous.id.localeCompare(typedRun.id) < 0))) {
      return 'Cron run history order is invalid';
    }
    ids.add(typedRun.id);
    previous = typedRun;
  }
  return null;
}

export function cronRunFilterValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Cron run filter is invalid';
  if (value.taskId !== null && cronIdValidationError(value.taskId, 'Cron task ID')) return 'Cron run filter task is invalid';
  if (value.status !== null && !CRON_RUN_STATUSES.includes(value.status as CronRunStatus)) return 'Cron run filter status is invalid';
  return null;
}

export function cronRunMutationResultValidationError(value: unknown): string | null {
  if (!isRecord(value) || (value.action !== 'run' && value.action !== 'retry')) return 'Cron run result action is invalid';
  const runError = cronRunValidationError(value.run);
  if (runError) return runError;
  const taskError = cronTaskSnapshotValidationError(value.taskSnapshot);
  if (taskError) return taskError;
  return cronRunSnapshotValidationError(value.history);
}

export function cronRunHandoffResultValidationError(value: unknown): string | null {
  if (!isRecord(value)
    || typeof value.workspacePath !== 'string'
    || typeof value.conversationId !== 'string'
    || typeof value.messageId !== 'string') {
    return 'Cron handoff result is invalid';
  }
  return cronRunValidationError(value.run)
    ?? cronRunSnapshotValidationError(value.history)
    ?? cronTaskSnapshotValidationError(value.taskSnapshot)
    ?? requiredTextValidationError(value.workspacePath, 'Cron handoff workspace path')
    ?? requiredTextValidationError(value.conversationId, 'Cron handoff conversation ID')
    ?? requiredTextValidationError(value.messageId, 'Cron handoff message ID');
}

export function cronRunCorrespondenceError(
  input: CronRunMutationInput,
  result: CronRunMutationResult,
): string | null {
  if (result.action !== input.action) return 'Cron run result action does not match request';
  if (result.run.taskId !== input.taskId) return 'Cron run result task does not match request';
  if (input.action === 'retry' && result.run.retryOf !== input.originalRunId) return 'Cron retry relation does not match request';
  if (input.action === 'run' && result.run.trigger !== 'manual') return 'Cron run trigger does not match request';
  if (input.action === 'retry' && result.run.trigger !== 'retry') return 'Cron retry trigger does not match request';
  if (!result.taskSnapshot.tasks.some((task) => task.id === input.taskId)) {
    return 'Cron run task is missing from task snapshot';
  }
  const historyRun = result.history.runs.find((run) => run.id === result.run.id);
  if (!historyRun) return 'Cron run is missing from history';
  return historyRun.taskId === result.run.taskId
    && historyRun.status === result.run.status
    && historyRun.trigger === result.run.trigger
    && historyRun.retryOf === result.run.retryOf
    ? null
    : 'Cron run does not match history';
}

export function cronRunHandoffCorrespondenceError(
  input: CronRunHandoffInput,
  result: CronRunHandoffResult,
): string | null {
  if (result.run.id !== input.runId) return 'Cron handoff run does not match request';
  if (result.workspacePath !== input.workspacePath) return 'Cron handoff workspace does not match request';
  if (input.conversationId !== null && result.conversationId !== input.conversationId) {
    return 'Cron handoff conversation does not match request';
  }
  if (result.run.handoff?.conversationId !== result.conversationId) return 'Cron handoff conversation does not match result';
  if (result.run.handoff?.messageId !== result.messageId) return 'Cron handoff message does not match result';
  if (!result.history.runs.some((run) => run.id === input.runId)) return 'Cron handoff run is missing from history';
  return null;
}

export function projectCronRunOutcome(
  kind: CronTaskKind,
  timestamp: string,
  durationMs: number,
): Pick<CronRun, 'status' | 'logs' | 'result' | 'failure'> {
  const acceptedLog = (message: string, level: CronRunLogLevel = 'info'): CronRunLog => ({
    timestamp,
    level,
    message,
  });
  switch (kind) {
    case 'bash':
      return {
        status: 'succeeded',
        logs: [acceptedLog('Mock Bash action completed without host execution.')],
        result: { kind: 'bash', exitCode: 0, summary: `Mock Bash action completed in ${durationMs} ms.` },
        failure: null,
      };
    case 'http':
      return {
        status: 'failed',
        logs: [acceptedLog('Mock HTTP action failed without network access.', 'warn')],
        result: null,
        failure: {
          code: 'SIMULATED_HTTP_FAILURE',
          message: 'The Mock HTTP action was rejected without contacting the configured endpoint.',
          retryable: true,
        },
      };
    case 'prompt':
      return {
        status: 'succeeded',
        logs: [acceptedLog('Mock Prompt action is ready for conversation handoff.')],
        result: {
          kind: 'prompt',
          handoffAvailable: true,
          summary: 'Prompt accepted by the Mock runtime; assistant execution remains disabled.',
        },
        failure: null,
      };
  }
}

function validatedRunInput(input: CronRunMutationInput): CronRunMutationInput {
  const error = cronRunInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return cloneCronRunMutationInput(input);
}

function cronRunLogValidationError(value: unknown): string | null {
  if (!isRecord(value)
    || !enumValue(CRON_RUN_LOG_LEVELS, value.level)
    || typeof value.message !== 'string'
    || value.message.length === 0
    || value.message.length > CRON_RUN_BOUNDS.logMessage
    || isoTimestampValidationError(value.timestamp, 'Cron run log timestamp')) {
    return 'Cron run log is invalid';
  }
  return null;
}

function cronRunResultValidationError(value: unknown): string | null {
  if (!isRecord(value) || !enumValue(['bash', 'http', 'prompt'] as const, value.kind)) return 'Cron run result is invalid';
  if (typeof value.summary !== 'string' || value.summary.length === 0 || value.summary.length > CRON_RUN_BOUNDS.resultSummary) {
    return 'Cron run result summary is invalid';
  }
  switch (value.kind) {
    case 'bash':
      return value.exitCode === 0 ? null : 'Cron Bash result is invalid';
    case 'http':
      return value.statusCode === 503 ? null : 'Cron HTTP result is invalid';
    case 'prompt':
      return typeof value.handoffAvailable === 'boolean' ? null : 'Cron Prompt result is invalid';
  }
}

function cronRunFailureValidationError(value: unknown): string | null {
  if (!isRecord(value)
    || !enumValue(CRON_RUN_FAILURE_CODES, value.code)
    || typeof value.message !== 'string'
    || value.message.length === 0
    || value.message.length > CRON_RUN_BOUNDS.failureMessage
    || typeof value.retryable !== 'boolean') {
    return 'Cron run failure is invalid';
  }
  return null;
}

function cronRunHandoffValidationError(value: unknown): string | null {
  if (!isRecord(value)
    || requiredTextValidationError(value.workspacePath, 'Cron handoff workspace path')
    || cronIdValidationError(value.conversationId, 'Cron handoff conversation ID')
    || cronIdValidationError(value.messageId, 'Cron handoff message ID')
    || isoTimestampValidationError(value.acceptedAt, 'Cron handoff timestamp')) {
    return 'Cron run handoff is invalid';
  }
  return null;
}

function cronRunCapabilitiesValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Cron run capabilities are invalid';
  if ((value.adapter !== 'mock-scenario' && value.adapter !== 'tauri')
    || (value.persistence !== 'session-only' && value.persistence !== 'config')) {
    return 'Cron run capabilities are invalid';
  }
  for (const [key, expected] of Object.entries(CRON_RUN_CAPABILITIES)) {
    if (key === 'adapter' || key === 'persistence') continue;
    if (value[key] !== expected) return 'Cron run capabilities are invalid';
  }
  return null;
}

function enumValidationError<T extends string>(values: readonly T[], value: unknown, label: string): string | null {
  return enumValue(values, value) ? null : `${label} is invalid`;
}

function enumValue<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && values.includes(value as T);
}

function cronIdValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,99}$/u.test(value) ? null : `${label} is invalid`;
}

function requiredTextValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string' && value.trim().length > 0 && value === value.trim() ? null : `${label} is invalid`;
}

function nullableTextValidationError(value: unknown, label: string): string | null {
  return value === null || requiredTextValidationError(value, label) === null ? null : `${label} is invalid`;
}

function positiveIntegerValidationError(value: unknown, label: string): string | null {
  return Number.isInteger(value) && (value as number) > 0 ? null : `${label} must be positive`;
}

function nonNegativeIntegerValidationError(value: unknown, label: string): string | null {
  return Number.isInteger(value) && (value as number) >= 0 ? null : `${label} must be non-negative`;
}

function isoTimestampValidationError(value: unknown, label: string): string | null {
  if (typeof value !== 'string') return `${label} is invalid`;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString() === value ? null : `${label} is invalid`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
