import { describe, expect, it, vi } from 'vitest';

import {
  createCronTaskCreateInput,
  createCronTaskTargetInput,
  createCronTaskUpdateInput,
  type CronTaskCreateInput,
  type CronTaskDraft,
} from '../domain/cronTask';
import { MockCronTaskStore } from '../mocks/MockCronTaskStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockCronTaskService } from './MockCronTaskService';

const NOW = '2026-07-18T00:00:00.000Z';

function httpDraft(name = 'Service HTTP task'): CronTaskDraft {
  return {
    name,
    description: 'Created through the Mock Cron task service.',
    cronExpression: '10 * * * *',
    remainingRuns: null,
    action: {
      kind: 'http',
      method: 'POST',
      url: 'https://private.invalid/cron',
      headers: [{ name: 'Authorization', value: 'private-service-token' }],
      body: '{"private":true}',
    },
  };
}

describe('MockCronTaskService', () => {
  it('runs complete CRUD and enablement through deterministic operation-only events', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockCronTaskService(runtime);
    const loaded = await service.load();
    const created = await service.create(createCronTaskCreateInput(loaded.catalogRevision, httpDraft(), false));
    const createdTask = created.snapshot.tasks.find((task) => task.id === created.taskId);
    if (!createdTask) throw new Error('Expected created task');
    const updated = await service.update(createCronTaskUpdateInput(createdTask, created.snapshot.catalogRevision, {
      ...httpDraft('Updated HTTP task'),
      remainingRuns: 3,
    }));
    const updatedTask = updated.snapshot.tasks.find((task) => task.id === created.taskId);
    if (!updatedTask) throw new Error('Expected updated task');
    const enabled = await service.enable(createCronTaskTargetInput(
      'enable',
      updatedTask,
      updated.snapshot.catalogRevision,
    ));
    const enabledTask = enabled.snapshot.tasks.find((task) => task.id === created.taskId);
    if (!enabledTask) throw new Error('Expected enabled task');
    const disabled = await service.disable(createCronTaskTargetInput(
      'disable',
      enabledTask,
      enabled.snapshot.catalogRevision,
    ));
    const disabledTask = disabled.snapshot.tasks.find((task) => task.id === created.taskId);
    if (!disabledTask) throw new Error('Expected disabled task');
    const deleted = await service.delete(createCronTaskTargetInput(
      'delete',
      disabledTask,
      disabled.snapshot.catalogRevision,
    ));

    expect(created.taskId).toMatch(/^cron-task-/);
    expect(createdTask.createdAt).toBe(NOW);
    expect(enabledTask).toMatchObject({ enabled: true, nextRunAt: '2026-07-18T00:10:00.000Z' });
    expect(deleted.snapshot.tasks.some((task) => task.id === created.taskId)).toBe(false);
    expect(runtime.getEvents()).toEqual([
      'cronTask.load',
      'cronTask.create',
      'cronTask.update',
      'cronTask.enable',
      'cronTask.disable',
      'cronTask.delete',
    ]);
    const events = JSON.stringify(runtime.getEvents());
    for (const privateValue of [
      'Service HTTP task',
      'https://private.invalid/cron',
      'private-service-token',
      '{"private":true}',
    ]) {
      expect(events).not.toContain(privateValue);
    }
  });

  it('logs no event for malformed input and one event for a business rejection', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockCronTaskService(runtime);
    const malformed = {
      action: 'create',
      expectedCatalogRevision: 1,
      enabled: false,
      draft: { ...httpDraft(), name: '' },
    } as CronTaskCreateInput;
    await expect(service.create(malformed)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(runtime.getEvents()).toEqual([]);

    const exhausted = (await service.load()).tasks.find((task) => task.id === 'cron-prompt-review');
    if (!exhausted) throw new Error('Expected exhausted task');
    await expect(service.enable(createCronTaskTargetInput('enable', exhausted, 1)))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(runtime.getEvents()).toEqual(['cronTask.load', 'cronTask.enable']);
  });

  it('clones authored input before delay and returns detached output', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockCronTaskStore(runtime);
    const service = new MockCronTaskService(runtime, store);
    const input = createCronTaskCreateInput(1, httpDraft('Original task'), false);
    const pending = service.create(input);
    input.draft.name = 'Mutated after call';
    if (input.draft.action.kind !== 'http') throw new Error('Expected HTTP action');
    input.draft.action.url = 'https://mutated.invalid';
    runtime.resolveNext();
    const result = await pending;
    const created = result.snapshot.tasks.find((task) => task.id === result.taskId);
    expect(created).toMatchObject({ name: 'Original task' });
    if (!created || created.action.kind !== 'http') throw new Error('Expected created HTTP task');
    expect(created.action.url).toBe('https://private.invalid/cron');
    created.name = 'Changed detached result';
    expect(store.read().tasks.find((task) => task.id === result.taskId)?.name).toBe('Original task');
  });

  it('rolls back injected failures and invalidates delayed work after reset', async () => {
    const failureRuntime = new ScenarioRuntime();
    vi.spyOn(failureRuntime, 'delay').mockResolvedValue();
    const failureStore = new MockCronTaskStore(failureRuntime);
    const failureService = new MockCronTaskService(failureRuntime, failureStore);
    failureRuntime.injectError('cronTask.create', new Error('private fixture failure'));
    await expect(failureService.create(createCronTaskCreateInput(1, httpDraft(), false)))
      .rejects.toMatchObject({ code: 'UNKNOWN_ERROR', message: 'Cron task operation failed' });
    expect(failureStore.hasActiveMembershipOperation()).toBe(false);
    expect(failureStore.read().tasks).toHaveLength(3);

    failureRuntime.injectError('cronTask.load', new Error('private load failure'));
    await expect(failureService.load())
      .rejects.toMatchObject({ code: 'UNKNOWN_ERROR', message: 'Cron task operation failed' });

    const loadRuntime = new DeferredRuntime();
    const loadService = new MockCronTaskService(loadRuntime);
    const loading = loadService.load();
    loadService.reset();
    loadRuntime.resolveNext();
    await expect(loading).rejects.toThrow('changed during the operation');

    const mutationRuntime = new DeferredRuntime();
    const mutationStore = new MockCronTaskStore(mutationRuntime);
    const mutationService = new MockCronTaskService(mutationRuntime, mutationStore);
    const pending = mutationService.create(createCronTaskCreateInput(1, httpDraft(), false));
    mutationService.reset();
    mutationRuntime.resolveNext();
    await expect(pending).rejects.toThrow('transaction is stale');
    expect(mutationStore.read().tasks).toHaveLength(3);
  });
});

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly errors = new Map<string, Error>();
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return new Date(NOW).getTime(); }
  isoNow(): string { return NOW; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> { return new Promise((resolve) => this.resolvers.push(resolve)); }
  reset(): void {}
  step(): void {}
  injectError(operation: string, error: Error): void { this.errors.set(operation, error); }
  clearError(operation: string): void { this.errors.delete(operation); }
  maybeThrow(operation: string): void { const error = this.errors.get(operation); if (error) throw error; }
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  resolveNext(): void { this.resolvers.shift()?.(); }
}
