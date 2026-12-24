import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, BrainCircuit, ChevronDown, Loader2, RotateCcw, Settings } from 'lucide-react';
import {
  isActiveChatAssistantStatus,
  isRetryableChatAssistantStatus,
} from '../../domain/chatStreaming';
import type { ChatMessage } from '../../domain/chatTranscript';
import type { ChatToolCallSnapshot, ChatToolDecision } from '../../domain/chatTools';
import { ChatToolCallPanel } from '../chat-tools/ChatToolCallPanel';
import { useI18n, type Translate } from '../../i18n';
import { describeProviderError } from './providerErrorPresentation';

export function ChatAssistantResponsePanel({
  message,
  actionPending,
  toolActionCallId,
  onRetry,
  onToolDecision,
  onOpenModelSettings,
  children,
}: {
  message: ChatMessage;
  actionPending: boolean;
  toolActionCallId?: string | null;
  onRetry?: (message: ChatMessage) => void;
  onToolDecision?: (message: ChatMessage, call: ChatToolCallSnapshot, decision: ChatToolDecision) => void;
  onOpenModelSettings?: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const assistant = message.assistant;
  const active = assistant ? isActiveChatAssistantStatus(assistant.status) : false;
  const [thinkingExpanded, setThinkingExpanded] = useState(active);

  useEffect(() => {
    setThinkingExpanded(active);
  }, [active, assistant?.runId]);

  if (!assistant) {
    return <>{children}</>;
  }

  const retryable = isRetryableChatAssistantStatus(assistant.status);
  const showThinking = Boolean(assistant.thinking) || active;
  const errorDiagnosis = describeProviderError(assistant.error, t);

  return (
    <div className="min-w-0">
      {showThinking ? (
        <section className="mb-3 overflow-hidden rounded-[8px] border border-violet-100 bg-violet-50/55" aria-label={t('chat.assistant.thinking')}>
          <button
            className="flex min-h-8 w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] font-medium text-violet-700 disabled:cursor-default"
            onClick={() => setThinkingExpanded((current) => !current)}
            disabled={active}
            aria-expanded={thinkingExpanded}
            aria-label={active ? t('chat.assistant.thinkingActive') : thinkingExpanded ? t('chat.assistant.collapseThinking') : t('chat.assistant.expandThinking')}
          >
            {active ? <Loader2 size={12} className="shrink-0 animate-spin" /> : <BrainCircuit size={12} className="shrink-0" />}
            <span className="min-w-0 flex-1 truncate">{active ? t('chat.assistant.thinkingActive') : t('chat.assistant.thinking')}</span>
            {!active ? <ChevronDown size={12} className={`shrink-0 transition ${thinkingExpanded ? 'rotate-180' : ''}`} /> : null}
          </button>
          {thinkingExpanded ? (
            <p className="border-t border-violet-100 px-3 py-2 text-[11px] leading-5 text-violet-950/75 whitespace-pre-wrap break-words">
              {assistant.thinking || t('chat.assistant.preparing')}
            </p>
          ) : null}
        </section>
      ) : null}

      {assistant.toolCalls?.map((call) => (
        <ChatToolCallPanel
          key={call.id}
          call={call}
          actionPending={toolActionCallId === call.id}
          onDecision={onToolDecision ? (target, decision) => onToolDecision(message, target, decision) : undefined}
        />
      ))}

      <div className="min-w-0">
        {children}
        {active ? <span className="ml-1 inline-block h-3.5 w-1 animate-pulse rounded-full bg-emerald-500 align-middle" aria-label={t('chat.assistant.generating')} /> : null}
      </div>

      {errorDiagnosis ? (
        <div className="mt-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12px] text-rose-700 break-words" role="alert">
          <div className="flex items-start gap-2">
            <AlertCircle size={14} className="mt-0.5 shrink-0 text-rose-600" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-medium leading-5">{errorDiagnosis.summary}</p>
              {errorDiagnosis.detail ? (
                <p className="font-mono text-[10px] text-rose-600/80">{errorDiagnosis.detail}</p>
              ) : null}
              {errorDiagnosis.needsSettingsAction && onOpenModelSettings ? (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={onOpenModelSettings}
                    className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-rose-200 bg-surface px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100/50"
                  >
                    <Settings size={11} />
                    {t('chat.error.diag.openSettings')}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <footer className="mt-3 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-line-100 pt-2 text-[10px] text-ink-muted-400">
        <span role="status" aria-live="polite" className="font-medium text-ink-muted-500">
          {t(`chat.assistant.status.${assistant.status}`)}
        </span>
        {assistant.attempt > 1 ? <span>{t('chat.assistant.attempt', { count: assistant.attempt })}</span> : null}
        {assistant.usage ? (
          <span aria-label={t('chat.assistant.usageAria')}>
            {t('chat.assistant.usageSummary', {
              input: assistant.usage.inputTokens,
              output: assistant.usage.outputTokens,
              total: assistant.usage.totalTokens,
              duration: formatDuration(assistant.usage.elapsedMs),
            })}
          </span>
        ) : null}
        {assistant.requestPayload ? (
          <span aria-label={t('chat.assistant.requestSummaryAria')}>
            {t('chat.assistant.requestSummary', {
              tools: assistant.requestPayload.tools.length,
              messages: assistant.requestPayload.messages.length,
              mode: formatModeLabel(assistant.requestPayload.mode, t),
            })}
          </span>
        ) : null}
        {assistant.stopReason && isTruncationReason(assistant.stopReason) ? (
          <span
            className="rounded-[4px] bg-amber-100 px-1.5 py-0.5 font-medium text-amber-700"
            role="status"
            aria-live="polite"
            aria-label={t('chat.assistant.stopReasonAria')}
          >
            {t('chat.assistant.stopReason', { reason: assistant.stopReason })}
          </span>
        ) : null}
        {retryable && onRetry ? (
          <button
            className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-line-200 bg-surface px-2.5 font-medium text-ink-muted-600 hover:bg-surface-base disabled:cursor-not-allowed disabled:text-ink-faint"
            onClick={() => onRetry(message)}
            disabled={actionPending}
            aria-label={t('chat.assistant.retryAria')}
          >
            {actionPending ? <Loader2 size={11} className="animate-spin" /> : <RotateCcw size={11} />}
            {actionPending ? t('chat.assistant.retrying') : t('chat.assistant.retry')}
          </button>
        ) : null}
      </footer>
    </div>
  );
}

function formatDuration(elapsedMs: number): string {
  if (elapsedMs < 1_000) {
    return `${elapsedMs} ms`;
  }
  return `${(elapsedMs / 1_000).toFixed(1)} s`;
}

function formatModeLabel(mode: string, t: Translate): string {
  const key = `chat.assistant.requestMode.${mode}`;
  const known = t(key);
  // `t` falls back to the key itself when the key is missing; a known mode
  // returns its label (agent / plan / ask).
  if (known !== key) {
    return known;
  }
  return t('chat.assistant.requestMode.unknown', { mode });
}

/** Whether a provider stop reason marks a truncated (length-limited) turn
 * (item 2). Mirrors the backend classifier so the UI annotation and the
 * void-on-truncation decision agree on the same labels. */
function isTruncationReason(reason: string): boolean {
  return reason === 'max_tokens' ||
    reason === 'length' ||
    reason === 'max_output_tokens' ||
    reason === 'content_filter';
}
