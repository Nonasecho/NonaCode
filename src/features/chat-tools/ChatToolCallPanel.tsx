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
      className={`mb-3 min-w-0 overflow-hidden rounded-lg border shadow-xs transition ${presentation.awaitingApproval ? 'border-amber-300 bg-amber-50/40' : 'border-line-200 bg-surface-block-50'}`}
      aria-label={t('chat.tool.callAria', { label: call.tool.label })}
    >
      <header className="flex min-w-0 items-center gap-2 border-b border-line-200 bg-surface-panel px-3 py-2">
        {presentation.awaitingApproval ? <ShieldAlert size={14} className="shrink-0 text-amber-600" /> : <Wrench size={14} className="shrink-0 text-ink-muted-500" />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11.5px] font-semibold text-ink-800">{call.tool.label}</p>
          <p className="truncate text-[10px] text-ink-muted-400">{call.tool.description}</p>
        </div>
        <span
          className={[
            'shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold tracking-wide uppercase',
            badgeClass,
          ].join(' ')}
          role="status"
        >
          {t(`chat.tool.status.${call.status}`)}
        </span>
      </header>

      <div className="min-w-0 space-y-2 px-3 py-2.5">
        <p className="text-[10.5px] leading-4 text-ink-muted-600 break-words">{call.approvalReason}</p>
        {call.inputFields.length > 0 ? (
          <dl className="grid min-w-0 gap-1.5 rounded-md border border-line-200 bg-surface-panel p-2 text-[10px]">
            {call.inputFields.map((field) => (
              <div key={field.name} className="grid min-w-0 grid-cols-[80px_minmax(0,1fr)] gap-2 text-[10px]">
                <dt className="truncate font-medium text-ink-muted-400">{field.label}</dt>
                <dd className="min-w-0 whitespace-pre-wrap break-all font-mono text-[10px] text-ink-700">
                  {field.sensitive ? '••••••••' : field.value}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}

        {call.result ? (
          <div className={[
            'min-w-0 rounded-md border px-2.5 py-2 text-[10.5px]',
            resultClass,
          ].join(' ')}>
            <p className="font-semibold break-words">{call.result.summary}</p>
            {call.result.output ? (
              <pre className="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded bg-accent p-2.5 font-mono text-[9.5px] leading-4 text-ink-on-dark-200">
                {call.result.output}
              </pre>
            ) : null}
            {call.result.error ? <p className="mt-1.5 break-words font-medium text-rose-600" role="alert">{call.result.error}</p> : null}
            <p className="mt-1 font-mono text-[9px] text-ink-muted-400">{call.result.durationMs} ms</p>
          </div>
        ) : null}
      </div>

      {presentation.awaitingApproval && onDecision ? (
        <footer className="flex items-center justify-end gap-2 border-t border-line-200 bg-surface px-3 py-2">
          <button
            className="inline-flex h-7 items-center gap-1 rounded-md border border-line-200 px-2.5 text-[10.5px] font-medium text-ink-700 hover:bg-surface-base hover:border-line-300 disabled:cursor-not-allowed disabled:text-ink-faint"
            onClick={() => onDecision(call, 'reject')}
            disabled={actionPending}
            aria-label={`${t('chat.tool.rejectAria')} ${call.tool.label}`}
          >
            <CircleX size={12} className="text-rose-500" />
            {t('chat.tool.reject')}
          </button>
          <button
            className="inline-flex h-7 items-center gap-1 rounded-md bg-blue-600 px-3 text-[10.5px] font-semibold text-white shadow-xs hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
            onClick={() => onDecision(call, 'approve')}
            disabled={actionPending}
            aria-label={`${t('chat.tool.approveAria')} ${call.tool.label}`}
            aria-busy={actionPending}
          >
            {actionPending ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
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
  neutral: 'bg-surface-block text-ink-muted-600',
  success: 'bg-emerald-100 text-emerald-700',
} as const;

const TOOL_RESULT_CLASSES = {
  danger: 'border-rose-200 bg-rose-50 text-rose-700',
  neutral: 'border-line-200 bg-surface text-ink-muted-600',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-700',
} as const;
