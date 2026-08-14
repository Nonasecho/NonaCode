import type {
  ExecutionApplyPolicy,
  ExecutionIsolationMode,
  ExecutionPolicySnapshot,
  ExecutionPolicyStage,
} from '../../../domain/executionPolicy';
import { executionPolicySnapshotValidationError } from '../../../domain/executionPolicy';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
} from './validation';

const CONFIGURATION_CAPABILITIES = ['simulated'] as const;
const EXECUTION_CAPABILITIES = ['unavailable'] as const;
const WORKTREES_CAPABILITIES = ['unavailable'] as const;
const APPLY_CAPABILITIES = ['unavailable'] as const;
const PERSISTENCE_CAPABILITIES = ['session-only', 'config'] as const;
const SCOPE_CAPABILITIES = ['workspace'] as const;
const ISOLATION_MODES = ['readonly', 'worktree'] as const satisfies readonly ExecutionIsolationMode[];
const APPLY_POLICIES = ['none', 'explicit', 'auto'] as const satisfies readonly ExecutionApplyPolicy[];

export function mapExecutionPolicySnapshotIpc(value: unknown): ExecutionPolicySnapshot {
  const context = 'execution policy snapshot';
  const record = expectRecord(value, context);

  const capabilitiesContext = `${context} capabilities`;
  const capabilitiesRecord = expectRecordField(record, 'capabilities', context);
  const capabilities = {
    configuration: expectEnum(
      capabilitiesRecord,
      'configuration',
      CONFIGURATION_CAPABILITIES,
      capabilitiesContext,
    ),
    execution: expectEnum(capabilitiesRecord, 'execution', EXECUTION_CAPABILITIES, capabilitiesContext),
    worktrees: expectEnum(capabilitiesRecord, 'worktrees', WORKTREES_CAPABILITIES, capabilitiesContext),
    apply: expectEnum(capabilitiesRecord, 'apply', APPLY_CAPABILITIES, capabilitiesContext),
    persistence: expectEnum(capabilitiesRecord, 'persistence', PERSISTENCE_CAPABILITIES, capabilitiesContext),
    scope: expectEnum(capabilitiesRecord, 'scope', SCOPE_CAPABILITIES, capabilitiesContext),
  };

  const stages: ExecutionPolicyStage[] = expectArray(record, 'stages', context).map(
    (stageValue, index) => {
      const stageContext = `${context} stage ${index}`;
      const stageRecord = expectRecord(stageValue, stageContext);
      return {
        stageId: expectString(stageRecord, 'stageId', stageContext),
        mode: expectEnum(stageRecord, 'mode', ISOLATION_MODES, stageContext),
        applyPolicy: expectEnum(stageRecord, 'applyPolicy', APPLY_POLICIES, stageContext),
        allowedOutputPaths: expectArray(stageRecord, 'allowedOutputPaths', stageContext).map(
          (pathValue, pathIndex) => expectAllowedOutputPath(pathValue, stageContext, pathIndex),
        ),
        stageLabel: expectString(stageRecord, 'stageLabel', stageContext),
        stageEnabled: expectBoolean(stageRecord, 'stageEnabled', stageContext),
        stageRequired: expectBoolean(stageRecord, 'stageRequired', stageContext),
      };
    },
  );

  const snapshot: ExecutionPolicySnapshot = {
    workspacePath: expectString(record, 'workspacePath', context),
    revision: expectNumber(record, 'revision', context),
    stageWorkflowRevision: expectNumber(record, 'stageWorkflowRevision', context),
    capabilities,
    stages,
  };

  const error = executionPolicySnapshotValidationError(snapshot);
  if (error) {
    throw invalidDomain(context, error);
  }
  return snapshot;
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}

function expectAllowedOutputPath(value: unknown, context: string, index: number): string {
  if (typeof value !== 'string') {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: allowedOutputPaths must be strings`, {
      context,
      field: `allowedOutputPaths[${index}]`,
      expected: 'a string',
    });
  }
  return value;
}
