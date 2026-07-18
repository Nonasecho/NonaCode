import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bot, UserRound } from 'lucide-react';
import type { HistoryMessageSegment } from '../../domain/historySearch';

const HIGHLIGHT_DURATION_MS = 1800;

export function LocatedHistorySegment({
  segment,
  onClose,
}: {
  segment: HistoryMessageSegment;
  onClose: () => void;
}) {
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
    <section className="flex min-h-0 flex-1 flex-col" aria-label="历史消息定位结果">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-100 px-6">
        <button className="icon-button" onClick={onClose} aria-label="关闭定位结果" title="返回">
          <ArrowLeft size={17} />
        </button>
        <div className="min-w-0">
          <h2 className="truncate text-[13px] font-semibold text-slate-900" title={segment.conversationTitle}>
            {segment.conversationTitle}
          </h2>
          <p className="mt-0.5 text-[10px] text-slate-400">历史定位</p>
        </div>
      </header>

      <p className="sr-only" role="status" aria-live="polite">
        {targetMessage ? `已定位到消息：${targetMessage.content}` : '已定位到历史消息'}
      </p>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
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
                    : 'border-slate-200 bg-white',
                ].join(' ')}
                data-message-id={message.id}
                data-highlighted={target && highlighted ? 'true' : 'false'}
              >
                <span className={[
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px]',
                  message.role === 'user' ? 'bg-sky-100 text-sky-700' : 'bg-slate-100 text-slate-600',
                ].join(' ')}>
                  <Icon size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] font-medium text-slate-500">
                      {message.role === 'user' ? '用户' : '助手'}
                    </span>
                    <time className="text-[10px] text-slate-400">{formatMessageTime(message.createdAt)}</time>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-5 text-slate-800">
                    {message.content}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function formatMessageTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
