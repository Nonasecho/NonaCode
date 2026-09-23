import { useCallback, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';

import type {
  ExecutionPolicySnapshot,
  RestoreExecutionPolicyDefaultsInput,
  RetriableExecutionPolicyOperation,
  UpdateStageExecutionPolicyInput,
} from '../../domain/executionPolicy';
import type { MessageBusSnapshot, SendMessageInput } from '../../domain/messageBus';
import type {
  RetriableTodoMutationInput,
  TodoMutationInput,
  TodoSnapshot,
} from '../../domain/todo';
import type { Translate } from '../../i18n';
import type { ExecutionCoordinationController } from './ExecutionCoordinationController';

/**
 * The three domain state machines of `useExecutionCoordinationState`: the execution-policy
 * projection, the Mock Message Bus projection, and the Todo projection, each with its own
 * commands and its own revision-bound retry.
 *
 * The seam is real and was verified from the code rather than assumed from the symmetry: every
 * guard in this module reads only its own domain's read/mutation token pair plus the shared
 * workspace-path ref, and no member of one domain reads or writes another domain's state, refs
 * or tokens. The three read/write locks are therefore independent - an in-flight policy
 * mutation never blocks a message-bus load, or the reverse - and the seam falls exactly where
 * the locks stop seeing each other.
 *
 * What the domains *do* share is infrastructure, and the parent keeps all of it because it is
 * the only scope that can: one `ExecutionCoordinationController` (whose `cancelAll()` bumps all
 * six epochs at once), the `executionCoordinationWorkspacePathRef` activation gate, and the
 * translator. The parent also keeps everything that spans more than one domain - the activation
 * effect, `refreshExecutionCoordination`, `cancelExecutionCoordinationWork` (the only
 * cross-subsystem atomic operation), `error` / `dismissErrors`, `rebind` and the `viewProps`
 * assembly. For the two spanning paths this module exposes narrow per-domain work-control
 * functions (`cancelXWork` / `clearXSnapshot` / `dismissXErrors`) instead of hiding them, so the
 * parent clears each domain at the same points and in the same order as before the split.
 *
 * Each domain converts its retry descriptor into a `...RetryAvailable` boolean and keeps the
 * descriptor private, so the parent can render the retry affordance without being able to replay
 * a command behind the owning domain's back.
 *
 * The injected controller and workspace-path ref keep the parent's own identifiers so the moved
 * callback bodies and their dependency arrays are verbatim, which is what makes this a move
 * rather than a rewrite.
 */

export interface ExecutionCoordinationDomainInput {
  /** Shared by all three domains; its `cancelAll()` invalidates all six epochs at once. */
  executionCoordinationController: ExecutionCoordinationController;
  /** Written by the parent in its activation effect and in `rebind`; read here by reference. */
  executionCoordinationWorkspacePathRef: MutableRefObject<string | null>;
  t: Translate;
}

export interface ExecutionPolicyDomainState {
  executionPolicySnapshot: ExecutionPolicySnapshot | null;
  executionPolicyLoading: boolean;
  executionPolicyError: string | null;
  executionPolicyMutationPending: boolean;
  executionPolicyMutationError: string | null;
  /** Whether the last failed policy command carries a descriptor the domain can replay. */
  policyRetryAvailable: boolean;
  refreshExecutionPolicy: () => Promise<boolean>;
  updateExecutionPolicy: (input: UpdateStageExecutionPolicyInput) => Promise<boolean>;
  restoreExecutionPolicyDefaults: (input: RestoreExecutionPolicyDefaultsInput) => Promise<boolean>;
  retryExecutionPolicy: () => void;
  /** Policy half of the parent's `cancelExecutionCoordinationWork`; `controller.cancelAll()` stays there. */
  cancelPolicyWork: () => void;
  /** Policy half of the parent's projection clear. */
  clearPolicySnapshot: () => void;
  /** Policy half of the parent's `dismissErrors`. */
  dismissPolicyErrors: () => void;
}

export function useExecutionPolicyDomainState({
  executionCoordinationController,
  executionCoordinationWorkspacePathRef,
  t,
}: ExecutionCoordinationDomainInput): ExecutionPolicyDomainState {
  const [executionPolicySnapshot, setExecutionPolicySnapshot] = useState<ExecutionPolicySnapshot | null>(null);
  const [executionPolicyLoading, setExecutionPolicyLoading] = useState(false);
  const [executionPolicyError, setExecutionPolicyError] = useState<string | null>(null);
  const [executionPolicyMutationPending, setExecutionPolicyMutationPending] = useState(false);
  const [executionPolicyMutationError, setExecutionPolicyMutationError] = useState<string | null>(null);
  const [executionPolicyRetryOperation, setExecutionPolicyRetryOperation] = useState<RetriableExecutionPolicyOperation | null>(null);
  const executionPolicyReadTokenRef = useRef<symbol | null>(null);
  const executionPolicyMutationTokenRef = useRef<symbol | null>(null);

  const applyExecutionPolicySnapshot = useCallback((snapshot: ExecutionPolicySnapshot) => {
    setExecutionPolicySnapshot(snapshot);
    setExecutionPolicyError(null);
    setExecutionPolicyMutationError(null);
    setExecutionPolicyRetryOperation(null);
  }, []);

  const refreshExecutionPolicy = useCallback(async (): Promise<boolean> => {
    const workspacePath = executionCoordinationWorkspacePathRef.current;
    if (!workspacePath) return false;
    const token = Symbol('execution-policy-read');
    executionPolicyReadTokenRef.current = token;
    setExecutionPolicyLoading(true);
    setExecutionPolicyError(null);
    try {
      const snapshot = await executionCoordinationController.refreshPolicy();
      if (
        snapshot === null
        || executionPolicyReadTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== workspacePath
      ) return false;
      applyExecutionPolicySnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        executionPolicyReadTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === workspacePath
      ) {
        setExecutionPolicyError(t('components.coordination.error.policyLoad'));
      }
      return false;
    } finally {
      if (executionPolicyReadTokenRef.current === token) {
        executionPolicyReadTokenRef.current = null;
        setExecutionPolicyLoading(false);
      }
    }
  }, [applyExecutionPolicySnapshot, executionCoordinationController, t]);

  const updateExecutionPolicy = useCallback(async (
    input: UpdateStageExecutionPolicyInput,
  ): Promise<boolean> => {
    if (
      executionPolicyMutationTokenRef.current
      || input.workspacePath !== executionCoordinationWorkspacePathRef.current
    ) return false;
    const token = Symbol('execution-policy-update');
    executionPolicyMutationTokenRef.current = token;
    setExecutionPolicyMutationPending(true);
    setExecutionPolicyMutationError(null);
    setExecutionPolicyRetryOperation(null);
    try {
      const snapshot = await executionCoordinationController.updatePolicy(input);
      if (
        snapshot === null
        || executionPolicyMutationTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyExecutionPolicySnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        executionPolicyMutationTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === input.workspacePath
      ) {
        setExecutionPolicyMutationError(t('components.coordination.error.policyMutation'));
      }
      return false;
    } finally {
      if (executionPolicyMutationTokenRef.current === token) {
        executionPolicyMutationTokenRef.current = null;
        setExecutionPolicyMutationPending(false);
      }
    }
  }, [applyExecutionPolicySnapshot, executionCoordinationController, t]);

  const restoreExecutionPolicyDefaults = useCallback(async (
    input: RestoreExecutionPolicyDefaultsInput,
  ): Promise<boolean> => {
    if (
      executionPolicyMutationTokenRef.current
      || input.workspacePath !== executionCoordinationWorkspacePathRef.current
    ) return false;
    const token = Symbol('execution-policy-restore-defaults');
    executionPolicyMutationTokenRef.current = token;
    setExecutionPolicyMutationPending(true);
    setExecutionPolicyMutationError(null);
    setExecutionPolicyRetryOperation(null);
    try {
      const snapshot = await executionCoordinationController.restorePolicyDefaults(input);
      if (
        snapshot === null
        || executionPolicyMutationTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyExecutionPolicySnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        executionPolicyMutationTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === input.workspacePath
      ) {
        setExecutionPolicyMutationError(t('components.coordination.error.policyMutation'));
        setExecutionPolicyRetryOperation(
          executionCoordinationController.retriablePolicyRestore(input),
        );
      }
      return false;
    } finally {
      if (executionPolicyMutationTokenRef.current === token) {
        executionPolicyMutationTokenRef.current = null;
        setExecutionPolicyMutationPending(false);
      }
    }
  }, [applyExecutionPolicySnapshot, executionCoordinationController, t]);

  const retryExecutionPolicy = useCallback(() => {
    if (executionPolicyRetryOperation?.action === 'restore-defaults') {
      void restoreExecutionPolicyDefaults(executionPolicyRetryOperation.input);
    }
  }, [executionPolicyRetryOperation, restoreExecutionPolicyDefaults]);

  const cancelPolicyWork = useCallback(() => {
    executionPolicyReadTokenRef.current = null;
    executionPolicyMutationTokenRef.current = null;
    setExecutionPolicyLoading(false);
    setExecutionPolicyError(null);
    setExecutionPolicyMutationPending(false);
    setExecutionPolicyMutationError(null);
    setExecutionPolicyRetryOperation(null);
  }, []);

  const clearPolicySnapshot = useCallback(() => {
    setExecutionPolicySnapshot(null);
  }, []);

  const dismissPolicyErrors = useCallback(() => {
    if (executionPolicyError) setExecutionPolicyError(null);
    if (executionPolicyMutationError) setExecutionPolicyMutationError(null);
  }, [executionPolicyError, executionPolicyMutationError]);

  return {
    executionPolicySnapshot,
    executionPolicyLoading,
    executionPolicyError,
    executionPolicyMutationPending,
    executionPolicyMutationError,
    policyRetryAvailable: executionPolicyRetryOperation !== null,
    refreshExecutionPolicy,
    updateExecutionPolicy,
    restoreExecutionPolicyDefaults,
    retryExecutionPolicy,
    cancelPolicyWork,
    clearPolicySnapshot,
    dismissPolicyErrors,
  };
}

export interface MessageBusDomainState {
  messageBusSnapshot: MessageBusSnapshot | null;
  messageBusLoading: boolean;
  messageBusError: string | null;
  messageBusSendPending: boolean;
  messageBusSendError: string | null;
  refreshMessageBus: () => Promise<boolean>;
  sendMessageBusMessage: (input: SendMessageInput) => Promise<boolean>;
  /** Message Bus half of the parent's `cancelExecutionCoordinationWork`. */
  cancelMessageBusWork: () => void;
  /** Message Bus half of the parent's projection clear. */
  clearMessageBusSnapshot: () => void;
  /** Message Bus half of the parent's `dismissErrors`. */
  dismissMessageBusErrors: () => void;
}

export function useMessageBusDomainState({
  executionCoordinationController,
  executionCoordinationWorkspacePathRef,
  t,
}: ExecutionCoordinationDomainInput): MessageBusDomainState {
  const [messageBusSnapshot, setMessageBusSnapshot] = useState<MessageBusSnapshot | null>(null);
  const [messageBusLoading, setMessageBusLoading] = useState(false);
  const [messageBusError, setMessageBusError] = useState<string | null>(null);
  const [messageBusSendPending, setMessageBusSendPending] = useState(false);
  const [messageBusSendError, setMessageBusSendError] = useState<string | null>(null);
  const messageBusReadTokenRef = useRef<symbol | null>(null);
  const messageBusSendTokenRef = useRef<symbol | null>(null);

  const applyMessageBusSnapshot = useCallback((snapshot: MessageBusSnapshot) => {
    setMessageBusSnapshot(snapshot);
    setMessageBusError(null);
    setMessageBusSendError(null);
  }, []);

  const refreshMessageBus = useCallback(async (): Promise<boolean> => {
    const workspacePath = executionCoordinationWorkspacePathRef.current;
    if (!workspacePath) return false;
    const token = Symbol('message-bus-read');
    messageBusReadTokenRef.current = token;
    setMessageBusLoading(true);
    setMessageBusError(null);
    try {
      const snapshot = await executionCoordinationController.refreshMessages();
      if (
        snapshot === null
        || messageBusReadTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== workspacePath
      ) return false;
      applyMessageBusSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        messageBusReadTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === workspacePath
      ) {
        setMessageBusError(t('components.coordination.error.messagesLoad'));
      }
      return false;
    } finally {
      if (messageBusReadTokenRef.current === token) {
        messageBusReadTokenRef.current = null;
        setMessageBusLoading(false);
      }
    }
  }, [applyMessageBusSnapshot, executionCoordinationController, t]);

  const sendMessageBusMessage = useCallback(async (input: SendMessageInput): Promise<boolean> => {
    if (
      messageBusSendTokenRef.current
      || input.workspacePath !== executionCoordinationWorkspacePathRef.current
    ) return false;
    const token = Symbol('message-bus-send');
    messageBusSendTokenRef.current = token;
    setMessageBusSendPending(true);
    setMessageBusSendError(null);
    try {
      const snapshot = await executionCoordinationController.sendMessage(input);
      if (
        snapshot === null
        || messageBusSendTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyMessageBusSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        messageBusSendTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === input.workspacePath
      ) {
        setMessageBusSendError(t('components.coordination.error.messagesSend'));
      }
      return false;
    } finally {
      if (messageBusSendTokenRef.current === token) {
        messageBusSendTokenRef.current = null;
        setMessageBusSendPending(false);
      }
    }
  }, [applyMessageBusSnapshot, executionCoordinationController, t]);

  const cancelMessageBusWork = useCallback(() => {
    messageBusReadTokenRef.current = null;
    messageBusSendTokenRef.current = null;
    setMessageBusLoading(false);
    setMessageBusError(null);
    setMessageBusSendPending(false);
    setMessageBusSendError(null);
  }, []);

  const clearMessageBusSnapshot = useCallback(() => {
    setMessageBusSnapshot(null);
  }, []);

  const dismissMessageBusErrors = useCallback(() => {
    if (messageBusError) setMessageBusError(null);
    if (messageBusSendError) setMessageBusSendError(null);
  }, [messageBusError, messageBusSendError]);

  return {
    messageBusSnapshot,
    messageBusLoading,
    messageBusError,
    messageBusSendPending,
    messageBusSendError,
    refreshMessageBus,
    sendMessageBusMessage,
    cancelMessageBusWork,
    clearMessageBusSnapshot,
    dismissMessageBusErrors,
  };
}

export interface TodoDomainState {
  todoSnapshot: TodoSnapshot | null;
  todoLoading: boolean;
  todoError: string | null;
  todoMutationPending: boolean;
  todoMutationError: string | null;
  /** Whether the last failed Todo mutation carries a descriptor the domain can replay. */
  todoRetryAvailable: boolean;
  refreshTodos: () => Promise<boolean>;
  mutateTodo: (input: TodoMutationInput) => Promise<boolean>;
  retryTodoMutation: () => void;
  /** Todo half of the parent's `cancelExecutionCoordinationWork`. */
  cancelTodoWork: () => void;
  /** Todo half of the parent's projection clear. */
  clearTodoSnapshot: () => void;
  /** Todo half of the parent's `dismissErrors`. */
  dismissTodoErrors: () => void;
}

export function useTodoDomainState({
  executionCoordinationController,
  executionCoordinationWorkspacePathRef,
  t,
}: ExecutionCoordinationDomainInput): TodoDomainState {
  const [todoSnapshot, setTodoSnapshot] = useState<TodoSnapshot | null>(null);
  const [todoLoading, setTodoLoading] = useState(false);
  const [todoError, setTodoError] = useState<string | null>(null);
  const [todoMutationPending, setTodoMutationPending] = useState(false);
  const [todoMutationError, setTodoMutationError] = useState<string | null>(null);
  const [todoRetryInput, setTodoRetryInput] = useState<RetriableTodoMutationInput | null>(null);
  const todoReadTokenRef = useRef<symbol | null>(null);
  const todoMutationTokenRef = useRef<symbol | null>(null);

  const applyTodoSnapshot = useCallback((snapshot: TodoSnapshot) => {
    setTodoSnapshot(snapshot);
    setTodoError(null);
    setTodoMutationError(null);
    setTodoRetryInput(null);
  }, []);

  const refreshTodos = useCallback(async (): Promise<boolean> => {
    const workspacePath = executionCoordinationWorkspacePathRef.current;
    if (!workspacePath) return false;
    const token = Symbol('todo-read');
    todoReadTokenRef.current = token;
    setTodoLoading(true);
    setTodoError(null);
    try {
      const snapshot = await executionCoordinationController.refreshTodos();
      if (
        snapshot === null
        || todoReadTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== workspacePath
      ) return false;
      applyTodoSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        todoReadTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === workspacePath
      ) {
        setTodoError(t('components.coordination.error.todosLoad'));
      }
      return false;
    } finally {
      if (todoReadTokenRef.current === token) {
        todoReadTokenRef.current = null;
        setTodoLoading(false);
      }
    }
  }, [applyTodoSnapshot, executionCoordinationController, t]);

  const mutateTodo = useCallback(async (input: TodoMutationInput): Promise<boolean> => {
    if (
      todoMutationTokenRef.current
      || input.workspacePath !== executionCoordinationWorkspacePathRef.current
    ) return false;
    const token = Symbol(input.action);
    todoMutationTokenRef.current = token;
    setTodoMutationPending(true);
    setTodoMutationError(null);
    setTodoRetryInput(null);
    try {
      const snapshot = await executionCoordinationController.mutateTodo(input);
      if (
        snapshot === null
        || todoMutationTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyTodoSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        todoMutationTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === input.workspacePath
      ) {
        setTodoMutationError(t('components.coordination.error.todosMutation'));
        setTodoRetryInput(executionCoordinationController.retriableTodoMutation(input));
      }
      return false;
    } finally {
      if (todoMutationTokenRef.current === token) {
        todoMutationTokenRef.current = null;
        setTodoMutationPending(false);
      }
    }
  }, [applyTodoSnapshot, executionCoordinationController, t]);

  const retryTodoMutation = useCallback(() => {
    if (todoRetryInput) void mutateTodo(todoRetryInput);
  }, [mutateTodo, todoRetryInput]);

  const cancelTodoWork = useCallback(() => {
    todoReadTokenRef.current = null;
    todoMutationTokenRef.current = null;
    setTodoLoading(false);
    setTodoError(null);
    setTodoMutationPending(false);
    setTodoMutationError(null);
    setTodoRetryInput(null);
  }, []);

  const clearTodoSnapshot = useCallback(() => {
    setTodoSnapshot(null);
  }, []);

  const dismissTodoErrors = useCallback(() => {
    if (todoError) setTodoError(null);
    if (todoMutationError) setTodoMutationError(null);
  }, [todoError, todoMutationError]);

  return {
    todoSnapshot,
    todoLoading,
    todoError,
    todoMutationPending,
    todoMutationError,
    todoRetryAvailable: todoRetryInput !== null,
    refreshTodos,
    mutateTodo,
    retryTodoMutation,
    cancelTodoWork,
    clearTodoSnapshot,
    dismissTodoErrors,
  };
}
