import { describe, expect, it, vi } from 'vitest';
import type { PipelineService } from '../../contracts/PipelineService';
import type {
  PipelineDetail,
  PipelineLifecycleMutationResult,
  PipelineLifecycleSnapshot,
  PipelineSummary,
} from '../../domain/pipeline';
import {
  pipelineLifecycleActionsForPhase,
  pipelineLifecycleMutationInput,
  pipelineLifecycleScopeInput,
} from '../../domain/pipeline';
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

const lifecycle: PipelineLifecycleSnapshot = {
  workspacePath: pipeline.cwd,
  pipelineId: pipeline.pipelineId,
  phase: 'executing',
  revision: 1,
  activeStageId: 'intake',
  availableActions: pipelineLifecycleActionsForPhase('executing'),
  rejectionReason: null,
  appliedAt: null,
};

const lifecycleMutationResult: PipelineLifecycleMutationResult = {
  workspacePath: pipeline.cwd,
  summary: {
    ...pipeline,
    lastStageId: 'design',
    entryCount: 2,
  },
  detail: {
    pipeline: { ...detail.pipeline },
    entries: [
      { ...detail.entries[0], outcome: 'completed', endedAt: '2026-07-18T00:00:01.000Z' },
      {
        ...detail.entries[0],
        id: 2,
        stageId: 'design',
        startedAt: '2026-07-18T00:00:01.000Z',
      },
    ],
  },
  lifecycle: {
    ...lifecycle,
    phase: 'executing',
    revision: 2,
    activeStageId: 'design',
    availableActions: pipelineLifecycleActionsForPhase('executing'),
  },
};

function createService(overrides: Partial<PipelineService> = {}): PipelineService {
  return {
    capabilities: {
      source: 'mock-scenario',
      execution: 'simulated',
      detail: 'full',
      lifecycleMutations: 'simulated',
    },
    queryActive: vi.fn().mockResolvedValue([pipeline]),
    queryDetail: vi.fn().mockResolvedValue(detail),
    queryLifecycle: vi.fn().mockResolvedValue(lifecycle),
    mutateLifecycle: vi.fn().mockResolvedValue(lifecycleMutationResult),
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
    ['returned workspace', { ...detail, pipeline: { ...detail.pipeline, cwd: 'D:/other' } }],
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

  it('loads and validates a detached lifecycle snapshot for the selected Pipeline', async () => {
    const controller = new PipelineController(createService());
    controller.setActiveWorkspacePath('D:/work');

    const result = await controller.loadLifecycle(pipelineLifecycleScopeInput('D:/work', 'pipeline-1'));
    expect(result).toEqual(lifecycle);
    expect(result).not.toBe(lifecycle);
    expect(result?.availableActions).not.toBe(lifecycle.availableActions);
    expect(controller.getSelectedPipelineId()).toBe('pipeline-1');
  });

  it.each([
    ['wrong lifecycle workspace', { ...lifecycle, workspacePath: 'D:/other' }],
    ['wrong lifecycle Pipeline', { ...lifecycle, pipelineId: 'pipeline-other' }],
    ['invalid lifecycle actions', { ...lifecycle, availableActions: ['apply-result'] as const }],
  ])('rejects invalid lifecycle output: %s', async (_case, invalidLifecycle) => {
    const controller = new PipelineController(createService({
      queryLifecycle: vi.fn().mockResolvedValue(invalidLifecycle),
    }));
    controller.setActiveWorkspacePath('D:/work');

    await expect(controller.loadLifecycle(pipelineLifecycleScopeInput('D:/work', 'pipeline-1')))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('applies and detaches a current atomic lifecycle mutation result', async () => {
    const service = createService();
    const controller = new PipelineController(service);
    controller.setActiveWorkspacePath('D:/work');
    await controller.loadLifecycle(pipelineLifecycleScopeInput('D:/work', 'pipeline-1'));
    const input = pipelineLifecycleMutationInput('D:/work', 'pipeline-1', 1, 'complete-stage');

    const result = await controller.mutateLifecycle(input);
    expect(result).toEqual(lifecycleMutationResult);
    expect(result).not.toBe(lifecycleMutationResult);
    expect(result?.detail.entries[0]).not.toBe(lifecycleMutationResult.detail.entries[0]);
    expect(service.mutateLifecycle).toHaveBeenCalledWith(input);
  });

  it('rejects lifecycle mutations outside active scope or with invalid returned data', async () => {
    const service = createService();
    const controller = new PipelineController(service);
    controller.setActiveWorkspacePath('D:/work');
    const input = pipelineLifecycleMutationInput('D:/work', 'pipeline-1', 1, 'complete-stage');

    await expect(controller.mutateLifecycle(input)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(service.mutateLifecycle).not.toHaveBeenCalled();

    await controller.loadLifecycle(pipelineLifecycleScopeInput('D:/work', 'pipeline-1'));
    const invalid = {
      ...lifecycleMutationResult,
      lifecycle: { ...lifecycleMutationResult.lifecycle, revision: 3 },
    };
    const invalidController = new PipelineController(createService({
      mutateLifecycle: vi.fn().mockResolvedValue(invalid),
    }));
    invalidController.setActiveWorkspacePath('D:/work');
    await invalidController.loadLifecycle(pipelineLifecycleScopeInput('D:/work', 'pipeline-1'));
    await expect(invalidController.mutateLifecycle(input)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('suppresses stale lifecycle read and mutation success after selection replacement', async () => {
    let resolveLifecycle!: (value: PipelineLifecycleSnapshot) => void;
    let resolveMutation!: (value: PipelineLifecycleMutationResult) => void;
    const service = createService({
      queryLifecycle: vi.fn()
        .mockImplementationOnce(() => new Promise<PipelineLifecycleSnapshot>((resolve) => { resolveLifecycle = resolve; }))
        .mockResolvedValueOnce({ ...lifecycle, pipelineId: 'pipeline-2' }),
      mutateLifecycle: vi.fn().mockImplementation(
        () => new Promise<PipelineLifecycleMutationResult>((resolve) => { resolveMutation = resolve; }),
      ),
    });
    const controller = new PipelineController(service);
    controller.setActiveWorkspacePath('D:/work');
    const firstRead = controller.loadLifecycle(pipelineLifecycleScopeInput('D:/work', 'pipeline-1'));
    const secondRead = controller.loadLifecycle(pipelineLifecycleScopeInput('D:/work', 'pipeline-2'));
    resolveLifecycle(lifecycle);
    await expect(firstRead).resolves.toBeNull();
    await expect(secondRead).resolves.toMatchObject({ pipelineId: 'pipeline-2' });

    const mutation = controller.mutateLifecycle(pipelineLifecycleMutationInput(
      'D:/work',
      'pipeline-2',
      1,
      'complete-stage',
    ));
    controller.loadLifecycle(pipelineLifecycleScopeInput('D:/work', 'pipeline-1')).catch(() => {});
    resolveMutation({
      ...lifecycleMutationResult,
      summary: { ...lifecycleMutationResult.summary, pipelineId: 'pipeline-2' },
      detail: {
        ...lifecycleMutationResult.detail,
        pipeline: { ...lifecycleMutationResult.detail.pipeline, pipelineId: 'pipeline-2' },
        entries: lifecycleMutationResult.detail.entries.map((entry) => ({ ...entry, pipelineId: 'pipeline-2' })),
      },
      lifecycle: { ...lifecycleMutationResult.lifecycle, pipelineId: 'pipeline-2' },
    });
    await expect(mutation).resolves.toBeNull();
  });

  it('suppresses stale lifecycle read and mutation failures after a workspace replacement', async () => {
    let rejectLifecycle!: (reason: Error) => void;
    let rejectMutation!: (reason: Error) => void;
    const service = createService({
      queryLifecycle: vi.fn()
        .mockResolvedValueOnce(lifecycle)
        .mockImplementationOnce(() => new Promise<PipelineLifecycleSnapshot>((_, reject) => {
          rejectLifecycle = reject;
        })),
      mutateLifecycle: vi.fn().mockImplementation(
        () => new Promise<PipelineLifecycleMutationResult>((_, reject) => {
          rejectMutation = reject;
        }),
      ),
    });
    const controller = new PipelineController(service);
    controller.setActiveWorkspacePath('D:/work');
    await controller.loadLifecycle(pipelineLifecycleScopeInput('D:/work', 'pipeline-1'));

    const read = controller.loadLifecycle(pipelineLifecycleScopeInput('D:/work', 'pipeline-1'));
    const mutation = controller.mutateLifecycle(pipelineLifecycleMutationInput(
      'D:/work',
      'pipeline-1',
      1,
      'complete-stage',
    ));
    controller.setActiveWorkspacePath('D:/other');
    rejectLifecycle(new Error('late lifecycle failure'));
    rejectMutation(new Error('late mutation failure'));

    await expect(read).resolves.toBeNull();
    await expect(mutation).resolves.toBeNull();
  });

  it('keeps list, detail, lifecycle read, and mutation epochs independent', async () => {
    let resolveList!: (value: PipelineSummary[]) => void;
    let resolveDetail!: (value: PipelineDetail) => void;
    let resolveLifecycle!: (value: PipelineLifecycleSnapshot) => void;
    let resolveMutation!: (value: PipelineLifecycleMutationResult) => void;
    const controller = new PipelineController(createService({
      queryActive: vi.fn().mockImplementation(() => new Promise<PipelineSummary[]>((resolve) => { resolveList = resolve; })),
      queryDetail: vi.fn().mockImplementation(() => new Promise<PipelineDetail>((resolve) => { resolveDetail = resolve; })),
      queryLifecycle: vi.fn().mockImplementation(() => new Promise<PipelineLifecycleSnapshot>((resolve) => { resolveLifecycle = resolve; })),
      mutateLifecycle: vi.fn().mockImplementation(() => new Promise<PipelineLifecycleMutationResult>((resolve) => { resolveMutation = resolve; })),
    }));
    controller.setActiveWorkspacePath('D:/work');

    const listPending = controller.refresh('D:/work');
    const detailPending = controller.loadDetail('pipeline-1');
    const lifecyclePending = controller.loadLifecycle(pipelineLifecycleScopeInput('D:/work', 'pipeline-1'));
    const mutationPending = controller.mutateLifecycle(pipelineLifecycleMutationInput(
      'D:/work',
      'pipeline-1',
      1,
      'complete-stage',
    ));
    resolveList([pipeline]);
    resolveDetail(detail);
    resolveLifecycle(lifecycle);
    resolveMutation(lifecycleMutationResult);

    await expect(listPending).resolves.toEqual([pipeline]);
    await expect(detailPending).resolves.toEqual(detail);
    await expect(lifecyclePending).resolves.toEqual(lifecycle);
    await expect(mutationPending).resolves.toEqual(lifecycleMutationResult);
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
