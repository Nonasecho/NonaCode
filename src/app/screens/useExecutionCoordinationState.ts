import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { ComponentProps } from 'react';
import type { Workspace } from '../../domain/workspace';
import { ExecutionCoordinationController } from '../../features/execution-coordination/ExecutionCoordinationController';
import { ExecutionCoordinationView } from '../../features/execution-coordination/ExecutionCoordinationView';
import {
  useExecutionPolicyDomainState,
  useMessageBusDomainState,
  useTodoDomainState,
} from '../../features/execution-coordination/useExecutionCoordinationDomains';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';

/**
 * State for the execution-coordination panel (execution policy + message bus + todos).
 *
 * The largest single cluster lifted out of `AppShell` after Git, and the one with the
 * fewest seams: the three snapshots share one `ExecutionCoordinationController` and one
 * workspace path, so they travel together or not at all.
 *
 * This module is the coordination shell around three domain state machines that live in
 * `useExecutionCoordinationDomains` (see that module for why the seam falls exactly there).
 * It keeps only what spans the domains or is shared by all of them: the controller, the
 * workspace-path gate, the activation effect, `refreshExecutionCoordination`,
 * `cancelExecutionCoordinationWork` - the single cross-subsystem atomic reset - the aggregated
 * `error` / `dismissErrors`, `rebind`, and the `viewProps` assembly.
 *
 * Three shell handoffs remain, and they are the reason this is a hook rather than a
 * component:
 *
 * - `rebind` replaces the workspace-switch branch that cancels in-flight work and points
 *   the controller at the new workspace (the shell owns the switch ordering);
 * - `cancelWork` is called when the settings section changes and when navigating away -
 *   both shell-level transitions;
 * - `error` and `dismissErrors` feed the shell's single notification banner, which
 *   aggregates every screen's errors in one place.
 */
export interface ExecutionCoordinationStateInput {
  services: AppServices;
  t: Translate;
  /** Whether the execution panel is the visible settings section. */
  active: boolean;
  activeWorkspace: Workspace | null;
}

export interface ExecutionCoordinationState {
  viewProps: ComponentProps<typeof ExecutionCoordinationView>;
  /** Policy/bus/todo failures, for the shell's aggregated notification. */
  error: string | null;
  dismissErrors: () => void;
  /** Drops in-flight work; called on settings-section change and when navigating away. */
  cancelWork: (clearSnapshots?: boolean) => void;
  /** Cancels in-flight work and re-points the controller at another workspace. */
  rebind: (nextWorkspacePath: string | null) => void;
}

export function useExecutionCoordinationState({
  services,
  t,
  active,
  activeWorkspace,
}: ExecutionCoordinationStateInput): ExecutionCoordinationState {
  const executionCoordinationWorkspacePathRef = useRef<string | null>(null);
  const executionCoordinationController = useMemo(
    () => new ExecutionCoordinationController(
      services.executionPolicy,
      services.messageBus,
      services.todo,
    ),
    [services.executionPolicy, services.messageBus, services.todo],
  );

  // Each domain owns its own state, refs and commands; the parent injects only the
  // infrastructure the three share, and keeps every path that spans them. The returns are
  // destructured rather than spread so no domain-only field can leak into this hook's shape.
  const {
    executionPolicySnapshot,
    executionPolicyLoading,
    executionPolicyError,
    executionPolicyMutationPending,
    executionPolicyMutationError,
    policyRetryAvailable,
    refreshExecutionPolicy,
    updateExecutionPolicy,
    restoreExecutionPolicyDefaults,
    retryExecutionPolicy,
    cancelPolicyWork,
    clearPolicySnapshot,
    dismissPolicyErrors,
  } = useExecutionPolicyDomainState({
    executionCoordinationController,
    executionCoordinationWorkspacePathRef,
    t,
  });
  const {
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
  } = useMessageBusDomainState({
    executionCoordinationController,
    executionCoordinationWorkspacePathRef,
    t,
  });
  const {
    todoSnapshot,
    todoLoading,
    todoError,
    todoMutationPending,
    todoMutationError,
    todoRetryAvailable,
    refreshTodos,
    mutateTodo,
    retryTodoMutation,
    cancelTodoWork,
    clearTodoSnapshot,
    dismissTodoErrors,
  } = useTodoDomainState({
    executionCoordinationController,
    executionCoordinationWorkspacePathRef,
    t,
  });

  const refreshExecutionCoordination = useCallback(() => {
    void refreshExecutionPolicy();
    void refreshMessageBus();
    void refreshTodos();
  }, [refreshExecutionPolicy, refreshMessageBus, refreshTodos]);

  const cancelExecutionCoordinationWork = useCallback((clearSnapshots = false) => {
    executionCoordinationController.cancelAll();
    // Each domain drops its own tokens and visible slots, in the same order as before the
    // split; every one of these is a ref write or a `setState` in a single synchronous
    // callback, so React still commits one batch and no render observes a half-cleared panel.
    cancelPolicyWork();
    cancelMessageBusWork();
    cancelTodoWork();
    if (clearSnapshots) {
      clearPolicySnapshot();
      clearMessageBusSnapshot();
      clearTodoSnapshot();
    }
  }, [
    cancelMessageBusWork,
    cancelPolicyWork,
    cancelTodoWork,
    clearMessageBusSnapshot,
    clearPolicySnapshot,
    clearTodoSnapshot,
    executionCoordinationController,
  ]);
  useEffect(() => {
    if (!active) return;
    if (activeWorkspace?.status === 'available') {
      executionCoordinationWorkspacePathRef.current = activeWorkspace.path;
      executionCoordinationController.setActiveWorkspace(activeWorkspace.path);
      refreshExecutionCoordination();
    } else {
      executionCoordinationWorkspacePathRef.current = null;
      executionCoordinationController.setActiveWorkspace(null);
      cancelExecutionCoordinationWork(true);
    }
  }, [
    active,
    activeWorkspace?.path,
    activeWorkspace?.status,
    cancelExecutionCoordinationWork,
    executionCoordinationController,
    refreshExecutionCoordination,
  ]);

  const error = executionPolicyError
    ?? executionPolicyMutationError
    ?? messageBusError
    ?? messageBusSendError
    ?? todoError
    ?? todoMutationError;

  const dismissErrors = useCallback(() => {
    dismissPolicyErrors();
    dismissMessageBusErrors();
    dismissTodoErrors();
  }, [dismissMessageBusErrors, dismissPolicyErrors, dismissTodoErrors]);

  const rebind = useCallback((nextWorkspacePath: string | null) => {
    if (nextWorkspacePath === executionCoordinationWorkspacePathRef.current) return;
    cancelExecutionCoordinationWork(true);
    executionCoordinationWorkspacePathRef.current = nextWorkspacePath;
    executionCoordinationController.setActiveWorkspace(nextWorkspacePath);
  }, [cancelExecutionCoordinationWork, executionCoordinationController]);

  const viewProps: ComponentProps<typeof ExecutionCoordinationView> = {
    state: {
      workspacePath: activeWorkspace?.path ?? t('shell.workspace.none'),
      policySnapshot: executionPolicySnapshot,
      policyLoading: executionPolicyLoading,
      policyError: executionPolicyError,
      policyMutationPending: executionPolicyMutationPending,
      policyMutationError: executionPolicyMutationError,
      policyRetryAvailable,
      messageSnapshot: messageBusSnapshot,
      messageLoading: messageBusLoading,
      messageError: messageBusError,
      messageSendPending: messageBusSendPending,
      messageSendError: messageBusSendError,
      todoSnapshot,
      todoLoading,
      todoError,
      todoMutationPending,
      todoMutationError,
      todoRetryAvailable,
    },
    actions: {
      onRefreshAll: refreshExecutionCoordination,
      onRefreshPolicy: () => void refreshExecutionPolicy(),
      onUpdatePolicy: updateExecutionPolicy,
      onRestorePolicyDefaults: restoreExecutionPolicyDefaults,
      onRetryPolicy: retryExecutionPolicy,
      onRefreshMessages: () => void refreshMessageBus(),
      onSendMessage: sendMessageBusMessage,
      onRefreshTodos: () => void refreshTodos(),
      onMutateTodo: mutateTodo,
      onRetryTodo: retryTodoMutation,
    },
  };

  return {
    viewProps,
    error,
    dismissErrors,
    cancelWork: cancelExecutionCoordinationWork,
    rebind,
  };
}
