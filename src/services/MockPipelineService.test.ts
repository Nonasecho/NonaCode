import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import {
  pipelineLifecycleMutationInput,
  pipelineLifecycleScopeInput,
} from '../domain/pipeline';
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
      lifecycleMutations: 'simulated',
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

    const lifecyclePending = service.queryLifecycle(pipelineLifecycleScopeInput('/mock/workspace', created.pipelineId));
    await vi.advanceTimersByTimeAsync(50);
    await expect(lifecyclePending).resolves.toMatchObject({
      phase: 'executing',
      revision: 1,
      activeStageId: 'intake',
      availableActions: ['complete-stage'],
    });

    service.reset();
    const resetPending = service.queryActive('/mock/workspace');
    await vi.advanceTimersByTimeAsync(50);
    const reset = await resetPending;
    expect(reset).toHaveLength(3);
    expect(reset.some((item) => item.pipelineId === created.pipelineId)).toBe(false);
    const resetLifecyclePending = service.queryLifecycle(pipelineLifecycleScopeInput(
      '/mock/workspace',
      'pipeline-mock-review',
    ));
    await vi.advanceTimersByTimeAsync(50);
    await expect(resetLifecyclePending).resolves.toMatchObject({ phase: 'reviewing', revision: 1 });
  });

  it('runs reject, retry, completion, and Mock apply as one deterministic atomic chain', async () => {
    const service = new MockPipelineService(runtime);
    const workspacePath = '/mock/workspace';
    const pipelineId = 'pipeline-mock-review';
    const scope = pipelineLifecycleScopeInput(workspacePath, pipelineId);

    const initialPending = service.queryLifecycle(scope);
    await vi.advanceTimersByTimeAsync(50);
    const initial = await initialPending;
    expect(initial).toMatchObject({
      phase: 'reviewing',
      revision: 1,
      activeStageId: 'review',
      availableActions: ['complete-stage', 'reject-review'],
    });

    const rejectPending = service.mutateLifecycle(pipelineLifecycleMutationInput(
      workspacePath,
      pipelineId,
      initial.revision,
      'reject-review',
      '请补齐竞态回归并重新提交。',
    ));
    await vi.advanceTimersByTimeAsync(100);
    const rejected = await rejectPending;
    expect(rejected.lifecycle).toMatchObject({
      phase: 'rejected',
      revision: 2,
      rejectionReason: '请补齐竞态回归并重新提交。',
      availableActions: ['retry-stage'],
    });
    expect(rejected.detail.entries.at(-1)).toMatchObject({
      stageId: 'review',
      outcome: 'rejected',
      summary: '请补齐竞态回归并重新提交。',
    });

    const retryPending = service.mutateLifecycle(pipelineLifecycleMutationInput(
      workspacePath,
      pipelineId,
      rejected.lifecycle.revision,
      'retry-stage',
    ));
    await vi.advanceTimersByTimeAsync(100);
    const retrying = await retryPending;
    expect(retrying.lifecycle).toMatchObject({ phase: 'retrying', revision: 3, activeStageId: 'coding' });
    expect(retrying.detail.entries.at(-1)).toMatchObject({
      stageId: 'coding',
      outcome: 'running',
      retryCount: 2,
      summary: '请补齐竞态回归并重新提交。',
    });

    const codingCompletePending = service.mutateLifecycle(pipelineLifecycleMutationInput(
      workspacePath,
      pipelineId,
      retrying.lifecycle.revision,
      'complete-stage',
    ));
    await vi.advanceTimersByTimeAsync(100);
    const reviewing = await codingCompletePending;
    expect(reviewing.lifecycle).toMatchObject({ phase: 'reviewing', revision: 4, activeStageId: 'review' });
    expect(reviewing.detail.entries.at(-1)).toMatchObject({ stageId: 'review', outcome: 'running' });

    const reviewCompletePending = service.mutateLifecycle(pipelineLifecycleMutationInput(
      workspacePath,
      pipelineId,
      reviewing.lifecycle.revision,
      'complete-stage',
    ));
    await vi.advanceTimersByTimeAsync(100);
    const completed = await reviewCompletePending;
    expect(completed.lifecycle).toMatchObject({ phase: 'completed', revision: 5, availableActions: ['apply-result'] });
    expect(completed.detail.pipeline).toMatchObject({ pipelineStatus: 'completed' });
    expect(completed.detail.pipeline.finishedAt).not.toBeNull();

    const applyPending = service.mutateLifecycle(pipelineLifecycleMutationInput(
      workspacePath,
      pipelineId,
      completed.lifecycle.revision,
      'apply-result',
    ));
    await vi.advanceTimersByTimeAsync(100);
    const applied = await applyPending;
    expect(applied.lifecycle).toMatchObject({ phase: 'applied', revision: 6, availableActions: [] });
    expect(applied.lifecycle.appliedAt).not.toBeNull();
    expect(applied.detail.entries.at(-1)).toMatchObject({ stageId: 'apply', outcome: 'completed' });
    expect(applied.detail.entries.at(-1)?.summary).toMatch(/未写入工作空间、Git 或真实 worktree/);
    expect(runtime.getEvents().slice(0, 6)).toEqual([
      'pipeline.queryLifecycle',
      'pipeline.lifecycle.reject-review',
      'pipeline.lifecycle.retry-stage',
      'pipeline.lifecycle.complete-stage',
      'pipeline.lifecycle.complete-stage',
      'pipeline.lifecycle.apply-result',
    ]);

    applied.lifecycle.availableActions.push('apply-result');
    applied.detail.entries.at(-1)!.summary = 'outside mutation';
    const canonicalPending = service.queryLifecycle(scope);
    await vi.advanceTimersByTimeAsync(50);
    await expect(canonicalPending).resolves.toMatchObject({ phase: 'applied', availableActions: [] });
    const detailPending = service.queryDetail(pipelineId);
    await vi.advanceTimersByTimeAsync(50);
    await expect(detailPending).resolves.not.toMatchObject({
      entries: expect.arrayContaining([expect.objectContaining({ summary: 'outside mutation' })]),
    });

    const listPending = service.queryActive(workspacePath);
    await vi.advanceTimersByTimeAsync(50);
    await expect(listPending).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({
        pipelineId,
        pipelineStatus: 'completed',
        lastStageId: 'apply',
        entryCount: applied.detail.entries.length,
      }),
    ]));
  });

  it('rejects invalid lifecycle actions and revisions without changing canonical state', async () => {
    const service = new MockPipelineService(runtime);
    const workspacePath = '/mock/workspace';
    const pipelineId = 'pipeline-mock-review';

    const wrongAction = service.mutateLifecycle(pipelineLifecycleMutationInput(
      workspacePath,
      pipelineId,
      1,
      'retry-stage',
    ));
    const wrongActionAssertion = expect(wrongAction).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(100);
    await wrongActionAssertion;

    const staleRevision = service.mutateLifecycle(pipelineLifecycleMutationInput(
      workspacePath,
      pipelineId,
      2,
      'complete-stage',
    ));
    const staleRevisionAssertion = expect(staleRevision).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(100);
    await staleRevisionAssertion;

    const emptyReason = service.mutateLifecycle({
      ...pipelineLifecycleMutationInput(workspacePath, pipelineId, 1, 'reject-review', 'valid'),
      rejectionReason: '',
    });
    const emptyReasonAssertion = expect(emptyReason).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(100);
    await emptyReasonAssertion;

    const wrongWorkspace = service.queryLifecycle(pipelineLifecycleScopeInput('D:/other', pipelineId));
    const wrongWorkspaceAssertion = expect(wrongWorkspace).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(50);
    await wrongWorkspaceAssertion;

    const lifecyclePending = service.queryLifecycle(pipelineLifecycleScopeInput(workspacePath, pipelineId));
    await vi.advanceTimersByTimeAsync(50);
    await expect(lifecyclePending).resolves.toMatchObject({ phase: 'reviewing', revision: 1 });
  });

  it('uses runtime error injection for list, detail, lifecycle, and mutation without changing state', async () => {
    const service = new MockPipelineService(runtime);
    runtime.injectError('pipeline.queryActive', new Error('list failed'));
    await expect(service.queryActive('/mock/workspace')).rejects.toThrow('list failed');
    runtime.clearError('pipeline.queryActive');
    runtime.injectError('pipeline.queryDetail', new Error('detail failed'));
    await expect(service.queryDetail('pipeline-mock-review')).rejects.toThrow('detail failed');
    runtime.clearError('pipeline.queryDetail');
    runtime.injectError('pipeline.queryLifecycle', new Error('lifecycle failed'));
    await expect(service.queryLifecycle(pipelineLifecycleScopeInput('/mock/workspace', 'pipeline-mock-review')))
      .rejects.toThrow('lifecycle failed');
    runtime.clearError('pipeline.queryLifecycle');
    runtime.injectError('pipeline.lifecycle.reject-review', new Error('reject failed'));
    await expect(service.mutateLifecycle(pipelineLifecycleMutationInput(
      '/mock/workspace',
      'pipeline-mock-review',
      1,
      'reject-review',
      'Retry this review.',
    ))).rejects.toThrow('reject failed');
    expect(runtime.getEvents()).toEqual([
      'pipeline.queryActive',
      'pipeline.queryDetail',
      'pipeline.queryLifecycle',
      'pipeline.lifecycle.reject-review',
    ]);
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

    const firstLifecyclePending = first.queryLifecycle(pipelineLifecycleScopeInput(
      '/mock/workspace',
      'pipeline-mock-review',
    ));
    await vi.advanceTimersByTimeAsync(50);
    const firstLifecycle = await firstLifecyclePending;
    const rejectPending = first.mutateLifecycle(pipelineLifecycleMutationInput(
      '/mock/workspace',
      'pipeline-mock-review',
      firstLifecycle.revision,
      'reject-review',
      'First service only.',
    ));
    await vi.advanceTimersByTimeAsync(100);
    await expect(rejectPending).resolves.toMatchObject({ lifecycle: { phase: 'rejected' } });

    const secondLifecyclePending = second.queryLifecycle(pipelineLifecycleScopeInput(
      '/mock/workspace',
      'pipeline-mock-review',
    ));
    await vi.advanceTimersByTimeAsync(50);
    await expect(secondLifecyclePending).resolves.toMatchObject({ phase: 'reviewing', revision: 1 });
  });
});
