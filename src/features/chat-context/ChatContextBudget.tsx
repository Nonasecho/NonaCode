import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Database,
  Gauge,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  chatContextCheckpointIsCompleted,
  chatContextInjectionStatusKey,
  chatContextStateHasFailed,
  chatContextStateIsCompacting,
  chatContextStatusKey,
  type ChatContextScopeState,
  type ChatContextStatus,
} from '../../domain/chatContext';
import { useI18n } from '../../i18n';

export function ChatContextBudget({
  state,
  actionPending = false,
  actionDisabled = false,
  onCompact,
}: {
  state: ChatContextScopeState | null;
  actionPending?: boolean;
  actionDisabled?: boolean;
  onCompact?: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setOpen(false);
  }, [state?.workspacePath, state?.conversationId]);

  // 展开后点击卡片外任意位置即可收回；捕获阶段监听，保证先于其他
  // 点击处理器关闭弹层。
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root && event.target instanceof Node && !root.contains(event.target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  if (!state) {
    return (
      <span className="flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] border border-line-200 bg-surface-base px-2.5 text-[10px] text-ink-muted-400">
        <Gauge size={12} />
        {t('chat.context.unavailable')}
      </span>
    );
  }

  const statusTone = contextStatusTone(state.status);
  const usedPercent = Math.min(100, Math.round((state.budget.usedTokens / state.budget.maxTokens) * 100));
  const retry = chatContextStateHasFailed(state);
  const compacting = chatContextStateIsCompacting(state);
  const compactDisabled = actionDisabled || actionPending || compacting;
  // 模型未配置 contextWindow 时 maxTokens 是回退估算，用 ≈ 标注并在卡片中提示。
  const windowConfigured = state.contextWindowKnown !== false;

  return (
    <div className="relative shrink-0" ref={rootRef}>
      <button
        className={`flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-[10px] font-medium ${statusTone.button}`}
        onClick={() => setOpen((current) => !current)}
        aria-label={t('chat.context.summaryAria', { status: t(chatContextStatusKey(state.status)) })}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        {compacting ? <Loader2 size={12} className="animate-spin" /> : <Gauge size={12} />}
        <span className="tabular-nums">{state.budget.usedTokens} / {windowConfigured ? '' : '≈'}{state.budget.maxTokens}</span>
        <ChevronDown size={11} className={`transition ${open ? 'rotate-180' : ''}`} />
      </button>

      {open ? (
        <section
          className="absolute bottom-[38px] right-0 z-40 flex max-h-[min(430px,calc(100vh-230px))] w-[min(390px,calc(100vw-740px))] flex-col overflow-hidden rounded-[10px] border border-line-200 bg-surface text-left shadow-[0_18px_48px_rgba(15,23,42,0.18)]"
          role="dialog"
          aria-label={t('chat.context.details')}
        >
          <header className="shrink-0 border-b border-line-100 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[12px] font-semibold text-ink-800">{t('chat.context.title')}</h3>
                <p className={`mt-0.5 text-[10px] font-medium ${statusTone.text}`} role="status">
                  {t('chat.context.checkpoint.generation')} {state.generation} · {t(chatContextStatusKey(state.status))}
                </p>
              </div>
              <span className="text-[10px] text-ink-muted-400">{t('chat.context.remaining')} {state.budget.remainingTokens}</span>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-raised" aria-label={`${t('chat.context.used')} ${usedPercent}%`}>
              <span className={`block h-full rounded-full transition-all ${statusTone.bar}`} style={{ width: `${usedPercent}%` }} />
            </div>
            <div className="mt-1.5 flex justify-between text-[9px] text-ink-muted-400">
              <span>{t('chat.context.usedShort')} {state.budget.usedTokens}</span>
              <span>{t('chat.context.reserved')} {state.budget.reservedTokens}</span>
              <span>{t('chat.context.limit')} {state.budget.maxTokens}</span>
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-width:thin]">
            {!windowConfigured ? (
              <p className="mb-3 flex items-start gap-2 rounded-[7px] border border-sky-200 bg-sky-50 px-3 py-2 text-[10px] leading-4 text-sky-800">
                <Gauge size={13} className="mt-0.5 shrink-0" />
                {t('chat.context.windowUnknown', { fallback: state.budget.maxTokens })}
              </p>
            ) : null}

            {state.automaticCompactionPending ? (
              <p className="mb-3 flex items-start gap-2 rounded-[7px] border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] leading-4 text-amber-800">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                {t('chat.context.pendingAutoCompact')}
              </p>
            ) : null}

            {chatContextStateHasFailed(state) && state.activeCheckpoint?.error ? (
              <p className="mb-3 break-words rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2 text-[10px] leading-4 text-rose-700" role="alert">
                {t('chat.context.checkpoint.failed')}
              </p>
            ) : null}

            <section aria-label={t('chat.context.sources')}>
              <h4 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-muted-400">{t('chat.context.source')}</h4>
              <div className="divide-y divide-divide-line-subtle rounded-[7px] border border-line-100">
                {state.sources.map((source) => (
                  <div key={source.kind} className="flex min-w-0 items-center gap-2 px-2.5 py-2">
                    <Database size={12} className="shrink-0 text-ink-muted-400" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[10px] font-medium text-ink-700">{source.label}</span>
                      <span className="block truncate text-[9px] text-ink-muted-400" title={source.description}>{source.description}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[10px] font-medium text-ink-muted-600">{source.tokens}</span>
                      <span className="block text-[9px] text-ink-muted-400">{t(chatContextInjectionStatusKey(source.injectionStatus))}</span>
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <div className="mt-3 flex items-center justify-between rounded-[7px] bg-surface-base px-3 py-2 text-[10px]">
              <span className="text-ink-muted-500">{t('chat.context.queuedProjection')}</span>
              <span className="font-semibold text-ink-700">+{state.budget.projectedQueuedTokens}</span>
            </div>

            {state.checkpoints.length > 0 ? (
              <section className="mt-3" aria-label={t('chat.context.latestCheckpoint')}>
                <h4 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-muted-400">{t('chat.context.checkpoint.title')}</h4>
                <div className="space-y-2">
                  {[...state.checkpoints].reverse().map((checkpoint) => (
                    <article key={checkpoint.id} className="rounded-[7px] border border-line-100 px-3 py-2">
                      <div className="flex items-center gap-2 text-[10px]">
                        {chatContextCheckpointIsCompleted(checkpoint)
                          ? <CheckCircle2 size={12} className="shrink-0 text-emerald-500" />
                          : <AlertTriangle size={12} className="shrink-0 text-rose-500" />}
                        <span className="font-medium text-ink-700">{t('chat.context.checkpoint.generation')} {checkpoint.generation}</span>
                        <span className="ml-auto text-ink-muted-400">{t(checkpoint.trigger === 'automatic' ? 'chat.context.automatic' : 'chat.context.manual')}</span>
                      </div>
                      {checkpoint.summary ? <p className="mt-1.5 break-words text-[9px] leading-4 text-ink-muted-500">{checkpoint.summary}</p> : null}
                      <p className="mt-1 text-[9px] text-ink-muted-400">
                        {t('chat.context.checkpoint.summary', {
                          before: checkpoint.beforeTokens,
                          after: checkpoint.afterTokens ?? '--',
                          sequence: checkpoint.compactedThroughSequence,
                        })}
                      </p>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
          </div>

          <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line-100 px-4 py-3">
            <span className="text-[9px] text-ink-muted-400">{t('chat.context.thresholds', { warning: state.budget.warningAtTokens, critical: state.budget.criticalAtTokens })}</span>
            {onCompact ? (
              <button
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] bg-accent px-3 text-[10px] font-medium text-white hover:bg-accent-muted disabled:cursor-not-allowed disabled:bg-border-strong"
                onClick={onCompact}
                disabled={compactDisabled}
                aria-label={t(retry ? 'chat.context.retryCompactAria' : 'chat.context.compactAria')}
              >
                {actionPending || compacting
                  ? <Loader2 size={12} className="animate-spin" />
                  : <RefreshCw size={12} />}
                {t(retry ? 'chat.context.retryCompact' : compacting ? 'chat.context.compacting' : 'chat.context.compact')}
              </button>
            ) : null}
          </footer>
        </section>
      ) : null}
    </div>
  );
}

function contextStatusTone(status: ChatContextStatus) {
  if (status === 'healthy') return {
    button: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
    text: 'text-emerald-600',
    bar: 'bg-emerald-500',
  };
  if (status === 'warning') return {
    button: 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100',
    text: 'text-amber-600',
    bar: 'bg-amber-500',
  };
  if (status === 'critical') return {
    button: 'border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100',
    text: 'text-orange-600',
    bar: 'bg-orange-500',
  };
  if (status === 'compacting') return {
    button: 'border-violet-200 bg-violet-50 text-violet-700',
    text: 'text-violet-600',
    bar: 'bg-violet-500',
  };
  return {
    button: 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100',
    text: 'text-rose-600',
    bar: 'bg-rose-500',
  };
}
