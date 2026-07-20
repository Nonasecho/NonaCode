import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockHealthService } from './MockHealthService';
import { MockPipelineService } from './MockPipelineService';
import { MockWorkspaceService } from './MockWorkspaceService';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { MockStageWorkflowStore } from '../mocks/MockStageWorkflowStore';
import { MockStageWorkflowService } from './MockStageWorkflowService';
import { MockAgentSettingsStore } from '../mocks/MockAgentSettingsStore';
import { MockExecutionCoordinationStore } from '../mocks/MockExecutionCoordinationStore';
import { MockExecutionCoordinationService } from './MockExecutionCoordinationService';
import { MockTerminalJobsStore } from '../mocks/MockTerminalJobsStore';
import { MockTerminalJobsService } from './MockTerminalJobsService';

describe('Mock service domain contracts', () => {
  let runtime: ScenarioRuntime;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-18T00:00:00.000Z'));
    runtime = new ScenarioRuntime();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('exposes camelCase health data without wire fields', async () => {
    const pending = new MockHealthService(runtime).check();
    await vi.advanceTimersByTimeAsync(100);
    const health = await pending;

    expect(health).toMatchObject({ dataDir: '/mock/data', memoryEntryCount: 0 });
    expect(health).not.toHaveProperty('data_dir');
    expect(health.memoryLimits).not.toHaveProperty('max_body_bytes');
  });

  it('exposes camelCase workspace and pipeline summaries', async () => {
    const workspacePending = new MockWorkspaceService(runtime).list();
    await vi.advanceTimersByTimeAsync(50);
    const workspace = await workspacePending;

    const pipelineService = new MockPipelineService(runtime);
    const pipelinePending = pipelineService.create({
      cwd: workspace.activePath,
      taskSummary: 'Verify domain contract',
    });
    await vi.advanceTimersByTimeAsync(100);
    const pipeline = await pipelinePending;

    expect(workspace.projects[0]).toMatchObject({ lastOpenedAt: '2026-07-18T00:00:00.000Z' });
    expect(pipeline).toMatchObject({
      pipelineId: 'mock-pipeline-1',
      taskSummary: 'Verify domain contract',
      pipelineStatus: 'running',
      lastStageId: 'intake',
    });
    expect(pipeline).not.toHaveProperty('pipeline_id');
    expect(pipeline).not.toHaveProperty('stages_snapshot_json');

    const detailPending = pipelineService.queryDetail(pipeline.pipelineId);
    await vi.advanceTimersByTimeAsync(50);
    await expect(detailPending).resolves.toMatchObject({
      pipeline: { pipelineId: pipeline.pipelineId, taskSummary: 'Verify domain contract' },
      entries: [{ pipelineId: pipeline.pipelineId, stageId: 'intake', outcome: 'running' }],
    });
  });

  it('exposes a workspace-scoped non-executing Stage workflow contract', async () => {
    const providerStore = new MockProviderModelStore(runtime);
    const service = new MockStageWorkflowService(
      runtime,
      new MockStageWorkflowStore(providerStore),
      providerStore,
    );
    const pending = service.loadWorkflow({ workspacePath: '/mock/workspace' });
    await vi.advanceTimersByTimeAsync(45);
    const snapshot = await pending;

    expect(snapshot).toMatchObject({
      workspacePath: '/mock/workspace',
      capabilities: {
        configuration: 'simulated',
        execution: 'unavailable',
        persistence: 'session-only',
        scope: 'workspace',
      },
    });
    expect(snapshot.stages[0]).toMatchObject({ id: 'design', effectiveModelId: 'claude-sonnet' });
    expect(snapshot).not.toHaveProperty('workspace_path');
    expect(snapshot.stages[0]).not.toHaveProperty('effective_model_id');
  });

  it('exposes separate camelCase A07 ports with simulated non-executing capabilities', async () => {
    const providerStore = new MockProviderModelStore(runtime);
    const agentStore = new MockAgentSettingsStore(providerStore);
    const stageStore = new MockStageWorkflowStore(providerStore);
    const service = new MockExecutionCoordinationService(
      runtime,
      new MockExecutionCoordinationStore(),
      agentStore,
      stageStore,
    );
    const pending = Promise.all([
      service.loadPolicy({ workspacePath: '/mock/workspace' }),
      service.loadMessages({ workspacePath: '/mock/workspace' }),
      service.loadTodos({ workspacePath: '/mock/workspace' }),
    ]);
    await vi.advanceTimersByTimeAsync(45);
    const [policy, messages, todos] = await pending;

    expect(policy.capabilities).toMatchObject({
      configuration: 'simulated',
      execution: 'unavailable',
      worktrees: 'unavailable',
      apply: 'unavailable',
      persistence: 'session-only',
    });
    expect(messages.capabilities).toMatchObject({
      delivery: 'simulated',
      execution: 'unavailable',
      persistence: 'session-only',
    });
    expect(todos.capabilities).toMatchObject({
      mutations: 'simulated',
      execution: 'unavailable',
      persistence: 'session-only',
    });
    expect(policy).not.toHaveProperty('workspace_path');
    expect(messages).not.toHaveProperty('agent_catalog_revision');
    expect(todos.items[0]).not.toHaveProperty('created_at');
  });

  it('exposes separate Terminal and Background Job contracts with simulated host-disabled capabilities', async () => {
    const service = new MockTerminalJobsService(runtime, new MockTerminalJobsStore());
    const pending = Promise.all([
      service.loadSessions({ workspacePath: '/mock/workspace' }),
      service.loadJobs({ workspacePath: '/mock/workspace' }),
    ]);
    await vi.advanceTimersByTimeAsync(45);
    const [terminal, jobs] = await pending;
    for (const snapshot of [terminal, jobs]) {
      expect(snapshot.capabilities).toEqual({
        adapter: 'mock-scenario',
        execution: 'simulated',
        persistence: 'session-only',
        hostExecution: 'disabled',
        scope: 'workspace',
      });
      expect(snapshot).not.toHaveProperty('workspace_path');
    }
    expect(terminal.sessions[0]).not.toHaveProperty('exit_code');
    expect(jobs.jobs[0]).not.toHaveProperty('finished_at');
  });

  it('throws injected errors and logs events deterministically', async () => {
    const health = new MockHealthService(runtime);
    runtime.injectError('health.check', new Error('Injected'));

    const pending = health.check();
    await expect(pending).rejects.toThrow('Injected');
    expect(runtime.getEvents()).toEqual(['health.check']);
  });

  it('produces sequential IDs across services', async () => {
    const workspace = new MockWorkspaceService(runtime);

    const add1 = workspace.add('/proj/a');
    await vi.advanceTimersByTimeAsync(100);
    await add1;

    const add2 = workspace.add('/proj/b');
    await vi.advanceTimersByTimeAsync(100);
    await add2;

    const list = await (async () => {
      const pending = workspace.list();
      await vi.advanceTimersByTimeAsync(50);
      return pending;
    })();

    const added = list.projects.filter((p) => p.path === '/proj/a' || p.path === '/proj/b');
    expect(added[0].id).toBe('mock-ws-1');
    expect(added[1].id).toBe('mock-ws-2');
  });

  it('resets runtime state to defaults', () => {
    runtime.step(9999);
    runtime.nextId('test');
    runtime.logEvent('event');

    runtime.reset();

    expect(runtime.now()).toBe(new Date('2026-07-18T00:00:00.000Z').getTime());
    expect(runtime.getEvents()).toEqual([]);
    expect(runtime.nextId('test')).toBe('test-1');
  });
});
