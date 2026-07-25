import { useEffect, useState, type FormEvent } from 'react';
import {
  PIPELINE_REJECTION_REASON_MAX_LENGTH,
  type PipelineLifecycleAction,
  type PipelineLifecycleSnapshot,
  type PipelineCapabilities,
  type PipelineDetail,
  type PipelineLedgerEntry,
  type PipelineSummary,
} from '../../domain/pipeline';
import {
  formatPipelineDuration,
  formatPipelineTimestamp,
  pipelineLifecycleActionPresentation,
  pipelineLifecycleCapabilityPresentation,
  pipelineLifecyclePhasePresentation,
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
  Workflow,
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
  lifecycle,
  lifecycleLoading,
  lifecycleError,
  lifecycleMutationPending,
  lifecycleMutationError,
  onSelectPipeline,
  onCloseDetail,
  onRetryDetail,
  onRetryLifecycle,
  onLifecycleAction,
  onRetryLifecycleMutation,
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
  lifecycle: PipelineLifecycleSnapshot | null;
  lifecycleLoading: boolean;
  lifecycleError: string | null;
  lifecycleMutationPending: PipelineLifecycleAction | null;
  lifecycleMutationError: string | null;
  onSelectPipeline: (pipelineId: string) => void;
  onCloseDetail: () => void;
  onRetryDetail: () => void;
  onRetryLifecycle: () => void;
  onLifecycleAction: (action: PipelineLifecycleAction, rejectionReason?: string | null) => void;
  onRetryLifecycleMutation: () => void;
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
              <PipelineListItem
                key={pipeline.pipelineId}
                pipeline={pipeline}
                capabilities={capabilities}
                selected={pipeline.pipelineId === selectedPipelineId}
                expanded={detailOpen && pipeline.pipelineId === selectedPipelineId}
                detail={detail}
                detailLoading={detailLoading}
                detailError={detailError}
                lifecycle={lifecycle}
                lifecycleLoading={lifecycleLoading}
                lifecycleError={lifecycleError}
                lifecycleMutationPending={lifecycleMutationPending}
                lifecycleMutationError={lifecycleMutationError}
                onSelect={() => onSelectPipeline(pipeline.pipelineId)}
                onCloseDetail={onCloseDetail}
                onRetryDetail={onRetryDetail}
                onRetryLifecycle={onRetryLifecycle}
                onLifecycleAction={onLifecycleAction}
                onRetryLifecycleMutation={onRetryLifecycleMutation}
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
    </div>
  );
}

function PipelineListItem({
  pipeline,
  capabilities,
  selected,
  expanded,
  detail,
  detailLoading,
  detailError,
  lifecycle,
  lifecycleLoading,
  lifecycleError,
  lifecycleMutationPending,
  lifecycleMutationError,
  onSelect,
  onCloseDetail,
  onRetryDetail,
  onRetryLifecycle,
  onLifecycleAction,
  onRetryLifecycleMutation,
}: {
  pipeline: PipelineSummary;
  capabilities: PipelineCapabilities;
  selected: boolean;
  expanded: boolean;
  detail: PipelineDetail | null;
  detailLoading: boolean;
  detailError: string | null;
  lifecycle: PipelineLifecycleSnapshot | null;
  lifecycleLoading: boolean;
  lifecycleError: string | null;
  lifecycleMutationPending: PipelineLifecycleAction | null;
  lifecycleMutationError: string | null;
  onSelect: () => void;
  onCloseDetail: () => void;
  onRetryDetail: () => void;
  onRetryLifecycle: () => void;
  onLifecycleAction: (action: PipelineLifecycleAction, rejectionReason?: string | null) => void;
  onRetryLifecycleMutation: () => void;
}) {
  return (
    <div
      className={[
        'overflow-hidden rounded-[8px] border transition',
        selected ? 'border-sky-300 shadow-sm' : 'border-slate-200',
      ].join(' ')}
    >
      <PipelineCard
        pipeline={pipeline}
        selected={selected}
        expanded={expanded}
        onSelect={onSelect}
      />
      {expanded ? (
        <PipelineDetailPanel
          capabilities={capabilities}
          detail={detail}
          loading={detailLoading}
          error={detailError}
          lifecycle={lifecycle}
          lifecycleLoading={lifecycleLoading}
          lifecycleError={lifecycleError}
          lifecycleMutationPending={lifecycleMutationPending}
          lifecycleMutationError={lifecycleMutationError}
          onClose={onCloseDetail}
          onRetry={onRetryDetail}
          onRetryLifecycle={onRetryLifecycle}
          onLifecycleAction={onLifecycleAction}
          onRetryLifecycleMutation={onRetryLifecycleMutation}
        />
      ) : null}
    </div>
  );
}

function PipelineCard({
  pipeline,
  selected,
  expanded,
  onSelect,
}: {
  pipeline: PipelineSummary;
  selected: boolean;
  expanded: boolean;
  onSelect: () => void;
}) {
  const status = pipelineStatusPresentation(pipeline.pipelineStatus);
  const stage = pipelineStagePresentation(pipeline.lastStageId);
  return (
    <button
      className={[
        'w-full px-4 py-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-300',
        expanded ? 'rounded-t-[8px]' : 'rounded-[8px]',
        selected ? 'bg-sky-50/70' : 'bg-white hover:bg-slate-50',
      ].join(' ')}
      onClick={onSelect}
      aria-pressed={selected}
      aria-expanded={expanded}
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
  lifecycle,
  lifecycleLoading,
  lifecycleError,
  lifecycleMutationPending,
  lifecycleMutationError,
  onClose,
  onRetry,
  onRetryLifecycle,
  onLifecycleAction,
  onRetryLifecycleMutation,
}: {
  capabilities: PipelineCapabilities;
  detail: PipelineDetail | null;
  loading: boolean;
  error: string | null;
  lifecycle: PipelineLifecycleSnapshot | null;
  lifecycleLoading: boolean;
  lifecycleError: string | null;
  lifecycleMutationPending: PipelineLifecycleAction | null;
  lifecycleMutationError: string | null;
  onClose: () => void;
  onRetry: () => void;
  onRetryLifecycle: () => void;
  onLifecycleAction: (action: PipelineLifecycleAction, rejectionReason?: string | null) => void;
  onRetryLifecycleMutation: () => void;
}) {
  const source = pipelineSourcePresentation(capabilities);
  return (
    <section
      className="border-t border-slate-200 bg-slate-50/70 p-4"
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
        <PipelineDetailContent
          capabilities={capabilities}
          detail={detail}
          lifecycle={lifecycle}
          lifecycleLoading={lifecycleLoading}
          lifecycleError={lifecycleError}
          lifecycleMutationPending={lifecycleMutationPending}
          lifecycleMutationError={lifecycleMutationError}
          onRetryLifecycle={onRetryLifecycle}
          onLifecycleAction={onLifecycleAction}
          onRetryLifecycleMutation={onRetryLifecycleMutation}
        />
      ) : (
        <div className="mt-3 text-[12px] text-slate-500">选择一个 Pipeline 查看详情。</div>
      )}
    </section>
  );
}

function PipelineDetailContent({
  capabilities,
  detail,
  lifecycle,
  lifecycleLoading,
  lifecycleError,
  lifecycleMutationPending,
  lifecycleMutationError,
  onRetryLifecycle,
  onLifecycleAction,
  onRetryLifecycleMutation,
}: {
  capabilities: PipelineCapabilities;
  detail: PipelineDetail;
  lifecycle: PipelineLifecycleSnapshot | null;
  lifecycleLoading: boolean;
  lifecycleError: string | null;
  lifecycleMutationPending: PipelineLifecycleAction | null;
  lifecycleMutationError: string | null;
  onRetryLifecycle: () => void;
  onLifecycleAction: (action: PipelineLifecycleAction, rejectionReason?: string | null) => void;
  onRetryLifecycleMutation: () => void;
}) {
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

      <PipelineLifecycleControls
        capabilities={capabilities}
        lifecycle={lifecycle}
        loading={lifecycleLoading}
        error={lifecycleError}
        mutationPending={lifecycleMutationPending}
        mutationError={lifecycleMutationError}
        onRetryLoad={onRetryLifecycle}
        onAction={onLifecycleAction}
        onRetryMutation={onRetryLifecycleMutation}
      />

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

function PipelineLifecycleControls({
  capabilities,
  lifecycle,
  loading,
  error,
  mutationPending,
  mutationError,
  onRetryLoad,
  onAction,
  onRetryMutation,
}: {
  capabilities: PipelineCapabilities;
  lifecycle: PipelineLifecycleSnapshot | null;
  loading: boolean;
  error: string | null;
  mutationPending: PipelineLifecycleAction | null;
  mutationError: string | null;
  onRetryLoad: () => void;
  onAction: (action: PipelineLifecycleAction, rejectionReason?: string | null) => void;
  onRetryMutation: () => void;
}) {
  const capability = pipelineLifecycleCapabilityPresentation(capabilities);
  const [rejectionFormOpen, setRejectionFormOpen] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectionValidation, setRejectionValidation] = useState<string | null>(null);

  useEffect(() => {
    setRejectionFormOpen(false);
    setRejectionReason('');
    setRejectionValidation(null);
  }, [lifecycle?.pipelineId, lifecycle?.revision]);

  const submitRejection = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedReason = rejectionReason.trim();
    if (!trimmedReason) {
      setRejectionValidation('请输入打回原因。');
      return;
    }
    if (trimmedReason.length > PIPELINE_REJECTION_REASON_MAX_LENGTH) {
      setRejectionValidation(`打回原因不能超过 ${PIPELINE_REJECTION_REASON_MAX_LENGTH} 个字符。`);
      return;
    }
    setRejectionValidation(null);
    onAction('reject-review', trimmedReason);
  };

  const closeRejectionForm = () => {
    setRejectionFormOpen(false);
    setRejectionReason('');
    setRejectionValidation(null);
  };

  return (
    <section
      className="rounded-[8px] border border-slate-200 bg-white px-3 py-3"
      aria-label="Pipeline 生命周期"
    >
      <div className="flex items-start gap-2">
        <Workflow size={15} className="mt-0.5 shrink-0 text-slate-600" />
        <div className="min-w-0">
          <h4 className="text-[12px] font-semibold text-slate-800">{capability.label}</h4>
          <p className="mt-1 break-words text-[11px] leading-4 text-slate-500">{capability.description}</p>
        </div>
      </div>

      {capabilities.lifecycleMutations === 'unavailable' ? (
        <div className="mt-3 rounded-[7px] bg-slate-50 px-3 py-2 text-[11px] leading-4 text-slate-500" role="status">
          当前适配器仅提供只读 Ledger；没有可用的生命周期写入操作。
        </div>
      ) : loading ? (
        <div className="mt-3 flex min-h-16 items-center justify-center gap-2 text-[11px] text-slate-500" role="status" aria-label="正在加载 Pipeline 生命周期">
          <Loader2 className="animate-spin" size={14} />
          正在加载生命周期
        </div>
      ) : error ? (
        <div className="mt-3 rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2.5" role="alert">
          <p className="break-words text-[11px] text-rose-700">{error}</p>
          <button
            className="mt-2 inline-flex h-8 items-center gap-2 rounded-[7px] border border-rose-200 bg-white px-3 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
            onClick={onRetryLoad}
          >
            <RotateCcw size={13} />
            重试生命周期
          </button>
        </div>
      ) : lifecycle ? (
        <div className="mt-3 space-y-3">
          <dl className="grid grid-cols-2 gap-2 text-[11px]">
            <Metadata label="生命周期">
              <PresentationPill
                label={pipelineLifecyclePhasePresentation(lifecycle.phase).label}
                tone={pipelineLifecyclePhasePresentation(lifecycle.phase).tone}
              />
            </Metadata>
            <Metadata label="当前 Stage">
              {pipelineStagePresentation(lifecycle.activeStageId).label}
            </Metadata>
            <Metadata label="修订版本">{lifecycle.revision}</Metadata>
            <Metadata label="Apply 时间">{formatPipelineTimestamp(lifecycle.appliedAt)}</Metadata>
          </dl>

          {lifecycle.rejectionReason ? (
            <div className="rounded-[7px] border border-amber-200 bg-amber-50 px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-amber-700">最近打回原因</div>
              <p className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-[11px] leading-4 text-amber-800">
                {lifecycle.rejectionReason}
              </p>
            </div>
          ) : null}

          {mutationPending ? (
            <div className="flex items-center gap-2 rounded-[7px] bg-sky-50 px-3 py-2 text-[11px] text-sky-700" role="status" aria-label="生命周期操作处理中">
              <Loader2 className="animate-spin" size={13} />
              正在{pipelineLifecycleActionPresentation(mutationPending, lifecycle.phase).label}
            </div>
          ) : null}

          {mutationError ? (
            <div className="rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2.5" role="alert">
              <p className="break-words text-[11px] text-rose-700">{mutationError}</p>
              <button
                className="mt-2 inline-flex h-8 items-center gap-2 rounded-[7px] border border-rose-200 bg-white px-3 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={onRetryMutation}
                disabled={mutationPending !== null}
              >
                <RotateCcw size={13} />
                重试上次生命周期操作
              </button>
            </div>
          ) : null}

          {lifecycle.phase === 'applied' ? (
            <div className="max-h-28 overflow-y-auto rounded-[7px] border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[11px] leading-4 text-emerald-800" role="status" aria-label="Mock Apply 已记录">
              Mock Apply 回执已记录。未写入工作空间、Git 或真实 worktree。
            </div>
          ) : lifecycle.availableActions.length === 0 ? (
            <div className="rounded-[7px] bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
              当前没有可执行的生命周期操作。
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2" aria-label="可用生命周期操作">
                {lifecycle.availableActions.map((action) => {
                  if (action === 'reject-review' && rejectionFormOpen) return null;
                  const presentation = pipelineLifecycleActionPresentation(action, lifecycle.phase);
                  return (
                    <button
                      key={action}
                      className={`inline-flex min-h-9 items-center justify-center rounded-[7px] px-3 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${lifecycleActionButtonClasses(presentation.tone)}`}
                      onClick={() => {
                        if (action === 'reject-review') {
                          setRejectionFormOpen(true);
                          setRejectionValidation(null);
                        } else {
                          onAction(action, null);
                        }
                      }}
                      disabled={mutationPending !== null}
                    >
                      {presentation.label}
                    </button>
                  );
                })}
              </div>

              {rejectionFormOpen && lifecycle.availableActions.includes('reject-review') ? (
                <form
                  className="rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-3"
                  aria-label="打回审查表单"
                  onSubmit={submitRejection}
                >
                  <label className="block text-[11px] font-semibold text-rose-800" htmlFor="pipeline-rejection-reason">
                    打回原因
                  </label>
                  <textarea
                    id="pipeline-rejection-reason"
                    className="mt-2 min-h-24 w-full resize-y rounded-[7px] border border-rose-200 bg-white px-2.5 py-2 text-[12px] leading-5 text-slate-800 outline-none focus:border-rose-300 focus:ring-2 focus:ring-rose-100 disabled:cursor-not-allowed disabled:bg-slate-100"
                    value={rejectionReason}
                    onChange={(event) => {
                      setRejectionReason(event.target.value);
                      if (rejectionValidation) setRejectionValidation(null);
                    }}
                    maxLength={PIPELINE_REJECTION_REASON_MAX_LENGTH}
                    aria-invalid={rejectionValidation !== null}
                    aria-describedby={`pipeline-rejection-count${rejectionValidation ? ' pipeline-rejection-error' : ''}`}
                    disabled={mutationPending !== null}
                  />
                  <div className="mt-1 flex items-start justify-between gap-2 text-[10px]">
                    <span id="pipeline-rejection-error" className="break-words text-rose-700" role={rejectionValidation ? 'alert' : undefined}>
                      {rejectionValidation}
                    </span>
                    <span id="pipeline-rejection-count" className="ml-auto shrink-0 text-slate-400">
                      {rejectionReason.length}/{PIPELINE_REJECTION_REASON_MAX_LENGTH}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      className="inline-flex h-8 items-center rounded-[7px] bg-rose-600 px-3 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-rose-300"
                      type="submit"
                      disabled={mutationPending !== null}
                    >
                      提交打回
                    </button>
                    <button
                      className="inline-flex h-8 items-center rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                      type="button"
                      onClick={closeRejectionForm}
                      disabled={mutationPending !== null}
                    >
                      取消打回
                    </button>
                  </div>
                </form>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <div className="mt-3 rounded-[7px] bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
          暂无可用的生命周期状态。
        </div>
      )}
    </section>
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
      <dd className="mt-1 min-w-0 break-words font-medium text-slate-700">{children}</dd>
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

function lifecycleActionButtonClasses(tone: PipelineTone): string {
  if (tone === 'emerald') return 'bg-emerald-600 text-white hover:bg-emerald-700';
  if (tone === 'sky') return 'bg-sky-600 text-white hover:bg-sky-700';
  if (tone === 'amber') return 'bg-amber-500 text-white hover:bg-amber-600';
  if (tone === 'rose') return 'bg-rose-600 text-white hover:bg-rose-700';
  return 'bg-slate-700 text-white hover:bg-slate-800';
}

function pipelineExecutionLabel(entry: PipelineLedgerEntry): string {
  if (entry.providerId && entry.model) return `${entry.providerId} · ${entry.model}`;
  if (entry.providerId) return entry.providerId;
  if (entry.model) return entry.model;
  return 'Ledger 未记录 Provider / Model';
}
