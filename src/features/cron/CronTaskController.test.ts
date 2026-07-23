import { describe, expect, it, vi } from 'vitest';

import type { CronTaskService } from '../../contracts/CronTaskService';
import {
  createCronTaskTargetInput,
  createCronTaskUpdateInput,
  type CronTaskMutationResult,
  type CronTaskSnapshot,
} from '../../domain/cronTask';
import { createCronTaskFixture } from '../../mocks/fixtures/cronTaskFixtures';
import { MockCronTaskStore } from '../../mocks/MockCronTaskStore';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockCronTaskService } from '../../services/MockCronTaskService';
import { CronTaskController } from './CronTaskController';

describe('CronTaskController', () => {
  it('validates and detaches current load and mutation results', async () => {
    const runtime = immediateRuntime();
    const store = new MockCronTaskStore(runtime);
    const controller = new CronTaskController(new MockCronTaskService(runtime, store));
    const loaded = await controller.load();
    expect(loaded?.tasks).toHaveLength(3);
    if (!loaded) throw new Error('Expected snapshot');
    loaded.tasks[0].name = 'Changed detached result';
    expect(store.read().tasks.some((task) => task.name === 'Changed detached result')).toBe(false);

    const http = store.read().tasks.find((task) => task.id === 'cron-http-summary');
    if (!http) throw new Error('Expected HTTP task');
    const result = await controller.enable(createCronTaskTargetInput('enable', http, 1));
    expect(result?.snapshot.tasks.find((task) => task.id === http.id)).toMatchObject({ revision: 2, enabled: true });
  });

  it('clones authored input before calling the service', async () => {
    const fixture = createCronTaskFixture();
    const service = serviceStub(fixture);
    let capturedName = '';
    service.update = async (input) => {
      capturedName = input.draft.name;
      return {
        action: 'update' as const,
        taskId: input.taskId,
        snapshot: {
          ...fixture,
          tasks: fixture.tasks.map((task) => task.id === input.taskId
            ? { ...task, ...input.draft, revision: task.revision + 1 }
            : task),
        },
      };
    };
    const task = fixture.tasks[0];
    const input = createCronTaskUpdateInput(task, fixture.catalogRevision, {
      name: 'Original authored update',
      description: null,
      cronExpression: '* * * * *',
      remainingRuns: 2,
      action: { kind: 'prompt', prompt: 'Private prompt', workingDirectory: null },
    });
    const pending = new CronTaskController(service).update(input);
    input.draft.name = 'Mutated after call';
    await pending;
    expect(capturedName).toBe('Original authored update');
  });

  it('rejects malformed current output as IPC data', async () => {
    const fixture = createCronTaskFixture();
    const service = serviceStub(fixture);
    service.load = vi.fn().mockResolvedValue({ ...fixture, catalogRevision: 0 });
    await expect(new CronTaskController(service).load()).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const task = fixture.tasks[0];
    service.disable = vi.fn().mockResolvedValue({
      action: 'enable',
      taskId: task.id,
      snapshot: fixture,
    });
    await expect(new CronTaskController(service).disable(createCronTaskTargetInput('disable', task, 1)))
      .rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('suppresses cancelled load successes and failures', async () => {
    const fixture = createCronTaskFixture();
    let resolveLoad!: (snapshot: CronTaskSnapshot) => void;
    const service = serviceStub(fixture);
    service.load = () => new Promise<CronTaskSnapshot>((resolve) => { resolveLoad = resolve; });
    const controller = new CronTaskController(service);
    const pending = controller.load();
    controller.cancelAll();
    resolveLoad(fixture);
    await expect(pending).resolves.toBeNull();

    let rejectLoad!: (cause: Error) => void;
    service.load = () => new Promise<CronTaskSnapshot>((_resolve, reject) => { rejectLoad = reject; });
    const failure = controller.load();
    controller.cancelLoad();
    rejectLoad(new Error('late private failure'));
    await expect(failure).resolves.toBeNull();
  });

  it('keeps unrelated task epochs independent and replaces same-target work', async () => {
    const fixture = createCronTaskFixture();
    const service = serviceStub(fixture);
    const resolvers: Array<(result: CronTaskMutationResult) => void> = [];
    service.enable = () => new Promise<CronTaskMutationResult>((resolve) => resolvers.push(resolve));
    service.disable = () => new Promise<CronTaskMutationResult>((resolve) => resolvers.push(resolve));
    const controller = new CronTaskController(service);
    const first = fixture.tasks[0];
    const second = fixture.tasks[1];
    const oldSameTarget = controller.disable(createCronTaskTargetInput('disable', first, 1));
    const newSameTarget = controller.disable(createCronTaskTargetInput('disable', first, 1));
    const unrelated = controller.enable(createCronTaskTargetInput('enable', second, 1));
    const disabledFirst = mutationResult(fixture, first.id, false, 'disable');
    const enabledSecond = mutationResult(fixture, second.id, true, 'enable');
    resolvers[0](disabledFirst);
    resolvers[1](disabledFirst);
    resolvers[2](enabledSecond);
    await expect(oldSameTarget).resolves.toBeNull();
    await expect(newSameTarget).resolves.toMatchObject({ action: 'disable' });
    await expect(unrelated).resolves.toMatchObject({ action: 'enable' });
  });
});

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

function serviceStub(fixture: CronTaskSnapshot): CronTaskService {
  return {
    load: vi.fn().mockResolvedValue(fixture),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    enable: vi.fn(),
    disable: vi.fn(),
    reset: vi.fn(),
  };
}

function mutationResult(
  fixture: CronTaskSnapshot,
  taskId: string,
  enabled: boolean,
  action: 'enable' | 'disable',
): CronTaskMutationResult {
  return {
    action,
    taskId,
    snapshot: {
      ...fixture,
      tasks: fixture.tasks.map((task) => task.id === taskId
        ? {
          ...task,
          enabled,
          revision: task.revision + 1,
          nextRunAt: enabled ? '2026-07-18T00:15:00.000Z' : null,
        }
        : task),
    },
  };
}
