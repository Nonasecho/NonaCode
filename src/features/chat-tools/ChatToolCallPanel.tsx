import { useEffect, useState } from 'react';
import { Check, ChevronDown, CircleX, Loader2, ShieldAlert, Wrench } from 'lucide-react';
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
  const collapsible = call.status === 'succeeded';
  const [expanded, setExpanded] = useState(!collapsible);

  useEffect(() => {
    setExpanded(call.status !== 'succeeded');
  }, [call.status]);

  useEffect(() => {
    if (!presentation.awaitingApproval || !onDecision || actionPending) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
      const key = event.key.toLowerCase();
      if (key === 'y') {
        event.preventDefault();
        onDecision(call, 'approve');
      } else if (key === 'n') {
        event.preventDefault();
        onDecision(call, 'reject');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [actionPending, call, onDecision, presentation.awaitingApproval]);

  return (
    <section
      className={[
        'mb-2.5 min-w-0 overflow-hidden border transition',
        presentation.awaitingApproval
          ? 'rounded-xl border-amber-300 bg-amber-50/55 shadow-xs'
          : 'rounded-[8px] border-line-200 bg-surface-base',
      ].join(' ')}
      aria-label={t('chat.tool.callAria', { label: call.tool.label })}
    >
      <header
        className={[
          'flex min-w-0 items-center gap-2',
          presentation.awaitingApproval ? 'px-3.5 py-2.5' : 'px-3 py-1.5',
        ].join(' ')}
      >
        {presentation.awaitingApproval ? (
          <ShieldAlert size={14} className="shrink-0 text-amber-600" />
        ) : (
          <Wrench size={12} className="shrink-0 text-ink-muted-500" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <p
              className={[
                'truncate text-ink-900',
                presentation.awaitingApproval ? 'text-[12.5px] font-semibold' : 'text-[11.5px] font-medium',
              ].join(' ')}
            >
              {call.tool.label}
            </p>
            <span
              className={[
                'shrink-0 rounded px-1.5 py-px font-mono text-[9.5px] font-semibold tracking-wide uppercase',
                badgeClass,
              ].join(' ')}
              role="status"
            >
              {t(`chat.tool.status.${call.status}`)}
            </span>
          </div>
          {!expanded && call.result?.summary ? (
            <p className="truncate text-[10.5px] text-ink-muted-500">{call.result.summary}</p>
          ) : presentation.awaitingApproval ? (
            <p className="truncate text-[11px] text-ink-muted-500">{call.tool.description}</p>
          ) : null}
        </div>
        {collapsible ? (
          <button
            type="button"
            onClick={() => setExpanded((current) => !current)}
            aria-expanded={expanded}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[10.5px] font-medium text-ink-muted-500 transition hover:bg-surface-raised hover:text-ink-900"
          >
            <span>{expanded ? t('chat.tool.collapseDetails') : t('chat.tool.expandDetails')}</span>
            <ChevronDown size={11} className={`transition ${expanded ? 'rotate-180' : ''}`} />
          </button>
        ) : null}
      </header>

      {expanded ? (
        <div className="min-w-0 space-y-2 border-t border-line-200/80 px-3 py-2">
          <p className="text-[11px] leading-4 text-ink-muted-600 break-words">{call.approvalReason}</p>
          {call.inputFields.length > 0 ? (
            <dl className="grid min-w-0 gap-1.5 rounded-lg border border-line-200 bg-surface p-2 text-[11px]">
              {call.inputFields.map((field) => (
                <div key={field.name} className="grid min-w-0 grid-cols-[84px_minmax(0,1fr)] gap-2 text-[11px]">
                  <dt className="truncate font-medium text-ink-muted-400">{field.label}</dt>
                  <dd className="min-w-0 whitespace-pre-wrap break-all font-mono text-[10.5px] text-ink-800">
                    {field.sensitive ? '••••••••' : field.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}

          {call.result ? (
            <div
              className={[
                'min-w-0 rounded-lg border px-2.5 py-2 text-[11px]',
                resultClass,
              ].join(' ')}
            >
              <p className="font-semibold break-words">{call.result.summary}</p>
              {call.result.output ? (
                <pre className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-md bg-accent p-2 font-mono text-[10.5px] leading-4 text-ink-on-dark-200">
                  {call.result.output}
                </pre>
              ) : null}
              {call.result.error ? (
                <p className="mt-1.5 break-words font-medium text-rose-600" role="alert">
                  {call.result.error}
                </p>
              ) : null}
              <p className="mt-1 font-mono text-[10px] text-ink-muted-400">{call.result.durationMs} ms</p>
            </div>
          ) : null}
        </div>
      ) : null}

      {presentation.awaitingApproval && onDecision ? (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200/70 bg-surface/80 px-3.5 py-2.5">
          <span className="text-[11px] text-ink-muted-500">{t('chat.tool.shortcutHint')}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-200 bg-surface px-3 text-[11.5px] font-medium text-rose-600 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-45"
              onClick={() => onDecision(call, 'reject')}
              disabled={actionPending}
              aria-label={`${t('chat.tool.rejectAria')} ${call.tool.label}`}
            >
              <CircleX size={13} />
              <span>{t('chat.tool.reject')} (N)</span>
            </button>
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-[11.5px] font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
              onClick={() => onDecision(call, 'approve')}
              disabled={actionPending}
              aria-label={`${t('chat.tool.approveAria')} ${call.tool.label}`}
              aria-busy={actionPending}
            >
              {actionPending ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              <span>{actionPending ? t('chat.tool.processing') : `${t('chat.tool.approve')} (Y)`}</span>
            </button>
          </div>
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
