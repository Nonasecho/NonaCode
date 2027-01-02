import { useEffect, useRef, useState } from 'react';
import { Clock, Play, X } from 'lucide-react';
import {
  formatCooldownClock,
  isRetryableChatAssistantStatus,
  parseRateLimitCooldownSeconds,
} from '../domain/chatStreaming';
import type { ChatMessage } from '../domain/chatTranscript';
import { useI18n } from '../i18n';

export interface RateLimitCooldownBannerProps {
  message: ChatMessage | null;
  responseActive: boolean;
  onRetry?: (message: ChatMessage) => void;
}

export function RateLimitCooldownBanner({
  message,
  responseActive,
  onRetry,
}: RateLimitCooldownBannerProps) {
  const { t } = useI18n();
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const onRetryRef = useRef(onRetry);
  const messageRef = useRef(message);
  onRetryRef.current = onRetry;
  messageRef.current = message;

  const assistant = message?.assistant ?? null;
  const canRetry = Boolean(
    message &&
      assistant &&
      onRetry &&
      !responseActive &&
      isRetryableChatAssistantStatus(assistant.status),
  );
  const detectedCooldown =
    canRetry && assistant
      ? parseRateLimitCooldownSeconds(assistant.stopReason, assistant.error)
      : null;

  const triggerKey =
    message && assistant && detectedCooldown !== null
      ? `${message.id}:${assistant.attempt}:${assistant.updatedAt}`
      : null;

  useEffect(() => {
    if (!triggerKey || detectedCooldown === null || dismissedKey === triggerKey) {
      setRemainingSeconds(null);
      return undefined;
    }

    setRemainingSeconds(detectedCooldown);
    const interval = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          window.clearInterval(interval);
          const targetMsg = messageRef.current;
          const retryFn = onRetryRef.current;
          if (targetMsg && retryFn) {
            queueMicrotask(() => retryFn(targetMsg));
          }
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [detectedCooldown, dismissedKey, triggerKey]);

  if (!message || !triggerKey || remainingSeconds === null || dismissedKey === triggerKey) {
    return null;
  }

  return (
    <div className="shrink-0 px-5 pt-2.5">
      <div
        role="status"
        aria-live="polite"
        className="mx-auto flex w-full max-w-[760px] flex-wrap items-center justify-between gap-3 rounded-[10px] border border-amber-300/80 bg-amber-50/90 px-3.5 py-2.5 text-[12px] shadow-xs"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-amber-200 bg-surface text-amber-600">
            <Clock size={14} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-semibold text-ink-900">
              <span>{t('components.v4.cooldownTitle')}</span>
              <span className="rounded bg-amber-200/70 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-900">
                {formatCooldownClock(remainingSeconds)}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-ink-muted-600">
              {t('components.v4.cooldownDesc', { clock: formatCooldownClock(remainingSeconds) })}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setDismissedKey(triggerKey);
              setRemainingSeconds(null);
              onRetry?.(message);
            }}
            className="nona-sky-btn inline-flex h-7 items-center gap-1 rounded-[7px] px-2.5 text-[11.5px] font-semibold"
          >
            <Play size={11} />
            <span>{t('components.v4.cooldownResumeNow')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDismissedKey(triggerKey);
              setRemainingSeconds(null);
            }}
            className="inline-flex h-7 items-center gap-1 rounded-[7px] border border-line-200 bg-surface px-2 text-[11px] font-medium text-ink-700 transition hover:border-line-300 hover:text-ink-900"
          >
            <X size={11} />
            <span>{t('components.v4.cooldownCancel')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
