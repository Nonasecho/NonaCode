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
  pipelineLifecycleActionPresentation,
  pipelineLifecyclePhasePresentation,
  pipelineOutcomePresentation,
  pipelineStagePresentation,
  pipelineStatusPresentation,
  type PipelineTone,
} from './pipelinePresentation';
import { formatI18nDateTime, useI18n, type Locale, type Translate } from '../../i18n';
import {
  Activity,
  AlertTriangle,
  CircleDot,
  Clock3,
  ListChecks,
  Loader2,
  RotateCcw,
  ServerCog,
  Workflow,
  X,
} from 'lucide-react';

export interface PipelinePanelState {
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
  creatingPipeline: boolean;
  creationDisabled: boolean;
}

export interface PipelinePanelActions {
  onSelectPipeline: (pipelineId: string) => void;
  onCloseDetail: () => void;
  onRetryDetail: () => void;
  onRetryLifecycle: () => void;
  onLifecycleAction: (action: PipelineLifecycleAction, rejectionReason?: string | null) => void;
  onRetryLifecycleMutation: () => void;
  onCreatePipeline: () => void;
}

export type PipelinePanelProps = {
  state: PipelinePanelState;
  actions: PipelinePanelActions;
};

export function PipelinePanel({ state, actions }: PipelinePanelProps) {
  const {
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
    creatingPipeline,
    creationDisabled,
  } = state;
  const {
    onSelectPipeline,
    onCloseDetail,
    onRetryDetail,
    onRetryLifecycle,
    onLifecycleAction,
    onRetryLifecycleMutation,
    onCreatePipeline,
  } = actions;
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <section aria-label={t('pipeline.list.aria')}>
        <div className="mb-3 flex items-center gap-2">
          <ListChecks size={18} className="text-ink-700" />
          <h2 className="text-[15px] font-semibold text-ink-900">{t('pipeline.title')}</h2>
          <span className="ml-auto rounded-full bg-surface-raised px-2 py-0.5 text-[11px] font-medium text-ink-muted-500">
            {pipelines.length}
          </span>
        </div>

        <div className="space-y-2">
          {loading ? (
            <div
              className="flex h-[112px] items-center justify-center rounded-[8px] border border-dashed border-line-200 text-ink-muted-400"
              role="status"
              aria-label={t('pipeline.loading')}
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
        selected ? 'border-sky-300 shadow-sm' : 'border-line-200',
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
  const { t, locale } = useI18n();
  const status = pipelineStatusPresentation(pipeline.pipelineStatus);
  const stage = pipelineStagePresentation(pipeline.lastStageId);
  return (
    <button
      className={[
        'w-full px-4 py-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-300',
        expanded ? 'rounded-t-[8px]' : 'rounded-[8px]',
        selected ? 'bg-sky-50/70' : 'bg-surface hover:bg-surface-base',
      ].join(' ')}
      onClick={onSelect}
      aria-pressed={selected}
      aria-expanded={expanded}
      aria-label={t('pipeline.viewAria', { summary: pipeline.taskSummary })}
    >
      <span className="flex items-start gap-3">
        <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] ${toneIconClasses(status.tone)}`}>
          <Activity size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-ink-900">{pipeline.taskSummary}</span>
          <span className="mt-1 flex min-w-0 items-center gap-2 text-[11px] text-ink-muted-500">
            <PresentationPill label={t(status.labelKey)} tone={status.tone} />
            <span className="truncate">{t(stage.labelKey)}</span>
          </span>
        </span>
      </span>
      <span className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-ink-muted-500">
        <span className="rounded-[6px] bg-surface-panel px-2 py-1.5">
          <span className="block text-ink-muted-400">{t('pipeline.meta.stageCount')}</span>
          <span className="font-medium text-ink-700">{pipeline.entryCount}</span>
        </span>
        <span className="rounded-[6px] bg-surface-panel px-2 py-1.5">
          <span className="block text-ink-muted-400">{t('pipeline.meta.createdAt')}</span>
          <span className="font-medium text-ink-700">{localizedPipelineTimestamp(pipeline.createdAt, locale, t)}</span>
        </span>
      </span>
      <span className="mt-2 block truncate text-[11px] text-ink-muted-400" title={pipeline.cwd}>{pipeline.cwd}</span>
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
  const { t } = useI18n();
  return (
    <section
      className="border-t border-line-200 bg-surface-block-50 p-4"
      aria-label={t('pipeline.detail.aria')}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-muted-500">{t('pipeline.detail.title')}</div>
          {detail ? <h3 className="mt-1 break-words text-[14px] font-semibold text-ink-900">{detail.pipeline.taskSummary}</h3> : null}
        </div>
        <button className="icon-button h-8 w-8" onClick={onClose} aria-label={t('pipeline.detail.close')}>
          <X size={16} />
        </button>
      </div>

      <div className="mt-3 rounded-[8px] border border-line-200 bg-surface px-3 py-2.5">
        <div className="flex items-center gap-2 text-[12px] font-medium text-ink-700">
          <ServerCog size={15} />
          {t(capabilities.source === 'mock-scenario' ? 'pipeline.source.mock' : 'pipeline.source.tauri')}
        </div>
        <p className="mt-1 text-[11px] leading-4 text-ink-muted-500">
          {t(capabilities.source === 'mock-scenario' ? 'pipeline.source.mockDescription' : 'pipeline.source.tauriDescription')}
        </p>
      </div>

      {loading ? (
        <div className="flex h-28 items-center justify-center text-ink-muted-400" role="status" aria-label={t('pipeline.detail.loading')}>
          <Loader2 className="animate-spin" size={18} />
        </div>
      ) : error ? (
        <div className="mt-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-3" role="alert">
          <div className="break-words text-[12px] text-rose-700">{error}</div>
          <button
            className="mt-3 inline-flex h-8 items-center gap-2 rounded-[8px] border border-rose-200 bg-surface px-3 text-[12px] font-medium text-rose-700 hover:bg-rose-100"
            onClick={onRetry}
          >
            <RotateCcw size={14} />
            {t('pipeline.detail.retry')}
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
        <div className="mt-3 text-[12px] text-ink-muted-500">{t('pipeline.detail.select')}</div>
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
  const { t, locale } = useI18n();
  const status = pipelineStatusPresentation(detail.pipeline.pipelineStatus);
  return (
    <div className="mt-4 space-y-4">
      <dl className="grid grid-cols-2 gap-2 text-[11px]">
        <Metadata label={t('pipeline.meta.status')}><PresentationPill label={t(status.labelKey)} tone={status.tone} /></Metadata>
        <Metadata label={t('pipeline.meta.stageCount')}>
          {detail.hasMore
            ? t('pipeline.meta.stageCountTruncated', { count: detail.entries.length })
            : detail.entries.length}
        </Metadata>
        <Metadata label={t('pipeline.meta.createdAt')}>{localizedPipelineTimestamp(detail.pipeline.createdAt, locale, t)}</Metadata>
        <Metadata label={t('pipeline.meta.finishedAt')}>{localizedPipelineTimestamp(detail.pipeline.finishedAt, locale, t)}</Metadata>
        <div className="col-span-2 rounded-[7px] bg-surface px-2.5 py-2">
          <dt className="text-ink-muted-400">{t('pipeline.meta.cwd')}</dt>
          <dd className="mt-1 break-all font-medium text-ink-700">{detail.pipeline.cwd}</dd>
        </div>
      </dl>

      {detail.hasMore ? (
        <div
          className="flex items-start gap-2 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800"
          role="status"
          data-testid="pipeline-detail-truncated"
        >
          <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">
            <span className="font-semibold">{t('pipeline.timeline.truncatedTitle')}</span>{' '}
            {t('pipeline.timeline.truncatedMessage')}
          </span>
        </div>
      ) : null}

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
          <Clock3 size={15} className="text-ink-muted-500" />
          <h4 className="text-[12px] font-semibold text-ink-800">{t('pipeline.timeline.title')}</h4>
        </div>
        {detail.entries.length > 0 ? (
          <ol className="space-y-3" aria-label={t('pipeline.timeline.aria')}>
            {detail.entries.map((entry) => <PipelineTimelineItem key={entry.id} entry={entry} />)}
          </ol>
        ) : (
          <div className="rounded-[8px] border border-dashed border-line-200 bg-surface px-3 py-4 text-center text-[12px] text-ink-muted-500">
            {t('pipeline.timeline.empty')}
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
  const { t, locale } = useI18n();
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
      setRejectionValidation(t('pipeline.lifecycle.rejectionRequired'));
      return;
    }
    if (trimmedReason.length > PIPELINE_REJECTION_REASON_MAX_LENGTH) {
      setRejectionValidation(t('pipeline.lifecycle.rejectionTooLong', {
        count: PIPELINE_REJECTION_REASON_MAX_LENGTH,
      }));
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
      className="rounded-[8px] border border-line-200 bg-surface px-3 py-3"
      aria-label={t('pipeline.lifecycle.aria')}
    >
      <div className="flex items-start gap-2">
        <Workflow size={15} className="mt-0.5 shrink-0 text-ink-muted-600" />
        <div className="min-w-0">
          <h4 className="text-[12px] font-semibold text-ink-800">
            {t(capabilities.lifecycleMutations === 'simulated'
              ? 'pipeline.lifecycle.simulatedLabel'
              : 'pipeline.lifecycle.unavailableLabel')}
          </h4>
          <p className="mt-1 break-words text-[11px] leading-4 text-ink-muted-500">
            {t(capabilities.lifecycleMutations === 'simulated'
              ? 'pipeline.lifecycle.simulatedDescription'
              : 'pipeline.lifecycle.unavailableDescription')}
          </p>
        </div>
      </div>

      {capabilities.lifecycleMutations === 'unavailable' ? (
        <div className="mt-3 rounded-[7px] bg-surface-base px-3 py-2 text-[11px] leading-4 text-ink-muted-500" role="status">
          {t('pipeline.lifecycle.unavailable')}
        </div>
      ) : loading ? (
        <div className="mt-3 flex min-h-16 items-center justify-center gap-2 text-[11px] text-ink-muted-500" role="status" aria-label={t('pipeline.lifecycle.loadingAria')}>
          <Loader2 className="animate-spin" size={14} />
          {t('pipeline.lifecycle.loading')}
        </div>
      ) : error ? (
        <div className="mt-3 rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2.5" role="alert">
          <p className="break-words text-[11px] text-rose-700">{error}</p>
          <button
            className="mt-2 inline-flex h-8 items-center gap-2 rounded-[7px] border border-rose-200 bg-surface px-3 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
            onClick={onRetryLoad}
          >
            <RotateCcw size={13} />
            {t('pipeline.lifecycle.retry')}
          </button>
        </div>
      ) : lifecycle ? (
        <div className="mt-3 space-y-3">
          <dl className="grid grid-cols-2 gap-2 text-[11px]">
            <Metadata label={t('pipeline.meta.lifecycle')}>
              <PresentationPill
                label={t(pipelineLifecyclePhasePresentation(lifecycle.phase).labelKey)}
                tone={pipelineLifecyclePhasePresentation(lifecycle.phase).tone}
              />
            </Metadata>
            <Metadata label={t('pipeline.meta.activeStage')}>
              {t(pipelineStagePresentation(lifecycle.activeStageId).labelKey)}
            </Metadata>
            <Metadata label={t('pipeline.meta.revision')}>{lifecycle.revision}</Metadata>
            <Metadata label={t('pipeline.meta.appliedAt')}>{localizedPipelineTimestamp(lifecycle.appliedAt, locale, t)}</Metadata>
          </dl>

          {lifecycle.rejectionReason ? (
            <div className="rounded-[7px] border border-amber-200 bg-amber-50 px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-amber-700">{t('pipeline.lifecycle.recentRejection')}</div>
              <p className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-[11px] leading-4 text-amber-800">
                {lifecycle.rejectionReason}
              </p>
            </div>
          ) : null}

          {mutationPending ? (
            <div className="flex items-center gap-2 rounded-[7px] bg-sky-50 px-3 py-2 text-[11px] text-sky-700" role="status" aria-label={t('pipeline.lifecycle.pendingAria')}>
              <Loader2 className="animate-spin" size={13} />
              {t('pipeline.lifecycle.pending', {
                action: t(pipelineLifecycleActionPresentation(mutationPending, lifecycle.phase).labelKey),
              })}
            </div>
          ) : null}

          {mutationError ? (
            <div className="rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2.5" role="alert">
              <p className="break-words text-[11px] text-rose-700">{mutationError}</p>
              <button
                className="mt-2 inline-flex h-8 items-center gap-2 rounded-[7px] border border-rose-200 bg-surface px-3 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={onRetryMutation}
                disabled={mutationPending !== null}
              >
                <RotateCcw size={13} />
                {t('pipeline.lifecycle.retryMutation')}
              </button>
            </div>
          ) : null}

          {lifecycle.phase === 'applied' ? (
            <div className="max-h-28 overflow-y-auto rounded-[7px] border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[11px] leading-4 text-emerald-800" role="status" aria-label={t('pipeline.lifecycle.appliedAria')}>
              {t('pipeline.lifecycle.applied')}
            </div>
          ) : lifecycle.availableActions.length === 0 ? (
            <div className="rounded-[7px] bg-surface-base px-3 py-2 text-[11px] text-ink-muted-500">
              {t('pipeline.lifecycle.noActions')}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2" aria-label={t('pipeline.lifecycle.availableAria')}>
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
                      {t(presentation.labelKey)}
                    </button>
                  );
                })}
              </div>

              {rejectionFormOpen && lifecycle.availableActions.includes('reject-review') ? (
                <form
                  className="rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-3"
                  aria-label={t('pipeline.lifecycle.rejectionFormAria')}
                  onSubmit={submitRejection}
                >
                  <label className="block text-[11px] font-semibold text-rose-800" htmlFor="pipeline-rejection-reason">
                    {t('pipeline.lifecycle.rejectionLabel')}
                  </label>
                  <textarea
                    id="pipeline-rejection-reason"
                    className="mt-2 min-h-24 w-full resize-y rounded-[7px] border border-rose-200 bg-surface px-2.5 py-2 text-[12px] leading-5 text-ink-800 outline-none focus:border-rose-300 focus:ring-2 focus:ring-rose-100 disabled:cursor-not-allowed disabled:bg-surface-raised"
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
                    <span id="pipeline-rejection-count" className="ml-auto shrink-0 text-ink-muted-400">
                      {rejectionReason.length}/{PIPELINE_REJECTION_REASON_MAX_LENGTH}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      className="inline-flex h-8 items-center rounded-[7px] bg-rose-600 px-3 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-rose-300"
                      type="submit"
                      disabled={mutationPending !== null}
                    >
                      {t('pipeline.lifecycle.submitRejection')}
                    </button>
                    <button
                      className="inline-flex h-8 items-center rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] font-medium text-ink-muted-600 hover:bg-surface-base disabled:cursor-not-allowed disabled:opacity-60"
                      type="button"
                      onClick={closeRejectionForm}
                      disabled={mutationPending !== null}
                    >
                      {t('pipeline.lifecycle.cancelRejection')}
                    </button>
                  </div>
                </form>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <div className="mt-3 rounded-[7px] bg-surface-base px-3 py-2 text-[11px] text-ink-muted-500">
          {t('pipeline.lifecycle.none')}
        </div>
      )}
    </section>
  );
}

function PipelineTimelineItem({ entry }: { entry: PipelineLedgerEntry }) {
  const { t, locale } = useI18n();
  const stage = pipelineStagePresentation(entry.stageId);
  const outcome = pipelineOutcomePresentation(entry.outcome);
  const executionLabel = pipelineExecutionLabel(entry, t);
  return (
    <li className="relative pl-7" aria-label={`${t(stage.labelKey)} · ${t(outcome.labelKey)}`}>
      <span className={`absolute left-0 top-0.5 flex h-5 w-5 items-center justify-center rounded-full ${toneIconClasses(outcome.tone)}`}>
        <CircleDot size={12} />
      </span>
      <div className="rounded-[8px] border border-line-200 bg-surface px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-semibold text-ink-800">{t(stage.labelKey)}</span>
          <PresentationPill label={t(outcome.labelKey)} tone={outcome.tone} />
          {entry.retryCount > 0 ? (
            <span className="text-[10px] font-medium text-amber-600">{t('pipeline.timeline.retryCount', { count: entry.retryCount })}</span>
          ) : null}
        </div>
        <div className="mt-2 break-words text-[11px] text-ink-muted-500">{executionLabel}</div>
        {entry.subagentRunId ? <div className="mt-1 break-all text-[10px] text-ink-muted-400">{t('pipeline.timeline.run', { id: entry.subagentRunId })}</div> : null}
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-ink-muted-400">
          <span>{localizedPipelineTimestamp(entry.startedAt, locale, t)}</span>
          <span>{localizedPipelineDuration(entry.startedAt, entry.endedAt, t)}</span>
        </div>
        <p className="mt-2 whitespace-pre-wrap break-words text-[11px] leading-4 text-ink-muted-600">
          {entry.summary ?? t('pipeline.timeline.summary')}
        </p>
      </div>
    </li>
  );
}

function Metadata({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[7px] bg-surface px-2.5 py-2">
      <dt className="text-ink-muted-400">{label}</dt>
      <dd className="mt-1 min-w-0 break-words font-medium text-ink-700">{children}</dd>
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
  const { t } = useI18n();
  return (
    <div className="rounded-[8px] border border-dashed border-line-200 bg-surface-base px-4 py-5 text-center">
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-[8px] bg-surface text-ink-muted-500 shadow-sm">
        <Activity size={19} />
      </div>
      <div className="mt-3 text-[13px] font-medium text-ink-800">{t('pipeline.empty')}</div>
      <button
        className="mt-3 inline-flex h-8 items-center gap-2 rounded-[8px] bg-accent px-3 text-[12px] font-medium text-white transition hover:bg-accent-muted disabled:cursor-not-allowed disabled:bg-border-strong"
        onClick={onCreatePipeline}
        disabled={creatingPipeline || creationDisabled}
      >
        {creatingPipeline ? <Loader2 className="animate-spin" size={14} /> : <Activity size={14} />}
        {t('pipeline.create')}
      </button>
    </div>
  );
}

function toneIconClasses(tone: PipelineTone): string {
  if (tone === 'emerald') return 'bg-emerald-50 text-emerald-600';
  if (tone === 'sky') return 'bg-sky-50 text-sky-600';
  if (tone === 'amber') return 'bg-amber-50 text-amber-600';
  if (tone === 'rose') return 'bg-rose-50 text-rose-600';
  return 'bg-surface-raised text-ink-muted-500';
}

function tonePillClasses(tone: PipelineTone): string {
  if (tone === 'emerald') return 'bg-emerald-50 text-emerald-700';
  if (tone === 'sky') return 'bg-sky-50 text-sky-700';
  if (tone === 'amber') return 'bg-amber-50 text-amber-700';
  if (tone === 'rose') return 'bg-rose-50 text-rose-700';
  return 'bg-surface-raised text-ink-muted-600';
}

function lifecycleActionButtonClasses(tone: PipelineTone): string {
  if (tone === 'emerald') return 'bg-emerald-600 text-white hover:bg-emerald-700';
  if (tone === 'sky') return 'bg-sky-600 text-white hover:bg-sky-700';
  if (tone === 'amber') return 'bg-amber-500 text-white hover:bg-amber-600';
  if (tone === 'rose') return 'bg-rose-600 text-white hover:bg-rose-700';
  return 'bg-accent-muted text-white hover:bg-accent-hover';
}

function pipelineExecutionLabel(entry: PipelineLedgerEntry, t: Translate): string {
  if (entry.providerId && entry.model) return `${entry.providerId} · ${entry.model}`;
  if (entry.providerId) return entry.providerId;
  if (entry.model) return entry.model;
  return t('pipeline.timeline.providerModel');
}

function localizedPipelineTimestamp(value: string | null, locale: Locale, t: Translate): string {
  return value ? formatI18nDateTime(value, locale) : t('pipeline.duration.unrecorded');
}

function localizedPipelineDuration(startedAt: string, endedAt: string | null, t: Translate): string {
  if (!endedAt) return t('pipeline.duration.running');
  const started = new Date(startedAt).getTime();
  const ended = new Date(endedAt).getTime();
  if (!Number.isFinite(started) || !Number.isFinite(ended) || ended < started) {
    return t('pipeline.duration.unrecorded');
  }
  const seconds = Math.round((ended - started) / 1_000);
  if (seconds < 60) return t('pipeline.duration.seconds', { count: seconds });
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return remainingSeconds > 0
    ? t('pipeline.duration.minutes', { minutes, seconds: remainingSeconds })
    : t('pipeline.duration.minutesOnly', { count: minutes });
}
