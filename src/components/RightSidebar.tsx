import type {
  PipelineCapabilities,
  PipelineDetail,
  PipelineLifecycleAction,
  PipelineLifecycleSnapshot,
  PipelineSummary,
} from '../domain/pipeline';
import type { ToolAction } from '../domain/capability';
import type {
  ToolDockAction,
  ToolDockSnapshot,
  ToolDockSurfaceCatalog,
  ToolDockSurfaceId,
} from '../domain/toolDock';
import type { Workspace } from '../domain/workspace';
import { FolderOpen, Loader2, Plus, RefreshCw, Wrench } from 'lucide-react';
import { PipelinePanel } from '../features/pipeline/PipelinePanel';
import { BackgroundJobsDockSurface } from '../features/terminal-jobs/BackgroundJobsDockSurface';
import { TerminalDockSurface } from '../features/terminal-jobs/TerminalDockSurface';
import type { TerminalJobsState } from '../features/terminal-jobs/useTerminalJobsState';
import { TunnelDockSurface } from '../features/tunnel/TunnelDockSurface';
import type { TunnelState } from '../features/tunnel/useTunnelState';
import { ToolDockView } from '../features/tool-dock/ToolDockView';
import { createToolDockBadges } from '../shared/toolDockBadges';
import { ToolActionButton } from './common';

export function RightSidebar({
  dockCatalog,
  dockSnapshot,
  onDockAction,
  pipelines,
  capabilities,
  loading,
  error,
  selectedPipelineId,
  detailOpen,
  pipelineDetail,
  detailLoading,
  detailError,
  pipelineLifecycle,
  lifecycleLoading,
  lifecycleError,
  lifecycleMutationPending,
  lifecycleMutationError,
  creatingPipeline,
  creationDisabled,
  activeWorkspace,
  terminalJobsState,
  tunnelState,
  toolActions,
  onRefresh,
  onCreatePipeline,
  onSelectPipeline,
  onCloseDetail,
  onRetryDetail,
  onRetryLifecycle,
  onLifecycleAction,
  onRetryLifecycleMutation,
  onNavigateToFiles,
  onNavigateToGit,
}: {
  dockCatalog: ToolDockSurfaceCatalog | null;
  dockSnapshot: ToolDockSnapshot;
  onDockAction: (action: ToolDockAction) => void;
  pipelines: PipelineSummary[];
  capabilities: PipelineCapabilities;
  loading: boolean;
  error: string | null;
  selectedPipelineId: string | null;
  detailOpen: boolean;
  pipelineDetail: PipelineDetail | null;
  detailLoading: boolean;
  detailError: string | null;
  pipelineLifecycle: PipelineLifecycleSnapshot | null;
  lifecycleLoading: boolean;
  lifecycleError: string | null;
  lifecycleMutationPending: PipelineLifecycleAction | null;
  lifecycleMutationError: string | null;
  creatingPipeline: boolean;
  creationDisabled: boolean;
  activeWorkspace: Workspace | null;
  terminalJobsState: TerminalJobsState;
  tunnelState: TunnelState;
  toolActions: ToolAction[];
  onRefresh: () => void;
  onCreatePipeline: () => void;
  onSelectPipeline: (pipelineId: string) => void;
  onCloseDetail: () => void;
  onRetryDetail: () => void;
  onRetryLifecycle: () => void;
  onLifecycleAction: (action: PipelineLifecycleAction, rejectionReason?: string | null) => void;
  onRetryLifecycleMutation: () => void;
  onNavigateToFiles: () => void;
  onNavigateToGit: () => void;
}) {
  function renderSurface(surfaceId: ToolDockSurfaceId) {
    switch (surfaceId) {
      case 'pipelines':
        return (
          <PipelineDockSurface
            pipelines={pipelines}
            capabilities={capabilities}
            loading={loading}
            error={error}
            selectedPipelineId={selectedPipelineId}
            detailOpen={detailOpen}
            pipelineDetail={pipelineDetail}
            detailLoading={detailLoading}
            detailError={detailError}
            pipelineLifecycle={pipelineLifecycle}
            lifecycleLoading={lifecycleLoading}
            lifecycleError={lifecycleError}
            lifecycleMutationPending={lifecycleMutationPending}
            lifecycleMutationError={lifecycleMutationError}
            creatingPipeline={creatingPipeline}
            creationDisabled={creationDisabled}
            activeWorkspace={activeWorkspace}
            onRefresh={onRefresh}
            onCreatePipeline={onCreatePipeline}
            onSelectPipeline={onSelectPipeline}
            onCloseDetail={onCloseDetail}
            onRetryDetail={onRetryDetail}
            onRetryLifecycle={onRetryLifecycle}
            onLifecycleAction={onLifecycleAction}
            onRetryLifecycleMutation={onRetryLifecycleMutation}
          />
        );
      case 'tools':
        return (
          <ToolLauncherSurface
            activeWorkspace={activeWorkspace}
            toolActions={toolActions}
            onNavigateToFiles={onNavigateToFiles}
            onNavigateToGit={onNavigateToGit}
          />
        );
      case 'terminal':
        return <TerminalDockSurface workspace={activeWorkspace} state={terminalJobsState} />;
      case 'jobs':
        return <BackgroundJobsDockSurface workspace={activeWorkspace} state={terminalJobsState} />;
      case 'tunnel':
        return <TunnelDockSurface workspace={activeWorkspace} state={tunnelState} />;
      default:
        return assertNever(surfaceId);
    }
  }

  if (!dockCatalog || dockSnapshot.catalogRevision === 0) {
    return (
      <aside
        aria-label="工具 Dock"
        data-tool-dock-version="t03"
        className="flex h-full w-[420px] shrink-0 flex-col border-l border-slate-200 bg-white"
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
  pipelines,
  capabilities,
  loading,
  error,
  selectedPipelineId,
  detailOpen,
  pipelineDetail,
  detailLoading,
  detailError,
  pipelineLifecycle,
  lifecycleLoading,
  lifecycleError,
  lifecycleMutationPending,
  lifecycleMutationError,
  creatingPipeline,
  creationDisabled,
  activeWorkspace,
  onRefresh,
  onCreatePipeline,
  onSelectPipeline,
  onCloseDetail,
  onRetryDetail,
  onRetryLifecycle,
  onLifecycleAction,
  onRetryLifecycleMutation,
}: Omit<Parameters<typeof RightSidebar>[0],
  | 'dockCatalog'
  | 'dockSnapshot'
  | 'onDockAction'
  | 'toolActions'
  | 'terminalJobsState'
  | 'tunnelState'
  | 'onNavigateToFiles'
  | 'onNavigateToGit'
>) {
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-5">
        <p className="min-w-0 truncate text-[12px] text-slate-500" title={activeWorkspace?.path}>
          {activeWorkspace ? `${activeWorkspace.name} 的进行中任务` : '正在加载工作空间'}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            className="icon-button"
            onClick={onRefresh}
            disabled={!activeWorkspace || loading}
            aria-label="刷新任务流水线"
            title="刷新任务流水线"
          >
            <RefreshCw size={18} />
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={onCreatePipeline}
            disabled={creatingPipeline || creationDisabled}
            aria-label="创建任务流水线"
            title="创建任务流水线"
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
          capabilities={capabilities}
          pipelines={pipelines}
          loading={loading}
          selectedPipelineId={selectedPipelineId}
          detailOpen={detailOpen}
          detail={pipelineDetail}
          detailLoading={detailLoading}
          detailError={detailError}
          lifecycle={pipelineLifecycle}
          lifecycleLoading={lifecycleLoading}
          lifecycleError={lifecycleError}
          lifecycleMutationPending={lifecycleMutationPending}
          lifecycleMutationError={lifecycleMutationError}
          onSelectPipeline={onSelectPipeline}
          onCloseDetail={onCloseDetail}
          onRetryDetail={onRetryDetail}
          onRetryLifecycle={onRetryLifecycle}
          onLifecycleAction={onLifecycleAction}
          onRetryLifecycleMutation={onRetryLifecycleMutation}
          onCreatePipeline={onCreatePipeline}
          creatingPipeline={creatingPipeline}
          creationDisabled={creationDisabled}
        />
      </div>
    </div>
  );
}

function ToolLauncherSurface({
  activeWorkspace,
  toolActions,
  onNavigateToFiles,
  onNavigateToGit,
}: {
  activeWorkspace: Workspace | null;
  toolActions: ToolAction[];
  onNavigateToFiles: () => void;
  onNavigateToGit: () => void;
}) {
  function handleToolAction(action: ToolAction) {
    switch (action.target) {
      case 'files':
        onNavigateToFiles();
        return;
      case 'git':
        onNavigateToGit();
        return;
      default:
        assertNever(action.target);
    }
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-100 px-5">
        <Wrench size={17} className="text-slate-600" />
        <div className="min-w-0">
          <h2 className="truncate text-[14px] font-semibold text-slate-900">工具</h2>
          <p className="truncate text-[11px] text-slate-500" title={activeWorkspace?.path}>
            {activeWorkspace?.name ?? '当前工作空间'}
          </p>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-[12px] font-semibold text-slate-700">已就绪</h3>
          <span className="text-[11px] text-slate-400">{toolActions.length}</span>
        </div>
        <div className="space-y-2">
          {toolActions.map((tool) => (
            <ToolActionButton
              key={tool.id}
              tool={tool}
              onClick={() => handleToolAction(tool)}
            />
          ))}
        </div>
        {toolActions.length === 0 ? (
          <div className="flex min-h-44 flex-col items-center justify-center gap-2 text-center text-slate-400">
            <FolderOpen size={22} />
            <p className="text-[12px]">暂无可用工具</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Tool Dock value: ${String(value)}`);
}
