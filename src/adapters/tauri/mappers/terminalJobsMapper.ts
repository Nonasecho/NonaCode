import type {
  BackgroundJob,
  BackgroundJobCapabilities,
  BackgroundJobWorkspaceSnapshot,
  ProcessOutputLine,
  TerminalCapabilities,
  TerminalSession,
  TerminalWorkspaceSnapshot,
} from '../../../domain/terminalJobs';
import {
  backgroundJobWorkspaceSnapshotValidationError,
  terminalWorkspaceSnapshotValidationError,
} from '../../../domain/terminalJobs';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectEnum,
  expectNullableNumber,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
} from './validation';

const CAPABILITY_ADAPTERS = ['mock-scenario', 'tauri'] as const;
const SIMULATED_CAPABILITIES = ['simulated'] as const;
const CAPABILITY_PERSISTENCE = ['session-only', 'config'] as const;
const DISABLED_CAPABILITIES = ['disabled'] as const;
const WORKSPACE_CAPABILITIES = ['workspace'] as const;
const OUTPUT_KINDS = ['system', 'input', 'stdout', 'stderr'] as const;
const SESSION_STATUSES = ['running', 'exited', 'failed'] as const;
const JOB_STATUSES = ['running', 'succeeded', 'failed', 'stopped'] as const;

export function mapTerminalSnapshotIpc(value: unknown): TerminalWorkspaceSnapshot {
  const context = 'Terminal snapshot';
  const dto = expectRecord(value, context);
  const result: TerminalWorkspaceSnapshot = {
    workspacePath: expectString(dto, 'workspacePath', context),
    revision: expectNumber(dto, 'revision', context),
    capabilities: mapTerminalCapabilities(expectRecordField(dto, 'capabilities', context)),
    sessions: expectArray(dto, 'sessions', context).map((session, index) =>
      mapSession(session, `${context} session ${index}`)),
  };
  const validationError = terminalWorkspaceSnapshotValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

export function mapBackgroundJobSnapshotIpc(value: unknown): BackgroundJobWorkspaceSnapshot {
  const context = 'Background Job snapshot';
  const dto = expectRecord(value, context);
  const result: BackgroundJobWorkspaceSnapshot = {
    workspacePath: expectString(dto, 'workspacePath', context),
    revision: expectNumber(dto, 'revision', context),
    capabilities: mapBackgroundJobCapabilities(expectRecordField(dto, 'capabilities', context)),
    jobs: expectArray(dto, 'jobs', context).map((job, index) =>
      mapJob(job, `${context} job ${index}`)),
  };
  const validationError = backgroundJobWorkspaceSnapshotValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

function mapTerminalCapabilities(value: unknown): TerminalCapabilities {
  const context = 'Terminal capabilities';
  const dto = expectRecord(value, context);
  return {
    adapter: expectEnum(dto, 'adapter', CAPABILITY_ADAPTERS, context),
    execution: expectEnum(dto, 'execution', SIMULATED_CAPABILITIES, context),
    persistence: expectEnum(dto, 'persistence', CAPABILITY_PERSISTENCE, context),
    hostExecution: expectEnum(dto, 'hostExecution', DISABLED_CAPABILITIES, context),
    scope: expectEnum(dto, 'scope', WORKSPACE_CAPABILITIES, context),
  };
}

function mapBackgroundJobCapabilities(value: unknown): BackgroundJobCapabilities {
  const context = 'Background Job capabilities';
  const dto = expectRecord(value, context);
  return {
    adapter: expectEnum(dto, 'adapter', CAPABILITY_ADAPTERS, context),
    execution: expectEnum(dto, 'execution', SIMULATED_CAPABILITIES, context),
    persistence: expectEnum(dto, 'persistence', CAPABILITY_PERSISTENCE, context),
    hostExecution: expectEnum(dto, 'hostExecution', DISABLED_CAPABILITIES, context),
    scope: expectEnum(dto, 'scope', WORKSPACE_CAPABILITIES, context),
  };
}

function mapSession(value: unknown, context: string): TerminalSession {
  const dto = expectRecord(value, context);
  const session: TerminalSession = {
    id: expectString(dto, 'id', context),
    label: expectString(dto, 'label', context),
    status: expectEnum(dto, 'status', SESSION_STATUSES, context),
    columns: expectNumber(dto, 'columns', context),
    rows: expectNumber(dto, 'rows', context),
    createdAt: expectString(dto, 'createdAt', context),
    updatedAt: expectString(dto, 'updatedAt', context),
    exitedAt: expectNullableString(dto, 'exitedAt', context),
    exitCode: expectNullableNumber(dto, 'exitCode', context),
    lines: expectArray(dto, 'lines', context).map((line, index) =>
      mapOutputLine(line, `${context} line ${index}`)),
  };
  return session;
}

function mapJob(value: unknown, context: string): BackgroundJob {
  const dto = expectRecord(value, context);
  const job: BackgroundJob = {
    id: expectString(dto, 'id', context),
    command: expectString(dto, 'command', context),
    status: expectEnum(dto, 'status', JOB_STATUSES, context),
    createdAt: expectString(dto, 'createdAt', context),
    updatedAt: expectString(dto, 'updatedAt', context),
    finishedAt: expectNullableString(dto, 'finishedAt', context),
    exitCode: expectNullableNumber(dto, 'exitCode', context),
    logs: expectArray(dto, 'logs', context).map((line, index) =>
      mapOutputLine(line, `${context} log ${index}`)),
  };
  return job;
}

function mapOutputLine(value: unknown, context: string): ProcessOutputLine {
  const dto = expectRecord(value, context);
  return {
    sequence: expectNumber(dto, 'sequence', context),
    kind: expectEnum(dto, 'kind', OUTPUT_KINDS, context),
    text: expectString(dto, 'text', context),
    timestamp: expectString(dto, 'timestamp', context),
  };
}

function invalidDomain(context: string, detail: string): never {
  throw new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
