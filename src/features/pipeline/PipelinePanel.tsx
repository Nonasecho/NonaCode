import type {
  PipelineCapabilities,
  PipelineDetail,
  PipelineLedgerEntry,
  PipelineSummary,
} from '../../domain/pipeline';
import {
  formatPipelineDuration,
  formatPipelineTimestamp,
  pipelineOutcomePresentation,
  pipelineSourcePresentation,
  pipelineStagePresentation,
  pipelineStatusPresentation,
  type PipelineTone,
} from '../../domain/pipelinePresentation';
import {
  Activity,
  CircleDot,
  Clock3,
  ListChecks,
  Loader2,
  RotateCcw,
  ServerCog,
  X,
} from 'lucide-react';

export function PipelinePanel({
  capabilities,
  pipelines,
  loading,
  selectedPipelineId,
  detailOpen,
  detail,
  detailLoading,
  detailError,
  onSelectPipeline,
  onCloseDetail,
  onRetryDetail,
  onCreatePipeline,
  creatingPipeline,
  creationDisabled,
}: {
  capabilities: PipelineCapabilities;
  pipelines: PipelineSummary[];
  loading: boolean;
  selectedPipelineId: string | null;
  detailOpen: boolean;
  detail: PipelineDetail | null;
  detailLoading: boolean;
  detailError: string | null;
  onSelectPipeline: (pipelineId: string) => void;
  onCloseDetail: () => void;
  onRetryDetail: () => void;
  onCreatePipeline: () => void;
  creatingPipeline: boolean;
  creationDisabled: boolean;
}) {
  return (
    <div className="space-y-4">
      <section aria-label="任务流水线列表">
        <div className="mb-3 flex items-center gap-2">
          <ListChecks size={18} className="text-slate-700" />
          <h2 className="text-[15px] font-semibold text-slate-900">任务流水线</h2>
          <span className="ml-auto rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
            {pipelines.length}
          </span>
        </div>

        <div className="space-y-2">
          {loading ? (
            <div
              className="flex h-[112px] items-center justify-center rounded-[8px] border border-dashed border-slate-200 text-slate-400"
              role="status"
              aria-label="正在加载任务流水线"
            >
              <Loader2 className="animate-spin" size={18} />
            </div>
          ) : pipelines.length > 0 ? (
            pipelines.map((pipeline) => (
              <PipelineCard
                key={pipeline.pipelineId}
                pipeline={pipeline}
                selected={pipeline.pipelineId === selectedPipelineId}
                onSelect={() => onSelectPipeline(pipeline.pipelineId)}
              />
            ))
          ) : (
            <EmptyPipelineState
              onCreatePipeline={onCreatePipeline}
              creatingPipeline={creatingPipeline}
              creationDisabled={creationDisabled}
            />
          )}
        </div>
      </section>

      {detailOpen ? (
        <PipelineDetailPanel
          capabilities={capabilities}
          detail={detail}
          loading={detailLoading}
          error={detailError}
          onClose={onCloseDetail}
          onRetry={onRetryDetail}
        />
      ) : null}
    </div>
  );
}

function PipelineCard({
  pipeline,
  selected,
  onSelect,
}: {
  pipeline: PipelineSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  const status = pipelineStatusPresentation(pipeline.pipelineStatus);
  const stage = pipelineStagePresentation(pipeline.lastStageId);
  return (
    <button
      className={[
        'w-full rounded-[8px] border px-4 py-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300',
        selected ? 'border-sky-300 bg-sky-50/70 shadow-sm' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50',
      ].join(' ')}
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`查看任务流水线 ${pipeline.taskSummary}`}
    >
      <span className="flex items-start gap-3">
        <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] ${toneIconClasses(status.tone)}`}>
          <Activity size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-slate-900">{pipeline.taskSummary}</span>
          <span className="mt-1 flex min-w-0 items-center gap-2 text-[11px] text-slate-500">
            <PresentationPill label={status.label} tone={status.tone} />
            <span className="truncate">{stage.label}</span>
          </span>
        </span>
      </span>
      <span className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-500">
        <span className="rounded-[6px] bg-white/80 px-2 py-1.5">
          <span className="block text-slate-400">阶段记录</span>
          <span className="font-medium text-slate-700">{pipeline.entryCount}</span>
        </span>
        <span className="rounded-[6px] bg-white/80 px-2 py-1.5">
          <span className="block text-slate-400">创建时间</span>
          <span className="font-medium text-slate-700">{formatPipelineTimestamp(pipeline.createdAt)}</span>
        </span>
      </span>
      <span className="mt-2 block truncate text-[11px] text-slate-400" title={pipeline.cwd}>{pipeline.cwd}</span>
    </button>
  );
}

function PipelineDetailPanel({
  capabilities,
  detail,
  loading,
  error,
  onClose,
  onRetry,
}: {
  capabilities: PipelineCapabilities;
  detail: PipelineDetail | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
}) {
  const source = pipelineSourcePresentation(capabilities);
  return (
    <section
      className="rounded-[10px] border border-slate-200 bg-slate-50/70 p-4"
      aria-label="任务流水线详情"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-slate-500">Pipeline Detail</div>
          {detail ? <h3 className="mt-1 break-words text-[14px] font-semibold text-slate-900">{detail.pipeline.taskSummary}</h3> : null}
        </div>
        <button className="icon-button h-8 w-8" onClick={onClose} aria-label="关闭任务流水线详情">
          <X size={16} />
        </button>
      </div>

      <div className="mt-3 rounded-[8px] border border-slate-200 bg-white px-3 py-2.5">
        <div className="flex items-center gap-2 text-[12px] font-medium text-slate-700">
          <ServerCog size={15} />
          {source.label}
        </div>
        <p className="mt-1 text-[11px] leading-4 text-slate-500">{source.description}</p>
      </div>

      {loading ? (
        <div className="flex h-28 items-center justify-center text-slate-400" role="status" aria-label="正在加载任务流水线详情">
          <Loader2 className="animate-spin" size={18} />
        </div>
      ) : error ? (
        <div className="mt-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-3" role="alert">
          <div className="break-words text-[12px] text-rose-700">{error}</div>
          <button
            className="mt-3 inline-flex h-8 items-center gap-2 rounded-[8px] border border-rose-200 bg-white px-3 text-[12px] font-medium text-rose-700 hover:bg-rose-100"
            onClick={onRetry}
          >
            <RotateCcw size={14} />
            重试任务详情
          </button>
        </div>
      ) : detail ? (
        <PipelineDetailContent detail={detail} />
      ) : (
        <div className="mt-3 text-[12px] text-slate-500">选择一个 Pipeline 查看详情。</div>
      )}
    </section>
  );
}

function PipelineDetailContent({ detail }: { detail: PipelineDetail }) {
  const status = pipelineStatusPresentation(detail.pipeline.pipelineStatus);
  return (
    <div className="mt-4 space-y-4">
      <dl className="grid grid-cols-2 gap-2 text-[11px]">
        <Metadata label="状态"><PresentationPill label={status.label} tone={status.tone} /></Metadata>
        <Metadata label="阶段记录">{detail.entries.length}</Metadata>
        <Metadata label="创建时间">{formatPipelineTimestamp(detail.pipeline.createdAt)}</Metadata>
        <Metadata label="完成时间">{formatPipelineTimestamp(detail.pipeline.finishedAt)}</Metadata>
        <div className="col-span-2 rounded-[7px] bg-white px-2.5 py-2">
          <dt className="text-slate-400">工作目录</dt>
          <dd className="mt-1 break-all font-medium text-slate-700">{detail.pipeline.cwd}</dd>
        </div>
      </dl>

      <div>
        <div className="mb-3 flex items-center gap-2">
          <Clock3 size={15} className="text-slate-500" />
          <h4 className="text-[12px] font-semibold text-slate-800">Stage 时间线</h4>
        </div>
        {detail.entries.length > 0 ? (
          <ol className="space-y-3" aria-label="阶段时间线">
            {detail.entries.map((entry) => <PipelineTimelineItem key={entry.id} entry={entry} />)}
          </ol>
        ) : (
          <div className="rounded-[8px] border border-dashed border-slate-200 bg-white px-3 py-4 text-center text-[12px] text-slate-500">
            Ledger 尚未记录 Stage 条目。
          </div>
        )}
      </div>
    </div>
  );
}

function PipelineTimelineItem({ entry }: { entry: PipelineLedgerEntry }) {
  const stage = pipelineStagePresentation(entry.stageId);
  const outcome = pipelineOutcomePresentation(entry.outcome);
  const executionLabel = pipelineExecutionLabel(entry);
  return (
    <li className="relative pl-7" aria-label={`${stage.label} · ${outcome.label}`}>
      <span className={`absolute left-0 top-0.5 flex h-5 w-5 items-center justify-center rounded-full ${toneIconClasses(outcome.tone)}`}>
        <CircleDot size={12} />
      </span>
      <div className="rounded-[8px] border border-slate-200 bg-white px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-semibold text-slate-800">{stage.label}</span>
          <PresentationPill label={outcome.label} tone={outcome.tone} />
          {entry.retryCount > 0 ? (
            <span className="text-[10px] font-medium text-amber-600">重试 {entry.retryCount} 次</span>
          ) : null}
        </div>
        <div className="mt-2 break-words text-[11px] text-slate-500">{executionLabel}</div>
        {entry.subagentRunId ? <div className="mt-1 break-all text-[10px] text-slate-400">Run: {entry.subagentRunId}</div> : null}
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-400">
          <span>{formatPipelineTimestamp(entry.startedAt)}</span>
          <span>{formatPipelineDuration(entry.startedAt, entry.endedAt)}</span>
        </div>
        <p className="mt-2 whitespace-pre-wrap break-words text-[11px] leading-4 text-slate-600">
          {entry.summary ?? 'Ledger 未记录阶段摘要。'}
        </p>
      </div>
    </li>
  );
}

function Metadata({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[7px] bg-white px-2.5 py-2">
      <dt className="text-slate-400">{label}</dt>
      <dd className="mt-1 font-medium text-slate-700">{children}</dd>
    </div>
  );
}

function PresentationPill({ label, tone }: { label: string; tone: PipelineTone }) {
  return (
    <span className={`inline-flex h-5 items-center rounded-full px-2 text-[10px] font-medium ${tonePillClasses(tone)}`}>
      {label}
    </span>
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
        {creatingPipeline ? <Loader2 className="animate-spin" size={14} /> : <Activity size={14} />}
        创建任务
      </button>
    </div>
  );
}

function toneIconClasses(tone: PipelineTone): string {
  if (tone === 'emerald') return 'bg-emerald-50 text-emerald-600';
  if (tone === 'sky') return 'bg-sky-50 text-sky-600';
  if (tone === 'amber') return 'bg-amber-50 text-amber-600';
  if (tone === 'rose') return 'bg-rose-50 text-rose-600';
  return 'bg-slate-100 text-slate-500';
}

function tonePillClasses(tone: PipelineTone): string {
  if (tone === 'emerald') return 'bg-emerald-50 text-emerald-700';
  if (tone === 'sky') return 'bg-sky-50 text-sky-700';
  if (tone === 'amber') return 'bg-amber-50 text-amber-700';
  if (tone === 'rose') return 'bg-rose-50 text-rose-700';
  return 'bg-slate-100 text-slate-600';
}

function pipelineExecutionLabel(entry: PipelineLedgerEntry): string {
  if (entry.providerId && entry.model) return `${entry.providerId} · ${entry.model}`;
  if (entry.providerId) return entry.providerId;
  if (entry.model) return entry.model;
  return 'Ledger 未记录 Provider / Model';
}
