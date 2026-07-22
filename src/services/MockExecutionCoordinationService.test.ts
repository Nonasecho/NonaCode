import { describe, expect, it, vi } from 'vitest';
import { MockAgentSettingsStore } from '../mocks/MockAgentSettingsStore';
import { MockExecutionCoordinationStore } from '../mocks/MockExecutionCoordinationStore';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockStageWorkflowStore } from '../mocks/MockStageWorkflowStore';
import { MockExecutionCoordinationService } from './MockExecutionCoordinationService';

function createService(runtime: ScenarioRuntimeLike = new ScenarioRuntime()) {
  const providerStore = new MockProviderModelStore(runtime);
  const agentStore = new MockAgentSettingsStore(providerStore);
  const stageStore = new MockStageWorkflowStore(providerStore);
  const store = new MockExecutionCoordinationStore();
  const service = new MockExecutionCoordinationService(
    runtime,
    store,
    agentStore,
    stageStore,
  );
  return { providerStore, agentStore, stageStore, store, service };
}

describe('MockExecutionCoordinationService', () => {
  it('uses fixed content-free operation keys and deterministic runtime values', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const { service } = createService(runtime);
    let policy = await service.loadPolicy({ workspacePath: '/workspace' });
    const authoredPath = 'private-output/**';
    policy = await service.updateStagePolicy({
      workspacePath: '/workspace',
      expectedRevision: policy.revision,
      expectedStageWorkflowRevision: policy.stageWorkflowRevision,
      stageId: 'coding',
      mode: 'worktree',
      applyPolicy: 'auto',
      allowedOutputPaths: [authoredPath],
    });
    await service.restorePolicyDefaults({
      workspacePath: '/workspace',
      expectedRevision: policy.revision,
      expectedStageWorkflowRevision: policy.stageWorkflowRevision,
    });
    let messages = await service.loadMessages({ workspacePath: '/workspace' });
    const authoredBody = 'Sensitive message body';
    messages = await service.sendMessage({
      workspacePath: '/workspace',
      expectedRevision: messages.revision,
      expectedAgentCatalogRevision: messages.agentCatalogRevision,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      body: authoredBody,
    });
    expect(messages.messages.at(-1)).toMatchObject({
      id: 'message-1',
      sentAt: '2026-07-18T00:00:00.000Z',
      body: authoredBody,
    });
    let todos = await service.loadTodos({ workspacePath: '/workspace' });
    const authoredTitle = 'Sensitive Todo title';
    todos = await service.mutateTodo({
      action: 'create-todo',
      workspacePath: '/workspace',
      expectedRevision: todos.revision,
      title: authoredTitle,
      description: 'Sensitive Todo description',
    });
    expect(todos.items.at(-1)).toMatchObject({
      id: 'todo-2',
      createdAt: '2026-07-18T00:00:00.000Z',
      title: authoredTitle,
    });
    expect(runtime.getEvents()).toEqual([
      'execution-policy.load',
      'execution-policy.update',
      'execution-policy.restore-defaults',
      'message-bus.load',
      'message-bus.send',
      'todo.load',
      'todo.create',
    ]);
    const events = JSON.stringify(runtime.getEvents());
    expect(events).not.toContain('/workspace');
    expect(events).not.toContain(authoredPath);
    expect(events).not.toContain(authoredBody);
    expect(events).not.toContain(authoredTitle);
    expect(runtime.delay).toHaveBeenCalledWith(45);
    expect(runtime.delay).toHaveBeenCalledWith(70);
  });

  it('clones authored inputs before asynchronous delay and returns detached snapshots', async () => {
    const runtime = new DeferredRuntime();
    const { service } = createService(runtime);
    runtime.useImmediateDelay();
    const initial = await service.loadMessages({ workspacePath: '/workspace' });
    runtime.useDeferredDelay();
    const input = {
      workspacePath: '/workspace',
      expectedRevision: initial.revision,
      expectedAgentCatalogRevision: initial.agentCatalogRevision,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      body: 'Original body',
    };
    const pending = service.sendMessage(input);
    input.body = 'Changed after call';
    runtime.resolveDelay();
    const sent = await pending;
    expect(sent.messages.at(-1)?.body).toBe('Original body');
    sent.messages.at(-1)!.body = 'Changed result';
    runtime.useImmediateDelay();
    expect((await service.loadMessages({ workspacePath: '/workspace' })).messages.at(-1)?.body).toBe(
      'Original body',
    );
  });

  it('keeps all canonical domains unchanged when runtime operations fail', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const { service, store, stageStore, agentStore } = createService(runtime);
    const policyBefore = store.loadPolicy('/workspace', stageStore.captureIdentityCatalog('/workspace'));
    const messagesBefore = store.loadMessages('/workspace', agentStore.captureIdentityCatalog());
    const todosBefore = store.loadTodos('/workspace');
    const authored = 'Do not echo this authored body';
    runtime.injectError('message-bus.send', new Error('simulated send failure'));
    await expect(service.sendMessage({
      workspacePath: '/workspace',
      expectedRevision: messagesBefore.revision,
      expectedAgentCatalogRevision: messagesBefore.agentCatalogRevision,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      body: authored,
    })).rejects.toThrow('simulated send failure');
    expect(store.loadPolicy('/workspace', stageStore.captureIdentityCatalog('/workspace'))).toEqual(policyBefore);
    expect(store.loadMessages('/workspace', agentStore.captureIdentityCatalog())).toEqual(messagesBefore);
    expect(store.loadTodos('/workspace')).toEqual(todosBefore);
    expect(JSON.stringify(runtime.getEvents())).not.toContain(authored);
  });

  it('keeps policy and Todo state atomic on injected failures without logging authored fields', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const { service, store, stageStore } = createService(runtime);
    const policy = await service.loadPolicy({ workspacePath: '/workspace' });
    const authoredPath = 'private/**';
    runtime.injectError('execution-policy.update', new Error('policy update unavailable'));
    await expect(service.updateStagePolicy({
      workspacePath: '/workspace', expectedRevision: policy.revision,
      expectedStageWorkflowRevision: policy.stageWorkflowRevision,
      stageId: 'coding', mode: 'worktree', applyPolicy: 'auto',
      allowedOutputPaths: [authoredPath],
    })).rejects.toThrow('policy update unavailable');
    expect(store.loadPolicy('/workspace', stageStore.captureIdentityCatalog('/workspace')).revision).toBe(1);

    const todos = await service.loadTodos({ workspacePath: '/workspace' });
    const authoredTitle = 'Private Todo title';
    runtime.injectError('todo.update', new Error('todo update unavailable'));
    await expect(service.mutateTodo({
      action: 'update-todo', workspacePath: '/workspace', expectedRevision: todos.revision,
      todoId: 'todo-fixture-1', title: authoredTitle, description: 'Private description',
    })).rejects.toThrow('todo update unavailable');
    expect(store.loadTodos('/workspace')).toEqual(todos);
    const events = JSON.stringify(runtime.getEvents());
    expect(events).not.toContain(authoredPath);
    expect(events).not.toContain(authoredTitle);
  });

  it('rejects every delayed domain operation after A07 reset and restores fixtures', async () => {
    const policyRuntime = new DeferredRuntime();
    const policy = createService(policyRuntime);
    const pendingPolicy = policy.service.loadPolicy({ workspacePath: '/workspace' });
    policy.service.reset();
    policyRuntime.resolveDelay();
    await expect(pendingPolicy).rejects.toThrow('Execution coordination changed');

    const messageRuntime = new DeferredRuntime();
    const message = createService(messageRuntime);
    messageRuntime.useImmediateDelay();
    const messageSnapshot = await message.service.loadMessages({ workspacePath: '/workspace' });
    messageRuntime.useDeferredDelay();
    const pendingMessage = message.service.sendMessage({
      workspacePath: '/workspace',
      expectedRevision: messageSnapshot.revision,
      expectedAgentCatalogRevision: messageSnapshot.agentCatalogRevision,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      body: 'Delayed body',
    });
    message.service.reset();
    messageRuntime.resolveDelay();
    await expect(pendingMessage).rejects.toThrow('Execution coordination changed');

    const todoRuntime = new DeferredRuntime();
    const todo = createService(todoRuntime);
    todoRuntime.useImmediateDelay();
    const todoSnapshot = await todo.service.loadTodos({ workspacePath: '/workspace' });
    todoRuntime.useDeferredDelay();
    const pendingTodo = todo.service.mutateTodo({
      action: 'remove-todo',
      workspacePath: '/workspace',
      expectedRevision: todoSnapshot.revision,
      todoId: 'todo-fixture-1',
    });
    todo.service.reset();
    todoRuntime.resolveDelay();
    await expect(pendingTodo).rejects.toThrow('Execution coordination changed');
    todoRuntime.useImmediateDelay();
    expect((await todo.service.loadTodos({ workspacePath: '/workspace' })).items).toHaveLength(2);
  });

  it('rejects delayed Policy and Message work after canonical identity revisions change', async () => {
    const policyRuntime = new DeferredRuntime();
    const policy = createService(policyRuntime);
    const pendingPolicy = policy.service.loadPolicy({ workspacePath: '/workspace' });
    const stageSnapshot = policy.stageStore.read('/workspace');
    policy.stageStore.mutate({
      action: 'toggle-stage',
      workspacePath: '/workspace',
      expectedRevision: stageSnapshot.revision,
      expectedModelCatalogRevision: stageSnapshot.modelCatalogRevision,
      expectedSkillCatalogRevision: stageSnapshot.skillCatalogRevision,
      stageId: 'audit',
      enabled: true,
    });
    policyRuntime.resolveDelay();
    await expect(pendingPolicy).rejects.toThrow('Stage workflow changed');

    const messageRuntime = new DeferredRuntime();
    const message = createService(messageRuntime);
    const pendingMessages = message.service.loadMessages({ workspacePath: '/workspace' });
    message.agentStore.mutate({
      action: 'set-template-enabled',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      templateId: 'research-specialist',
      enabled: false,
    });
    messageRuntime.resolveDelay();
    await expect(pendingMessages).rejects.toThrow('Agent settings changed');
  });

  it('rejects delayed identity work after same-revision A05/A06 resets', async () => {
    const policyRuntime = new DeferredRuntime();
    const policy = createService(policyRuntime);
    const pendingPolicy = policy.service.loadPolicy({ workspacePath: '/workspace' });
    policy.stageStore.reset();
    policyRuntime.resolveDelay();
    await expect(pendingPolicy).rejects.toThrow('Stage workflow changed');

    const messageRuntime = new DeferredRuntime();
    const message = createService(messageRuntime);
    const pendingMessages = message.service.loadMessages({ workspacePath: '/workspace' });
    message.agentStore.reset();
    messageRuntime.resolveDelay();
    await expect(pendingMessages).rejects.toThrow('Agent settings changed');
  });

  it('keeps separate A07 stores isolated while sharing current A05/A06 identities', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const providerStore = new MockProviderModelStore(runtime);
    const agentStore = new MockAgentSettingsStore(providerStore);
    const stageStore = new MockStageWorkflowStore(providerStore);
    const first = new MockExecutionCoordinationService(
      runtime, new MockExecutionCoordinationStore(), agentStore, stageStore,
    );
    const second = new MockExecutionCoordinationService(
      runtime, new MockExecutionCoordinationStore(), agentStore, stageStore,
    );
    const firstTodos = await first.loadTodos({ workspacePath: '/workspace' });
    await first.mutateTodo({
      action: 'remove-todo', workspacePath: '/workspace', expectedRevision: firstTodos.revision,
      todoId: 'todo-fixture-2',
    });
    expect((await first.loadTodos({ workspacePath: '/workspace' })).items).toHaveLength(1);
    expect((await second.loadTodos({ workspacePath: '/workspace' })).items).toHaveLength(2);

    const stageSnapshot = stageStore.read('/workspace');
    stageStore.mutate({
      action: 'update-stage', workspacePath: '/workspace',
      expectedRevision: stageSnapshot.revision,
      expectedModelCatalogRevision: stageSnapshot.modelCatalogRevision,
      expectedSkillCatalogRevision: stageSnapshot.skillCatalogRevision,
      stageId: 'design', label: 'Design review', description: '',
      preferredModelId: 'claude-sonnet',
      skillIds: [],
    });
    for (const service of [first, second]) {
      expect((await service.loadPolicy({ workspacePath: '/workspace' })).stages[0].stageLabel).toBe(
        'Design review',
      );
    }
  });
});

class DeferredRuntime implements ScenarioRuntimeLike {
  private resolver: (() => void) | null = null;
  private immediate = false;
  private events: string[] = [];

  now(): number { return new Date('2026-07-18T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-18T00:00:00.000Z'; }
  nextId(prefix: string): string { return `${prefix}-1`; }
  delay(): Promise<void> {
    if (this.immediate) return Promise.resolve();
    return new Promise((resolve) => { this.resolver = resolve; });
  }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  resolveDelay(): void { this.resolver?.(); this.resolver = null; }
  useImmediateDelay(): void { this.immediate = true; }
  useDeferredDelay(): void { this.immediate = false; }
}
