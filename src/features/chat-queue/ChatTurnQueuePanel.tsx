import { AlertCircle, Loader2, Pause, Play, Trash2 } from 'lucide-react';
import type { ChatTurnQueueSnapshot } from '../../domain/chatTurnQueue';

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
  return (
    <section
      className="pointer-events-auto w-full max-w-[820px] overflow-hidden rounded-[12px] border border-slate-200 bg-white/95 shadow-[0_10px_30px_rgba(15,23,42,0.10)]"
      aria-label="发送队列"
    >
      <header className="flex h-9 items-center gap-2 border-b border-slate-100 px-3">
        {snapshot.paused ? <Pause size={12} className="shrink-0 text-amber-600" /> : <Loader2 size={12} className="shrink-0 text-emerald-600" />}
        <span className="text-[10px] font-semibold text-slate-600">发送队列</span>
        <span className="text-[10px] text-slate-400">{snapshot.items.length}</span>
        {snapshot.paused ? (
          <button
            className="ml-auto inline-flex h-6 items-center gap-1 rounded-[5px] bg-emerald-500 px-2 text-[9px] font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:bg-emerald-200"
            onClick={onResume}
            disabled={!onResume || resumePending}
            aria-label="恢复发送队列"
            aria-busy={resumePending}
          >
            {resumePending ? <Loader2 size={10} className="animate-spin" /> : <Play size={10} />}
            {resumePending ? '正在恢复' : '恢复'}
          </button>
        ) : null}
      </header>

      {snapshot.items.length === 0 ? (
        <p className="px-3 py-2 text-[10px] text-slate-400">队列为空{snapshot.paused ? '，恢复后新项目会继续发送' : ''}</p>
      ) : (
        <ol className="max-h-28 overflow-y-auto overscroll-contain px-2 py-1.5 [scrollbar-width:thin]">
          {snapshot.items.map((item) => {
            const blocked = item.status === 'blocked';
            const sending = item.status === 'sending';
            return (
              <li key={item.id} className="flex min-w-0 items-start gap-2 rounded-[6px] px-2 py-1.5 hover:bg-slate-50">
                <span className="mt-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-slate-100 px-1 text-[8px] font-medium text-slate-500">
                  {item.position}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[10px] font-medium text-slate-600" title={item.content}>{item.content}</p>
                  <p className="mt-0.5 truncate text-[9px] text-slate-400">
                    {item.context.modelId} · {item.context.modeId} · {item.context.workingDirectory}
                  </p>
                  {blocked && item.error ? (
                    <p className="mt-1 flex items-start gap-1 text-[9px] text-rose-600 break-words" role="alert">
                      <AlertCircle size={10} className="mt-0.5 shrink-0" />
                      <span>{item.error}</span>
                    </p>
                  ) : null}
                </div>
                <span className="mt-0.5 shrink-0 text-[9px] text-slate-400">
                  {sending ? '发送中' : blocked ? '已阻塞' : '等待中'}
                </span>
                {onRemove && !sending ? (
                  <button
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:text-slate-200"
                    onClick={() => onRemove(item.id)}
                    disabled={actionItemId !== null}
                    aria-label={`移除排队消息 ${item.position}`}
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
