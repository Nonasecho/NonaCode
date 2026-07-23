import { describe, expect, it, vi } from 'vitest';

import {
  createCronRunHandoffInput,
  createCronRunInput,
  createCronRunRetryInput,
  type CronRunInput,
} from '../domain/cronRun';
import { createCronTaskTargetInput } from '../domain/cronTask';
import { conversationListInput } from '../domain/conversation';
import { MockChatMessageStore } from '../mocks/chatMessageStore';
import { MockCronTaskStore } from '../mocks/MockCronTaskStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockChatComposerService } from './MockChatComposerService';
import { MockConversationCatalogService } from './MockConversationCatalogService';
import { MockCronRunService } from './MockCronRunService';

const NOW = '2026-07-18T00:00:00.000Z';

describe('MockCronRunService', () => {
  it('commits a deterministic Bash run with finite consumption and operation-only events', async () => {
    const runtime = immediateRuntime();
    const store = new MockCronTaskStore(runtime);
    const service = new MockCronRunService(runtime, store);
    const loaded = await service.load();
    const task = store.read().tasks.find((candidate) => candidate.id === 'cron-workspace-check');
    if (!task) throw new Error('Expected Bash task');

    const result = await service.run(createCronRunInput(task, taskCatalogRevision(store)));

    expect(result.run).toMatchObject({
      taskId: task.id,
      status: 'succeeded',
      trigger: 'manual',
      retryOf: null,
      result: { kind: 'bash', exitCode: 0 },
    });
    expect(result.taskSnapshot.tasks.find((candidate) => candidate.id === task.id)).toMatchObject({
      revision: task.revision + 1,
      remainingRuns: 5,
      enabled: true,
    });
    expect(result.history.historyRevision).toBe(loaded.historyRevision + 1);
    expect(runtime.getEvents()).toEqual(['cronRun.load', 'cronRun.run']);
    expect(JSON.stringify(runtime.getEvents())).not.toContain(task.action.kind === 'bash' ? task.action.script : '');

    result.run.logs[0].message = 'changed detached log';
    expect(store.readRuns().runs[0].logs[0].message).not.toBe('changed detached log');
  });

  it('commits simulated HTTP failures and creates a revision-bound retry relation', async () => {
    const runtime = immediateRuntime();
    const store = new MockCronTaskStore(runtime);
    const service = new MockCronRunService(runtime, store);
    const disabled = store.read().tasks.find((candidate) => candidate.id === 'cron-http-summary');
    if (!disabled) throw new Error('Expected HTTP task');
    const enabledResult = store.completeEnablement(
      store.beginEnablement(
        createCronTaskTargetInput('enable', disabled, taskCatalogRevision(store)),
        'enable-http-service-test',
      ),
      NOW,
      new Date(runtime.now()),
    );
    const enabled = enabledResult.snapshot.tasks.find((candidate) => candidate.id === disabled.id);
    if (!enabled) throw new Error('Expected enabled HTTP task');

    const first = await service.run(createCronRunInput(enabled, enabledResult.snapshot.catalogRevision));
    const current = first.taskSnapshot.tasks.find((candidate) => candidate.id === enabled.id);
    if (!current) throw new Error('Expected current HTTP task');
    const retry = await service.retry(createCronRunRetryInput(
      current,
      first.taskSnapshot.catalogRevision,
      first.run.id,
    ));

    expect(first.run).toMatchObject({
      status: 'failed',
      failure: { code: 'SIMULATED_HTTP_FAILURE', retryable: true },
    });
    expect(retry.run).toMatchObject({
      status: 'failed',
      trigger: 'retry',
      retryOf: first.run.id,
      attempt: first.run.attempt + 1,
    });
    expect(retry.taskSnapshot.tasks.find((candidate) => candidate.id === enabled.id)).toMatchObject({
      revision: enabled.revision,
      remainingRuns: null,
      enabled: true,
    });
    expect(runtime.getEvents()).toEqual(['cronRun.run', 'cronRun.retry']);
  });

  it('hands a Prompt to a normal user message and creates a fixed-title conversation without streaming', async () => {
    const runtime = immediateRuntime();
    const store = new MockCronTaskStore(runtime);
    const messageStore = new MockChatMessageStore();
    const catalog = new MockConversationCatalogService(runtime);
    const composer = new MockChatComposerService(runtime, messageStore);
    const service = new MockCronRunService(runtime, store, catalog, composer);
    const history = await service.load();
    const promptRun = history.runs.find((run) => run.id === 'cron-run-prompt-1');
    if (!promptRun) throw new Error('Expected Prompt run');

    const result = await service.handoff(createCronRunHandoffInput(
      promptRun.id,
      history.historyRevision,
      '/mock/workspace',
      null,
    ));

    expect(result).toMatchObject({
      workspacePath: '/mock/workspace',
      run: { id: promptRun.id, handoff: { conversationId: result.conversationId } },
    });
    expect(messageStore.getMessage('/mock/workspace', result.conversationId, result.messageId)).toMatchObject({
      role: 'user',
      content: 'Review the current workspace changes and summarize unresolved risks.',
    });
    const conversations = await catalog.list(conversationListInput('/mock/workspace', null, 50));
    expect(conversations.activeConversationId).toBe(result.conversationId);
    expect(conversations.items.find((conversation) => conversation.id === result.conversationId)?.title)
      .toBe('Cron Prompt handoff');
    expect(runtime.getEvents()).toEqual([
      'cronRun.load',
      'cronRun.handoff',
      'conversation.create',
      'chatComposer.loadConfiguration',
      'chatComposer.sendMessage',
      'conversation.list',
    ]);
  });

  it('logs no malformed call and rolls back injected run and handoff failures', async () => {
    const runtime = immediateRuntime();
    const store = new MockCronTaskStore(runtime);
    const messageStore = new MockChatMessageStore();
    const service = new MockCronRunService(
      runtime,
      store,
      new MockConversationCatalogService(runtime),
      new MockChatComposerService(runtime, messageStore),
    );
    const task = store.read().tasks.find((candidate) => candidate.id === 'cron-workspace-check');
    if (!task) throw new Error('Expected Bash task');
    const malformed = { ...createCronRunInput(task, 1), taskId: '' } as CronRunInput;
    await expect(service.run(malformed)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(runtime.getEvents()).toEqual([]);

    const taskBefore = store.read();
    const historyBefore = store.readRuns();
    runtime.injectError('cronRun.run', new Error(`private ${task.name}`));
    await expect(service.run(createCronRunInput(task, taskBefore.catalogRevision)))
      .rejects.toMatchObject({ code: 'UNKNOWN_ERROR' });
    expect(store.read()).toEqual(taskBefore);
    expect(store.readRuns()).toEqual(historyBefore);
    expect(store.hasActiveTargetOperation(task.id)).toBe(false);
    expect(JSON.stringify(runtime.getEvents())).not.toContain(task.name);

    runtime.clearError('cronRun.run');
    runtime.injectError('cronRun.handoff', new Error('private Prompt content'));
    const promptRun = historyBefore.runs.find((run) => run.id === 'cron-run-prompt-1');
    if (!promptRun) throw new Error('Expected Prompt run');
    const messageCount = messageStore.listMessages().length;
    await expect(service.handoff(createCronRunHandoffInput(
      promptRun.id,
      historyBefore.historyRevision,
      '/mock/workspace',
      null,
    ))).rejects.toMatchObject({ code: 'UNKNOWN_ERROR' });
    expect(store.readRuns()).toEqual(historyBefore);
    expect(store.hasActiveHandoff(promptRun.id)).toBe(false);
    expect(messageStore.listMessages()).toHaveLength(messageCount);
  });

  it('invalidates a delayed run on reset without consumption or history insertion', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockCronTaskStore(runtime);
    const service = new MockCronRunService(runtime, store);
    const task = store.read().tasks.find((candidate) => candidate.id === 'cron-workspace-check');
    if (!task) throw new Error('Expected Bash task');

    const pending = service.run(createCronRunInput(task, 1));
    service.reset();
    runtime.resolveNext();

    await expect(pending).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(store.read().tasks.find((candidate) => candidate.id === task.id)).toMatchObject({
      revision: 1,
      remainingRuns: 6,
    });
    expect(store.readRuns().runs.some((run) => run.id.startsWith('cron-run-')
      && !['cron-run-prompt-1', 'cron-run-http-1', 'cron-run-bash-1'].includes(run.id))).toBe(false);
  });
});

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

function taskCatalogRevision(store: MockCronTaskStore): number {
  return store.read().catalogRevision;
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return new Date(NOW).getTime(); }
  isoNow(): string { return NOW; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> { return new Promise((resolve) => this.resolvers.push(resolve)); }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  resolveNext(): void { this.resolvers.shift()?.(); }
}
