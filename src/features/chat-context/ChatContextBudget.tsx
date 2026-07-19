import { useEffect, useState } from 'react';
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
  chatContextInjectionStatusLabel,
  chatContextCheckpointIsCompleted,
  chatContextStateHasFailed,
  chatContextStateIsCompacting,
  chatContextStatusLabel,
  type ChatContextScopeState,
  type ChatContextStatus,
} from '../../domain/chatContext';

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
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [state?.workspacePath, state?.conversationId]);

  if (!state) {
    return (
      <span className="flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] border border-slate-200 bg-slate-50 px-2.5 text-[10px] text-slate-400">
        <Gauge size={12} />
        Context --
      </span>
    );
  }

  const statusTone = contextStatusTone(state.status);
  const usedPercent = Math.min(100, Math.round((state.budget.usedTokens / state.budget.maxTokens) * 100));
  const retry = chatContextStateHasFailed(state);
  const compacting = chatContextStateIsCompacting(state);
  const compactDisabled = actionDisabled || actionPending || compacting;

  return (
    <div className="relative shrink-0">
      <button
        className={`flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-[10px] font-medium ${statusTone.button}`}
        onClick={() => setOpen((current) => !current)}
        aria-label={`查看 context budget，${state.budget.usedTokens} / ${state.budget.maxTokens} tokens，${chatContextStatusLabel(state.status)}`}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        {compacting ? <Loader2 size={12} className="animate-spin" /> : <Gauge size={12} />}
        <span>{state.budget.usedTokens} / {state.budget.maxTokens}</span>
        <ChevronDown size={11} className={`transition ${open ? 'rotate-180' : ''}`} />
      </button>

      {open ? (
        <section
          className="absolute bottom-[38px] right-0 z-40 flex max-h-[min(430px,calc(100vh-230px))] w-[min(390px,calc(100vw-740px))] flex-col overflow-hidden rounded-[10px] border border-slate-200 bg-white text-left shadow-[0_18px_48px_rgba(15,23,42,0.18)]"
          role="dialog"
          aria-label="Context budget 详情"
        >
          <header className="shrink-0 border-b border-slate-100 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[12px] font-semibold text-slate-800">Context budget</h3>
                <p className={`mt-0.5 text-[10px] font-medium ${statusTone.text}`} role="status">
                  Generation {state.generation} · {chatContextStatusLabel(state.status)}
                </p>
              </div>
              <span className="text-[10px] text-slate-400">剩余 {state.budget.remainingTokens}</span>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" aria-label={`Context 已使用 ${usedPercent}%`}>
              <span className={`block h-full rounded-full transition-all ${statusTone.bar}`} style={{ width: `${usedPercent}%` }} />
            </div>
            <div className="mt-1.5 flex justify-between text-[9px] text-slate-400">
              <span>已用 {state.budget.usedTokens}</span>
              <span>保留 {state.budget.reservedTokens}</span>
              <span>上限 {state.budget.maxTokens}</span>
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-width:thin]">
            {state.automaticCompactionPending ? (
              <p className="mb-3 flex items-start gap-2 rounded-[7px] border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] leading-4 text-amber-800">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                下一次 idle 边界会先完成自动压缩，再解锁编辑器或继续 FIFO 队列。
              </p>
            ) : null}

            {chatContextStateHasFailed(state) && state.activeCheckpoint?.error ? (
              <p className="mb-3 break-words rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2 text-[10px] leading-4 text-rose-700" role="alert">
                {state.activeCheckpoint.error}
              </p>
            ) : null}

            <section aria-label="Context 来源">
              <h4 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">来源</h4>
              <div className="divide-y divide-slate-100 rounded-[7px] border border-slate-100">
                {state.sources.map((source) => (
                  <div key={source.kind} className="flex min-w-0 items-center gap-2 px-2.5 py-2">
                    <Database size={12} className="shrink-0 text-slate-400" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[10px] font-medium text-slate-700">{source.label}</span>
                      <span className="block truncate text-[9px] text-slate-400" title={source.description}>{source.description}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[10px] font-medium text-slate-600">{source.tokens}</span>
                      <span className="block text-[9px] text-slate-400">{chatContextInjectionStatusLabel(source.injectionStatus)}</span>
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <div className="mt-3 flex items-center justify-between rounded-[7px] bg-slate-50 px-3 py-2 text-[10px]">
              <span className="text-slate-500">排队投影（不计入已用）</span>
              <span className="font-semibold text-slate-700">+{state.budget.projectedQueuedTokens}</span>
            </div>

            {state.checkpoints.length > 0 ? (
              <section className="mt-3" aria-label="最近 checkpoint">
                <h4 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Checkpoint</h4>
                <div className="space-y-2">
                  {[...state.checkpoints].reverse().map((checkpoint) => (
                    <article key={checkpoint.id} className="rounded-[7px] border border-slate-100 px-3 py-2">
                      <div className="flex items-center gap-2 text-[10px]">
                        {chatContextCheckpointIsCompleted(checkpoint)
                          ? <CheckCircle2 size={12} className="shrink-0 text-emerald-500" />
                          : <AlertTriangle size={12} className="shrink-0 text-rose-500" />}
                        <span className="font-medium text-slate-700">Generation {checkpoint.generation}</span>
                        <span className="ml-auto text-slate-400">{checkpoint.trigger === 'automatic' ? '自动' : '手动'}</span>
                      </div>
                      {checkpoint.summary ? <p className="mt-1.5 break-words text-[9px] leading-4 text-slate-500">{checkpoint.summary}</p> : null}
                      <p className="mt-1 text-[9px] text-slate-400">
                        {checkpoint.beforeTokens} → {checkpoint.afterTokens ?? '--'} tokens · through #{checkpoint.compactedThroughSequence}
                      </p>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
          </div>

          <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-100 px-4 py-3">
            <span className="text-[9px] text-slate-400">Warning {state.budget.warningAtTokens} · Critical {state.budget.criticalAtTokens}</span>
            {onCompact ? (
              <button
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] bg-slate-900 px-3 text-[10px] font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                onClick={onCompact}
                disabled={compactDisabled}
                aria-label={retry ? '重试 context 压缩' : '立即压缩 context'}
              >
                {actionPending || compacting
                  ? <Loader2 size={12} className="animate-spin" />
                  : <RefreshCw size={12} />}
                {retry ? '重试压缩' : compacting ? '正在压缩' : '立即压缩'}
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
