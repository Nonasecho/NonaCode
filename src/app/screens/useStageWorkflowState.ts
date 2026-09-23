import { useCallback, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { type RestoreStageWorkflowDefaultsInput, type RetriableStageWorkflowOperation, type StageWorkflowMutationInput, type StageWorkflowSnapshot } from '../../domain/stageWorkflow';
import { type Workspace } from '../../domain/workspace';
import { type SkillLibraryStageBindingProps } from '../../features/skills/SkillsLibraryView';
import { StageWorkflowController } from '../../features/stage-workflow/StageWorkflowController';
import { StageWorkflowView } from '../../features/stage-workflow/StageWorkflowView';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';

/**
 * State for the stage workflow panel.
 *
 * The most entangled cluster so far, because two surfaces render it: the stages settings
 * panel and the skills library's authoring pane. The shell keeps the activation gate (it
 * needs the skills screen's own section state, which is declared after this hook) and the
 * binding that is handed to `useSkillsScreenState`, so this hook exposes three handoffs
 * beyond the view props: `rebind` (workspace switch), `activate` (activation effect),
 * `cancelWork` (settings-section change and navigating away), plus `binding` and
 * `error` / `dismissErrors` for the aggregated notification banner.
 */
export interface StageWorkflowStateInput {
  services: AppServices;
  t: Translate;
  activeWorkspace: Workspace | null;
}

export interface StageWorkflowState {
  viewProps: ComponentProps<typeof StageWorkflowView>;
  /** The stage binding the skills library renders while authoring. */
  binding: SkillLibraryStageBindingProps;
  /** Read and mutation failures, for the shell's aggregated notification. */
  error: string | null;
  dismissErrors: () => void;
  /** Drops in-flight work; called on settings-section change and when navigating away. */
  cancelWork: (clearSnapshot?: boolean) => void;
  /** Cancels in-flight work and re-points the controller at another workspace. */
  rebind: (nextWorkspacePath: string | null) => void;
  /** Points the controller at the visible workspace and loads it (activation effect). */
  activate: (workspace: Workspace | null) => void;
}

export function useStageWorkflowState({
  services,
  t,
  activeWorkspace,
}: StageWorkflowStateInput): StageWorkflowState {
  const [stageWorkflowSnapshot, setStageWorkflowSnapshot] = useState<StageWorkflowSnapshot | null>(null);
  const [stageWorkflowLoading, setStageWorkflowLoading] = useState(false);
  const [stageWorkflowError, setStageWorkflowError] = useState<string | null>(null);
  const [stageWorkflowMutationPending, setStageWorkflowMutationPending] = useState(false);
  const [stageWorkflowMutationError, setStageWorkflowMutationError] = useState<string | null>(null);
  const [stageWorkflowRetryOperation, setStageWorkflowRetryOperation] = useState<RetriableStageWorkflowOperation | null>(null);
  const stageWorkflowWorkspacePathRef = useRef<string | null>(null);
  const stageWorkflowReadTokenRef = useRef<symbol | null>(null);
  const stageWorkflowMutationTokenRef = useRef<symbol | null>(null);
  const stageWorkflowController = useMemo(
    () => new StageWorkflowController(services.stageWorkflow),
    [services.stageWorkflow],
  );
  const applyStageWorkflowSnapshot = useCallback((snapshot: StageWorkflowSnapshot) => {
    setStageWorkflowSnapshot(snapshot);
    setStageWorkflowError(null);
    setStageWorkflowMutationError(null);
    setStageWorkflowRetryOperation(null);
  }, []);

  const refreshStageWorkflow = useCallback(async (): Promise<boolean> => {
    const workspacePath = stageWorkflowWorkspacePathRef.current;
    if (!workspacePath) return false;
    const token = Symbol('stage-workflow-read');
    stageWorkflowReadTokenRef.current = token;
    setStageWorkflowLoading(true);
    setStageWorkflowError(null);
    try {
      const snapshot = await stageWorkflowController.refresh();
      if (
        snapshot === null
        || stageWorkflowReadTokenRef.current !== token
        || stageWorkflowWorkspacePathRef.current !== workspacePath
      ) return false;
      applyStageWorkflowSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        stageWorkflowReadTokenRef.current === token
        && stageWorkflowWorkspacePathRef.current === workspacePath
      ) {
        setStageWorkflowError(t('shell.error.stageWorkflowLoad'));
      }
      return false;
    } finally {
      if (stageWorkflowReadTokenRef.current === token) {
        stageWorkflowReadTokenRef.current = null;
        setStageWorkflowLoading(false);
      }
    }
  }, [applyStageWorkflowSnapshot, stageWorkflowController, t]);

  const mutateStageWorkflow = useCallback(async (
    input: StageWorkflowMutationInput,
  ): Promise<boolean> => {
    if (
      stageWorkflowMutationTokenRef.current
      || input.workspacePath !== stageWorkflowWorkspacePathRef.current
    ) return false;
    const token = Symbol(input.action);
    stageWorkflowMutationTokenRef.current = token;
    setStageWorkflowMutationPending(true);
    setStageWorkflowMutationError(null);
    setStageWorkflowRetryOperation(null);
    try {
      const snapshot = await stageWorkflowController.mutate(input);
      if (
        snapshot === null
        || stageWorkflowMutationTokenRef.current !== token
        || stageWorkflowWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyStageWorkflowSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        stageWorkflowMutationTokenRef.current === token
        && stageWorkflowWorkspacePathRef.current === input.workspacePath
      ) {
        setStageWorkflowMutationError(t('shell.error.stageWorkflowSave'));
        setStageWorkflowRetryOperation(stageWorkflowController.retriableMutation(input));
      }
      return false;
    } finally {
      if (stageWorkflowMutationTokenRef.current === token) {
        stageWorkflowMutationTokenRef.current = null;
        setStageWorkflowMutationPending(false);
      }
    }
  }, [applyStageWorkflowSnapshot, stageWorkflowController, t]);

  const restoreStageWorkflowDefaults = useCallback(async (
    input: RestoreStageWorkflowDefaultsInput,
  ): Promise<boolean> => {
    if (
      stageWorkflowMutationTokenRef.current
      || input.workspacePath !== stageWorkflowWorkspacePathRef.current
    ) return false;
    const token = Symbol('stage-workflow-restore-defaults');
    stageWorkflowMutationTokenRef.current = token;
    setStageWorkflowMutationPending(true);
    setStageWorkflowMutationError(null);
    setStageWorkflowRetryOperation(null);
    try {
      const snapshot = await stageWorkflowController.restoreDefaults(input);
      if (
        snapshot === null
        || stageWorkflowMutationTokenRef.current !== token
        || stageWorkflowWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyStageWorkflowSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        stageWorkflowMutationTokenRef.current === token
        && stageWorkflowWorkspacePathRef.current === input.workspacePath
      ) {
        setStageWorkflowMutationError(t('shell.error.stageWorkflowSave'));
        setStageWorkflowRetryOperation(stageWorkflowController.retriableRestore(input));
      }
      return false;
    } finally {
      if (stageWorkflowMutationTokenRef.current === token) {
        stageWorkflowMutationTokenRef.current = null;
        setStageWorkflowMutationPending(false);
      }
    }
  }, [applyStageWorkflowSnapshot, stageWorkflowController, t]);

  const retryStageWorkflowMutation = useCallback(() => {
    if (stageWorkflowRetryOperation?.operation === 'mutation') {
      void mutateStageWorkflow(stageWorkflowRetryOperation.input);
    } else if (stageWorkflowRetryOperation?.operation === 'restore-defaults') {
      void restoreStageWorkflowDefaults(stageWorkflowRetryOperation.input);
    }
  }, [mutateStageWorkflow, restoreStageWorkflowDefaults, stageWorkflowRetryOperation]);

  const cancelStageWorkflowWork = useCallback((clearSnapshot = false) => {
    stageWorkflowController.cancelAll();
    stageWorkflowReadTokenRef.current = null;
    stageWorkflowMutationTokenRef.current = null;
    setStageWorkflowLoading(false);
    setStageWorkflowError(null);
    setStageWorkflowMutationPending(false);
    setStageWorkflowMutationError(null);
    setStageWorkflowRetryOperation(null);
    if (clearSnapshot) setStageWorkflowSnapshot(null);
  }, [stageWorkflowController]);

  const error = stageWorkflowError ?? stageWorkflowMutationError;

  const dismissErrors = useCallback(() => {
    if (stageWorkflowError) setStageWorkflowError(null);
    if (stageWorkflowMutationError) setStageWorkflowMutationError(null);
  }, [stageWorkflowError, stageWorkflowMutationError]);

  const rebind = useCallback((nextWorkspacePath: string | null) => {
    if (nextWorkspacePath === stageWorkflowWorkspacePathRef.current) return;
    cancelStageWorkflowWork(true);
    stageWorkflowWorkspacePathRef.current = nextWorkspacePath;
    stageWorkflowController.setActiveWorkspace(nextWorkspacePath);
  }, [cancelStageWorkflowWork, stageWorkflowController]);

  /**
   * What the shell's activation effect used to do inline. It stays a handoff because the
   * gate ("the stages panel or the skills library is showing") needs the skills screen's
   * own section state, which is declared after this hook.
   */
  const activate = useCallback((workspace: Workspace | null) => {
    if (workspace?.status === 'available') {
      stageWorkflowWorkspacePathRef.current = workspace.path;
      stageWorkflowController.setActiveWorkspace(workspace.path);
      void refreshStageWorkflow();
    } else {
      stageWorkflowWorkspacePathRef.current = null;
      stageWorkflowController.setActiveWorkspace(null);
      cancelStageWorkflowWork(true);
    }
  }, [cancelStageWorkflowWork, refreshStageWorkflow, stageWorkflowController]);

  const viewProps: ComponentProps<typeof StageWorkflowView> = {
    workspacePath: activeWorkspace?.path ?? t('shell.workspace.none'),
    snapshot: stageWorkflowSnapshot,
    loading: stageWorkflowLoading,
    error: stageWorkflowError,
    mutationPending: stageWorkflowMutationPending,
    mutationError: stageWorkflowMutationError,
    mutationRetryAvailable: stageWorkflowRetryOperation !== null,
    onRefresh: () => void refreshStageWorkflow(),
    onMutate: mutateStageWorkflow,
    onRestoreDefaults: restoreStageWorkflowDefaults,
    onRetryMutation: retryStageWorkflowMutation,
  };

  /** The skills library authors stages, so it renders the same binding. */
  const binding: SkillLibraryStageBindingProps = {
    snapshot: stageWorkflowSnapshot,
    loading: stageWorkflowLoading,
    mutationPending: stageWorkflowMutationPending,
    error,
    onRefresh: () => void refreshStageWorkflow(),
    onMutate: mutateStageWorkflow,
  };

  return {
    viewProps,
    binding,
    error,
    dismissErrors,
    cancelWork: cancelStageWorkflowWork,
    rebind,
    activate,
  };
}
