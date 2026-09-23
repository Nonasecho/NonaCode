import { useCallback, useEffect, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import type { ConversationSummary } from '../../domain/conversation';
import {
  historySearchInput,
  loadHistorySegmentInput,
  type HistoryMessageSegment,
  type HistorySearchPage,
  type HistorySearchResult,
} from '../../domain/historySearch';
import type { HistorySearchController } from './HistorySearchController';
import { useI18n } from '../../i18n';

const SEARCH_DEBOUNCE_MS = 250;

export interface HistorySearchPanelProps {
  controller: HistorySearchController;
  workspacePath: string;
  conversations: ConversationSummary[];
  onClose: () => void;
  onLocated: (segment: HistoryMessageSegment) => void;
}

export function HistorySearchPanel({
  controller,
  workspacePath,
  conversations,
  onClose,
  onLocated,
}: HistorySearchPanelProps) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState('');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [page, setPage] = useState<HistorySearchPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [locatingMessageId, setLocatingMessageId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runSearch = useCallback(async (cursor?: string | null) => {
    const normalizedQuery = query.trim();
    const appending = cursor !== undefined && cursor !== null;
    if (!normalizedQuery) {
      controller.cancelSearch();
      setPage(null);
      setError(null);
      setLoading(false);
      setLoadingMore(false);
      return;
    }

    if (appending) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }
    setError(null);
    let completedCurrentRequest = false;
    try {
      const result = await controller.search(historySearchInput(
        workspacePath,
        normalizedQuery,
        conversationId,
        cursor,
      ));
      if (result === null) {
        return;
      }
      completedCurrentRequest = true;
      setPage((current) => appending && current
        ? appendHistorySearchPage(current, result)
        : result);
    } catch {
      completedCurrentRequest = true;
      setError(t('chat.history.searchFailed'));
    } finally {
      if (completedCurrentRequest) {
        if (appending) {
          setLoadingMore(false);
        } else {
          setLoading(false);
        }
      }
    }
  }, [controller, conversationId, query, t, workspacePath]);

  useEffect(() => {
    controller.cancelSearch();
    const normalizedQuery = query.trim();
    if (!normalizedQuery) {
      setPage(null);
      setError(null);
      setLoading(false);
      return;
    }
    setPage(null);
    setError(null);
    setLoading(true);
    const timer = window.setTimeout(() => {
      void runSearch();
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [controller, conversationId, query, runSearch, workspacePath]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        controller.cancelPending();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [controller, onClose]);

  const locate = async (result: HistorySearchResult) => {
    setLocatingMessageId(result.messageId);
    setError(null);
    try {
      const segment = await controller.loadSegment(loadHistorySegmentInput(workspacePath, result.locator));
      if (segment !== null) {
        onLocated(segment);
      }
    } catch {
      setError(t('chat.history.locateFailed'));
    } finally {
      setLocatingMessageId(null);
    }
  };

  const close = () => {
    controller.cancelPending();
    onClose();
  };

  return (
    <aside className="absolute bottom-0 right-0 top-[84px] z-30 flex w-full max-w-[380px] flex-col border-l border-t border-line-200 bg-surface shadow-[-12px_0_32px_rgba(15,23,42,0.08)]" aria-label={t('chat.history.title')}>
      <header className="flex h-[72px] shrink-0 items-center justify-between border-b border-line-200 px-4">
        <div className="min-w-0">
          <h2 className="truncate text-[14px] font-semibold text-ink-900">{t('chat.history.title')}</h2>
          <p className="mt-0.5 truncate text-[11px] text-ink-muted-500">{t('chat.history.userOnly')}</p>
        </div>
        <button className="icon-button" onClick={close} aria-label={t('chat.history.closeAria')} title={t('chat.history.close')}>
          <X size={17} />
        </button>
      </header>

      <div className="shrink-0 space-y-2 border-b border-line-200 p-4">
        <label className="relative block">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted-400" size={16} />
          <input
            className="h-10 w-full rounded-[7px] border border-line-200 bg-surface-base pl-9 pr-9 text-[13px] text-ink-800 outline-none transition focus:border-sky-300 focus:bg-surface focus:ring-2 focus:ring-sky-100"
            type="text"
            role="searchbox"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('chat.history.searchAria')}
            aria-label={t('chat.history.searchAria')}
            autoFocus
          />
          {query ? (
            <button
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-[5px] text-ink-muted-400 hover:bg-surface-raised hover:text-ink-700"
              onClick={() => setQuery('')}
              aria-label={t('chat.history.clearAria')}
              title={t('chat.history.clear')}
            >
              <X size={14} />
            </button>
          ) : null}
        </label>
        <select
          className="h-9 w-full rounded-[7px] border border-line-200 bg-surface px-2.5 text-[12px] text-ink-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
          value={conversationId ?? ''}
          onChange={(event) => setConversationId(event.target.value || null)}
          aria-label={t('chat.history.filterConversation')}
        >
          <option value="">{t('chat.history.allConversations')}</option>
          {conversations.map((conversation) => (
            <option key={conversation.id} value={conversation.id}>{conversation.title}</option>
          ))}
        </select>
      </div>

      {error ? (
        <div className="mx-4 mt-3 flex items-center gap-2 rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
          <span className="min-w-0 flex-1">{error}</span>
          <button className="shrink-0 font-medium hover:text-rose-900" onClick={() => void runSearch()}>
            {t('chat.history.retry')}
          </button>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto" role="list" aria-label={t('chat.history.resultsAria')}>
        {loading && !page ? (
          <div className="flex h-28 items-center justify-center text-ink-muted-400" role="status" aria-label={t('chat.history.searching')}>
            <Loader2 className="animate-spin" size={18} />
          </div>
        ) : !query.trim() ? null : page && page.items.length === 0 ? (
          <div className="px-5 py-8 text-center text-[12px] text-ink-muted-500">{t('chat.history.empty')}</div>
        ) : page ? (
          <>
            <div className="divide-y divide-divide-line-subtle">
              {page.items.map((result) => (
                <div key={result.messageId} role="listitem">
                  <button
                    className="flex min-h-[92px] w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-surface-base focus:outline-none focus-visible:bg-sky-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-300 disabled:cursor-wait"
                    onClick={() => void locate(result)}
                    disabled={locatingMessageId !== null}
                    aria-label={t('chat.history.locateAria', { title: result.conversationTitle })}
                  >
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] bg-sky-50 text-sky-600">
                      {locatingMessageId === result.messageId ? <Loader2 className="animate-spin" size={14} /> : <Search size={14} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center justify-between gap-2">
                        <span className="truncate text-[12px] font-medium text-ink-800" title={result.conversationTitle}>
                          {result.conversationTitle}
                        </span>
                        <time className="shrink-0 text-[10px] text-ink-muted-400">{formatSearchTime(result.createdAt, locale)}</time>
                      </span>
                      <span className="mt-1.5 block max-h-10 overflow-hidden text-[12px] leading-5 text-ink-muted-600">
                        <HighlightedSnippet result={result} />
                      </span>
                    </span>
                  </button>
                </div>
              ))}
            </div>
            {page.nextCursor ? (
              <button
                className="flex h-10 w-full items-center justify-center gap-2 border-t border-line-100 text-[11px] text-ink-muted-500 hover:bg-surface-base hover:text-ink-800 disabled:cursor-wait"
                onClick={() => void runSearch(page.nextCursor)}
                disabled={loadingMore || locatingMessageId !== null}
              >
                {loadingMore ? <Loader2 className="animate-spin" size={13} /> : null}
                {loadingMore ? t('chat.history.loadingMore') : t('chat.history.loadMore')}
              </button>
            ) : null}
          </>
        ) : null}
      </div>

      <footer className="flex h-10 shrink-0 items-center justify-between border-t border-line-200 px-4 text-[10px] text-ink-muted-400">
        <span>{page ? t('chat.history.resultCount', { count: page.total }) : ''}</span>
        <span>{conversationId ? t('chat.history.currentFilter') : t('chat.history.currentWorkspace')}</span>
      </footer>
    </aside>
  );
}

function appendHistorySearchPage(current: HistorySearchPage, next: HistorySearchPage): HistorySearchPage {
  return {
    ...next,
    items: [...current.items, ...next.items],
  };
}

function HighlightedSnippet({ result }: { result: HistorySearchResult }) {
  const { text, matchStart, matchEnd } = result.snippet;
  return (
    <>
      {text.slice(0, matchStart)}
      <mark className="rounded-[2px] bg-amber-200 px-0.5 text-ink-900">{text.slice(matchStart, matchEnd)}</mark>
      {text.slice(matchEnd)}
    </>
  );
}

function formatSearchTime(value: string, locale: 'zh-CN' | 'en-US' = 'zh-CN'): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleDateString(locale, { month: 'numeric', day: 'numeric' });
}
