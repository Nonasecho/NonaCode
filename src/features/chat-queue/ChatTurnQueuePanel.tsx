import { AlertCircle, Loader2, Pause, Play, Trash2 } from 'lucide-react';
import type { ChatTurnQueueSnapshot } from '../../domain/chatTurnQueue';
import type { RequestedAction, ReviewPolicy } from '../../domain/autoWork';
import { useI18n, type Translate } from '../../i18n';

export function ChatTurnQueuePanel({
  snapshot,
  actionItemId,
  resumePending,
  onRemove,
  onResume,
}: {
  snapshot: ChatTurnQueueSnapshot;
  actionItemId: string | null;
  resumePending: boolean;
  onRemove?: (queueItemId: string) => void;
  onResume?: () => void;
}) {
  const { t } = useI18n();
  return (
    <section
      className="pointer-events-auto w-full max-w-[760px] overflow-hidden rounded-2xl border border-line-200 bg-surface-panel shadow-[0_10px_30px_rgba(15,23,42,0.10)]"
      aria-label={t('chat.queue.title')}
    >
      <header className="flex h-9 items-center gap-2 border-b border-line-100 px-3">
        {snapshot.paused ? <Pause size={12} className="shrink-0 text-amber-600" /> : <Loader2 size={12} className="shrink-0 text-emerald-600" />}
        <span className="text-[11.5px] font-semibold text-ink-muted-600">{t('chat.queue.title')}</span>
        <span className="text-[11px] text-ink-muted-400">{snapshot.items.length}</span>
        {snapshot.paused ? (
          <button
            className="ml-auto inline-flex h-6 items-center gap-1 rounded-[5px] bg-emerald-500 px-2 text-[10.5px] font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-45"
            onClick={onResume}
            disabled={!onResume || resumePending}
            aria-label={t('chat.queue.resumeAria')}
            aria-busy={resumePending}
          >
            {resumePending ? <Loader2 size={10} className="animate-spin" /> : <Play size={10} />}
            {resumePending ? t('chat.queue.resuming') : t('chat.queue.resume')}
          </button>
        ) : null}
      </header>

      {snapshot.items.length === 0 ? (
        <p className="px-3 py-2 text-[11px] text-ink-muted-400">
          {t('chat.queue.empty')}{snapshot.paused ? t('chat.queue.emptyPausedSuffix') : ''}
        </p>
      ) : (
        <ol className="max-h-28 overflow-y-auto overscroll-contain px-2 py-1.5 [scrollbar-width:thin]">
          {snapshot.items.map((item) => {
            const blocked = item.status === 'blocked';
            const sending = item.status === 'sending';
            return (
              <li key={item.id} className="flex min-w-0 items-start gap-2 rounded-[6px] px-2 py-1.5 hover:bg-surface-base">
                <span className="mt-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-surface-raised px-1 text-[10px] font-medium text-ink-muted-500">
                  {item.position}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11.5px] font-medium text-ink-muted-600" title={item.content}>{item.content}</p>
                  <p className="mt-0.5 truncate text-[10.5px] text-ink-muted-400">
                    {item.context.modelId} · {constraintLabel(item.context.taskConstraint, item.context.modeId, t)} · {item.context.workingDirectory}
                  </p>
                  {blocked && item.error ? (
                    <p className="mt-1 flex items-start gap-1 text-[10.5px] text-rose-600 break-words" role="alert">
                      <AlertCircle size={11} className="mt-0.5 shrink-0" />
                      <span>{item.error}</span>
                    </p>
                  ) : null}
                </div>
                <span className="mt-0.5 shrink-0 text-[10.5px] text-ink-muted-400">
                  {sending ? t('chat.queue.sending') : blocked ? t('chat.queue.blocked') : t('chat.queue.waiting')}
                </span>
                {onRemove && !sending ? (
                  <button
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-ink-muted-400 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
                    onClick={() => onRemove(item.id)}
                    disabled={actionItemId !== null}
                    aria-label={t('chat.queue.removeAria', { position: item.position })}
                  >
                    {actionItemId === item.id ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function constraintLabel(
  constraint: { requestedAction: RequestedAction; reviewPolicy: ReviewPolicy } | undefined,
  legacyModeId: string | undefined,
  t: Translate,
): string {
  const requestedAction = constraint?.requestedAction ?? (legacyModeId === 'plan' ? 'plan' : legacyModeId === 'ask' ? 'answer' : 'auto');
  const reviewPolicy = constraint?.reviewPolicy ?? 'auto';
  const actionKey = requestedAction === 'answer'
    ? 'chat.queue.constraint.answer'
    : requestedAction === 'plan'
      ? 'chat.queue.constraint.plan'
      : requestedAction === 'execute'
        ? 'chat.queue.constraint.execute'
        : 'chat.queue.constraint.auto';
  const label = t(actionKey);
  return reviewPolicy === 'strict' ? `${label} · ${t('chat.queue.constraint.strict')}` : label;
}
