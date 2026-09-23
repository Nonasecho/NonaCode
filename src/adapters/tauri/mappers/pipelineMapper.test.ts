import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  createPipelineDetailPayload,
  createPipelineLifecycleMutationResultPayload,
  createPipelineLifecycleSnapshotPayload,
  createPipelineSummaryPayload,
} from '../../../test/tauriPayloadFixtures';
import {
  mapPipelineDetailIpc,
  mapPipelineLifecycleMutationResultIpc,
  mapPipelineLifecycleSnapshotIpc,
  mapPipelineSummaryIpc,
  mapPipelineSummaryListIpc,
} from './pipelineMapper';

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
      hasMore: false,
    });
  });

  it('accepts a truncated detail that reports dropped history', () => {
    const mapped = mapPipelineDetailIpc({ ...createPipelineDetailPayload(), has_more: true });

    expect(mapped.hasMore).toBe(true);
    expect(mapped.entries).toHaveLength(1);
  });

  it('rejects a non-boolean detail truncation flag', () => {
    expectIpcMapperError(
      () => mapPipelineDetailIpc({ ...createPipelineDetailPayload(), has_more: 'yes' }),
      { context: { context: 'pipeline detail', field: 'has_more' } },
    );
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

  it('maps lifecycle snapshots and projects detached domain data', () => {
    const snapshot = mapPipelineLifecycleSnapshotIpc(createPipelineLifecycleSnapshotPayload());
    expect(snapshot).toEqual({
      workspacePath: 'D:/code/NonaCode',
      pipelineId: 'pipeline-1',
      phase: 'executing',
      revision: 1,
      activeStageId: 'intake',
      availableActions: ['complete-stage'],
      rejectionReason: null,
      appliedAt: null,
    });

    const reviewing = mapPipelineLifecycleSnapshotIpc(createPipelineLifecycleSnapshotPayload({
      phase: 'reviewing',
      availableActions: ['complete-stage', 'reject-review'],
    }));
    expect(reviewing.availableActions).toEqual(['complete-stage', 'reject-review']);
    reviewing.availableActions.length = 0;
    expect(mapPipelineLifecycleSnapshotIpc(createPipelineLifecycleSnapshotPayload({
      phase: 'reviewing',
      availableActions: ['complete-stage', 'reject-review'],
    })).availableActions).toEqual(['complete-stage', 'reject-review']);
  });

  it('maps atomic lifecycle mutation results with the legacy ledger shape nested', () => {
    const result = mapPipelineLifecycleMutationResultIpc(createPipelineLifecycleMutationResultPayload());
    expect(result).toEqual({
      workspacePath: 'D:/code/NonaCode',
      summary: expect.objectContaining({ pipelineId: 'pipeline-1', entryCount: 1 }),
      detail: expect.objectContaining({
        pipeline: expect.objectContaining({ pipelineId: 'pipeline-1' }),
        entries: [expect.objectContaining({ stageId: 'intake', outcome: 'running' })],
      }),
      lifecycle: expect.objectContaining({ phase: 'executing', revision: 2 }),
    });
  });

  it.each([
    [{ ...createPipelineLifecycleSnapshotPayload(), phase: 'paused' }, 'phase'],
    [{ ...createPipelineLifecycleSnapshotPayload(), revision: '1' }, 'revision'],
    [{ ...createPipelineLifecycleSnapshotPayload(), activeStageId: 1 }, 'activeStageId'],
    [{ ...createPipelineLifecycleSnapshotPayload(), appliedAt: 42 }, 'appliedAt'],
  ])('rejects invalid lifecycle snapshot field types', (payload, field) => {
    expectIpcMapperError(() => mapPipelineLifecycleSnapshotIpc(payload), { context: { field } });
  });

  it('rejects lifecycle actions that do not match the phase', () => {
    expectIpcMapperError(() => mapPipelineLifecycleSnapshotIpc(createPipelineLifecycleSnapshotPayload({
      availableActions: ['retry-stage'],
    })), { context: { detail: /actions do not match its phase/ } });

    const invalidAction = createPipelineLifecycleSnapshotPayload({
      phase: 'reviewing',
      availableActions: ['complete-stage', 'not-an-action'],
    });
    expectIpcMapperError(() => mapPipelineLifecycleSnapshotIpc(invalidAction), {
      context: { context: 'pipeline lifecycle snapshot availableActions', field: 'availableActions 1', value: 'not-an-action' },
    });
  });

  it('rejects lifecycle mutation results whose lifecycle belongs to another workspace', () => {
    expectIpcMapperError(() => mapPipelineLifecycleMutationResultIpc(
      createPipelineLifecycleMutationResultPayload({
        lifecycle: createPipelineLifecycleSnapshotPayload({ workspacePath: 'D:/other' }),
      }),
    ), { context: { detail: /scope does not match the request/ } });
  });
});
