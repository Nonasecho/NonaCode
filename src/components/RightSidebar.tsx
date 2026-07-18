import type { PipelineSummary } from '../domain/pipeline';
import type { ToolAction } from '../domain/capability';
import type { Workspace } from '../domain/workspace';
import {
  Activity,
  CheckCircle2,
  Clock3,
  ListChecks,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { ToolActionButton } from './common';

export function RightSidebar({
  collapsed,
  onToggle,
  pipelines,
  loading,
  error,
  creatingPipeline,
  creationDisabled,
  activeWorkspace,
  toolActions,
  onRefresh,
  onCreatePipeline,
}: {
  collapsed: boolean;
  onToggle: () => void;
  pipelines: PipelineSummary[];
  loading: boolean;
  error: string | null;
  creatingPipeline: boolean;
  creationDisabled: boolean;
  activeWorkspace: Workspace | null;
  toolActions: ToolAction[];
  onRefresh: () => void;
  onCreatePipeline: () => void;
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
        <div className="mb-5">
          <div className="flex items-center gap-2">
            <ListChecks size={18} className="text-slate-700" />
            <h2 className="text-[15px] font-semibold text-slate-900">任务流水线</h2>
            <span className="ml-auto rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
              {pipelines.length}
            </span>
          </div>
          <p className="mt-1 truncate text-[12px] text-slate-500" title={activeWorkspace?.path}>
            {activeWorkspace ? `${activeWorkspace.name} 的进行中任务` : '正在加载工作空间'}
          </p>
        </div>

        {error ? (
          <div className="mb-4 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
            {error}
          </div>
        ) : null}

        <div className="space-y-2">
          {loading ? (
            <div className="flex h-[112px] items-center justify-center rounded-[8px] border border-dashed border-slate-200 text-slate-400">
              <Loader2 className="animate-spin" size={18} />
            </div>
          ) : pipelines.length > 0 ? (
            pipelines.map((pipeline) => <PipelineCard key={pipeline.pipelineId} pipeline={pipeline} />)
          ) : (
            <EmptyPipelineState
              onCreatePipeline={onCreatePipeline}
              creatingPipeline={creatingPipeline}
              creationDisabled={creationDisabled}
            />
          )}
        </div>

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

function EmptyPipelineState({
  onCreatePipeline,
  creatingPipeline,
  creationDisabled,
}: {
  onCreatePipeline: () => void;
  creatingPipeline: boolean;
  creationDisabled: boolean;
}) {
  return (
    <div className="rounded-[8px] border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-center">
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-[8px] bg-white text-slate-500 shadow-sm">
        <Activity size={19} />
      </div>
      <div className="mt-3 text-[13px] font-medium text-slate-800">暂无进行中的任务</div>
      <button
        className="mt-3 inline-flex h-8 items-center gap-2 rounded-[8px] bg-slate-900 px-3 text-[12px] font-medium text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-300"
        onClick={onCreatePipeline}
        disabled={creatingPipeline || creationDisabled}
      >
        {creatingPipeline ? <Loader2 className="animate-spin" size={14} /> : <Plus size={14} />}
        创建任务
      </button>
    </div>
  );
}

function PipelineCard({ pipeline }: { pipeline: PipelineSummary }) {
  return (
    <div className="w-full rounded-[8px] border border-slate-200 bg-white px-4 py-3 text-left">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-emerald-50 text-emerald-600">
          {isRunningStatus(pipeline.pipelineStatus) ? <Activity size={17} /> : <Clock3 size={17} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-slate-900">{pipeline.taskSummary}</span>
          <span className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
            <PipelineStatusPill status={pipeline.pipelineStatus} />
            <span className="truncate">{stageLabel(pipeline.lastStageId)}</span>
          </span>
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-500">
        <div className="rounded-[6px] bg-slate-50 px-2 py-1.5">
          <span className="block text-slate-400">阶段数</span>
          <span className="font-medium text-slate-700">{pipeline.entryCount}</span>
        </div>
        <div className="rounded-[6px] bg-slate-50 px-2 py-1.5">
          <span className="block text-slate-400">开始时间</span>
          <span className="font-medium text-slate-700">{formatPipelineTime(pipeline.createdAt)}</span>
        </div>
      </div>
      <div className="mt-2 truncate text-[11px] text-slate-400">{pipeline.cwd}</div>
    </div>
  );
}

function isRunningStatus(status: string) {
  return status === 'running';
}

function PipelineStatusPill({ status }: { status: string }) {
  const running = isRunningStatus(status);
  const dispatched = status === 'dispatched';
  const Icon = running ? Activity : dispatched ? Clock3 : CheckCircle2;

  return (
    <span
      className={[
        'inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11px] font-medium',
        running
          ? 'bg-emerald-50 text-emerald-700'
          : dispatched
            ? 'bg-sky-50 text-sky-700'
            : 'bg-slate-100 text-slate-600',
      ].join(' ')}
    >
      <Icon size={12} />
      {statusLabel(status)}
    </span>
  );
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    created: '已创建',
    dispatched: '已派发',
    running: '运行中',
    completed: '已完成',
    failed: '失败',
    cancelled: '已取消',
  };

  return labels[status] ?? status;
}

function stageLabel(stageId: string | null) {
  if (!stageId) {
    return '等待阶段';
  }

  const labels: Record<string, string> = {
    intake: '需求整理',
    design: '方案设计',
    coding: '编码实现',
    review: '质量检查',
  };

  return labels[stageId] ?? stageId;
}

function formatPipelineTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '--:--';
  }

  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}
