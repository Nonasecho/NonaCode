import type {
  PipelineDetail,
  PipelineLedgerEntry,
  PipelineLifecycleAction,
  PipelineLifecycleMutationResult,
  PipelineLifecyclePhase,
  PipelineLifecycleSnapshot,
  PipelineRecord,
  PipelineStageOutcome,
  PipelineStatus,
  PipelineSummary,
} from '../../../domain/pipeline';
import {
  pipelineLifecycleSnapshotValidationError,
} from '../../../domain/pipeline';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectString,
  expectValueArray,
  invalidEnum,
} from './validation';

const TAURI_PIPELINE_STATUSES = [
  'created',
  'dispatched',
  'running',
  'completed',
  'failed',
  'cancelled',
] as const satisfies readonly PipelineStatus[];

const PIPELINE_STAGE_OUTCOMES = ['running', 'completed', 'failed', 'rejected'] as const satisfies readonly PipelineStageOutcome[];

const PIPELINE_LIFECYCLE_PHASES = [
  'idle',
  'executing',
  'reviewing',
  'rejected',
  'retrying',
  'completed',
  'applied',
] as const satisfies readonly PipelineLifecyclePhase[];

const PIPELINE_LIFECYCLE_ACTIONS = [
  'complete-stage',
  'reject-review',
  'retry-stage',
  'apply-result',
] as const satisfies readonly PipelineLifecycleAction[];

export function mapPipelineSummaryIpc(value: unknown, index?: number): PipelineSummary {
  const context = index === undefined ? 'pipeline summary' : `pipeline summary ${index}`;
  const dto = expectRecord(value, context);

  const pipelineId = expectString(dto, 'pipeline_id', context);
  const cwd = expectString(dto, 'cwd', context);
  const taskSummary = expectString(dto, 'task_summary', context);
  const pipelineStatus = expectEnum(dto, 'pipeline_status', TAURI_PIPELINE_STATUSES, context);
  expectNullableString(dto, 'stages_snapshot_json', context);
  const createdAt = expectString(dto, 'created_at', context);
  expectNullableString(dto, 'finished_at', context);
  const lastStageId = expectNullableString(dto, 'last_stage_id', context);
  expectNullableString(dto, 'last_model', context);
  expectNullableString(dto, 'last_outcome', context);
  expectNullableString(dto, 'last_started_at', context);
  const entryCount = expectNumber(dto, 'entry_count', context);

  return {
    pipelineId,
    cwd,
    taskSummary,
    pipelineStatus,
    createdAt,
    lastStageId,
    entryCount,
  };
}

export function mapPipelineSummaryListIpc(value: unknown): PipelineSummary[] {
  return expectValueArray(value, 'query_active_pipelines').map((item, index) => mapPipelineSummaryIpc(item, index));
}

export function mapPipelineRecordIpc(value: unknown, context = 'pipeline record'): PipelineRecord {
  const dto = expectRecord(value, context);
  return {
    pipelineId: expectString(dto, 'pipeline_id', context),
    cwd: expectString(dto, 'cwd', context),
    taskSummary: expectString(dto, 'task_summary', context),
    pipelineStatus: expectEnum(dto, 'pipeline_status', TAURI_PIPELINE_STATUSES, context),
    stagesSnapshotJson: expectNullableString(dto, 'stages_snapshot_json', context),
    createdAt: expectString(dto, 'created_at', context),
    finishedAt: expectNullableString(dto, 'finished_at', context),
  };
}

export function mapPipelineLedgerEntryIpc(value: unknown, index?: number): PipelineLedgerEntry {
  const context = index === undefined ? 'pipeline ledger entry' : `pipeline ledger entry ${index}`;
  const dto = expectRecord(value, context);
  return {
    id: expectNumber(dto, 'id', context),
    pipelineId: expectString(dto, 'pipeline_id', context),
    stageId: expectString(dto, 'stage_id', context),
    subagentRunId: expectNullableString(dto, 'subagent_run_id', context),
    providerId: expectNullableString(dto, 'provider_id', context),
    model: expectNullableString(dto, 'model', context),
    startedAt: expectString(dto, 'started_at', context),
    endedAt: expectNullableString(dto, 'ended_at', context),
    outcome: expectEnum(dto, 'outcome', PIPELINE_STAGE_OUTCOMES, context),
    summary: expectNullableString(dto, 'summary', context),
    retryCount: expectNumber(dto, 'retry_count', context),
  };
}

export function mapPipelineDetailIpc(value: unknown): PipelineDetail {
  const context = 'pipeline detail';
  const dto = expectRecord(value, context);
  return {
    pipeline: mapPipelineRecordIpc(dto.pipeline, `${context} pipeline`),
    entries: expectArray(dto, 'entries', context).map((entry, index) => mapPipelineLedgerEntryIpc(entry, index)),
    // The detail read is bounded, so a true flag reports that older history was
    // dropped. The entries themselves are still chronological and still end on
    // the newest entry.
    hasMore: expectBoolean(dto, 'has_more', context),
  };
}

export function mapPipelineLifecycleSnapshotIpc(value: unknown): PipelineLifecycleSnapshot {
  const context = 'pipeline lifecycle snapshot';
  const dto = expectRecord(value, context);

  const workspacePath = expectString(dto, 'workspacePath', context);
  const pipelineId = expectString(dto, 'pipelineId', context);
  const phase = expectEnum(dto, 'phase', PIPELINE_LIFECYCLE_PHASES, context);
  const revision = expectNumber(dto, 'revision', context);
  const activeStageId = expectNullableString(dto, 'activeStageId', context);
  const availableActions = expectArray(dto, 'availableActions', context).map((item, index) => {
    if (typeof item !== 'string' || !PIPELINE_LIFECYCLE_ACTIONS.includes(item as PipelineLifecycleAction)) {
      return invalidEnum(`${context} availableActions`, `availableActions ${index}`, String(item));
    }
    return item as PipelineLifecycleAction;
  });
  const rejectionReason = expectNullableString(dto, 'rejectionReason', context);
  const appliedAt = expectNullableString(dto, 'appliedAt', context);

  const snapshot: PipelineLifecycleSnapshot = {
    workspacePath,
    pipelineId,
    phase,
    revision,
    activeStageId,
    availableActions,
    rejectionReason,
    appliedAt,
  };
  const error = pipelineLifecycleSnapshotValidationError(snapshot, { workspacePath, pipelineId });
  if (error) throw invalidDomain(context, error);
  return snapshot;
}

export function mapPipelineLifecycleMutationResultIpc(value: unknown): PipelineLifecycleMutationResult {
  const context = 'pipeline lifecycle mutation result';
  const dto = expectRecord(value, context);

  const workspacePath = expectString(dto, 'workspacePath', context);
  const result: PipelineLifecycleMutationResult = {
    workspacePath,
    summary: mapPipelineSummaryIpc(dto.summary),
    detail: mapPipelineDetailIpc(dto.detail),
    lifecycle: mapPipelineLifecycleSnapshotIpc(dto.lifecycle),
  };
  const error = pipelineLifecycleSnapshotValidationError(result.lifecycle, {
    workspacePath,
    pipelineId: result.lifecycle.pipelineId,
  });
  if (error) throw invalidDomain(context, error);
  return result;
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
