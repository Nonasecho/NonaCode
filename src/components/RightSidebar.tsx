import type {
  ToolDockSurfaceId,
} from '../domain/toolDock';
import type { Workspace } from '../domain/workspace';
import { Loader2, Plus, RefreshCw } from 'lucide-react';
import { PipelinePanel } from '../features/pipeline/PipelinePanel';
import { BackgroundJobsDockSurface } from '../features/terminal-jobs/BackgroundJobsDockSurface';
import { TerminalDockSurface } from '../features/terminal-jobs/TerminalDockSurface';
import { TunnelDockSurface } from '../features/tunnel/TunnelDockSurface';
import { ToolDockView } from '../features/tool-dock/ToolDockView';
import { createToolDockBadges } from '../shared/toolDockBadges';
import { useI18n } from '../i18n';
import type { PipelineSidebarState, RightSidebarState } from './rightSidebarState';

export function RightSidebar({ state }: { state: RightSidebarState }) {
  const {
    pipelines,
    capabilities,
    selectedPipelineId,
    detailOpen,
    detail: pipelineDetail,
    lifecycle: pipelineLifecycle,
    creating: creatingPipeline,
    creationDisabled,
  } = state.pipeline;
  const {
    list: loading,
    detail: detailLoading,
    lifecycle: lifecycleLoading,
    lifecycleMutation: lifecycleMutationPending,
  } = state.pipeline.loading;
  const {
    list: error,
    detail: detailError,
    lifecycle: lifecycleError,
    lifecycleMutation: lifecycleMutationError,
  } = state.pipeline.errors;
  const {
    onRefresh,
    onCreatePipeline,
    onSelectPipeline,
    onCloseDetail,
    onRetryDetail,
    onRetryLifecycle,
    onLifecycleAction,
    onRetryLifecycleMutation,
  } = state.pipeline.actions;
  const { catalog: dockCatalog, snapshot: dockSnapshot, onAction: onDockAction } = state.dock;
  const { activeWorkspace, terminalJobsState, tunnelState } = state;

  const { t } = useI18n();
  function renderSurface(surfaceId: ToolDockSurfaceId) {
    switch (surfaceId) {
      case 'pipelines':
        return (
          <PipelineDockSurface state={state.pipeline} activeWorkspace={activeWorkspace} />
        );
      case 'terminal':
        return <TerminalDockSurface workspace={activeWorkspace} state={terminalJobsState} />;
      case 'jobs':
        return <BackgroundJobsDockSurface workspace={activeWorkspace} state={terminalJobsState} />;
      case 'tunnel':
        return <TunnelDockSurface workspace={activeWorkspace} state={tunnelState} />;
      case 'tools':
        // The legacy Tools launcher surface was removed from the Dock catalog;
        // its entries live in the left sidebar. Render nothing if encountered.
        return null;
      default:
        return assertNever(surfaceId);
    }
  }

  if (!dockCatalog || dockSnapshot.catalogRevision === 0) {
    return (
      <aside
        aria-label={t('dock.aria')}
        data-tool-dock-version="t03"
        className="flex h-full w-[420px] shrink-0 flex-col border-l border-line-200 bg-surface"
      >
        {renderSurface('pipelines')}
      </aside>
    );
  }

  return (
    <ToolDockView
      catalog={dockCatalog}
      snapshot={dockSnapshot}
      badges={createToolDockBadges(
        pipelines.length,
        terminalJobsState.runningJobCount,
        tunnelState.activeCount,
      )}
      onAction={onDockAction}
      renderSurface={renderSurface}
    />
  );
}

function PipelineDockSurface({
  state,
  activeWorkspace,
}: {
  state: PipelineSidebarState;
  activeWorkspace: Workspace | null;
}) {
  const {
    pipelines,
    capabilities,
    selectedPipelineId,
    detailOpen,
    detail: pipelineDetail,
    lifecycle: pipelineLifecycle,
    creating: creatingPipeline,
    creationDisabled,
  } = state;
  const {
    list: loading,
    detail: detailLoading,
    lifecycle: lifecycleLoading,
    lifecycleMutation: lifecycleMutationPending,
  } = state.loading;
  const {
    list: error,
    detail: detailError,
    lifecycle: lifecycleError,
    lifecycleMutation: lifecycleMutationError,
  } = state.errors;
  const {
    onRefresh,
    onCreatePipeline,
    onSelectPipeline,
    onCloseDetail,
    onRetryDetail,
    onRetryLifecycle,
    onLifecycleAction,
    onRetryLifecycleMutation,
  } = state.actions;
  const { t } = useI18n();
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line-100 px-5">
        <p className="min-w-0 truncate text-[12px] text-ink-muted-500" title={activeWorkspace?.path}>
          {activeWorkspace
            ? t('pipeline.workspaceTasks', { name: activeWorkspace.name })
            : t('pipeline.workspaceLoading')}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            className="icon-button"
            onClick={onRefresh}
            disabled={!activeWorkspace || loading}
            aria-label={t('pipeline.refreshAria')}
            title={t('pipeline.refreshAria')}
          >
            <RefreshCw size={18} />
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={onCreatePipeline}
            disabled={creatingPipeline || creationDisabled}
            aria-label={t('pipeline.createAria')}
            title={t('pipeline.createAria')}
          >
            {creatingPipeline ? <Loader2 className="animate-spin" size={18} /> : <Plus size={20} />}
          </button>
        </div>
      </div>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-5">
        {error ? (
          <div className="mb-4 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700" role="alert">
            {error}
          </div>
        ) : null}
        <PipelinePanel
          state={{
            capabilities,
            pipelines,
            loading,
            selectedPipelineId,
            detailOpen,
            detail: pipelineDetail,
            detailLoading,
            detailError,
            lifecycle: pipelineLifecycle,
            lifecycleLoading,
            lifecycleError,
            lifecycleMutationPending,
            lifecycleMutationError,
            creatingPipeline,
            creationDisabled,
          }}
          actions={{
            onSelectPipeline,
            onCloseDetail,
            onRetryDetail,
            onRetryLifecycle,
            onLifecycleAction,
            onRetryLifecycleMutation,
            onCreatePipeline,
          }}
        />
      </div>
    </div>
  );
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Tool Dock value: ${String(value)}`);
}
