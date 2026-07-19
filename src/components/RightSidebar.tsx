import type {
  PipelineCapabilities,
  PipelineDetail,
  PipelineLifecycleAction,
  PipelineLifecycleSnapshot,
  PipelineSummary,
} from '../domain/pipeline';
import type { ToolAction } from '../domain/capability';
import type { Workspace } from '../domain/workspace';
import {
  ListChecks,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { PipelinePanel } from '../features/pipeline/PipelinePanel';
import { ToolActionButton } from './common';

export function RightSidebar({
  collapsed,
  onToggle,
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
  toolActions,
  onRefresh,
  onCreatePipeline,
  onSelectPipeline,
  onCloseDetail,
  onRetryDetail,
  onRetryLifecycle,
  onLifecycleAction,
  onRetryLifecycleMutation,
}: {
  collapsed: boolean;
  onToggle: () => void;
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
  toolActions: ToolAction[];
  onRefresh: () => void;
  onCreatePipeline: () => void;
  onSelectPipeline: (pipelineId: string) => void;
  onCloseDetail: () => void;
  onRetryDetail: () => void;
  onRetryLifecycle: () => void;
  onLifecycleAction: (action: PipelineLifecycleAction, rejectionReason?: string | null) => void;
  onRetryLifecycleMutation: () => void;
}) {
  if (collapsed) {
    return (
      <aside className="flex h-full w-[64px] shrink-0 flex-col items-center border-l border-slate-200 bg-white py-4">
        <button className="panel-toggle" onClick={onToggle} aria-label="展开右侧栏">
          <PanelRightOpen size={18} />
        </button>
        <div className="mt-6 flex flex-col gap-2">
          <PipelineRailButton count={pipelines.length} />
          {toolActions.slice(0, 4).map((tool) => (
            <ToolActionButton key={tool.title} tool={tool} />
          ))}
        </div>
        <button
          className="mt-auto flex h-10 w-10 items-center justify-center rounded-[10px] text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          onClick={onCreatePipeline}
          disabled={creatingPipeline || creationDisabled}
          aria-label="创建任务流水线"
        >
          <Plus size={19} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-[420px] shrink-0 flex-col border-l border-slate-200 bg-white">
      <div className="flex h-[84px] items-center justify-between px-6">
        <button className="panel-toggle" onClick={onToggle} aria-label="收起右侧栏">
          <PanelRightClose size={18} />
        </button>
        <div className="flex items-center gap-2">
          <button
            className="icon-button"
            onClick={onRefresh}
            disabled={!activeWorkspace || loading}
            aria-label="刷新任务流水线"
          >
            <RefreshCw size={18} />
          </button>
          <button
            className="icon-button"
            onClick={onCreatePipeline}
            disabled={creatingPipeline || creationDisabled}
            aria-label="创建任务流水线"
          >
            {creatingPipeline ? <Loader2 className="animate-spin" size={18} /> : <Plus size={20} />}
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        <p className="mb-4 truncate text-[12px] text-slate-500" title={activeWorkspace?.path}>
          {activeWorkspace ? `${activeWorkspace.name} 的进行中任务` : '正在加载工作空间'}
        </p>

        {error ? (
          <div className="mb-4 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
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

        <div className="mt-7 border-t border-slate-200 pt-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[13px] font-semibold text-slate-800">可用工具</h3>
            <span className="text-[11px] text-slate-400">{toolActions.length}</span>
          </div>
          <div className="space-y-2">
            {toolActions.slice(0, 4).map((tool) => (
              <ToolActionButton key={tool.title} tool={tool} />
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}

function PipelineRailButton({ count }: { count: number }) {
  return (
    <button
      className="relative flex h-10 w-10 items-center justify-center rounded-[10px] bg-slate-900 text-white shadow-sm"
      title="任务流水线"
      aria-label="任务流水线"
    >
      <ListChecks size={18} />
      {count > 0 ? (
        <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-semibold text-white">
          {count > 9 ? '9+' : count}
        </span>
      ) : null}
    </button>
  );
}
