import type {
  CronRun,
  CronRunCapabilities,
  CronRunFailure,
  CronRunFilter,
  CronRunHandoff,
  CronRunHandoffResult,
  CronRunLog,
  CronRunMutationResult,
  CronRunResult,
  CronRunSnapshot,
} from '../../../domain/cronRun';
import {
  CRON_RUN_FAILURE_CODES,
  CRON_RUN_LOG_LEVELS,
  CRON_RUN_STATUSES,
  CRON_RUN_TRIGGERS,
  cronRunHandoffResultValidationError,
  cronRunMutationResultValidationError,
  cronRunSnapshotValidationError,
} from '../../../domain/cronRun';
import { AppError } from '../../../shared/types';
import { mapCronTaskSnapshotIpc } from './cronTaskMapper';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
  type WireRecord,
} from './validation';

const CRON_RUN_RESULT_KINDS = ['bash', 'http', 'prompt'] as const;
const CAPABILITY_ADAPTERS = ['mock-scenario', 'tauri'] as const;
const CAPABILITY_PERSISTENCE = ['session-only', 'config'] as const;
const SIMULATED_CAPABILITIES = ['simulated'] as const;
const DISABLED_CAPABILITIES = ['disabled'] as const;

export function mapCronRunSnapshotIpc(value: unknown): CronRunSnapshot {
  const context = 'cron run snapshot';
  const dto = expectRecord(value, context);
  const snapshot: CronRunSnapshot = {
    historyRevision: expectNumber(dto, 'historyRevision', context),
    capabilities: mapCapabilities(
      expectRecordField(dto, 'capabilities', context),
      `${context} capabilities`,
    ),
    filter: mapFilter(expectRecordField(dto, 'filter', context), `${context} filter`),
    runs: expectArray(dto, 'runs', context).map((run, index) =>
      mapRun(run, `cron run ${index}`)),
    // The bounded history flag is additive and optional in the domain: an absent
    // flag means the history was not truncated.
    hasMore: dto.hasMore === undefined ? false : expectBoolean(dto, 'hasMore', context),
  };
  const validationError = cronRunSnapshotValidationError(snapshot);
  if (validationError) throw invalidDomain(context, validationError);
  return snapshot;
}

export function mapCronRunMutationResultIpc(value: unknown): CronRunMutationResult {
  const context = 'cron run mutation result';
  const dto = expectRecord(value, context);
  const result: CronRunMutationResult = {
    action: expectEnum(dto, 'action', ['run', 'retry'] as const, context),
    run: mapRun(expectRecordField(dto, 'run', context), `${context} run`),
    taskSnapshot: mapCronTaskSnapshotIpc(expectRecordField(dto, 'taskSnapshot', context)),
    history: mapCronRunSnapshotIpc(expectRecordField(dto, 'history', context)),
  };
  const validationError = cronRunMutationResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

export function mapCronRunHandoffResultIpc(value: unknown): CronRunHandoffResult {
  const context = 'cron run handoff result';
  const dto = expectRecord(value, context);
  const result: CronRunHandoffResult = {
    run: mapRun(expectRecordField(dto, 'run', context), `${context} run`),
    history: mapCronRunSnapshotIpc(expectRecordField(dto, 'history', context)),
    taskSnapshot: mapCronTaskSnapshotIpc(expectRecordField(dto, 'taskSnapshot', context)),
    workspacePath: expectString(dto, 'workspacePath', context),
    conversationId: expectString(dto, 'conversationId', context),
    messageId: expectString(dto, 'messageId', context),
  };
  const validationError = cronRunHandoffResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

function mapCapabilities(value: unknown, context: string): CronRunCapabilities {
  const dto = expectRecord(value, context);
  return {
    adapter: expectEnum(dto, 'adapter', CAPABILITY_ADAPTERS, context),
    persistence: expectEnum(dto, 'persistence', CAPABILITY_PERSISTENCE, context),
    execution: expectEnum(dto, 'execution', SIMULATED_CAPABILITIES, context),
    logs: expectEnum(dto, 'logs', SIMULATED_CAPABILITIES, context),
    results: expectEnum(dto, 'results', SIMULATED_CAPABILITIES, context),
    retry: expectEnum(dto, 'retry', SIMULATED_CAPABILITIES, context),
    promptHandoff: expectEnum(dto, 'promptHandoff', SIMULATED_CAPABILITIES, context),
    hostExecution: expectEnum(dto, 'hostExecution', DISABLED_CAPABILITIES, context),
    networkAccess: expectEnum(dto, 'networkAccess', DISABLED_CAPABILITIES, context),
    modelExecution: expectEnum(dto, 'modelExecution', DISABLED_CAPABILITIES, context),
  };
}

function mapFilter(value: unknown, context: string): CronRunFilter {
  const dto = expectRecord(value, context);
  return {
    taskId: expectNullableString(dto, 'taskId', context),
    status: expectNullableEnum(dto, 'status', CRON_RUN_STATUSES, context),
  };
}

function mapRun(value: unknown, context: string): CronRun {
  const dto = expectRecord(value, context);
  const result = expectNullableRecord(dto, 'result', context);
  const failure = expectNullableRecord(dto, 'failure', context);
  const handoff = expectNullableRecord(dto, 'handoff', context);
  const run: CronRun = {
    id: expectString(dto, 'id', context),
    taskId: expectString(dto, 'taskId', context),
    taskRevision: expectNumber(dto, 'taskRevision', context),
    attempt: expectNumber(dto, 'attempt', context),
    trigger: expectEnum(dto, 'trigger', CRON_RUN_TRIGGERS, context),
    retryOf: expectNullableString(dto, 'retryOf', context),
    status: expectEnum(dto, 'status', CRON_RUN_STATUSES, context),
    startedAt: expectString(dto, 'startedAt', context),
    completedAt: expectString(dto, 'completedAt', context),
    durationMs: expectNumber(dto, 'durationMs', context),
    logs: expectArray(dto, 'logs', context).map((log, index) =>
      mapLog(log, `${context} log ${index}`)),
    result: result === null ? null : mapResult(result, `${context} result`),
    failure: failure === null ? null : mapFailure(failure, `${context} failure`),
    handoff: handoff === null ? null : mapHandoff(handoff, `${context} handoff`),
  };
  return run;
}

function mapLog(value: unknown, context: string): CronRunLog {
  const dto = expectRecord(value, context);
  return {
    timestamp: expectString(dto, 'timestamp', context),
    level: expectEnum(dto, 'level', CRON_RUN_LOG_LEVELS, context),
    message: expectString(dto, 'message', context),
  };
}

function mapResult(value: WireRecord, context: string): CronRunResult {
  const kind = expectEnum(value, 'kind', CRON_RUN_RESULT_KINDS, context);
  const summary = expectString(value, 'summary', context);
  switch (kind) {
    case 'bash':
      // The domain validator requires exitCode === 0, so a corrupt wire value
      // is rejected by cronRunValidationError after mapping.
      return { kind, exitCode: expectNumber(value, 'exitCode', context) as 0, summary };
    case 'http':
      return { kind, statusCode: expectNumber(value, 'statusCode', context) as 503, summary };
    case 'prompt':
      return { kind, handoffAvailable: expectBoolean(value, 'handoffAvailable', context), summary };
  }
}

function mapFailure(value: WireRecord, context: string): CronRunFailure {
  return {
    code: expectEnum(value, 'code', CRON_RUN_FAILURE_CODES, context),
    message: expectString(value, 'message', context),
    retryable: expectBoolean(value, 'retryable', context),
  };
}

function mapHandoff(value: WireRecord, context: string): CronRunHandoff {
  return {
    workspacePath: expectString(value, 'workspacePath', context),
    conversationId: expectString(value, 'conversationId', context),
    messageId: expectString(value, 'messageId', context),
    acceptedAt: expectString(value, 'acceptedAt', context),
  };
}

function expectNullableRecord(
  record: WireRecord,
  key: string,
  context: string,
): WireRecord | null {
  let descriptor: PropertyDescriptor | undefined;
  try {
    descriptor = Object.getOwnPropertyDescriptor(record, key);
  } catch {
    throw invalidRecord(context, key);
  }
  if (!descriptor || !('value' in descriptor)) throw invalidRecord(context, key);
  if (descriptor.value === null) return null;
  return expectRecord(descriptor.value, `${context} ${key}`);
}

function expectNullableEnum<T extends string>(
  record: WireRecord,
  key: string,
  values: readonly T[],
  context: string,
): T | null {
  let descriptor: PropertyDescriptor | undefined;
  try {
    descriptor = Object.getOwnPropertyDescriptor(record, key);
  } catch {
    throw invalidRecord(context, key);
  }
  if (!descriptor || !('value' in descriptor)) throw invalidRecord(context, key);
  if (descriptor.value === null) return null;
  return expectEnum(record, key, values, context);
}

function invalidRecord(context: string, key: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload: ${key} must be present`, {
    context,
    field: key,
  });
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
