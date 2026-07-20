import type {
  ExecutionPolicyState,
  StageExecutionPolicyPreference,
} from '../../domain/executionPolicy';
import {
  cloneExecutionPolicyState,
  cloneStageExecutionPolicyPreference,
  executionPolicyStateValidationError,
} from '../../domain/executionPolicy';
import type { MessageBusState } from '../../domain/messageBus';
import {
  cloneMessageBusState,
  messageBusStateValidationError,
} from '../../domain/messageBus';
import type { TodoState } from '../../domain/todo';
import { cloneTodoState, todoStateValidationError } from '../../domain/todo';

export interface MessageBusFixtureSpec {
  id: string;
  sentAt: string;
  sourceAgentId: string;
  targetAgentId: string;
  body: string;
}

export interface ExecutionCoordinationFixture {
  policyState: ExecutionPolicyState;
  policyDefaults: StageExecutionPolicyPreference[];
  messageSpecs: MessageBusFixtureSpec[];
  todoState: TodoState;
}

const initialPolicyDefaults: StageExecutionPolicyPreference[] = [
  {
    stageId: 'design',
    mode: 'readonly',
    applyPolicy: 'none',
    allowedOutputPaths: [],
  },
  {
    stageId: 'research',
    mode: 'readonly',
    applyPolicy: 'none',
    allowedOutputPaths: [],
  },
  {
    stageId: 'coding',
    mode: 'worktree',
    applyPolicy: 'explicit',
    allowedOutputPaths: ['src/**', 'tests/**'],
  },
  {
    stageId: 'audit',
    mode: 'readonly',
    applyPolicy: 'none',
    allowedOutputPaths: [],
  },
];

const initialMessageSpecs: MessageBusFixtureSpec[] = [
  {
    id: 'message-fixture-1',
    sentAt: '2026-07-17T23:58:00.000Z',
    sourceAgentId: 'orchestrator-main',
    targetAgentId: 'research-specialist',
    body: 'Collect source-backed evidence for the current policy boundary.',
  },
  {
    id: 'message-fixture-2',
    sentAt: '2026-07-17T23:59:00.000Z',
    sourceAgentId: 'research-specialist',
    targetAgentId: 'orchestrator-main',
    body: 'The current workflow remains simulated and session-only.',
  },
];

const initialTodoState: TodoState = {
  revision: 1,
  items: [
    {
      id: 'todo-fixture-1',
      title: 'Review execution policy boundaries',
      description: 'Confirm that policy settings do not create a worktree or apply files.',
      status: 'pending',
      createdAt: '2026-07-17T23:56:00.000Z',
      updatedAt: '2026-07-17T23:56:00.000Z',
    },
    {
      id: 'todo-fixture-2',
      title: 'Inspect simulated coordination state',
      description: 'Verify Message Bus history and Todo state remain in session memory.',
      status: 'in-progress',
      createdAt: '2026-07-17T23:57:00.000Z',
      updatedAt: '2026-07-17T23:57:00.000Z',
    },
  ],
};

export function createExecutionCoordinationFixture(): ExecutionCoordinationFixture {
  const policyState: ExecutionPolicyState = {
    revision: 1,
    preferences: initialPolicyDefaults.map(cloneStageExecutionPolicyPreference),
  };
  const policyError = executionPolicyStateValidationError(policyState);
  if (policyError) throw new Error(policyError);
  const todoError = todoStateValidationError(initialTodoState);
  if (todoError) throw new Error(todoError);
  return {
    policyState: cloneExecutionPolicyState(policyState),
    policyDefaults: initialPolicyDefaults.map(cloneStageExecutionPolicyPreference),
    messageSpecs: initialMessageSpecs.map((spec) => ({ ...spec })),
    todoState: cloneTodoState(initialTodoState),
  };
}

export function cloneMessageFixtureState(state: MessageBusState): MessageBusState {
  const error = messageBusStateValidationError(state);
  if (error) throw new Error(error);
  return cloneMessageBusState(state);
}
