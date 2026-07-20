import type { ExecutionPolicyService } from '../../contracts/ExecutionPolicyService';
import type { MessageBusService } from '../../contracts/MessageBusService';
import type { TodoService } from '../../contracts/TodoService';
import type {
  ExecutionPolicySnapshot,
  RestoreExecutionPolicyDefaultsInput,
  RetriableExecutionPolicyOperation,
  UpdateStageExecutionPolicyInput,
} from '../../domain/executionPolicy';
import {
  cloneExecutionPolicySnapshot,
  executionPolicyLoadInputValidationError,
  executionPolicyRestoreRetryOperation,
  executionPolicySnapshotValidationError,
  restoreExecutionPolicyDefaultsInputValidationError,
  stageExecutionPolicyPreferencesEqual,
  updateStageExecutionPolicyInputValidationError,
} from '../../domain/executionPolicy';
import type { MessageBusSnapshot, SendMessageInput } from '../../domain/messageBus';
import {
  cloneMessageBusSnapshot,
  messageBusSnapshotValidationError,
  sendMessageInputValidationError,
} from '../../domain/messageBus';
import type {
  RetriableTodoMutationInput,
  TodoMutationInput,
  TodoSnapshot,
} from '../../domain/todo';
import {
  cloneRetriableTodoMutation,
  cloneTodoSnapshot,
  todoMutationInputValidationError,
  todoSnapshotValidationError,
} from '../../domain/todo';
import { AppError } from '../../shared/types';

export class ExecutionCoordinationController {
  private activeWorkspacePath: string | null = null;
  private policyReadEpoch = 0;
  private policyMutationEpoch = 0;
  private messageReadEpoch = 0;
  private messageSendEpoch = 0;
  private todoReadEpoch = 0;
  private todoMutationEpoch = 0;

  constructor(
    private readonly policyService: ExecutionPolicyService,
    private readonly messageBusService: MessageBusService,
    private readonly todoService: TodoService,
  ) {}

  setActiveWorkspace(workspacePath: string | null): void {
    const normalized = workspacePath?.trim() || null;
    if (normalized !== null) {
      const inputError = executionPolicyLoadInputValidationError({ workspacePath: normalized });
      if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    }
    if (normalized === this.activeWorkspacePath) return;
    this.activeWorkspacePath = normalized;
    this.cancelAll();
  }

  cancelAll(): void {
    this.policyReadEpoch += 1;
    this.policyMutationEpoch += 1;
    this.messageReadEpoch += 1;
    this.messageSendEpoch += 1;
    this.todoReadEpoch += 1;
    this.todoMutationEpoch += 1;
  }

  async refreshPolicy(): Promise<ExecutionPolicySnapshot | null> {
    const workspacePath = this.requireActiveWorkspace();
    const epoch = ++this.policyReadEpoch;
    try {
      const snapshot = await this.policyService.loadPolicy({ workspacePath });
      if (epoch !== this.policyReadEpoch || workspacePath !== this.activeWorkspacePath) return null;
      validatePolicySnapshot(snapshot, workspacePath);
      return cloneExecutionPolicySnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.policyReadEpoch || workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  async updatePolicy(input: UpdateStageExecutionPolicyInput): Promise<ExecutionPolicySnapshot | null> {
    const inputError = updateStageExecutionPolicyInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    const epoch = ++this.policyMutationEpoch;
    this.policyReadEpoch += 1;
    try {
      const snapshot = await this.policyService.updateStagePolicy(input);
      if (epoch !== this.policyMutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      validatePolicyMutationSnapshot(snapshot, input);
      const stage = snapshot.stages.find((candidate) => candidate.stageId === input.stageId);
      if (!stage || !stageExecutionPolicyPreferencesEqual(stage, input)) {
        throw new AppError('IPC_ERROR', 'Execution policy result does not match the current update');
      }
      return cloneExecutionPolicySnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.policyMutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  async restorePolicyDefaults(
    input: RestoreExecutionPolicyDefaultsInput,
  ): Promise<ExecutionPolicySnapshot | null> {
    const inputError = restoreExecutionPolicyDefaultsInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    const epoch = ++this.policyMutationEpoch;
    this.policyReadEpoch += 1;
    try {
      const snapshot = await this.policyService.restorePolicyDefaults(input);
      if (epoch !== this.policyMutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      validatePolicyMutationSnapshot(snapshot, input);
      return cloneExecutionPolicySnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.policyMutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  async refreshMessages(): Promise<MessageBusSnapshot | null> {
    const workspacePath = this.requireActiveWorkspace();
    const epoch = ++this.messageReadEpoch;
    try {
      const snapshot = await this.messageBusService.loadMessages({ workspacePath });
      if (epoch !== this.messageReadEpoch || workspacePath !== this.activeWorkspacePath) return null;
      validateMessageSnapshot(snapshot, workspacePath);
      return cloneMessageBusSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.messageReadEpoch || workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  async sendMessage(input: SendMessageInput): Promise<MessageBusSnapshot | null> {
    const inputError = sendMessageInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    const epoch = ++this.messageSendEpoch;
    this.messageReadEpoch += 1;
    try {
      const snapshot = await this.messageBusService.sendMessage(input);
      if (epoch !== this.messageSendEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      validateMessageSnapshot(snapshot, input.workspacePath);
      if (
        snapshot.revision !== input.expectedRevision + 1
        || snapshot.agentCatalogRevision !== input.expectedAgentCatalogRevision
      ) {
        throw new AppError('IPC_ERROR', 'Message Bus result revisions are invalid');
      }
      const message = snapshot.messages.at(-1);
      if (
        !message
        || message.source.id !== input.sourceAgentId
        || message.target.id !== input.targetAgentId
        || message.body !== input.body
      ) {
        throw new AppError('IPC_ERROR', 'Message Bus result does not match the current send');
      }
      return cloneMessageBusSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.messageSendEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  async refreshTodos(): Promise<TodoSnapshot | null> {
    const workspacePath = this.requireActiveWorkspace();
    const epoch = ++this.todoReadEpoch;
    try {
      const snapshot = await this.todoService.loadTodos({ workspacePath });
      if (epoch !== this.todoReadEpoch || workspacePath !== this.activeWorkspacePath) return null;
      validateTodoSnapshot(snapshot, workspacePath);
      return cloneTodoSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.todoReadEpoch || workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  async mutateTodo(input: TodoMutationInput): Promise<TodoSnapshot | null> {
    const inputError = todoMutationInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    const epoch = ++this.todoMutationEpoch;
    this.todoReadEpoch += 1;
    try {
      const snapshot = await this.todoService.mutateTodo(input);
      if (epoch !== this.todoMutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      validateTodoMutationSnapshot(snapshot, input);
      return cloneTodoSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.todoMutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  retriablePolicyRestore(
    input: RestoreExecutionPolicyDefaultsInput,
  ): RetriableExecutionPolicyOperation {
    const inputError = restoreExecutionPolicyDefaultsInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    return executionPolicyRestoreRetryOperation(input);
  }

  retriableTodoMutation(input: TodoMutationInput): RetriableTodoMutationInput | null {
    const inputError = todoMutationInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    return cloneRetriableTodoMutation(input);
  }

  private requireActiveWorkspace(): string {
    if (!this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Execution coordination requires an active workspace');
    }
    return this.activeWorkspacePath;
  }

  private assertActiveScope(workspacePath: string): void {
    if (!this.activeWorkspacePath || workspacePath !== this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Execution coordination input does not match the active workspace');
    }
  }
}

function validatePolicySnapshot(snapshot: ExecutionPolicySnapshot, workspacePath: string): void {
  const error = executionPolicySnapshotValidationError(snapshot);
  if (error) throw new AppError('IPC_ERROR', error);
  if (snapshot.workspacePath !== workspacePath) {
    throw new AppError('IPC_ERROR', 'Execution policy result workspace is invalid');
  }
}

function validatePolicyMutationSnapshot(
  snapshot: ExecutionPolicySnapshot,
  input: RestoreExecutionPolicyDefaultsInput,
): void {
  validatePolicySnapshot(snapshot, input.workspacePath);
  if (snapshot.revision !== input.expectedRevision && snapshot.revision !== input.expectedRevision + 1) {
    throw new AppError('IPC_ERROR', 'Execution policy result revision is invalid');
  }
  if (snapshot.stageWorkflowRevision !== input.expectedStageWorkflowRevision) {
    throw new AppError('IPC_ERROR', 'Execution policy result Stage revision is invalid');
  }
}

function validateMessageSnapshot(snapshot: MessageBusSnapshot, workspacePath: string): void {
  const error = messageBusSnapshotValidationError(snapshot);
  if (error) throw new AppError('IPC_ERROR', error);
  if (snapshot.workspacePath !== workspacePath) {
    throw new AppError('IPC_ERROR', 'Message Bus result workspace is invalid');
  }
}

function validateTodoSnapshot(snapshot: TodoSnapshot, workspacePath: string): void {
  const error = todoSnapshotValidationError(snapshot);
  if (error) throw new AppError('IPC_ERROR', error);
  if (snapshot.workspacePath !== workspacePath) {
    throw new AppError('IPC_ERROR', 'Todo result workspace is invalid');
  }
}

function validateTodoMutationSnapshot(snapshot: TodoSnapshot, input: TodoMutationInput): void {
  validateTodoSnapshot(snapshot, input.workspacePath);
  if (snapshot.revision !== input.expectedRevision && snapshot.revision !== input.expectedRevision + 1) {
    throw new AppError('IPC_ERROR', 'Todo result revision is invalid');
  }
  switch (input.action) {
    case 'create-todo':
      if (!snapshot.items.some((item) => (
        item.title === input.title && item.description === input.description && item.status === 'pending'
      ))) {
        throw new AppError('IPC_ERROR', 'Todo result does not contain the created item');
      }
      return;
    case 'update-todo': {
      const item = snapshot.items.find((candidate) => candidate.id === input.todoId);
      if (!item || item.title !== input.title || item.description !== input.description) {
        throw new AppError('IPC_ERROR', 'Todo result does not contain the updated item');
      }
      return;
    }
    case 'set-status':
      if (snapshot.items.find((item) => item.id === input.todoId)?.status !== input.status) {
        throw new AppError('IPC_ERROR', 'Todo result status does not match the current mutation');
      }
      return;
    case 'remove-todo':
      if (snapshot.items.some((item) => item.id === input.todoId)) {
        throw new AppError('IPC_ERROR', 'Todo result still contains the removed item');
      }
      return;
    default:
      return assertNever(input);
  }
}

function assertNever(value: never): never {
  throw new AppError('IPC_ERROR', `Unhandled execution coordination result: ${String(value)}`);
}
