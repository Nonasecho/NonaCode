import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockPipelineService } from './MockPipelineService';

describe('MockPipelineService', () => {
  let runtime: ScenarioRuntime;

  beforeEach(() => {
    vi.useFakeTimers();
    runtime = new ScenarioRuntime();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('advertises deterministic Mock detail capability', () => {
    expect(new MockPipelineService(runtime).capabilities).toEqual({
      source: 'mock-scenario',
      execution: 'simulated',
      detail: 'full',
      lifecycleMutations: 'deferred',
    });
  });

  it('loads detached parallel Pipeline summaries and ordered Stage details', async () => {
    const service = new MockPipelineService(runtime);
    const listPending = service.queryActive('/mock/workspace');
    await vi.advanceTimersByTimeAsync(50);
    const list = await listPending;

    expect(list).toHaveLength(3);
    expect(list.map((item) => item.pipelineId)).toEqual([
      'pipeline-mock-review',
      'pipeline-mock-coding',
      'pipeline-mock-dispatched',
    ]);
    expect(list[0]).toMatchObject({ pipelineStatus: 'running', lastStageId: 'review', entryCount: 4 });

    list[0].taskSummary = 'mutated outside service';
    const secondListPending = service.queryActive('/mock/workspace');
    await vi.advanceTimersByTimeAsync(50);
    const secondList = await secondListPending;
    expect(secondList[0].taskSummary).toBe('完善 Pipeline Ledger 只读详情');

    const detailPending = service.queryDetail('pipeline-mock-coding');
    await vi.advanceTimersByTimeAsync(50);
    const detail = await detailPending;
    expect(detail.entries.map((entry) => [entry.stageId, entry.outcome])).toEqual([
      ['intake', 'completed'],
      ['design', 'rejected'],
      ['coding', 'running'],
    ]);
    expect(detail.entries[0]).toMatchObject({ providerId: null, model: null });
    expect(detail.entries[2].summary?.length).toBeGreaterThan(80);

    detail.entries[0].summary = 'mutated outside service';
    const secondDetailPending = service.queryDetail('pipeline-mock-coding');
    await vi.advanceTimersByTimeAsync(50);
    await expect(secondDetailPending).resolves.not.toMatchObject({
      entries: [expect.objectContaining({ summary: 'mutated outside service' })],
    });
  });

  it('keeps workspaces isolated and exposes empty workspace fixtures', async () => {
    const service = new MockPipelineService(runtime);
    const posixPending = service.queryActive('/home/user/projects/posix-project');
    await vi.advanceTimersByTimeAsync(50);
    await expect(posixPending).resolves.toEqual([
      expect.objectContaining({ pipelineId: 'pipeline-posix-intake', pipelineStatus: 'created' }),
    ]);

    const windowsPending = service.queryActive('D:\\code\\WindowsProject');
    await vi.advanceTimersByTimeAsync(50);
    await expect(windowsPending).resolves.toEqual([]);
  });

  it('creates a running intake Pipeline with a matching detail and resets to canonical fixtures', async () => {
    const service = new MockPipelineService(runtime);
    const createPending = service.create({ cwd: '/mock/workspace', taskSummary: 'Created from A01 flow' });
    await vi.advanceTimersByTimeAsync(100);
    const created = await createPending;
    expect(created).toMatchObject({
      pipelineId: 'mock-pipeline-1',
      pipelineStatus: 'running',
      lastStageId: 'intake',
      entryCount: 1,
    });

    const detailPending = service.queryDetail(created.pipelineId);
    await vi.advanceTimersByTimeAsync(50);
    await expect(detailPending).resolves.toMatchObject({
      pipeline: { pipelineId: created.pipelineId, taskSummary: 'Created from A01 flow' },
      entries: [{ pipelineId: created.pipelineId, stageId: 'intake', outcome: 'running' }],
    });

    service.reset();
    const resetPending = service.queryActive('/mock/workspace');
    await vi.advanceTimersByTimeAsync(50);
    const reset = await resetPending;
    expect(reset).toHaveLength(3);
    expect(reset.some((item) => item.pipelineId === created.pipelineId)).toBe(false);
  });

  it('uses runtime error injection for list and detail without mutating fixtures', async () => {
    const service = new MockPipelineService(runtime);
    runtime.injectError('pipeline.queryActive', new Error('list failed'));
    await expect(service.queryActive('/mock/workspace')).rejects.toThrow('list failed');
    runtime.clearError('pipeline.queryActive');
    runtime.injectError('pipeline.queryDetail', new Error('detail failed'));
    await expect(service.queryDetail('pipeline-mock-review')).rejects.toThrow('detail failed');
    expect(runtime.getEvents()).toEqual(['pipeline.queryActive', 'pipeline.queryDetail']);
  });

  it('does not share fixture mutation between service instances', async () => {
    const first = new MockPipelineService(runtime);
    const second = new MockPipelineService(runtime);
    const createdPending = first.create({ cwd: '/mock/workspace', taskSummary: 'First only' });
    await vi.advanceTimersByTimeAsync(100);
    await createdPending;

    const secondListPending = second.queryActive('/mock/workspace');
    await vi.advanceTimersByTimeAsync(50);
    await expect(secondListPending).resolves.toHaveLength(3);
  });
});
