import type {
  ExecutionPolicySnapshot,
  ExecutionPolicyState,
  RestoreExecutionPolicyDefaultsInput,
  StageExecutionPolicyPreference,
  UpdateStageExecutionPolicyInput,
} from '../domain/executionPolicy';
import {
  cloneExecutionPolicySnapshot,
  cloneExecutionPolicyState,
  cloneStageExecutionPolicyPreference,
  defaultStageExecutionPolicyPreference,
  executionPolicyLoadInputValidationError,
  executionPolicySnapshotValidationError,
  executionPolicyStateValidationError,
  projectExecutionPolicySnapshot,
  restoreExecutionPolicyDefaultsInputValidationError,
  stageExecutionPolicyPreferencesEqual,
  updateStageExecutionPolicyInputValidationError,
} from '../domain/executionPolicy';
import type {
  MessageBusMessage,
  MessageBusParticipant,
  MessageBusSnapshot,
  MessageBusState,
  SendMessageInput,
} from '../domain/messageBus';
import {
  cloneMessageBusSnapshot,
  cloneMessageBusState,
  messageBusLoadInputValidationError,
  messageBusSnapshotValidationError,
  messageBusStateValidationError,
  projectMessageBusSnapshot,
  sendMessageInputValidationError,
} from '../domain/messageBus';
import type { TodoMutationInput, TodoSnapshot, TodoState } from '../domain/todo';
import {
  cloneTodoSnapshot,
  cloneTodoState,
  projectTodoSnapshot,
  todoLoadInputValidationError,
  todoMutationInputValidationError,
  todoSnapshotValidationError,
  todoStateValidationError,
  todoStatusTransitionAllowed,
} from '../domain/todo';
import { AppError } from '../shared/types';
import type {
  ExecutionCoordinationFixture,
  MessageBusFixtureSpec,
} from './fixtures/executionCoordinationFixtures';
import { createExecutionCoordinationFixture } from './fixtures/executionCoordinationFixtures';
import type {
  AgentIdentityCatalogCapture,
  AgentIdentityCatalogEntry,
} from './MockAgentSettingsStore';
import type { StageIdentityCatalogCapture } from './MockStageWorkflowStore';

type ExecutionCoordinationFixtureFactory = () => ExecutionCoordinationFixture;

export interface TodoMutationMetadata {
  id: string | null;
  timestamp: string;
}

export class MockExecutionCoordinationStore {
  private readonly policyStates = new Map<string, ExecutionPolicyState>();
  private readonly messageStates = new Map<string, MessageBusState>();
  private readonly todoStates = new Map<string, TodoState>();
  private readonly fixture: ExecutionCoordinationFixture;
  private generation = 0;

  constructor(fixtureFactory: ExecutionCoordinationFixtureFactory = createExecutionCoordinationFixture) {
    this.fixture = cloneFixture(fixtureFactory());
    const policyError = executionPolicyStateValidationError(this.fixture.policyState);
    if (policyError) throw new Error(policyError);
    const defaultsError = executionPolicyStateValidationError({
      revision: 1,
      preferences: this.fixture.policyDefaults,
    });
    if (defaultsError) throw new Error(defaultsError);
    const todoError = todoStateValidationError(this.fixture.todoState);
    if (todoError) throw new Error(todoError);
  }

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'Execution coordination changed during the operation');
    }
  }

  loadPolicy(
    workspacePath: string,
    stageCapture: StageIdentityCatalogCapture,
  ): ExecutionPolicySnapshot {
    const inputError = executionPolicyLoadInputValidationError({ workspacePath });
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertStageCapture(workspacePath, stageCapture);
    return this.projectPolicy(workspacePath, this.policyStateFor(workspacePath), stageCapture);
  }

  updateStagePolicy(
    input: UpdateStageExecutionPolicyInput,
    stageCapture: StageIdentityCatalogCapture,
  ): ExecutionPolicySnapshot {
    const inputError = updateStageExecutionPolicyInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertStageCapture(input.workspacePath, stageCapture);
    if (input.expectedStageWorkflowRevision !== stageCapture.revision) {
      throw new AppError('VALIDATION_ERROR', 'Stage workflow revision is stale');
    }
    if (!stageCapture.stages.some((stage) => stage.id === input.stageId)) {
      throw new AppError('NOT_FOUND', 'Execution policy Stage is unavailable');
    }
    const current = this.policyStateFor(input.workspacePath);
    this.assertPolicyRevision(current, input.expectedRevision);
    const nextPreference: StageExecutionPolicyPreference = {
      stageId: input.stageId,
      mode: input.mode,
      applyPolicy: input.applyPolicy,
      allowedOutputPaths: [...input.allowedOutputPaths],
    };
    const currentPreference = this.policyPreferenceFor(current, input.stageId);
    if (stageExecutionPolicyPreferencesEqual(nextPreference, currentPreference)) {
      return this.projectPolicy(input.workspacePath, current, stageCapture);
    }

    const next = cloneExecutionPolicyState(current);
    const existingIndex = next.preferences.findIndex((preference) => preference.stageId === input.stageId);
    if (existingIndex >= 0) next.preferences[existingIndex] = cloneStageExecutionPolicyPreference(nextPreference);
    else next.preferences.push(cloneStageExecutionPolicyPreference(nextPreference));
    next.revision = current.revision + 1;
    const stateError = executionPolicyStateValidationError(next);
    if (stateError) throw new AppError('VALIDATION_ERROR', stateError);
    const projected = this.projectPolicy(input.workspacePath, next, stageCapture);
    this.policyStates.set(input.workspacePath, cloneExecutionPolicyState(next));
    return cloneExecutionPolicySnapshot(projected);
  }

  restorePolicyDefaults(
    input: RestoreExecutionPolicyDefaultsInput,
    stageCapture: StageIdentityCatalogCapture,
  ): ExecutionPolicySnapshot {
    const inputError = restoreExecutionPolicyDefaultsInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertStageCapture(input.workspacePath, stageCapture);
    if (input.expectedStageWorkflowRevision !== stageCapture.revision) {
      throw new AppError('VALIDATION_ERROR', 'Stage workflow revision is stale');
    }
    const current = this.policyStateFor(input.workspacePath);
    this.assertPolicyRevision(current, input.expectedRevision);
    const restored: ExecutionPolicyState = {
      revision: current.revision,
      preferences: this.fixture.policyDefaults.map(cloneStageExecutionPolicyPreference),
    };
    const currentProjection = this.projectPolicy(input.workspacePath, current, stageCapture);
    const restoredProjection = this.projectPolicy(input.workspacePath, restored, stageCapture);
    const restoredByStageId = new Map(
      restoredProjection.stages.map((stage) => [stage.stageId, stage] as const),
    );
    const visibleChanged = currentProjection.stages.some((stage) => (
      !stageExecutionPolicyPreferencesEqual(stage, restoredByStageId.get(stage.stageId))
    ));
    if (visibleChanged) restored.revision = current.revision + 1;
    const stateError = executionPolicyStateValidationError(restored);
    if (stateError) throw new AppError('VALIDATION_ERROR', stateError);
    const projected = this.projectPolicy(input.workspacePath, restored, stageCapture);
    this.policyStates.set(input.workspacePath, cloneExecutionPolicyState(restored));
    return cloneExecutionPolicySnapshot(projected);
  }

  loadMessages(
    workspacePath: string,
    agentCapture: AgentIdentityCatalogCapture,
  ): MessageBusSnapshot {
    const inputError = messageBusLoadInputValidationError({ workspacePath });
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertAgentCapture(agentCapture);
    return this.projectMessages(workspacePath, this.messageStateFor(workspacePath, agentCapture), agentCapture);
  }

  sendMessage(
    input: SendMessageInput,
    agentCapture: AgentIdentityCatalogCapture,
    messageId: string,
    sentAt: string,
  ): MessageBusSnapshot {
    const inputError = sendMessageInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertAgentCapture(agentCapture);
    if (input.expectedAgentCatalogRevision !== agentCapture.revision) {
      throw new AppError('VALIDATION_ERROR', 'Agent catalog revision is stale');
    }
    const current = this.messageStateFor(input.workspacePath, agentCapture);
    if (input.expectedRevision !== current.revision) {
      throw new AppError('VALIDATION_ERROR', 'Message Bus revision is stale');
    }
    const source = agentCapture.agents.find(
      (agent) => agent.id === input.sourceAgentId && agent.enabled,
    );
    const target = agentCapture.agents.find(
      (agent) => agent.id === input.targetAgentId && agent.enabled,
    );
    if (!source || !target) {
      throw new AppError('VALIDATION_ERROR', 'Message participants must be enabled current Agents');
    }
    const message: MessageBusMessage = {
      id: messageId,
      sentAt,
      outcome: 'simulated',
      source: identityFromAgent(source),
      target: identityFromAgent(target),
      body: input.body,
    };
    const next = cloneMessageBusState(current);
    next.revision = current.revision + 1;
    next.messages.push(message);
    const stateError = messageBusStateValidationError(next);
    if (stateError) throw new AppError('VALIDATION_ERROR', stateError);
    const projected = this.projectMessages(input.workspacePath, next, agentCapture);
    this.messageStates.set(input.workspacePath, cloneMessageBusState(next));
    return cloneMessageBusSnapshot(projected);
  }

  loadTodos(workspacePath: string): TodoSnapshot {
    const inputError = todoLoadInputValidationError({ workspacePath });
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    return this.projectTodos(workspacePath, this.todoStateFor(workspacePath));
  }

  mutateTodo(input: TodoMutationInput, metadata: TodoMutationMetadata): TodoSnapshot {
    const inputError = todoMutationInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const current = this.todoStateFor(input.workspacePath);
    if (input.expectedRevision !== current.revision) {
      throw new AppError('VALIDATION_ERROR', 'Todo revision is stale');
    }
    const next = cloneTodoState(current);
    let changed = true;
    switch (input.action) {
      case 'create-todo':
        if (!metadata.id) throw new AppError('VALIDATION_ERROR', 'Todo creation ID is unavailable');
        if (next.items.some((item) => item.id === metadata.id)) {
          throw new AppError('VALIDATION_ERROR', 'Todo ID already exists');
        }
        next.items.push({
          id: metadata.id,
          title: input.title,
          description: input.description,
          status: 'pending',
          createdAt: metadata.timestamp,
          updatedAt: metadata.timestamp,
        });
        break;
      case 'update-todo': {
        const todo = requireTodo(next, input.todoId);
        changed = todo.title !== input.title || todo.description !== input.description;
        if (changed) {
          todo.title = input.title;
          todo.description = input.description;
          todo.updatedAt = metadata.timestamp;
        }
        break;
      }
      case 'set-status': {
        const todo = requireTodo(next, input.todoId);
        if (!todoStatusTransitionAllowed(todo.status, input.status)) {
          throw new AppError('VALIDATION_ERROR', 'Todo status transition is invalid');
        }
        changed = todo.status !== input.status;
        if (changed) {
          todo.status = input.status;
          todo.updatedAt = metadata.timestamp;
        }
        break;
      }
      case 'remove-todo':
        requireTodo(next, input.todoId);
        next.items = next.items.filter((item) => item.id !== input.todoId);
        break;
      default:
        return assertNever(input);
    }
    if (!changed) return this.projectTodos(input.workspacePath, current);
    next.revision = current.revision + 1;
    const stateError = todoStateValidationError(next);
    if (stateError) throw new AppError('VALIDATION_ERROR', stateError);
    const projected = this.projectTodos(input.workspacePath, next);
    this.todoStates.set(input.workspacePath, cloneTodoState(next));
    return cloneTodoSnapshot(projected);
  }

  reset(): void {
    this.generation += 1;
    this.policyStates.clear();
    this.messageStates.clear();
    this.todoStates.clear();
  }

  private policyStateFor(workspacePath: string): ExecutionPolicyState {
    const current = this.policyStates.get(workspacePath);
    if (current) return current;
    const state = cloneExecutionPolicyState(this.fixture.policyState);
    this.policyStates.set(workspacePath, state);
    return this.policyStates.get(workspacePath)!;
  }

  private policyPreferenceFor(
    state: ExecutionPolicyState,
    stageId: string,
  ): StageExecutionPolicyPreference {
    return cloneStageExecutionPolicyPreference(
      state.preferences.find((preference) => preference.stageId === stageId)
        ?? this.fixture.policyDefaults.find((preference) => preference.stageId === stageId)
        ?? defaultStageExecutionPolicyPreference(stageId),
    );
  }

  private projectPolicy(
    workspacePath: string,
    state: ExecutionPolicyState,
    stageCapture: StageIdentityCatalogCapture,
  ): ExecutionPolicySnapshot {
    const snapshot = projectExecutionPolicySnapshot(
      workspacePath,
      state,
      stageCapture.revision,
      stageCapture.stages,
      this.fixture.policyDefaults,
    );
    const error = executionPolicySnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneExecutionPolicySnapshot(snapshot);
  }

  private messageStateFor(
    workspacePath: string,
    agentCapture: AgentIdentityCatalogCapture,
  ): MessageBusState {
    const current = this.messageStates.get(workspacePath);
    if (current) return current;
    const state: MessageBusState = {
      revision: 1,
      messages: this.fixture.messageSpecs.map((spec) => this.messageFromFixture(spec, agentCapture)),
    };
    const error = messageBusStateValidationError(state);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.messageStates.set(workspacePath, cloneMessageBusState(state));
    return this.messageStates.get(workspacePath)!;
  }

  private messageFromFixture(
    spec: MessageBusFixtureSpec,
    agentCapture: AgentIdentityCatalogCapture,
  ): MessageBusMessage {
    const source = agentCapture.agents.find((agent) => agent.id === spec.sourceAgentId);
    const target = agentCapture.agents.find((agent) => agent.id === spec.targetAgentId);
    if (!source || !target) {
      throw new AppError('VALIDATION_ERROR', 'Message fixture Agent identity is unavailable');
    }
    return {
      id: spec.id,
      sentAt: spec.sentAt,
      outcome: 'simulated',
      source: identityFromAgent(source),
      target: identityFromAgent(target),
      body: spec.body,
    };
  }

  private projectMessages(
    workspacePath: string,
    state: MessageBusState,
    agentCapture: AgentIdentityCatalogCapture,
  ): MessageBusSnapshot {
    const participants = agentCapture.agents
      .filter((agent) => agent.enabled)
      .map(identityFromAgent);
    const snapshot = projectMessageBusSnapshot(
      workspacePath,
      state,
      agentCapture.revision,
      participants,
    );
    const error = messageBusSnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneMessageBusSnapshot(snapshot);
  }

  private todoStateFor(workspacePath: string): TodoState {
    const current = this.todoStates.get(workspacePath);
    if (current) return current;
    this.todoStates.set(workspacePath, cloneTodoState(this.fixture.todoState));
    return this.todoStates.get(workspacePath)!;
  }

  private projectTodos(workspacePath: string, state: TodoState): TodoSnapshot {
    const snapshot = projectTodoSnapshot(workspacePath, state);
    const error = todoSnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneTodoSnapshot(snapshot);
  }

  private assertStageCapture(
    workspacePath: string,
    capture: StageIdentityCatalogCapture,
  ): void {
    if (
      capture.workspacePath !== workspacePath
      || !nonNegativeInteger(capture.generation)
      || !positiveInteger(capture.revision)
      || !Array.isArray(capture.stages)
    ) {
      throw new AppError('VALIDATION_ERROR', 'Stage identity capture is invalid');
    }
  }

  private assertAgentCapture(capture: AgentIdentityCatalogCapture): void {
    if (
      !nonNegativeInteger(capture.generation)
      || !positiveInteger(capture.revision)
      || !Array.isArray(capture.agents)
    ) {
      throw new AppError('VALIDATION_ERROR', 'Agent identity capture is invalid');
    }
  }

  private assertPolicyRevision(state: ExecutionPolicyState, expectedRevision: number): void {
    if (expectedRevision !== state.revision) {
      throw new AppError('VALIDATION_ERROR', 'Execution policy revision is stale');
    }
  }
}

function identityFromAgent(agent: AgentIdentityCatalogEntry): MessageBusParticipant {
  return {
    id: agent.id,
    kind: agent.kind,
    displayName: agent.displayName,
    role: agent.role,
  };
}

function requireTodo(state: TodoState, todoId: string) {
  const todo = state.items.find((item) => item.id === todoId);
  if (!todo) throw new AppError('NOT_FOUND', 'Todo item was not found');
  return todo;
}

function cloneFixture(fixture: ExecutionCoordinationFixture): ExecutionCoordinationFixture {
  return {
    policyState: cloneExecutionPolicyState(fixture.policyState),
    policyDefaults: fixture.policyDefaults.map(cloneStageExecutionPolicyPreference),
    messageSpecs: fixture.messageSpecs.map((spec) => ({ ...spec })),
    todoState: cloneTodoState(fixture.todoState),
  };
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function nonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function assertNever(value: never): never {
  throw new AppError('VALIDATION_ERROR', `Unhandled execution coordination action: ${String(value)}`);
}
