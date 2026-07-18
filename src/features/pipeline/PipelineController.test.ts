import { describe, expect, it, vi } from 'vitest';
import type { PipelineService } from '../../contracts/PipelineService';
import type { PipelineSummary } from '../../domain/pipeline';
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

function createService(overrides: Partial<PipelineService> = {}): PipelineService {
  return {
    queryActive: vi.fn().mockResolvedValue([pipeline]),
    queryDetail: vi.fn(),
    create: vi.fn().mockResolvedValue(pipeline),
    ...overrides,
  };
}

describe('PipelineController', () => {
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

  it('returns current workspace results and delegates creation', async () => {
    const service = createService();
    const controller = new PipelineController(service);
    controller.setActiveWorkspacePath('D:/work');

    await expect(controller.refresh('D:/work')).resolves.toEqual([pipeline]);
    await expect(controller.create({ cwd: 'D:/work', taskSummary: 'Inspect ledger' })).resolves.toEqual(pipeline);
    expect(service.create).toHaveBeenCalledWith({ cwd: 'D:/work', taskSummary: 'Inspect ledger' });
  });
});
