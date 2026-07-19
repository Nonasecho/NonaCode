import { describe, expect, it, vi } from 'vitest';
import type { PipelineService } from '../../contracts/PipelineService';
import type { PipelineDetail, PipelineSummary } from '../../domain/pipeline';
import { AppError } from '../../shared/types';
import { PipelineController } from './PipelineController';

const pipeline: PipelineSummary = {
  pipelineId: 'pipeline-1',
  cwd: 'D:/work',
  taskSummary: 'Inspect ledger',
  pipelineStatus: 'running',
  createdAt: '2026-07-18T00:00:00.000Z',
  lastStageId: 'intake',
  entryCount: 1,
};

const detail: PipelineDetail = {
  pipeline: {
    pipelineId: pipeline.pipelineId,
    cwd: pipeline.cwd,
    taskSummary: pipeline.taskSummary,
    pipelineStatus: pipeline.pipelineStatus,
    stagesSnapshotJson: null,
    createdAt: pipeline.createdAt,
    finishedAt: null,
  },
  entries: [
    {
      id: 1,
      pipelineId: pipeline.pipelineId,
      stageId: 'intake',
      subagentRunId: null,
      providerId: null,
      model: null,
      startedAt: pipeline.createdAt,
      endedAt: null,
      outcome: 'running',
      summary: null,
      retryCount: 0,
    },
  ],
};

function createService(overrides: Partial<PipelineService> = {}): PipelineService {
  return {
    capabilities: {
      source: 'mock-scenario',
      execution: 'simulated',
      detail: 'full',
      lifecycleMutations: 'deferred',
    },
    queryActive: vi.fn().mockResolvedValue([pipeline]),
    queryDetail: vi.fn().mockResolvedValue(detail),
    create: vi.fn().mockResolvedValue(pipeline),
    ...overrides,
  };
}

describe('PipelineController', () => {
  it('exposes detached adapter-owned capabilities', () => {
    const service = createService();
    const controller = new PipelineController(service);

    const capabilities = controller.getCapabilities();
    expect(capabilities).toEqual(service.capabilities);
    expect(capabilities).not.toBe(service.capabilities);
  });

  it('rejects a create request outside the active workspace', async () => {
    const service = createService();
    const controller = new PipelineController(service);
    controller.setActiveWorkspacePath('D:/work');

    await expect(controller.create({ cwd: 'D:/other', taskSummary: 'Wrong workspace' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    } satisfies Partial<AppError>);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('marks a query stale after the active workspace changes', async () => {
    let resolveQuery!: (value: PipelineSummary[]) => void;
    const query = vi.fn().mockImplementation(
      () => new Promise<PipelineSummary[]>((resolve) => {
        resolveQuery = resolve;
      }),
    );
    const controller = new PipelineController(createService({ queryActive: query }));
    controller.setActiveWorkspacePath('D:/work');
    const pending = controller.refresh('D:/work');

    controller.setActiveWorkspacePath('D:/other');
    resolveQuery([pipeline]);

    await expect(pending).resolves.toBeNull();
  });

  it('ignores an older query failure after a newer refresh starts', async () => {
    let rejectFirst!: (reason: Error) => void;
    const query = vi.fn()
      .mockImplementationOnce(
        () => new Promise<PipelineSummary[]>((_, reject) => {
          rejectFirst = reject;
        }),
      )
      .mockResolvedValueOnce([pipeline]);
    const controller = new PipelineController(createService({ queryActive: query }));
    controller.setActiveWorkspacePath('D:/work');

    const first = controller.refresh('D:/work');
    const second = controller.refresh('D:/work');
    rejectFirst(new Error('late failure'));

    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual([pipeline]);
  });

  it('loads current detail and returns a detached snapshot', async () => {
    const controller = new PipelineController(createService());
    controller.setActiveWorkspacePath('D:/work');

    const result = await controller.loadDetail('pipeline-1');
    expect(result).toEqual(detail);
    expect(result).not.toBe(detail);
    expect(result?.entries[0]).not.toBe(detail.entries[0]);
    expect(controller.getSelectedPipelineId()).toBe('pipeline-1');
  });

  it.each([
    ['returned Pipeline ID', { ...detail, pipeline: { ...detail.pipeline, pipelineId: 'pipeline-other' } }],
    ['entry Pipeline ID', { ...detail, entries: [{ ...detail.entries[0], pipelineId: 'pipeline-other' }] }],
    ['duplicate entry identity', { ...detail, entries: [detail.entries[0], { ...detail.entries[0] }] }],
  ])('rejects invalid detail ownership or identity: %s', async (_case, invalidDetail) => {
    const controller = new PipelineController(createService({ queryDetail: vi.fn().mockResolvedValue(invalidDetail) }));
    controller.setActiveWorkspacePath('D:/work');

    await expect(controller.loadDetail('pipeline-1')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('preserves service entry order without assuming IDs are globally monotonic', async () => {
    const serviceOrderedDetail: PipelineDetail = {
      ...detail,
      entries: [
        { ...detail.entries[0], id: 9, startedAt: '2026-07-18T00:00:00.000Z' },
        { ...detail.entries[0], id: 4, stageId: 'design', startedAt: '2026-07-18T00:01:00.000Z' },
      ],
    };
    const controller = new PipelineController(createService({
      queryDetail: vi.fn().mockResolvedValue(serviceOrderedDetail),
    }));
    controller.setActiveWorkspacePath('D:/work');

    await expect(controller.loadDetail('pipeline-1')).resolves.toMatchObject({
      entries: [{ id: 9, stageId: 'intake' }, { id: 4, stageId: 'design' }],
    });
  });

  it('ignores late detail success after rapid selection replacement', async () => {
    let resolveFirst!: (value: PipelineDetail) => void;
    const secondDetail: PipelineDetail = {
      ...detail,
      pipeline: { ...detail.pipeline, pipelineId: 'pipeline-2', taskSummary: 'Second' },
      entries: [{ ...detail.entries[0], pipelineId: 'pipeline-2' }],
    };
    const queryDetail = vi.fn()
      .mockImplementationOnce(() => new Promise<PipelineDetail>((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce(secondDetail);
    const controller = new PipelineController(createService({ queryDetail }));
    controller.setActiveWorkspacePath('D:/work');

    const first = controller.loadDetail('pipeline-1');
    const second = controller.loadDetail('pipeline-2');
    resolveFirst(detail);

    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual(secondDetail);
  });

  it('ignores late detail rejection after a workspace switch', async () => {
    let rejectDetail!: (reason: Error) => void;
    const queryDetail = vi.fn().mockImplementation(
      () => new Promise<PipelineDetail>((_, reject) => { rejectDetail = reject; }),
    );
    const controller = new PipelineController(createService({ queryDetail }));
    controller.setActiveWorkspacePath('D:/work');
    const pending = controller.loadDetail('pipeline-1');

    controller.setActiveWorkspacePath('D:/other');
    rejectDetail(new Error('late detail failure'));

    await expect(pending).resolves.toBeNull();
    expect(controller.getSelectedPipelineId()).toBeNull();
  });

  it('keeps list and detail request epochs independent', async () => {
    let resolveList!: (value: PipelineSummary[]) => void;
    let resolveDetail!: (value: PipelineDetail) => void;
    const controller = new PipelineController(createService({
      queryActive: vi.fn().mockImplementation(() => new Promise<PipelineSummary[]>((resolve) => { resolveList = resolve; })),
      queryDetail: vi.fn().mockImplementation(() => new Promise<PipelineDetail>((resolve) => { resolveDetail = resolve; })),
    }));
    controller.setActiveWorkspacePath('D:/work');

    const listPending = controller.refresh('D:/work');
    const detailPending = controller.loadDetail('pipeline-1');
    resolveList([pipeline]);
    resolveDetail(detail);

    await expect(listPending).resolves.toEqual([pipeline]);
    await expect(detailPending).resolves.toEqual(detail);
  });

  it('returns current workspace results and delegates creation', async () => {
    const service = createService();
    const controller = new PipelineController(service);
    controller.setActiveWorkspacePath('D:/work');

    await expect(controller.refresh('D:/work')).resolves.toEqual([pipeline]);
    await expect(controller.create({ cwd: 'D:/work', taskSummary: 'Inspect ledger' })).resolves.toEqual(pipeline);
    expect(service.create).toHaveBeenCalledWith({ cwd: 'D:/work', taskSummary: 'Inspect ledger' });
  });
});
