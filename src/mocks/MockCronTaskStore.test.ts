import { describe, expect, it } from 'vitest';

import {
  createCronTaskCreateInput,
  createCronTaskTargetInput,
  createCronTaskUpdateInput,
  type CronTaskDraft,
} from '../domain/cronTask';
import { AppError } from '../shared/types';
import { MockCronTaskStore } from './MockCronTaskStore';
import { ScenarioRuntime } from './scenarioRuntime';

const NOW = '2026-07-18T00:00:00.000Z';

function promptDraft(name = 'Created prompt'): CronTaskDraft {
  return {
    name,
    description: 'A service-owned Prompt configuration.',
    cronExpression: '5 * * * *',
    remainingRuns: null,
    action: {
      kind: 'prompt',
      prompt: 'Summarize the current fixture state.',
      workingDirectory: '/workspace/nona',
    },
  };
}

describe('MockCronTaskStore', () => {
  it('returns detached deterministic snapshots', () => {
    const store = new MockCronTaskStore(new ScenarioRuntime());
    const first = store.read();
    first.tasks[0].name = 'Changed';
    expect(store.read().tasks.some((task) => task.name === 'Changed')).toBe(false);
    expect(store.read()).toMatchObject({
      catalogRevision: 1,
      capabilities: { scheduler: 'simulated', persistence: 'session-only' },
    });
  });

  it('commits create, update, enable, disable, and delete exactly once with scoped revisions', () => {
    const runtime = new ScenarioRuntime();
    const store = new MockCronTaskStore(runtime);
    const createInput = createCronTaskCreateInput(1, promptDraft(), false);
    const created = store.completeCreate(
      store.beginCreate(createInput, 'create-1'),
      'cron-created',
      NOW,
      new Date(runtime.now()),
    );
    expect(created.snapshot.catalogRevision).toBe(2);
    const createdTask = created.snapshot.tasks.find((task) => task.id === 'cron-created');
    if (!createdTask) throw new Error('Expected created task');

    const updateInput = createCronTaskUpdateInput(createdTask, 2, promptDraft('Updated prompt'));
    const updated = store.completeUpdate(
      store.beginUpdate(updateInput, 'update-1'),
      NOW,
      new Date(runtime.now()),
    );
    const updatedTask = updated.snapshot.tasks.find((task) => task.id === 'cron-created');
    expect(updated.snapshot.catalogRevision).toBe(2);
    expect(updatedTask).toMatchObject({ revision: 2, name: 'Updated prompt', enabled: false });
    if (!updatedTask) throw new Error('Expected updated task');

    const enabled = store.completeEnablement(
      store.beginEnablement(createCronTaskTargetInput('enable', updatedTask, 2), 'enable-1'),
      NOW,
      new Date(runtime.now()),
    );
    const enabledTask = enabled.snapshot.tasks.find((task) => task.id === 'cron-created');
    expect(enabledTask).toMatchObject({ revision: 3, enabled: true, nextRunAt: '2026-07-18T00:05:00.000Z' });
    if (!enabledTask) throw new Error('Expected enabled task');

    const disabled = store.completeEnablement(
      store.beginEnablement(createCronTaskTargetInput('disable', enabledTask, 2), 'disable-1'),
      NOW,
      new Date(runtime.now()),
    );
    const disabledTask = disabled.snapshot.tasks.find((task) => task.id === 'cron-created');
    expect(disabledTask).toMatchObject({ revision: 4, enabled: false, nextRunAt: null });
    if (!disabledTask) throw new Error('Expected disabled task');

    const deleted = store.completeDelete(store.beginDelete(
      createCronTaskTargetInput('delete', disabledTask, 2),
      'delete-1',
    ));
    expect(deleted.snapshot.catalogRevision).toBe(3);
    expect(deleted.snapshot.tasks.some((task) => task.id === 'cron-created')).toBe(false);
  });

  it('rejects stale, duplicate, exhausted, and same-target operations without partial state', () => {
    const store = new MockCronTaskStore(new ScenarioRuntime());
    expect(() => store.beginCreate(createCronTaskCreateInput(99, promptDraft(), false), 'create-1'))
      .toThrow('catalog revision is stale');
    expect(() => store.beginCreate(createCronTaskCreateInput(1, promptDraft('Workspace health check'), false), 'create-2'))
      .toThrow('name must be unique');

    const exhausted = store.read().tasks.find((task) => task.id === 'cron-prompt-review');
    if (!exhausted) throw new Error('Expected exhausted task');
    expect(() => store.beginEnablement(createCronTaskTargetInput('enable', exhausted, 1), 'enable-1'))
      .toThrow('Exhausted');

    const enabled = store.read().tasks.find((task) => task.id === 'cron-workspace-check');
    if (!enabled) throw new Error('Expected enabled task');
    const first = store.beginEnablement(createCronTaskTargetInput('disable', enabled, 1), 'disable-1');
    expect(() => store.beginUpdate(createCronTaskUpdateInput(enabled, 1, promptDraft('Other')), 'update-1'))
      .toThrow('target is busy');
    store.rollback(first);
    expect(store.hasActiveTargetOperation(enabled.id)).toBe(false);
    expect(store.read().tasks.find((task) => task.id === enabled.id)).toMatchObject({ revision: 1, enabled: true });
  });

  it('allows unrelated target transactions while serializing membership work', () => {
    const runtime = new ScenarioRuntime();
    const store = new MockCronTaskStore(runtime);
    const bash = store.read().tasks.find((task) => task.id === 'cron-workspace-check');
    const http = store.read().tasks.find((task) => task.id === 'cron-http-summary');
    if (!bash || !http) throw new Error('Expected fixture tasks');

    const update = store.beginUpdate(createCronTaskUpdateInput(bash, 1, {
      ...promptDraft('Converted task'),
      remainingRuns: 2,
    }), 'update-1');
    const enable = store.beginEnablement(createCronTaskTargetInput('enable', http, 1), 'enable-1');
    expect(store.hasActiveTargetOperation(bash.id)).toBe(true);
    expect(store.hasActiveTargetOperation(http.id)).toBe(true);
    store.completeUpdate(update, NOW, new Date(runtime.now()));
    store.completeEnablement(enable, NOW, new Date(runtime.now()));
    expect(store.read().tasks.find((task) => task.id === bash.id)).toMatchObject({ revision: 2 });
    expect(store.read().tasks.find((task) => task.id === http.id)).toMatchObject({ revision: 2, enabled: true });

    const membership = store.beginCreate(createCronTaskCreateInput(1, promptDraft(), false), 'create-1');
    expect(() => store.beginCreate(createCronTaskCreateInput(1, promptDraft('Second create'), false), 'create-2'))
      .toThrow('catalog is busy');
    store.rollback(membership);
  });

  it('invalidates delayed transactions on reset and restores fixtures', () => {
    const runtime = new ScenarioRuntime();
    const store = new MockCronTaskStore(runtime);
    const transaction = store.beginCreate(createCronTaskCreateInput(1, promptDraft(), false), 'create-1');
    store.reset();
    expect(() => store.completeCreate(transaction, 'cron-created', NOW, new Date(runtime.now())))
      .toThrow('transaction is stale');
    expect(store.read()).toMatchObject({ catalogRevision: 1 });
    expect(store.read().tasks).toHaveLength(3);
    expect(store.hasActiveMembershipOperation()).toBe(false);
  });

  it('uses typed AppErrors for missing targets', () => {
    const store = new MockCronTaskStore(new ScenarioRuntime());
    try {
      store.beginDelete({
        action: 'delete',
        taskId: 'cron-missing',
        expectedCatalogRevision: 1,
        expectedTaskRevision: 1,
      }, 'delete-1');
      throw new Error('Expected missing target error');
    } catch (cause) {
      expect(cause).toBeInstanceOf(AppError);
      expect(cause).toMatchObject({ code: 'NOT_FOUND' });
    }
  });
});
