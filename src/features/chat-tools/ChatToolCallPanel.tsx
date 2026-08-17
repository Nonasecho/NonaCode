import { Check, CircleX, Loader2, ShieldAlert, Wrench } from 'lucide-react';
import {
  chatToolCallPresentation,
  chatToolResultTone,
  type ChatToolCallSnapshot,
  type ChatToolDecision,
} from '../../domain/chatTools';
import { useI18n } from '../../i18n';

export function ChatToolCallPanel({
  call,
  actionPending,
  onDecision,
}: {
  call: ChatToolCallSnapshot;
  actionPending: boolean;
  onDecision?: (call: ChatToolCallSnapshot, decision: ChatToolDecision) => void;
}) {
  const { t } = useI18n();
  const presentation = chatToolCallPresentation(call.status);
  const badgeClass = TOOL_BADGE_CLASSES[presentation.tone];
  const resultClass = call.result ? TOOL_RESULT_CLASSES[chatToolResultTone(call.result.kind)] : '';

  return (
    <section
      className="mb-3 min-w-0 overflow-hidden rounded-[7px] border border-slate-200 bg-slate-50/80"
      aria-label={t('chat.tool.callAria', { label: call.tool.label })}
    >
      <header className="flex min-w-0 items-center gap-2 border-b border-slate-200 px-3 py-2">
        {presentation.awaitingApproval ? <ShieldAlert size={13} className="shrink-0 text-amber-600" /> : <Wrench size={13} className="shrink-0 text-slate-500" />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] font-semibold text-slate-700">{call.tool.label}</p>
          <p className="truncate text-[10px] text-slate-400">{call.tool.description}</p>
        </div>
        <span
          className={[
            'shrink-0 rounded-full px-2 py-0.5 text-[9px] font-medium',
            badgeClass,
          ].join(' ')}
          role="status"
        >
          {t(`chat.tool.status.${call.status}`)}
        </span>
      </header>

      <div className="min-w-0 space-y-2 px-3 py-2.5">
        <p className="text-[10px] leading-4 text-slate-500 break-words">{call.approvalReason}</p>
        {call.inputFields.length > 0 ? (
          <dl className="grid min-w-0 gap-1.5">
            {call.inputFields.map((field) => (
              <div key={field.name} className="grid min-w-0 grid-cols-[88px_minmax(0,1fr)] gap-2 text-[10px]">
                <dt className="truncate text-slate-400">{field.label}</dt>
                <dd className="min-w-0 whitespace-pre-wrap break-all font-mono text-slate-600">
                  {field.sensitive ? '••••••••' : field.value}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}

        {call.result ? (
          <div className={[
            'min-w-0 rounded-[6px] border px-2.5 py-2 text-[10px]',
            resultClass,
          ].join(' ')}>
            <p className="font-medium break-words">{call.result.summary}</p>
            {call.result.output ? (
              <pre className="mt-1.5 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded bg-white/70 p-2 font-mono text-[9px] leading-4 text-slate-600">
                {call.result.output}
              </pre>
            ) : null}
            {call.result.error ? <p className="mt-1.5 break-words" role="alert">{call.result.error}</p> : null}
            <p className="mt-1 text-[9px] opacity-70">{call.result.durationMs} ms</p>
          </div>
        ) : null}
      </div>

      {presentation.awaitingApproval && onDecision ? (
        <footer className="flex items-center justify-end gap-2 border-t border-slate-200 bg-white px-3 py-2">
          <button
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-slate-200 px-2.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300"
            onClick={() => onDecision(call, 'reject')}
            disabled={actionPending}
            aria-label={`${t('chat.tool.rejectAria')} ${call.tool.label}`}
          >
            <CircleX size={11} />
            {t('chat.tool.reject')}
          </button>
          <button
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-emerald-500 px-2.5 text-[10px] font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:bg-emerald-200"
            onClick={() => onDecision(call, 'approve')}
            disabled={actionPending}
            aria-label={`${t('chat.tool.approveAria')} ${call.tool.label}`}
            aria-busy={actionPending}
          >
            {actionPending ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
            {actionPending ? t('chat.tool.processing') : t('chat.tool.approve')}
          </button>
        </footer>
      ) : null}
    </section>
  );
}

const TOOL_BADGE_CLASSES = {
  approval: 'bg-amber-100 text-amber-700',
  running: 'bg-sky-100 text-sky-700',
  danger: 'bg-rose-100 text-rose-700',
  neutral: 'bg-slate-200 text-slate-600',
  success: 'bg-emerald-100 text-emerald-700',
} as const;

const TOOL_RESULT_CLASSES = {
  danger: 'border-rose-200 bg-rose-50 text-rose-700',
  neutral: 'border-slate-200 bg-white text-slate-600',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-700',
} as const;
