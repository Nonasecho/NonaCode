import { describe, expect, it, vi } from 'vitest';
import type { ExecutionPolicyService } from '../../contracts/ExecutionPolicyService';
import type { MessageBusService } from '../../contracts/MessageBusService';
import type { TodoService } from '../../contracts/TodoService';
import type { ExecutionPolicySnapshot } from '../../domain/executionPolicy';
import { cloneExecutionPolicySnapshot } from '../../domain/executionPolicy';
import type { MessageBusSnapshot } from '../../domain/messageBus';
import { cloneMessageBusSnapshot } from '../../domain/messageBus';
import type { TodoSnapshot } from '../../domain/todo';
import { cloneTodoSnapshot } from '../../domain/todo';
import { MockAgentSettingsStore } from '../../mocks/MockAgentSettingsStore';
import { MockExecutionCoordinationStore } from '../../mocks/MockExecutionCoordinationStore';
import { MockProviderModelStore } from '../../mocks/MockProviderModelStore';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockStageWorkflowStore } from '../../mocks/MockStageWorkflowStore';
import { MockExecutionCoordinationService } from '../../services/MockExecutionCoordinationService';
import { ExecutionCoordinationController } from './ExecutionCoordinationController';

function createRealController() {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  const providerStore = new MockProviderModelStore(runtime);
  const agentStore = new MockAgentSettingsStore(providerStore);
  const stageStore = new MockStageWorkflowStore(providerStore);
  const store = new MockExecutionCoordinationStore();
  const service = new MockExecutionCoordinationService(runtime, store, agentStore, stageStore);
  const controller = new ExecutionCoordinationController(service, service, service);
  return { runtime, store, service, controller };
}

function validSnapshots(workspacePath = '/workspace') {
  const runtime = new ScenarioRuntime();
  const providerStore = new MockProviderModelStore(runtime);
  const agentStore = new MockAgentSettingsStore(providerStore);
  const stageStore = new MockStageWorkflowStore(providerStore);
  const store = new MockExecutionCoordinationStore();
  return {
    policy: store.loadPolicy(workspacePath, stageStore.captureIdentityCatalog(workspacePath)),
    messages: store.loadMessages(workspacePath, agentStore.captureIdentityCatalog()),
    todos: store.loadTodos(workspacePath),
  };
}

function servicesFromSnapshots(
  policy: ExecutionPolicySnapshot,
  messages: MessageBusSnapshot,
  todos: TodoSnapshot,
) {
  const policyService: ExecutionPolicyService = {
    loadPolicy: vi.fn().mockResolvedValue(cloneExecutionPolicySnapshot(policy)),
    updateStagePolicy: vi.fn().mockResolvedValue(cloneExecutionPolicySnapshot(policy)),
    restorePolicyDefaults: vi.fn().mockResolvedValue(cloneExecutionPolicySnapshot(policy)),
  };
  const messageService: MessageBusService = {
    loadMessages: vi.fn().mockResolvedValue(cloneMessageBusSnapshot(messages)),
    sendMessage: vi.fn().mockResolvedValue(cloneMessageBusSnapshot(messages)),
  };
  const todoService: TodoService = {
    loadTodos: vi.fn().mockResolvedValue(cloneTodoSnapshot(todos)),
    mutateTodo: vi.fn().mockResolvedValue(cloneTodoSnapshot(todos)),
  };
  return { policyService, messageService, todoService };
}

describe('ExecutionCoordinationController', () => {
  it('guards active scope and coordinates detached happy-path results', async () => {
    const { controller } = createRealController();
    await expect(controller.refreshPolicy()).rejects.toThrow('active workspace');
    controller.setActiveWorkspace(' /workspace ');
    let [policy, messages, todos] = await Promise.all([
      controller.refreshPolicy(),
      controller.refreshMessages(),
      controller.refreshTodos(),
    ]);
    expect(policy?.workspacePath).toBe('/workspace');
    expect(messages?.workspacePath).toBe('/workspace');
    expect(todos?.workspacePath).toBe('/workspace');

    policy = await controller.updatePolicy({
      workspacePath: '/workspace',
      expectedRevision: policy!.revision,
      expectedStageWorkflowRevision: policy!.stageWorkflowRevision,
      stageId: 'coding',
      mode: 'worktree',
      applyPolicy: 'auto',
      allowedOutputPaths: ['src/**'],
    });
    messages = await controller.sendMessage({
      workspacePath: '/workspace',
      expectedRevision: messages!.revision,
      expectedAgentCatalogRevision: messages!.agentCatalogRevision,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      body: 'Inspect the current boundary.',
    });
    todos = await controller.mutateTodo({
      action: 'create-todo',
      workspacePath: '/workspace',
      expectedRevision: todos!.revision,
      title: 'Verify controller projection',
      description: '',
    });
    expect(policy?.revision).toBe(2);
    expect(messages?.messages.at(-1)?.body).toBe('Inspect the current boundary.');
    expect(todos?.items.at(-1)?.title).toBe('Verify controller projection');

    policy!.stages[0].stageLabel = 'Changed outside controller';
    messages!.messages[0].body = 'Changed outside controller';
    todos!.items[0].title = 'Changed outside controller';
    expect((await controller.refreshPolicy())?.stages[0].stageLabel).toBe('Design');
    expect((await controller.refreshMessages())?.messages[0].body).not.toContain('Changed outside');
    expect((await controller.refreshTodos())?.items[0].title).not.toContain('Changed outside');
  });

  it('rejects malformed current outputs and wrong workspace ownership', async () => {
    const snapshots = validSnapshots();
    const services = servicesFromSnapshots(snapshots.policy, snapshots.messages, snapshots.todos);
    services.policyService.loadPolicy = vi.fn().mockResolvedValue({
      ...snapshots.policy,
      capabilities: { ...snapshots.policy.capabilities, execution: 'simulated' },
    } as unknown as ExecutionPolicySnapshot);
    services.messageService.loadMessages = vi.fn().mockResolvedValue({
      ...snapshots.messages,
      workspacePath: '/other',
    });
    services.todoService.loadTodos = vi.fn().mockResolvedValue({ ...snapshots.todos, revision: 0 });
    const controller = new ExecutionCoordinationController(
      services.policyService,
      services.messageService,
      services.todoService,
    );
    controller.setActiveWorkspace('/workspace');
    await expect(controller.refreshPolicy()).rejects.toThrow('execution capability');
    await expect(controller.refreshMessages()).rejects.toThrow('workspace is invalid');
    await expect(controller.refreshTodos()).rejects.toThrow('positive integer');
  });

  it('keeps domain epochs independent while each mutation invalidates its matching read', async () => {
    const snapshots = validSnapshots();
    const policyRead = deferred<ExecutionPolicySnapshot>();
    const messageRead = deferred<MessageBusSnapshot>();
    const todoRead = deferred<TodoSnapshot>();
    const updatedPolicy = cloneExecutionPolicySnapshot(snapshots.policy);
    updatedPolicy.revision += 1;
    Object.assign(updatedPolicy.stages.find((stage) => stage.stageId === 'coding')!, {
      applyPolicy: 'auto',
      allowedOutputPaths: ['src/**'],
    });
    const sentMessages = cloneMessageBusSnapshot(snapshots.messages);
    sentMessages.revision += 1;
    sentMessages.messages.push({
      id: 'message-1',
      sentAt: '2026-07-18T00:00:00.000Z',
      outcome: 'simulated',
      source: { ...sentMessages.participants[0] },
      target: { ...sentMessages.participants[1] },
      body: 'Body',
    });
    const changedTodos = cloneTodoSnapshot(snapshots.todos);
    changedTodos.revision += 1;
    changedTodos.items = changedTodos.items.filter((item) => item.id !== 'todo-fixture-1');
    const services = servicesFromSnapshots(snapshots.policy, snapshots.messages, snapshots.todos);
    services.policyService.loadPolicy = vi.fn().mockReturnValue(policyRead.promise);
    services.policyService.updateStagePolicy = vi.fn().mockResolvedValue(updatedPolicy);
    services.messageService.loadMessages = vi.fn().mockReturnValue(messageRead.promise);
    services.messageService.sendMessage = vi.fn().mockResolvedValue(sentMessages);
    services.todoService.loadTodos = vi.fn().mockReturnValue(todoRead.promise);
    services.todoService.mutateTodo = vi.fn().mockResolvedValue(changedTodos);
    const controller = new ExecutionCoordinationController(
      services.policyService, services.messageService, services.todoService,
    );
    controller.setActiveWorkspace('/workspace');

    const pendingPolicy = controller.refreshPolicy();
    const pendingMessages = controller.refreshMessages();
    const pendingTodos = controller.refreshTodos();
    await expect(controller.updatePolicy({
      workspacePath: '/workspace', expectedRevision: 1, expectedStageWorkflowRevision: 1,
      stageId: 'coding', mode: 'worktree', applyPolicy: 'auto', allowedOutputPaths: ['src/**'],
    })).resolves.toMatchObject({ revision: 2 });
    policyRead.resolve(snapshots.policy);
    expect(await pendingPolicy).toBeNull();

    await expect(controller.sendMessage({
      workspacePath: '/workspace', expectedRevision: 1, expectedAgentCatalogRevision: 1,
      sourceAgentId: 'orchestrator-main', targetAgentId: 'research-specialist', body: 'Body',
    })).resolves.toMatchObject({ revision: 2 });
    messageRead.resolve(snapshots.messages);
    expect(await pendingMessages).toBeNull();

    await expect(controller.mutateTodo({
      action: 'remove-todo', workspacePath: '/workspace', expectedRevision: 1,
      todoId: 'todo-fixture-1',
    })).resolves.toMatchObject({ revision: 2 });
    todoRead.resolve(snapshots.todos);
    expect(await pendingTodos).toBeNull();
  });

  it('suppresses late success and failure across workspace replacement and cancellation', async () => {
    const snapshots = validSnapshots();
    const policyRead = deferred<ExecutionPolicySnapshot>();
    const messageRead = deferred<MessageBusSnapshot>();
    const todoRead = deferred<TodoSnapshot>();
    const services = servicesFromSnapshots(snapshots.policy, snapshots.messages, snapshots.todos);
    services.policyService.loadPolicy = vi.fn().mockReturnValue(policyRead.promise);
    services.messageService.loadMessages = vi.fn().mockReturnValue(messageRead.promise);
    services.todoService.loadTodos = vi.fn().mockReturnValue(todoRead.promise);
    const controller = new ExecutionCoordinationController(
      services.policyService, services.messageService, services.todoService,
    );
    controller.setActiveWorkspace('/workspace');
    const pendingPolicy = controller.refreshPolicy();
    const pendingMessages = controller.refreshMessages();
    const pendingTodos = controller.refreshTodos();
    controller.setActiveWorkspace('/other');
    policyRead.resolve(snapshots.policy);
    messageRead.reject(new Error('old message failure'));
    todoRead.resolve(snapshots.todos);
    await expect(pendingPolicy).resolves.toBeNull();
    await expect(pendingMessages).resolves.toBeNull();
    await expect(pendingTodos).resolves.toBeNull();

    controller.setActiveWorkspace('/workspace');
    const cancelled = deferred<ExecutionPolicySnapshot>();
    services.policyService.loadPolicy = vi.fn().mockReturnValue(cancelled.promise);
    const pendingCancelled = controller.refreshPolicy();
    controller.cancelAll();
    cancelled.reject(new Error('cancelled failure'));
    await expect(pendingCancelled).resolves.toBeNull();
  });

  it('validates mutation result correspondence before returning data', async () => {
    const snapshots = validSnapshots();
    const services = servicesFromSnapshots(snapshots.policy, snapshots.messages, snapshots.todos);
    const wrongPolicy = cloneExecutionPolicySnapshot(snapshots.policy);
    wrongPolicy.revision += 1;
    services.policyService.updateStagePolicy = vi.fn().mockResolvedValue(wrongPolicy);
    const wrongMessages = cloneMessageBusSnapshot(snapshots.messages);
    wrongMessages.revision += 1;
    wrongMessages.messages.push({
      id: 'message-1', sentAt: '2026-07-18T00:00:00.000Z', outcome: 'simulated',
      source: { ...wrongMessages.participants[0] }, target: { ...wrongMessages.participants[1] },
      body: 'Wrong body',
    });
    services.messageService.sendMessage = vi.fn().mockResolvedValue(wrongMessages);
    const wrongTodos = cloneTodoSnapshot(snapshots.todos);
    wrongTodos.revision += 1;
    services.todoService.mutateTodo = vi.fn().mockResolvedValue(wrongTodos);
    const controller = new ExecutionCoordinationController(
      services.policyService, services.messageService, services.todoService,
    );
    controller.setActiveWorkspace('/workspace');
    await expect(controller.updatePolicy({
      workspacePath: '/workspace', expectedRevision: 1, expectedStageWorkflowRevision: 1,
      stageId: 'coding', mode: 'worktree', applyPolicy: 'auto', allowedOutputPaths: ['src/**'],
    })).rejects.toThrow('current update');
    await expect(controller.sendMessage({
      workspacePath: '/workspace', expectedRevision: 1, expectedAgentCatalogRevision: 1,
      sourceAgentId: 'orchestrator-main', targetAgentId: 'research-specialist', body: 'Body',
    })).rejects.toThrow('current send');
    await expect(controller.mutateTodo({
      action: 'remove-todo', workspacePath: '/workspace', expectedRevision: 1,
      todoId: 'todo-fixture-1',
    })).rejects.toThrow('still contains');
  });

  it('projects only content-free policy and Todo retries as detached values', () => {
    const snapshots = validSnapshots();
    const services = servicesFromSnapshots(snapshots.policy, snapshots.messages, snapshots.todos);
    const controller = new ExecutionCoordinationController(
      services.policyService, services.messageService, services.todoService,
    );
    controller.setActiveWorkspace('/workspace');
    const restoreInput = {
      workspacePath: '/workspace', expectedRevision: 1, expectedStageWorkflowRevision: 1,
    };
    const retry = controller.retriablePolicyRestore(restoreInput);
    retry.input.workspacePath = '/changed';
    expect(restoreInput.workspacePath).toBe('/workspace');
    expect(controller.retriableTodoMutation({
      action: 'create-todo', workspacePath: '/workspace', expectedRevision: 1,
      title: 'Authored title', description: 'Authored description',
    })).toBeNull();
    expect(controller.retriableTodoMutation({
      action: 'update-todo', workspacePath: '/workspace', expectedRevision: 1,
      todoId: 'todo-fixture-1', title: 'Authored title', description: 'Authored description',
    })).toBeNull();
    expect(controller.retriableTodoMutation({
      action: 'set-status', workspacePath: '/workspace', expectedRevision: 1,
      todoId: 'todo-fixture-1', status: 'in-progress',
    })).toMatchObject({ action: 'set-status', todoId: 'todo-fixture-1' });
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
