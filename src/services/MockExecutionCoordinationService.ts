import type { ExecutionPolicyService } from '../contracts/ExecutionPolicyService';
import type { MessageBusService } from '../contracts/MessageBusService';
import type { TodoService } from '../contracts/TodoService';
import type {
  ExecutionPolicySnapshot,
  LoadExecutionPolicyInput,
  RestoreExecutionPolicyDefaultsInput,
  UpdateStageExecutionPolicyInput,
} from '../domain/executionPolicy';
import {
  cloneRestoreExecutionPolicyDefaultsInput,
  cloneUpdateStageExecutionPolicyInput,
  executionPolicyLoadInputValidationError,
  restoreExecutionPolicyDefaultsInputValidationError,
  updateStageExecutionPolicyInputValidationError,
} from '../domain/executionPolicy';
import type {
  LoadMessageBusInput,
  MessageBusSnapshot,
  SendMessageInput,
} from '../domain/messageBus';
import {
  cloneSendMessageInput,
  messageBusLoadInputValidationError,
  sendMessageInputValidationError,
} from '../domain/messageBus';
import type { LoadTodosInput, TodoMutationInput, TodoSnapshot } from '../domain/todo';
import {
  cloneTodoMutationInput,
  todoLoadInputValidationError,
  todoMutationInputValidationError,
} from '../domain/todo';
import { MockAgentSettingsStore } from '../mocks/MockAgentSettingsStore';
import { MockExecutionCoordinationStore } from '../mocks/MockExecutionCoordinationStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockStageWorkflowStore } from '../mocks/MockStageWorkflowStore';
import { AppError } from '../shared/types';

export class MockExecutionCoordinationService
implements ExecutionPolicyService, MessageBusService, TodoService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockExecutionCoordinationStore,
    private readonly agentSettingsStore: MockAgentSettingsStore,
    private readonly stageWorkflowStore: MockStageWorkflowStore,
  ) {}

  async loadPolicy(input: LoadExecutionPolicyInput): Promise<ExecutionPolicySnapshot> {
    const inputError = executionPolicyLoadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = { ...input };
    const generation = this.store.getGeneration();
    const stageCapture = this.stageWorkflowStore.captureIdentityCatalog(detachedInput.workspacePath);
    await this.prepare('execution-policy.load', 45);
    this.assertPolicyCurrent(generation, stageCapture, detachedInput.workspacePath);
    return this.store.loadPolicy(detachedInput.workspacePath, stageCapture);
  }

  async updateStagePolicy(input: UpdateStageExecutionPolicyInput): Promise<ExecutionPolicySnapshot> {
    const inputError = updateStageExecutionPolicyInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = cloneUpdateStageExecutionPolicyInput(input);
    const generation = this.store.getGeneration();
    const stageCapture = this.stageWorkflowStore.captureIdentityCatalog(detachedInput.workspacePath);
    await this.prepare('execution-policy.update', 70);
    this.assertPolicyCurrent(generation, stageCapture, detachedInput.workspacePath);
    return this.store.updateStagePolicy(detachedInput, stageCapture);
  }

  async restorePolicyDefaults(
    input: RestoreExecutionPolicyDefaultsInput,
  ): Promise<ExecutionPolicySnapshot> {
    const inputError = restoreExecutionPolicyDefaultsInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = cloneRestoreExecutionPolicyDefaultsInput(input);
    const generation = this.store.getGeneration();
    const stageCapture = this.stageWorkflowStore.captureIdentityCatalog(detachedInput.workspacePath);
    await this.prepare('execution-policy.restore-defaults', 70);
    this.assertPolicyCurrent(generation, stageCapture, detachedInput.workspacePath);
    return this.store.restorePolicyDefaults(detachedInput, stageCapture);
  }

  async loadMessages(input: LoadMessageBusInput): Promise<MessageBusSnapshot> {
    const inputError = messageBusLoadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = { ...input };
    const generation = this.store.getGeneration();
    const agentCapture = this.agentSettingsStore.captureIdentityCatalog();
    await this.prepare('message-bus.load', 45);
    this.assertMessagesCurrent(generation, agentCapture);
    return this.store.loadMessages(detachedInput.workspacePath, agentCapture);
  }

  async sendMessage(input: SendMessageInput): Promise<MessageBusSnapshot> {
    const inputError = sendMessageInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = cloneSendMessageInput(input);
    const generation = this.store.getGeneration();
    const agentCapture = this.agentSettingsStore.captureIdentityCatalog();
    await this.prepare('message-bus.send', 70);
    this.assertMessagesCurrent(generation, agentCapture);
    return this.store.sendMessage(
      detachedInput,
      agentCapture,
      this.runtime.nextId('message'),
      this.runtime.isoNow(),
    );
  }

  async loadTodos(input: LoadTodosInput): Promise<TodoSnapshot> {
    const inputError = todoLoadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = { ...input };
    const generation = this.store.getGeneration();
    await this.prepare('todo.load', 45);
    this.store.assertGeneration(generation);
    return this.store.loadTodos(detachedInput.workspacePath);
  }

  async mutateTodo(input: TodoMutationInput): Promise<TodoSnapshot> {
    const inputError = todoMutationInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = cloneTodoMutationInput(input);
    const generation = this.store.getGeneration();
    await this.prepare(todoOperation(detachedInput), 70);
    this.store.assertGeneration(generation);
    return this.store.mutateTodo(detachedInput, {
      id: detachedInput.action === 'create-todo' ? this.runtime.nextId('todo') : null,
      timestamp: this.runtime.isoNow(),
    });
  }

  reset(): void {
    this.store.reset();
  }

  private assertPolicyCurrent(
    generation: number,
    stageCapture: ReturnType<MockStageWorkflowStore['captureIdentityCatalog']>,
    workspacePath: string,
  ): void {
    this.store.assertGeneration(generation);
    this.stageWorkflowStore.assertIdentityCatalogCurrent(stageCapture, workspacePath);
  }

  private assertMessagesCurrent(
    generation: number,
    agentCapture: ReturnType<MockAgentSettingsStore['captureIdentityCatalog']>,
  ): void {
    this.store.assertGeneration(generation);
    this.agentSettingsStore.assertIdentityCatalogCurrent(agentCapture);
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}

function todoOperation(input: TodoMutationInput): string {
  switch (input.action) {
    case 'create-todo':
      return 'todo.create';
    case 'update-todo':
      return 'todo.update';
    case 'set-status':
      return 'todo.set-status';
    case 'remove-todo':
      return 'todo.remove';
    default:
      return assertNever(input);
  }
}

function assertNever(value: never): never {
  throw new AppError('VALIDATION_ERROR', `Unhandled Todo operation: ${String(value)}`);
}
