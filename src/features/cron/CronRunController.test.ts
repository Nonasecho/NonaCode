import { describe, expect, it, vi } from 'vitest';

import type { CronRunService } from '../../contracts/CronRunService';
import {
  createCronRunHandoffInput,
  createCronRunInput,
  type CronRunHandoffResult,
  type CronRunMutationResult,
  type CronRunSnapshot,
} from '../../domain/cronRun';
import { createCronRunFixture } from '../../mocks/fixtures/cronRunFixtures';
import { createCronTaskFixture } from '../../mocks/fixtures/cronTaskFixtures';
import { MockCronTaskStore } from '../../mocks/MockCronTaskStore';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockCronRunService } from '../../services/MockCronRunService';
import { CronRunController } from './CronRunController';

describe('CronRunController', () => {
  it('validates and detaches current run history and mutation results', async () => {
    const runtime = immediateRuntime();
    const store = new MockCronTaskStore(runtime);
    const service = new MockCronRunService(runtime, store);
    const controller = new CronRunController(service);
    const loaded = await controller.load();
    expect(loaded?.runs).toHaveLength(3);
    if (!loaded) throw new Error('Expected history');
    loaded.runs[0].logs[0].message = 'changed detached history';
    expect(store.readRuns().runs[0].logs[0].message).not.toBe('changed detached history');

    const task = store.read().tasks.find((candidate) => candidate.id === 'cron-workspace-check');
    if (!task) throw new Error('Expected Bash task');
    const result = await controller.run(createCronRunInput(task, 1));
    expect(result?.run).toMatchObject({ taskId: task.id, status: 'succeeded' });
    result!.run.logs[0].message = 'changed detached result';
    expect(store.readRuns().runs[0].logs[0].message).not.toBe('changed detached result');
  });

  it('rejects malformed filtered history and mutation correspondence as IPC errors', async () => {
    const fixture = createCronRunFixture();
    const service = serviceStub(fixture);
    service.load = vi.fn().mockResolvedValue({
      ...fixture,
      filter: { taskId: null, status: 'failed' },
    });
    await expect(new CronRunController(service).load(null, 'failed'))
      .rejects.toMatchObject({ code: 'IPC_ERROR' });

    const task = createCronTaskFixture().tasks[0];
    const input = createCronRunInput(task, 1);
    service.run = vi.fn().mockResolvedValue({
      action: 'retry',
      run: fixture.runs[2],
      taskSnapshot: createCronTaskFixture(),
      history: fixture,
    } satisfies CronRunMutationResult);
    await expect(new CronRunController(service).run(input)).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('suppresses stale same-task completions while preserving the newest run', async () => {
    const fixture = createCronRunFixture();
    const task = createCronTaskFixture().tasks[0];
    const service = serviceStub(fixture);
    const resolvers: Array<(result: CronRunMutationResult) => void> = [];
    service.run = vi.fn().mockImplementation(
      () => new Promise<CronRunMutationResult>((resolve) => resolvers.push(resolve)),
    );
    const controller = new CronRunController(service);
    const first = controller.run(createCronRunInput(task, 1));
    const second = controller.run(createCronRunInput(task, 1));
    resolvers[0](runResult(fixture, task.id));
    resolvers[1](runResult(fixture, task.id));
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toMatchObject({ run: { taskId: task.id } });
  });

  it('suppresses a cancelled Prompt handoff and validates a current receipt', async () => {
    const fixture = createCronRunFixture();
    const service = serviceStub(fixture);
    let resolveHandoff!: (result: CronRunHandoffResult) => void;
    service.handoff = vi.fn().mockImplementation(
      () => new Promise<CronRunHandoffResult>((resolve) => { resolveHandoff = resolve; }),
    );
    const controller = new CronRunController(service);
    const input = createCronRunHandoffInput(
      'cron-run-prompt-1',
      fixture.historyRevision,
      '/mock/workspace',
      null,
    );
    const pending = controller.handoff(input);
    controller.cancelRun(input.runId);
    resolveHandoff(handoffResult());
    await expect(pending).resolves.toBeNull();

    service.handoff = vi.fn().mockResolvedValue(handoffResult());
    await expect(controller.handoff(input)).resolves.toMatchObject({
      conversationId: 'conversation-architecture',
      messageId: 'message-user-handoff',
    });
  });
});

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

function serviceStub(fixture: CronRunSnapshot): CronRunService {
  return {
    load: vi.fn().mockResolvedValue(fixture),
    run: vi.fn(),
    retry: vi.fn(),
    handoff: vi.fn(),
    reset: vi.fn(),
  };
}

function runResult(fixture: CronRunSnapshot, taskId: string): CronRunMutationResult {
  const run = fixture.runs.find((candidate) => candidate.taskId === taskId);
  if (!run) throw new Error('Expected fixture run');
  return {
    action: 'run',
    run: { ...run, logs: run.logs.map((log) => ({ ...log })) },
    taskSnapshot: createCronTaskFixture(),
    history: fixture,
  };
}

function handoffResult(): CronRunHandoffResult {
  const history = createCronRunFixture();
  const prompt = history.runs.find((run) => run.id === 'cron-run-prompt-1');
  if (!prompt) throw new Error('Expected Prompt fixture run');
  const handoff = {
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-architecture',
    messageId: 'message-user-handoff',
    acceptedAt: '2026-07-18T00:00:00.000Z',
  };
  const run = { ...prompt, handoff };
  return {
    run,
    history: {
      ...history,
      historyRevision: 2,
      runs: history.runs.map((candidate) => candidate.id === run.id ? run : candidate),
    },
    taskSnapshot: createCronTaskFixture(),
    workspacePath: '/mock/workspace',
    conversationId: handoff.conversationId,
    messageId: handoff.messageId,
  };
}
