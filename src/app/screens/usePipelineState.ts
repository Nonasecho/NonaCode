import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { pipelineLifecycleMutationInput, pipelineLifecycleScopeInput, type PipelineDetail, type PipelineLifecycleAction, type PipelineLifecycleMutationInput, type PipelineLifecycleMutationResult, type PipelineLifecycleSnapshot, type PipelineSummary } from '../../domain/pipeline';
import { type Workspace } from '../../domain/workspace';
import { PipelineController } from '../../features/pipeline/PipelineController';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';
import type { PipelineSidebarState } from '../../components/rightSidebarState';

/**
 * State for the pipeline panel on the workbench (list, detail and lifecycle).
 *
 * The first workbench sub-domain, and by far the most scattered: its declarations are
 * interleaved with composer, queue, context and conversation state, so lifting it took
 * twelve ranges instead of the usual five. The UI is also a shared `RightSidebar` rather
 * than a pipeline-only view, so instead of one spread the hook exposes `sidebarState` -
 * every sidebar prop that belongs to the pipeline - while the shell keeps the two that do
 * not: the creation gate and the create-orchestration callback.
 *
 * Creation is the one seam that resists a clean split. The shell owns the flow (it refreshes
 * the workspace catalog on failure, opens the tool dock on success) and must hold the
 * in-flight window open across that recovery exactly as before, so the hook exposes a small
 * imperative handle (`creation`) instead of owning the round-trip, and `setError` reports the
 * failure once the catalog has been refreshed.
 */
/** Everything the shared RightSidebar wants that belongs to the pipeline. */
export type SidebarPipelineProps = Omit<PipelineSidebarState, 'creationDisabled' | 'actions'> & {
  actions: Omit<PipelineSidebarState['actions'], 'onCreatePipeline'>;
};

export interface PipelineStateInput {
  services: AppServices;
  t: Translate;
  activeWorkspace: Workspace | null;
  /** The shell's decoded workspace path; the pipeline refresh races against it. */
  activeWorkspacePathRef: MutableRefObject<string | null>;
}

export interface PipelineState {
  /**
   * The pipeline half of the shared RightSidebar state. The shell composes it into
   * `RightSidebarState`, filling in `creationDisabled` and `onCreatePipeline`.
   */
  sidebarState: SidebarPipelineProps;
  quickPrompt: string;
  /** Pipeline list/detail/lifecycle failures, for the shell's aggregated notification. */
  error: string | null;
  dismissErrors: () => void;
  setError: (message: string | null) => void;
  /** Workspace-switch reset: clears the list, the detail and the lifecycle. */
  reset: (workspace: Workspace | null) => void;
  /** Set while a pipeline creation is in flight. */
  creating: boolean;
  /**
   * Imperative handle for the shell's create flow, which owns the in-flight window: the
   * workspace guards poll `ref` synchronously, and the flow keeps it set across its own
   * catalog recovery, exactly as it did before the extraction.
   */
  creation: {
    ref: MutableRefObject<boolean>;
    begin: () => void;
    end: () => void;
    request: (workspacePath: string, taskSummary: string) => Promise<unknown>;
  };
  refresh: (cwd: string) => Promise<void>;
}

export function usePipelineState({
  services,
  t,
  activeWorkspace,
  activeWorkspacePathRef,
}: PipelineStateInput): PipelineState {
  const [pipelines, setPipelines] = useState<PipelineSummary[]>([]);
  const [pipelinesLoading, setPipelinesLoading] = useState(false);
  const [pipelineError, setPipelineError] = useState<string | null>(null);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string | null>(null);
  const [pipelineDetailOpen, setPipelineDetailOpen] = useState(false);
  const pipelineDetailOpenRef = useRef(false);
  pipelineDetailOpenRef.current = pipelineDetailOpen;
  const [pipelineDetail, setPipelineDetail] = useState<PipelineDetail | null>(null);
  const [pipelineDetailLoading, setPipelineDetailLoading] = useState(false);
  const [pipelineDetailError, setPipelineDetailError] = useState<string | null>(null);
  const [pipelineLifecycle, setPipelineLifecycle] = useState<PipelineLifecycleSnapshot | null>(null);
  const [pipelineLifecycleLoading, setPipelineLifecycleLoading] = useState(false);
  const [pipelineLifecycleError, setPipelineLifecycleError] = useState<string | null>(null);
  const [pipelineLifecycleMutationPending, setPipelineLifecycleMutationPending] = useState<PipelineLifecycleAction | null>(null);
  const [pipelineLifecycleMutationError, setPipelineLifecycleMutationError] = useState<string | null>(null);
  const [pipelineLifecycleRetryInput, setPipelineLifecycleRetryInput] = useState<PipelineLifecycleMutationInput | null>(null);
  const [creatingPipeline, setCreatingPipeline] = useState(false);
  const [pipelineQuickPrompt, setPipelineQuickPrompt] = useState('');
  const selectedPipelineIdRef = useRef<string | null>(null);
  const pipelineCreationRef = useRef(false);
  const pipelineLifecycleMutationTokenRef = useRef<symbol | null>(null);
  const isMountedRef = useRef(true);
  const pipelineController = useMemo(() => new PipelineController(services.pipeline), [services.pipeline]);
  const pipelineCapabilities = useMemo(() => pipelineController.getCapabilities(), [pipelineController]);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      pipelineController.setActiveWorkspacePath(null);
      pipelineController.clearDetailSelection();
    };
  }, [pipelineController]);
  const clearPipelineLifecycleProjection = useCallback(() => {
    pipelineLifecycleMutationTokenRef.current = null;
    setPipelineLifecycle(null);
    setPipelineLifecycleLoading(false);
    setPipelineLifecycleError(null);
    setPipelineLifecycleMutationPending(null);
    setPipelineLifecycleMutationError(null);
    setPipelineLifecycleRetryInput(null);
  }, []);
  const clearPipelineSelection = useCallback(() => {
    pipelineController.clearDetailSelection();
    selectedPipelineIdRef.current = null;
    setSelectedPipelineId(null);
    setPipelineDetailOpen(false);
    setPipelineDetail(null);
    setPipelineDetailLoading(false);
    setPipelineDetailError(null);
    clearPipelineLifecycleProjection();
  }, [clearPipelineLifecycleProjection, pipelineController]);

  const loadPipelineLifecycle = useCallback(async (workspacePath: string, pipelineId: string) => {
    if (pipelineCapabilities.lifecycleMutations !== 'simulated') return;

    let completedCurrentRequest = false;
    setPipelineLifecycleLoading(true);
    setPipelineLifecycleError(null);
    try {
      const lifecycle = await pipelineController.loadLifecycle(
        pipelineLifecycleScopeInput(workspacePath, pipelineId),
      );
      if (lifecycle === null || !isMountedRef.current) return;
      completedCurrentRequest = true;
      setPipelineLifecycle(lifecycle);
      setPipelineLifecycleError(null);
    } catch (err) {
      if (!isMountedRef.current) return;
      completedCurrentRequest = true;
      setPipelineLifecycle(null);
      setPipelineLifecycleError(t('shell.error.pipelineLifecycleLoad'));
    } finally {
      if (
        isMountedRef.current
        && completedCurrentRequest
        && activeWorkspacePathRef.current === workspacePath
        && selectedPipelineIdRef.current === pipelineId
      ) {
        setPipelineLifecycleLoading(false);
      }
    }
  }, [pipelineCapabilities.lifecycleMutations, pipelineController, t]);

  const loadPipelineDetail = useCallback(async (pipelineId: string) => {
    const replacingSelection = selectedPipelineIdRef.current !== pipelineId;
    selectedPipelineIdRef.current = pipelineId;
    setSelectedPipelineId(pipelineId);
    setPipelineDetailOpen(true);
    setPipelineDetailLoading(true);
    setPipelineDetailError(null);
    if (replacingSelection) {
      setPipelineDetail(null);
      clearPipelineLifecycleProjection();
    }

    let completedCurrentRequest = false;
    try {
      const detail = await pipelineController.loadDetail(pipelineId);
      if (detail === null || !isMountedRef.current) return;
      completedCurrentRequest = true;
      setPipelineDetail(detail);
      setPipelineDetailError(null);
    } catch (err) {
      if (!isMountedRef.current) return;
      completedCurrentRequest = true;
      setPipelineDetail(null);
      setPipelineDetailError(t('shell.error.pipelineDetailLoad'));
    } finally {
      if (isMountedRef.current && completedCurrentRequest && selectedPipelineIdRef.current === pipelineId) {
        setPipelineDetailLoading(false);
      }
    }
  }, [clearPipelineLifecycleProjection, pipelineController, t]);

  const selectPipeline = useCallback((pipelineId: string) => {
    // 单击已选中的任务且详情已展开时，再次单击折叠详情。
    if (selectedPipelineIdRef.current === pipelineId && pipelineDetailOpenRef.current) {
      setPipelineDetailOpen(false);
      return;
    }
    if (
      selectedPipelineIdRef.current === pipelineId &&
      pipelineDetail?.pipeline.pipelineId === pipelineId &&
      !pipelineDetailError
    ) {
      setPipelineDetailOpen(true);
      if (
        pipelineCapabilities.lifecycleMutations === 'simulated'
        && pipelineLifecycle?.pipelineId !== pipelineId
        && !pipelineLifecycleLoading
        && !pipelineLifecycleError
        && activeWorkspacePathRef.current
      ) {
        void loadPipelineLifecycle(activeWorkspacePathRef.current, pipelineId);
      }
      return;
    }
    void loadPipelineDetail(pipelineId);
    const workspacePath = activeWorkspacePathRef.current;
    if (workspacePath && pipelineCapabilities.lifecycleMutations === 'simulated') {
      void loadPipelineLifecycle(workspacePath, pipelineId);
    }
  }, [loadPipelineDetail, loadPipelineLifecycle, pipelineCapabilities.lifecycleMutations, pipelineDetail, pipelineDetailError, pipelineLifecycle?.pipelineId, pipelineLifecycleError, pipelineLifecycleLoading]);

  const retryPipelineDetail = useCallback(() => {
    const pipelineId = selectedPipelineIdRef.current;
    if (pipelineId) void loadPipelineDetail(pipelineId);
  }, [loadPipelineDetail]);

  const retryPipelineLifecycle = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const pipelineId = selectedPipelineIdRef.current;
    if (workspacePath && pipelineId) void loadPipelineLifecycle(workspacePath, pipelineId);
  }, [loadPipelineLifecycle]);

  const applyPipelineLifecycleMutationResult = useCallback((result: PipelineLifecycleMutationResult) => {
    setPipelines((current) => current.map((pipeline) => (
      pipeline.pipelineId === result.summary.pipelineId ? result.summary : pipeline
    )));
    setPipelineDetail(result.detail);
    setPipelineDetailError(null);
    setPipelineLifecycle(result.lifecycle);
    setPipelineLifecycleError(null);
    setPipelineLifecycleMutationError(null);
    setPipelineLifecycleRetryInput(null);
  }, []);

  const runPipelineLifecycleMutation = useCallback(async (input: PipelineLifecycleMutationInput) => {
    if (pipelineLifecycleMutationTokenRef.current) return;

    const token = Symbol(input.action);
    pipelineLifecycleMutationTokenRef.current = token;
    setPipelineLifecycleMutationPending(input.action);
    setPipelineLifecycleMutationError(null);
    setPipelineLifecycleRetryInput(null);
    try {
      if (input.action === 'apply-result') {
        const confirmed = await services.platform.confirm.confirm(
          t('shell.confirm.pipelineApply'),
        );
        if (pipelineLifecycleMutationTokenRef.current !== token || !confirmed) return;
      }

      const result = await pipelineController.mutateLifecycle(input);
      if (result === null || pipelineLifecycleMutationTokenRef.current !== token) return;
      applyPipelineLifecycleMutationResult(result);
    } catch (err) {
      if (
        pipelineLifecycleMutationTokenRef.current === token
        && activeWorkspacePathRef.current === input.workspacePath
        && selectedPipelineIdRef.current === input.pipelineId
      ) {
        setPipelineLifecycleMutationError(t('shell.error.pipelineLifecycleMutation'));
        setPipelineLifecycleRetryInput({ ...input });
      }
    } finally {
      if (pipelineLifecycleMutationTokenRef.current === token) {
        pipelineLifecycleMutationTokenRef.current = null;
        setPipelineLifecycleMutationPending(null);
      }
    }
  }, [applyPipelineLifecycleMutationResult, pipelineController, services.platform.confirm, t]);

  const mutatePipelineLifecycle = useCallback((
    action: PipelineLifecycleAction,
    rejectionReason: string | null = null,
  ) => {
    const workspacePath = activeWorkspacePathRef.current;
    const pipelineId = selectedPipelineIdRef.current;
    if (
      !workspacePath
      || !pipelineId
      || pipelineCapabilities.lifecycleMutations !== 'simulated'
      || pipelineLifecycle?.workspacePath !== workspacePath
      || pipelineLifecycle.pipelineId !== pipelineId
      || !pipelineLifecycle.availableActions.includes(action)
    ) {
      return;
    }
    void runPipelineLifecycleMutation(pipelineLifecycleMutationInput(
      workspacePath,
      pipelineId,
      pipelineLifecycle.revision,
      action,
      rejectionReason,
    ));
  }, [pipelineCapabilities.lifecycleMutations, pipelineLifecycle, runPipelineLifecycleMutation]);

  const retryPipelineLifecycleMutation = useCallback(() => {
    if (pipelineLifecycleRetryInput) void runPipelineLifecycleMutation(pipelineLifecycleRetryInput);
  }, [pipelineLifecycleRetryInput, runPipelineLifecycleMutation]);

  const refreshPipelines = useCallback(async (cwd: string) => {
    let completedCurrentRequest = false;
    setPipelinesLoading(true);
    try {
      const result = await pipelineController.refresh(cwd);
      if (result === null || !isMountedRef.current) {
        return;
      }
      completedCurrentRequest = true;
      setPipelines(result);
      setPipelineError(null);
      const selectedId = selectedPipelineIdRef.current;
      if (selectedId && !result.some((pipeline) => pipeline.pipelineId === selectedId)) {
        clearPipelineSelection();
      }
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      completedCurrentRequest = true;
      setPipelines([]);
      setPipelineError(t('shell.error.pipelineLoad'));
      clearPipelineSelection();
    } finally {
      if (isMountedRef.current && completedCurrentRequest && activeWorkspacePathRef.current === cwd) {
        setPipelinesLoading(false);
      }
    }
  }, [clearPipelineSelection, pipelineController, t]);
  useEffect(() => {
    if (!activeWorkspace || activeWorkspace.status !== 'available') {
      pipelineController.setActiveWorkspacePath(null);
      setPipelines([]);
      setPipelineError(null);
      setPipelinesLoading(false);
      clearPipelineSelection();
      return;
    }
    void refreshPipelines(activeWorkspace.path);
  }, [activeWorkspace, clearPipelineSelection, pipelineController, refreshPipelines]);

  const error = pipelineError;

  const dismissErrors = useCallback(() => {
    if (pipelineError) setPipelineError(null);
  }, [pipelineError]);

  /** The shell's workspace-switch reset, verbatim: clear the list, the detail and the lifecycle. */
  const reset = useCallback((workspace: Workspace | null) => {
    pipelineController.setActiveWorkspacePath(workspace?.path ?? null);
    setPipelines([]);
    setPipelineError(null);
    setPipelinesLoading(workspace?.status === 'available');
    selectedPipelineIdRef.current = null;
    setSelectedPipelineId(null);
    setPipelineDetailOpen(false);
    setPipelineDetail(null);
    setPipelineDetailLoading(false);
    setPipelineDetailError(null);
    clearPipelineLifecycleProjection();
  }, [clearPipelineLifecycleProjection, pipelineController]);

  /** The shell's create flow reports its failure here once it has refreshed the catalog. */
  const setError = useCallback((message: string | null) => {
    setPipelineError(message);
  }, []);

  const beginCreation = useCallback(() => {
    pipelineCreationRef.current = true;
    setCreatingPipeline(true);
    setPipelineError(null);
  }, []);

  const endCreation = useCallback(() => {
    pipelineCreationRef.current = false;
    setCreatingPipeline(false);
  }, []);

  const requestCreation = useCallback(
    (workspacePath: string, taskSummary: string) => pipelineController.create({ cwd: workspacePath, taskSummary }),
    [pipelineController],
  );

  const creation = useMemo(
    () => ({ ref: pipelineCreationRef, begin: beginCreation, end: endCreation, request: requestCreation }),
    [beginCreation, endCreation, requestCreation],
  );

  const sidebarState: SidebarPipelineProps = {
    pipelines,
    capabilities: pipelineCapabilities,
    selectedPipelineId,
    detailOpen: pipelineDetailOpen,
    detail: pipelineDetail,
    lifecycle: pipelineLifecycle,
    creating: creatingPipeline,
    loading: {
      list: pipelinesLoading,
      detail: pipelineDetailLoading,
      lifecycle: pipelineLifecycleLoading,
      lifecycleMutation: pipelineLifecycleMutationPending,
    },
    errors: {
      list: pipelineError,
      detail: pipelineDetailError,
      lifecycle: pipelineLifecycleError,
      lifecycleMutation: pipelineLifecycleMutationError,
    },
    actions: {
      onRefresh: () => activeWorkspace && void refreshPipelines(activeWorkspace.path),
      onSelectPipeline: selectPipeline,
      onCloseDetail: () => setPipelineDetailOpen(false),
      onRetryDetail: retryPipelineDetail,
      onRetryLifecycle: retryPipelineLifecycle,
      onLifecycleAction: mutatePipelineLifecycle,
      onRetryLifecycleMutation: retryPipelineLifecycleMutation,
    },
  };

  useEffect(() => {
    let current = true;
    services.capability.getPipelineQuickPrompt().then((prompt) => {
      if (current) setPipelineQuickPrompt(prompt.prompt);
    }).catch(() => {});
    return () => { current = false; };
  }, [services.capability]);

  return {
    sidebarState,
    /** The quick-prompt seed the create flow posts; owned here, read by the shell. */
    quickPrompt: pipelineQuickPrompt,
    error,
    dismissErrors,
    setError,
    reset,
    creating: creatingPipeline,
    creation,
    refresh: refreshPipelines,
  };
}
