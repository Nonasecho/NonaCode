import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronUp, LoaderCircle, MessageSquareText, Quote, RefreshCw } from 'lucide-react';
import { CLI_AGENT_CARDS } from '../../domain/cliHarnessSettings';
import type { ChatMessage } from '../../domain/chatTranscript';
import type { ChatToolCallSnapshot, ChatToolDecision } from '../../domain/chatTools';
import { chatTranscriptInput } from '../../domain/chatTranscript';
import type { ChatTranscriptController } from './ChatTranscriptController';
import { ChatMessageContent } from './ChatMessageContent';
import { formatChatMessageTime } from './messageFormatting';
import { ChatAssistantResponsePanel } from '../chat-streaming/ChatAssistantResponsePanel';
import {
  projectChatContextTranscriptEntries,
  type ChatContextCheckpoint,
} from '../../domain/chatContext';
import { ChatContextCheckpointMarker } from '../chat-context/ChatContextCheckpointMarker';
import { useI18n } from '../../i18n';

export interface ChatTranscriptAssistantCallbacks {
  onToolDecision?: (message: ChatMessage, call: ChatToolCallSnapshot, decision: ChatToolDecision) => void;
  onOpenModelSettings?: () => void;
  onQuoteToComposer?: (snippet: string) => void;
  onUserPromptsChange?: (prompts: readonly string[]) => void;
}

export interface ChatTranscriptPanelProps {
  controller: ChatTranscriptController;
  workspacePath: string;
  conversationId: string;
  conversationTitle: string;
  refreshVersion?: number;
  liveMessage?: ChatMessage | null;
  assistantActionMessageId?: string | null;
  toolActionCallId?: string | null;
  queueVisible?: boolean;
  checkpoints?: ChatContextCheckpoint[];
  onRetryAssistant?: (message: ChatMessage) => void;
  assistantCallbacks?: ChatTranscriptAssistantCallbacks;
}

export function ChatTranscriptPanel({
  controller,
  workspacePath,
  conversationId,
  conversationTitle: _conversationTitle,
  refreshVersion = 0,
  liveMessage = null,
  assistantActionMessageId = null,
  toolActionCallId = null,
  queueVisible = false,
  checkpoints = [],
  onRetryAssistant,
  assistantCallbacks,
}: ChatTranscriptPanelProps) {
  const { t, locale } = useI18n();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [olderError, setOlderError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const liveMessageIdRef = useRef<string | null>(null);
  const followLiveMessageRef = useRef(false);
  const pointerScrollingRef = useRef(false);
  const promptSignatureRef = useRef<string>('');
  const displayMessages = useMemo(
    () => mergeLiveTranscriptMessage(messages, liveMessage),
    [liveMessage, messages],
  );
  const transcriptEntries = useMemo(
    () => projectChatContextTranscriptEntries(displayMessages, checkpoints),
    [checkpoints, displayMessages],
  );
  const onUserPromptsChange = assistantCallbacks?.onUserPromptsChange;

  useEffect(() => {
    if (!onUserPromptsChange) return;
    const prompts = displayMessages
      .filter((message) => message.role === 'user' && message.content.trim().length > 0)
      .map((message) => message.content.trim());
    const signature = `${conversationId}\u0000${prompts.join('\u0001')}`;
    if (signature === promptSignatureRef.current) return;
    promptSignatureRef.current = signature;
    onUserPromptsChange(prompts);
  }, [conversationId, displayMessages, onUserPromptsChange]);

  const loadLatest = useCallback(async () => {
    setLoading(true);
    setLoadingOlder(false);
    setMessages([]);
    setOlderCursor(null);
    setError(null);
    setOlderError(null);
    try {
      const page = await controller.listMessages(chatTranscriptInput(workspacePath, conversationId));
      if (page === null) {
        return;
      }
      setMessages(page.items);
      setOlderCursor(page.olderCursor);
      setLoading(false);
      onNextFrame(() => {
        const scroll = scrollRef.current;
        if (scroll) {
          scroll.scrollTop = scroll.scrollHeight;
        }
      });
    } catch {
      setError(t('chat.transcript.loadFailed'));
      setLoading(false);
    }
  }, [controller, conversationId, t, workspacePath]);

  useEffect(() => {
    controller.setActiveScope(workspacePath, conversationId);
    void loadLatest();
    return () => controller.cancelPending();
  }, [controller, conversationId, loadLatest, refreshVersion, workspacePath]);

  useEffect(() => {
    if (!liveMessage) {
      liveMessageIdRef.current = null;
      followLiveMessageRef.current = false;
      return;
    }
    const newMessage = liveMessageIdRef.current !== liveMessage.id;
    liveMessageIdRef.current = liveMessage.id;
    onNextFrame(() => {
      const scroll = scrollRef.current;
      if (!scroll) {
        return;
      }
      const distanceFromBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight;
      if (newMessage || followLiveMessageRef.current || distanceFromBottom < 220) {
        followLiveMessageRef.current = true;
        scroll.scrollTop = scroll.scrollHeight;
      }
    });
  }, [liveMessage, liveMessage?.assistant?.status, liveMessage?.assistant?.thinking, liveMessage?.content]);

  useEffect(() => {
    const content = contentRef.current;
    if (!liveMessage || !content || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (!followLiveMessageRef.current) {
        return;
      }
      onNextFrame(() => {
        const scroll = scrollRef.current;
        if (scroll && followLiveMessageRef.current) {
          scroll.scrollTop = scroll.scrollHeight;
        }
      });
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [liveMessage?.id]);

  const updateLiveFollowIntent = useCallback(() => {
    onNextFrame(() => {
      const scroll = scrollRef.current;
      if (!scroll || !liveMessage) {
        return;
      }
      const distanceFromBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight;
      followLiveMessageRef.current = distanceFromBottom < 220;
    });
  }, [liveMessage]);

  const handleLiveScroll = useCallback(() => {
    if (pointerScrollingRef.current) {
      updateLiveFollowIntent();
    }
  }, [updateLiveFollowIntent]);

  const loadOlder = useCallback(async () => {
    if (!olderCursor || loadingOlder) {
      return;
    }
    const scroll = scrollRef.current;
    const previousHeight = scroll?.scrollHeight ?? 0;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const page = await controller.listMessages(chatTranscriptInput(
        workspacePath,
        conversationId,
        olderCursor,
      ));
      if (page === null) {
        return;
      }
      setMessages((current) => mergeTranscriptMessages(page.items, current));
      setOlderCursor(page.olderCursor);
      setLoadingOlder(false);
      onNextFrame(() => {
        if (scroll && scrollRef.current === scroll) {
          scroll.scrollTop += scroll.scrollHeight - previousHeight;
        }
      });
    } catch {
      setOlderError(t('chat.transcript.loadEarlierFailed'));
      setLoadingOlder(false);
    }
  }, [controller, conversationId, loadingOlder, olderCursor, t, workspacePath]);

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={t('chat.transcript.aria')}>
      <div
        ref={scrollRef}
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-5 ${queueVisible ? 'pb-[310px]' : 'pb-[196px]'}`}
        onWheel={updateLiveFollowIntent}
        onScroll={handleLiveScroll}
        onPointerDown={() => { pointerScrollingRef.current = true; }}
        onPointerUp={() => { pointerScrollingRef.current = false; }}
        onPointerCancel={() => { pointerScrollingRef.current = false; }}
      >
        <div ref={contentRef} className="mx-auto w-full max-w-[760px]">
          {loading ? <TranscriptLoading /> : null}

          {!loading && error ? (
            <div className="mx-auto flex min-h-52 max-w-[720px] flex-col items-center justify-center text-center" role="alert">
              <p className="text-[13px] font-medium text-rose-700">{t('chat.transcript.loadFailed')}</p>
              <p className="mt-1 max-w-lg break-words text-[11px] text-ink-muted-500">{error}</p>
              <button
                type="button"
                className="mt-4 inline-flex h-8 items-center gap-2 rounded-[6px] border border-line-200 px-3 text-[11px] font-medium text-ink-700 hover:bg-surface-base"
                onClick={() => void loadLatest()}
              >
                <RefreshCw size={13} />
                {t('chat.transcript.retry')}
              </button>
            </div>
          ) : null}

          {!loading && !error && displayMessages.length === 0 ? (
            <div className="mx-auto flex min-h-52 max-w-[720px] flex-col items-center justify-center text-center">
              <span className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-surface-raised text-ink-muted-500">
                <MessageSquareText size={18} />
              </span>
              <p className="mt-3 text-[13px] font-medium text-ink-700">{t('chat.transcript.empty')}</p>
              <p className="mt-1 text-[11px] text-ink-muted-400">{t('chat.transcript.emptyDescription')}</p>
            </div>
          ) : null}

          {!loading && !error && displayMessages.length > 0 ? (
            <div>
              {olderCursor || olderError ? (
                <div className="mb-3 flex min-h-8 flex-col items-center justify-center">
                  {olderCursor ? (
                    <button
                      type="button"
                      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line-200 bg-surface px-3 text-[11px] font-medium text-ink-muted-600 hover:bg-surface-base disabled:cursor-not-allowed disabled:text-ink-faint"
                      onClick={() => void loadOlder()}
                      disabled={loadingOlder}
                    >
                      {loadingOlder ? <LoaderCircle size={12} className="animate-spin" /> : <ChevronUp size={12} />}
                      {loadingOlder ? t('chat.transcript.loadingEarlier') : olderError ? t('chat.transcript.retryEarlier') : t('chat.transcript.loadEarlier')}
                    </button>
                  ) : null}
                  {olderError ? <p className="mt-2 max-w-lg break-words text-center text-[10px] text-rose-600" role="alert">{olderError}</p> : null}
                </div>
              ) : null}

              <div className="space-y-5">
                {transcriptEntries.map((entry) => {
                  if (entry.kind === 'checkpoint') {
                    return <ChatContextCheckpointMarker key={`checkpoint:${entry.checkpoint.id}`} checkpoint={entry.checkpoint} />;
                  }
                  const message = entry.message;
                  const activeToolActionCallId = toolActionCallId &&
                    message.assistant?.toolCalls?.some((call) => call.id === toolActionCallId)
                    ? toolActionCallId
                    : null;
                  const speaker = message.role === 'user'
                    ? { label: t('chat.role.user'), dotClass: '' }
                    : resolveAssistantSpeaker(message.assistant?.modelId, t('chat.role.assistant'));
                  return (
                    <TranscriptMessageRow
                      key={message.id}
                      message={message}
                      roleLabel={speaker.label}
                      speakerDotClass={speaker.dotClass}
                      locale={locale}
                      actionPending={assistantActionMessageId === message.id}
                      toolActionCallId={activeToolActionCallId}
                      onRetry={onRetryAssistant}
                      onToolDecision={assistantCallbacks?.onToolDecision}
                      onOpenModelSettings={assistantCallbacks?.onOpenModelSettings}
                      onQuoteToComposer={assistantCallbacks?.onQuoteToComposer}
                    />
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

interface TranscriptMessageRowProps {
  message: ChatMessage;
  roleLabel: string;
  speakerDotClass: string;
  locale: Parameters<typeof formatChatMessageTime>[1];
  actionPending: boolean;
  toolActionCallId: string | null;
  onRetry?: (message: ChatMessage) => void;
  onToolDecision?: (message: ChatMessage, call: ChatToolCallSnapshot, decision: ChatToolDecision) => void;
  onOpenModelSettings?: () => void;
  onQuoteToComposer?: (snippet: string) => void;
}

const TranscriptMessageRow = memo(function TranscriptMessageRow({
  message,
  roleLabel,
  speakerDotClass,
  locale,
  actionPending,
  toolActionCallId,
  onRetry,
  onToolDecision,
  onOpenModelSettings,
  onQuoteToComposer,
}: TranscriptMessageRowProps) {
  const { t } = useI18n();
  const user = message.role === 'user';
  if (user) {
    return (
      <article className="flex flex-col items-end gap-1" data-message-id={message.id}>
        <div className="max-w-[82%] rounded-2xl rounded-br-sm border border-line-200 bg-surface-raised px-4 py-2.5 text-ink-900">
          <ChatMessageContent content={message.content} />
        </div>
        <time className="px-1 font-mono text-[10px] text-ink-muted-400">
          {formatChatMessageTime(message.createdAt, locale)}
        </time>
      </article>
    );
  }

  return (
    <article className="group min-w-0 py-0.5" data-message-id={message.id}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2">
          <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${speakerDotClass}`} />
          <span className="text-[12px] font-semibold text-ink-900">{roleLabel}</span>
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {onQuoteToComposer && message.content.trim().length > 0 ? (
            <button
              type="button"
              onClick={() => {
                const selected = typeof window !== 'undefined' ? window.getSelection?.()?.toString().trim() ?? '' : '';
                onQuoteToComposer(
                  selected.length > 0 && message.content.includes(selected) ? selected : message.content,
                );
              }}
              aria-label={t('chat.transcript.quoteToChatAria')}
              title={t('chat.transcript.quoteToChatAria')}
              className="inline-flex h-5 items-center gap-1 rounded border border-line-200 bg-surface-base px-1.5 text-[10px] font-medium text-ink-muted-500 opacity-0 transition hover:border-line-300 hover:bg-surface-raised hover:text-ink-900 focus:opacity-100 group-hover:opacity-100"
            >
              <Quote size={10} />
              <span>{t('chat.transcript.quoteToChat')}</span>
            </button>
          ) : null}
          <time className="shrink-0 font-mono text-[10.5px] text-ink-muted-400">
            {formatChatMessageTime(message.createdAt, locale)}
          </time>
        </div>
      </div>
      <div className="min-w-0">
        <ChatAssistantResponsePanel
          message={message}
          actionPending={actionPending}
          toolActionCallId={toolActionCallId}
          onRetry={onRetry}
          onToolDecision={onToolDecision}
          onOpenModelSettings={onOpenModelSettings}
        >
          <ChatMessageContent content={message.content} />
        </ChatAssistantResponsePanel>
      </div>
    </article>
  );
});

function mergeLiveTranscriptMessage(
  messages: readonly ChatMessage[],
  liveMessage: ChatMessage | null,
): ChatMessage[] {
  if (!liveMessage) {
    return messages.map((message) => message);
  }
  const byId = new Map<string, ChatMessage>();
  for (const message of messages) {
    byId.set(message.id, message);
  }
  byId.set(liveMessage.id, liveMessage);
  return Array.from(byId.values()).sort((left, right) => left.sequence - right.sequence);
}

function mergeTranscriptMessages(older: readonly ChatMessage[], current: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const message of [...older, ...current]) {
    if (!byId.has(message.id)) {
      byId.set(message.id, message);
    }
  }
  return [...byId.values()].sort((left, right) => left.sequence - right.sequence);
}

function TranscriptLoading() {
  const { t } = useI18n();
  return (
    <div className="mx-auto w-full max-w-[760px] space-y-4" aria-label={t('chat.transcript.loadingAria')} aria-busy="true">
      {[0, 1, 2].map((item) => (
        <div key={item} className="flex h-24 animate-pulse gap-3 border-b border-line-100 px-3 py-4">
          <span className="h-8 w-8 shrink-0 rounded-[7px] bg-surface-raised" />
          <span className="mt-1 h-4 flex-1 rounded-[4px] bg-surface-raised" />
        </div>
      ))}
    </div>
  );
}

function resolveAssistantSpeaker(
  modelId: string | undefined,
  fallbackLabel: string,
): { label: string; dotClass: string } {
  const normalized = modelId?.trim() ?? '';
  if (!normalized) {
    return { label: fallbackLabel, dotClass: 'bg-sky-500' };
  }
  const lower = normalized.toLowerCase();
  const matchedCli = CLI_AGENT_CARDS.find(
    (card) => lower === card.modelId || lower === card.cliId || lower.includes(card.modelId) || lower.includes(card.cliId),
  );
  if (matchedCli) {
    return {
      label: matchedCli.displayName,
      dotClass: matchedCli.cliId === 'codex' ? 'bg-emerald-500' : 'bg-sky-500',
    };
  }
  if (/^[a-z0-9]+(?:-[a-z0-9]+)+$/i.test(normalized)) {
    const formatted = normalized
      .split('-')
      .map((part) => (part ? `${part[0].toUpperCase()}${part.slice(1)}` : ''))
      .join(' ');
    return { label: formatted, dotClass: 'bg-sky-500' };
  }
  return { label: normalized, dotClass: 'bg-sky-500' };
}

function onNextFrame(callback: () => void): void {
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(callback);
    return;
  }
  window.setTimeout(callback, 0);
}
