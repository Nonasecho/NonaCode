import type { PipelineSummary } from '../../../domain/pipeline';
import {
  expectNullableString,
  expectValueArray,
  expectNumber,
  expectRecord,
  expectString,
} from './validation';

export function mapPipelineSummaryIpc(value: unknown, index?: number): PipelineSummary {
  const context = index === undefined ? 'pipeline summary' : `pipeline summary ${index}`;
  const dto = expectRecord(value, context);

  const pipelineId = expectString(dto, 'pipeline_id', context);
  const cwd = expectString(dto, 'cwd', context);
  const taskSummary = expectString(dto, 'task_summary', context);
  const pipelineStatus = expectString(dto, 'pipeline_status', context);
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
