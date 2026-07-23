import { describe, expect, it } from 'vitest';

import {
  createCronTaskCreateInput,
  createCronTaskTargetInput,
  createCronTaskUpdateInput,
  type CronTaskDraft,
} from '../domain/cronTask';
import { createCronRunInput, createCronRunRetryInput } from '../domain/cronRun';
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

  it('commits a run and finite remaining-run consumption atomically', () => {
    const runtime = new ScenarioRuntime();
    const store = new MockCronTaskStore(runtime);
    const task = store.read().tasks.find((candidate) => candidate.id === 'cron-workspace-check');
    if (!task) throw new Error('Expected Bash task');
    const input = createCronRunInput(task, 1);
    const transaction = store.beginRun(input, 'run-operation-1', 'cron-run-new-1', NOW);
    const result = store.completeRun(transaction, NOW, 18);
    const updated = result.taskSnapshot.tasks.find((candidate) => candidate.id === task.id);
    expect(result.run).toMatchObject({ status: 'succeeded', taskId: task.id, attempt: 2 });
    expect(updated).toMatchObject({ remainingRuns: 5, revision: 2, enabled: true });
    expect(result.history.historyRevision).toBe(2);
    expect(store.readRuns().runs[0].id).toBe('cron-run-new-1');
  });

  it('commits the final simulated failure, auto-disables the task, and rejects exhausted retry', () => {
    const runtime = new ScenarioRuntime();
    const store = new MockCronTaskStore(runtime);
    const bash = store.read().tasks.find((candidate) => candidate.id === 'cron-workspace-check');
    if (!bash) throw new Error('Expected Bash task');
    const updated = store.completeUpdate(
      store.beginUpdate(createCronTaskUpdateInput(bash, 1, {
        name: bash.name,
        description: bash.description,
        cronExpression: bash.cronExpression,
        remainingRuns: 1,
        action: {
          kind: 'http',
          method: 'POST',
          url: 'https://fixtures.invalid/final',
          headers: [],
          body: null,
        },
      }), 'prepare-final-run'),
      NOW,
      new Date(runtime.now()),
    );
    const runnable = updated.snapshot.tasks.find((candidate) => candidate.id === bash.id);
    if (!runnable) throw new Error('Expected prepared task');
    const failed = store.completeRun(
      store.beginRun(createCronRunInput(runnable, 1), 'final-run', 'cron-run-final', NOW),
      NOW,
      24,
    );
    const exhausted = failed.taskSnapshot.tasks.find((candidate) => candidate.id === bash.id);
    expect(failed.run.status).toBe('failed');
    expect(exhausted).toMatchObject({ remainingRuns: 0, enabled: false, nextRunAt: null, revision: 3 });
    if (!exhausted) throw new Error('Expected exhausted task');
    const historyBefore = store.readRuns();
    expect(() => store.beginRun(
      createCronRunRetryInput(exhausted, 1, failed.run.id),
      'exhausted-retry',
      'cron-run-exhausted-retry',
      NOW,
    )).toThrow('disabled');
    expect(store.readRuns()).toEqual(historyBefore);
  });

  it('records simulated HTTP failure, retries by relation, and rolls back infrastructure failures', () => {
    const runtime = new ScenarioRuntime();
    const store = new MockCronTaskStore(runtime);
    const http = store.read().tasks.find((candidate) => candidate.id === 'cron-http-summary');
    if (!http) throw new Error('Expected HTTP task');
    const enabled = store.completeEnablement(
      store.beginEnablement(createCronTaskTargetInput('enable', http, 1), 'enable-http'),
      NOW,
      new Date(runtime.now()),
    ).snapshot.tasks.find((candidate) => candidate.id === http.id);
    if (!enabled) throw new Error('Expected enabled HTTP task');
    const firstInput = createCronRunInput(enabled, 1);
    const first = store.completeRun(store.beginRun(firstInput, 'run-http', 'cron-run-http-2', NOW), NOW, 24);
    expect(first.run).toMatchObject({ status: 'failed', failure: { retryable: true } });
    const retryInput = createCronRunRetryInput(
      first.taskSnapshot.tasks.find((candidate) => candidate.id === enabled.id)!,
      1,
      first.run.id,
    );
    const retried = store.completeRun(store.beginRun(retryInput, 'retry-http', 'cron-run-http-3', NOW), NOW, 24);
    expect(retried.run).toMatchObject({ trigger: 'retry', retryOf: first.run.id, status: 'failed', attempt: 3 });

    const current = store.read().tasks.find((candidate) => candidate.id === enabled.id)!;
    const pending = store.beginRun(createCronRunInput(current, 1), 'run-http-failure', 'cron-run-http-4', NOW);
    runtime.injectError('unused', new Error('not used'));
    store.rollbackRun(pending);
    expect(store.readRuns().runs.some((run) => run.id === 'cron-run-http-4')).toBe(false);
    expect(store.read().tasks.find((candidate) => candidate.id === enabled.id)?.remainingRuns).toBeNull();
  });

  it('marks the Prompt fixture as handed off exactly once', () => {
    const store = new MockCronTaskStore(new ScenarioRuntime());
    const transaction = store.beginHandoff({
      action: 'handoff',
      runId: 'cron-run-prompt-1',
      expectedHistoryRevision: 1,
      workspacePath: '/mock/workspace',
      conversationId: null,
    }, 'handoff-1');
    const result = store.completeHandoff(transaction, {
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-architecture',
      messageId: 'message-user-1',
      acceptedAt: NOW,
    });
    expect(result.run.handoff).toMatchObject({ conversationId: 'conversation-architecture' });
    expect(() => store.beginHandoff({
      action: 'handoff',
      runId: 'cron-run-prompt-1',
      expectedHistoryRevision: 2,
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-architecture',
    }, 'handoff-2')).toThrow('already handed off');
  });

  it('rejects a handoff when history changes while the external composition is pending', () => {
    const store = new MockCronTaskStore(new ScenarioRuntime());
    const handoff = store.beginHandoff({
      action: 'handoff',
      runId: 'cron-run-prompt-1',
      expectedHistoryRevision: 1,
      workspacePath: '/mock/workspace',
      conversationId: null,
    }, 'handoff-stale');
    const task = store.read().tasks.find((candidate) => candidate.id === 'cron-workspace-check');
    if (!task) throw new Error('Expected Bash task');
    store.completeRun(
      store.beginRun(createCronRunInput(task, 1), 'parallel-run', 'cron-run-parallel', NOW),
      NOW,
      18,
    );

    expect(() => store.completeHandoff(handoff, {
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-architecture',
      messageId: 'message-user-stale',
      acceptedAt: NOW,
    })).toThrow('history revision is stale');
    store.rollbackHandoff(handoff);
    expect(store.readRuns().runs.find((run) => run.id === 'cron-run-prompt-1')?.handoff).toBeNull();
  });
});
