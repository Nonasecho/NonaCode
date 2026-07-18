import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/types';
import { mapPipelineDetailIpc, mapPipelineSummaryIpc, mapPipelineSummaryListIpc } from './pipelineMapper';

const validPipelinePayload = {
  pipeline_id: 'pipeline-1',
  cwd: 'D:/code/NonaCode',
  task_summary: 'Map transport contracts',
  pipeline_status: 'running',
  stages_snapshot_json: null,
  created_at: '2026-07-18T00:00:00.000Z',
  finished_at: null,
  last_stage_id: null,
  last_model: null,
  last_outcome: null,
  last_started_at: null,
  entry_count: 2,
};

describe('pipeline IPC mappers', () => {
  it('maps transport fields and omits transport-only JSON from the domain model', () => {
    expect(mapPipelineSummaryIpc(validPipelinePayload)).toEqual({
      pipelineId: 'pipeline-1',
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map transport contracts',
      pipelineStatus: 'running',
      createdAt: '2026-07-18T00:00:00.000Z',
      lastStageId: null,
      entryCount: 2,
    });
  });

  it('maps lists and preserves nullable values', () => {
    expect(mapPipelineSummaryListIpc([validPipelinePayload])).toEqual([
      expect.objectContaining({ pipelineId: 'pipeline-1', lastStageId: null }),
    ]);
  });

  it('maps pipeline details and ledger entries', () => {
    expect(mapPipelineDetailIpc({
      pipeline: {
        pipeline_id: 'pipeline-1',
        cwd: 'D:/code/NonaCode',
        task_summary: 'Map transport contracts',
        pipeline_status: 'running',
        stages_snapshot_json: null,
        created_at: '2026-07-18T00:00:00.000Z',
        finished_at: null,
      },
      entries: [{
        id: 1,
        pipeline_id: 'pipeline-1',
        stage_id: 'intake',
        subagent_run_id: null,
        provider_id: null,
        model: null,
        started_at: '2026-07-18T00:00:01.000Z',
        ended_at: null,
        outcome: 'running',
        summary: null,
        retry_count: 0,
      }],
    })).toEqual({
      pipeline: expect.objectContaining({ pipelineId: 'pipeline-1', pipelineStatus: 'running' }),
      entries: [expect.objectContaining({ stageId: 'intake', outcome: 'running', retryCount: 0 })],
    });
  });

  it.each([
    [{ ...validPipelinePayload, entry_count: '2' }],
    [{ ...validPipelinePayload, last_stage_id: 1 }],
    [{ ...validPipelinePayload, stages_snapshot_json: false }],
    [{ ...validPipelinePayload, pipeline_status: 'not-a-status' }],
    [{ ...validPipelinePayload, pipeline_status: 'intake' }],
  ])('rejects invalid field types', (payload) => {
    expect(() => mapPipelineSummaryIpc(payload)).toThrowError(AppError);
  });

  it('rejects a non-array query response', () => {
    expect(() => mapPipelineSummaryListIpc(validPipelinePayload)).toThrowError(AppError);
  });
});
