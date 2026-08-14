import type {
  CronHttpHeader,
  CronTask,
  CronTaskAction,
  CronTaskCapabilities,
  CronTaskMutationResult,
  CronTaskSnapshot,
} from '../../../domain/cronTask';
import {
  CRON_TASK_MUTATION_ACTIONS,
  cronTaskMutationResultValidationError,
  cronTaskSnapshotValidationError,
} from '../../../domain/cronTask';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableNumber,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
} from './validation';

const CRON_TASK_KINDS = ['bash', 'http', 'prompt'] as const;
const CRON_HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const CAPABILITY_ADAPTERS = ['mock-scenario', 'tauri'] as const;
const CAPABILITY_PERSISTENCE = ['session-only', 'config'] as const;
const SIMULATED_CAPABILITIES = ['simulated'] as const;
const DISABLED_CAPABILITIES = ['disabled'] as const;

export function mapCronTaskSnapshotIpc(value: unknown): CronTaskSnapshot {
  const context = 'cron task snapshot';
  const dto = expectRecord(value, context);
  const snapshot: CronTaskSnapshot = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    capabilities: mapCapabilities(
      expectRecordField(dto, 'capabilities', context),
      `${context} capabilities`,
    ),
    tasks: expectArray(dto, 'tasks', context).map((task, index) =>
      mapTask(task, `cron task ${index}`)),
  };
  const validationError = cronTaskSnapshotValidationError(snapshot);
  if (validationError) throw invalidDomain(context, validationError);
  return snapshot;
}

export function mapCronTaskMutationResultIpc(value: unknown): CronTaskMutationResult {
  const context = 'cron task mutation result';
  const dto = expectRecord(value, context);
  const result: CronTaskMutationResult = {
    action: expectEnum(dto, 'action', CRON_TASK_MUTATION_ACTIONS, context),
    taskId: expectString(dto, 'taskId', context),
    snapshot: mapCronTaskSnapshotIpc(expectRecordField(dto, 'snapshot', context)),
  };
  const validationError = cronTaskMutationResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

function mapCapabilities(value: unknown, context: string): CronTaskCapabilities {
  const dto = expectRecord(value, context);
  return {
    adapter: expectEnum(dto, 'adapter', CAPABILITY_ADAPTERS, context),
    persistence: expectEnum(dto, 'persistence', CAPABILITY_PERSISTENCE, context),
    scheduler: expectEnum(dto, 'scheduler', SIMULATED_CAPABILITIES, context),
    mutations: expectEnum(dto, 'mutations', SIMULATED_CAPABILITIES, context),
    hostExecution: expectEnum(dto, 'hostExecution', DISABLED_CAPABILITIES, context),
    networkAccess: expectEnum(dto, 'networkAccess', DISABLED_CAPABILITIES, context),
    modelExecution: expectEnum(dto, 'modelExecution', DISABLED_CAPABILITIES, context),
    logs: expectEnum(dto, 'logs', SIMULATED_CAPABILITIES, context),
    results: expectEnum(dto, 'results', SIMULATED_CAPABILITIES, context),
    promptHandoff: expectEnum(dto, 'promptHandoff', SIMULATED_CAPABILITIES, context),
  };
}

function mapTask(value: unknown, context: string): CronTask {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    revision: expectNumber(dto, 'revision', context),
    enabled: expectBoolean(dto, 'enabled', context),
    name: expectString(dto, 'name', context),
    description: expectNullableString(dto, 'description', context),
    cronExpression: expectString(dto, 'cronExpression', context),
    remainingRuns: expectNullableNumber(dto, 'remainingRuns', context),
    nextRunAt: expectNullableString(dto, 'nextRunAt', context),
    createdAt: expectString(dto, 'createdAt', context),
    updatedAt: expectString(dto, 'updatedAt', context),
    action: mapAction(expectRecordField(dto, 'action', context), context),
  };
}

function mapAction(value: unknown, taskContext: string): CronTaskAction {
  const context = `${taskContext} action`;
  const dto = expectRecord(value, context);
  const kind = expectEnum(dto, 'kind', CRON_TASK_KINDS, context);
  switch (kind) {
    case 'bash':
      return {
        kind,
        script: expectString(dto, 'script', context),
        workingDirectory: expectNullableString(dto, 'workingDirectory', context),
      };
    case 'http':
      return {
        kind,
        method: expectEnum(dto, 'method', CRON_HTTP_METHODS, context),
        url: expectString(dto, 'url', context),
        headers: expectArray(dto, 'headers', context).map((header, index) =>
          mapHeader(header, `${context} header ${index}`)),
        body: expectNullableString(dto, 'body', context),
      };
    case 'prompt':
      return {
        kind,
        prompt: expectString(dto, 'prompt', context),
        workingDirectory: expectNullableString(dto, 'workingDirectory', context),
      };
  }
}

function mapHeader(value: unknown, context: string): CronHttpHeader {
  const dto = expectRecord(value, context);
  return {
    name: expectString(dto, 'name', context),
    value: expectString(dto, 'value', context),
  };
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
