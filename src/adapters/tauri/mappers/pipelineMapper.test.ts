import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  createPipelineDetailPayload,
  createPipelineSummaryPayload,
} from '../../../test/tauriPayloadFixtures';
import { mapPipelineDetailIpc, mapPipelineSummaryIpc, mapPipelineSummaryListIpc } from './pipelineMapper';

describe('pipeline IPC mappers', () => {
  it('maps transport fields and omits transport-only JSON from the domain model', () => {
    expect(mapPipelineSummaryIpc(createPipelineSummaryPayload())).toEqual({
      pipelineId: 'pipeline-1',
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
      pipelineStatus: 'running',
      createdAt: '2026-07-18T00:00:00.000Z',
      lastStageId: null,
      entryCount: 2,
    });
  });

  it('maps lists and preserves nullable values', () => {
    expect(mapPipelineSummaryListIpc([createPipelineSummaryPayload()])).toEqual([
      expect.objectContaining({ pipelineId: 'pipeline-1', lastStageId: null }),
    ]);
  });

  it('maps pipeline details and ledger entries', () => {
    expect(mapPipelineDetailIpc(createPipelineDetailPayload())).toEqual({
      pipeline: expect.objectContaining({ pipelineId: 'pipeline-1', pipelineStatus: 'running' }),
      entries: [expect.objectContaining({ stageId: 'intake', outcome: 'running', retryCount: 0 })],
    });
  });

  it.each([
    [{ ...createPipelineSummaryPayload(), entry_count: '2' }, 'entry_count'],
    [{ ...createPipelineSummaryPayload(), last_stage_id: 1 }, 'last_stage_id'],
    [{ ...createPipelineSummaryPayload(), stages_snapshot_json: false }, 'stages_snapshot_json'],
    [{ ...createPipelineSummaryPayload(), pipeline_status: 'not-a-status' }, 'pipeline_status'],
    [{ ...createPipelineSummaryPayload(), pipeline_status: 'intake' }, 'pipeline_status'],
  ])('rejects invalid field types', (payload, field) => {
    expectIpcMapperError(() => mapPipelineSummaryIpc(payload), { context: { field } });
  });

  it('rejects a non-array query response', () => {
    expectIpcMapperError(() => mapPipelineSummaryListIpc(createPipelineSummaryPayload()), {
      context: { context: 'query_active_pipelines', field: 'payload' },
    });
  });

  it('rejects invalid detail entry arrays and nested outcomes', () => {
    const invalidEntries = { ...createPipelineDetailPayload(), entries: {} };
    expectIpcMapperError(() => mapPipelineDetailIpc(invalidEntries), {
      context: { context: 'pipeline detail', field: 'entries' },
    });

    const invalidOutcome = createPipelineDetailPayload();
    invalidOutcome.entries[0].outcome = 'pending';
    expectIpcMapperError(() => mapPipelineDetailIpc(invalidOutcome), {
      context: { context: 'pipeline ledger entry 0', field: 'outcome', value: 'pending' },
    });
  });
});
