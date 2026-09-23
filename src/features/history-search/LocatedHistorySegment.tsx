import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bot, UserRound } from 'lucide-react';
import type { HistoryMessageSegment } from '../../domain/historySearch';
import { ChatMessageContent } from '../chat/ChatMessageContent';
import { formatChatMessageTime } from '../chat/messageFormatting';
import { useI18n } from '../../i18n';

const HIGHLIGHT_DURATION_MS = 1800;

export function LocatedHistorySegment({
  segment,
  onClose,
  queueVisible = false,
}: {
  segment: HistoryMessageSegment;
  onClose: () => void;
  queueVisible?: boolean;
}) {
  const { t, locale } = useI18n();
  const targetRef = useRef<HTMLDivElement | null>(null);
  const [highlighted, setHighlighted] = useState(true);

  useEffect(() => {
    setHighlighted(true);
    const target = targetRef.current;
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    const timer = window.setTimeout(() => setHighlighted(false), HIGHLIGHT_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [segment.targetMessageId]);

  const targetMessage = segment.messages.find((message) => message.id === segment.targetMessageId);

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={t('chat.history.locatedAria')}>
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line-100 px-6">
        <button className="icon-button" onClick={onClose} aria-label={t('chat.history.closeLocatedAria')} title={t('chat.history.back')}>
          <ArrowLeft size={17} />
        </button>
        <div className="min-w-0">
          <h2 className="truncate text-[13px] font-semibold text-ink-900" title={segment.conversationTitle}>
            {segment.conversationTitle}
          </h2>
          <p className="mt-0.5 text-[10px] text-ink-muted-400">{t('chat.history.located')}</p>
        </div>
      </header>

      <p className="sr-only" role="status" aria-live="polite">
        {targetMessage
          ? t('chat.history.locatedMessage', { content: targetMessage.content })
          : t('chat.history.locatedFallback')}
      </p>

      <div className={`min-h-0 flex-1 overflow-y-auto px-6 pt-6 ${queueVisible ? 'pb-[356px]' : 'pb-[232px]'}`}>
        <div className="mx-auto max-w-[720px] space-y-2">
          {segment.messages.map((message) => {
            const target = message.id === segment.targetMessageId;
            const Icon = message.role === 'user' ? UserRound : Bot;
            return (
              <div
                key={message.id}
                ref={target ? targetRef : undefined}
                className={[
                  'flex min-h-[72px] gap-3 rounded-[7px] border px-4 py-3 transition-colors duration-500',
                  target && highlighted
                    ? 'border-amber-300 bg-amber-50 ring-2 ring-amber-100'
                    : 'border-line-200 bg-surface',
                ].join(' ')}
                data-message-id={message.id}
                data-highlighted={target && highlighted ? 'true' : 'false'}
              >
                <span className={[
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px]',
                  message.role === 'user' ? 'bg-sky-100 text-sky-700' : 'bg-surface-raised text-ink-muted-600',
                ].join(' ')}>
                  <Icon size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] font-medium text-ink-muted-500">
                      {t(message.role === 'user' ? 'chat.role.user' : 'chat.role.assistant')}
                    </span>
                    <time className="text-[10px] text-ink-muted-400">{formatChatMessageTime(message.createdAt, locale)}</time>
                  </div>
                  <ChatMessageContent content={message.content} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
