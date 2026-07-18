import type {
  PipelineDetail,
  PipelineLedgerEntry,
  PipelineRecord,
  PipelineStageOutcome,
  PipelineStatus,
  PipelineSummary,
} from '../../../domain/pipeline';
import {
  expectArray,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectString,
  expectValueArray,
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
  };
}
