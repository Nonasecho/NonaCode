import { useState } from 'react';
import {
  Check,
  Loader2,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { ConversationSummary } from '../../domain/conversation';
import { useI18n } from '../../i18n';

export interface ConversationCatalogPanelState {
  conversations: ConversationSummary[];
  total: number;
  activeConversationId: string | null;
  loading: boolean;
  loadingMore: boolean;
  mutation: string | null;
  error: string | null;
  hasMore: boolean;
  statusMessage: string;
}

export interface ConversationCatalogPanelActions {
  onRefresh: () => void;
  onLoadMore: () => void;
  onSelect: (conversation: ConversationSummary) => void;
  onRename: (conversation: ConversationSummary, title: string) => void;
  onDelete: (conversation: ConversationSummary) => void;
  onTogglePinned?: (conversation: ConversationSummary) => void;
  onToggleShared?: (conversation: ConversationSummary) => void;
}

export interface ConversationCatalogPanelProps {
  state: ConversationCatalogPanelState;
  actions: ConversationCatalogPanelActions;
}

export function ConversationCatalogPanel({ state, actions }: ConversationCatalogPanelProps) {
  const {
    conversations,
    total,
    activeConversationId,
    loading,
    loadingMore,
    mutation,
    error,
    hasMore,
    statusMessage,
  } = state;
  const {
    onRefresh,
    onLoadMore,
    onSelect,
    onRename,
    onDelete,
  } = actions;
  const { t } = useI18n();
  const [editingConversationId, setEditingConversationId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  const beginRename = (conversation: ConversationSummary) => {
    setEditingConversationId(conversation.id);
    setEditingTitle(conversation.title);
  };

  const cancelRename = () => {
    setEditingConversationId(null);
    setEditingTitle('');
  };

  const saveRename = (conversation: ConversationSummary) => {
    const title = editingTitle.trim();
    if (!title || mutation) {
      return;
    }
    onRename(conversation, title);
    cancelRename();
  };

  return (
    <section className="flex flex-col pt-0.5" aria-label={t('chat.conversations.aria')}>
      <p className="sr-only" role="status" aria-live="polite">
        {statusMessage}
      </p>
      <p className="sr-only">{t('chat.conversations.titleCount', { count: total })}</p>

      {error ? (
        <div className="ml-5 mr-1 mt-1 flex items-center gap-2 rounded-[6px] border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] leading-4 text-rose-700">
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-rose-600 hover:bg-rose-100"
            onClick={onRefresh}
            aria-label={t('chat.conversations.retryLoad')}
            title={t('chat.conversations.retry')}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      ) : null}

      <div className="space-y-0.5" role="list" aria-label={t('chat.conversations.listAria')}>
        {loading && conversations.length === 0 ? (
          <div className="flex h-10 items-center justify-center text-ink-muted-400" role="status" aria-label={t('chat.conversations.loading')}>
            <Loader2 className="animate-spin" size={15} />
          </div>
        ) : conversations.length === 0 ? (
          <div className="px-6 py-2 text-[12px] text-ink-muted-500">{t('chat.conversations.empty')}</div>
        ) : (
          <>
            {conversations.map((conversation) => {
              const active = conversation.id === activeConversationId;
              const editing = conversation.id === editingConversationId;
              const busy = mutation !== null;

              return (
                <div
                  key={conversation.id}
                  className={[
                    'group relative flex items-center rounded-[8px] border pr-1 transition focus-within:bg-surface-raised',
                    active
                      ? 'border-line-200 bg-surface shadow-xs'
                      : 'border-transparent hover:bg-surface-raised',
                  ].join(' ')}
                  role="listitem"
                >
                  {editing ? (
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pl-5 pr-1">
                      <input
                        className="min-w-0 flex-1 rounded-[5px] border border-sky-300 bg-surface px-2 py-1 text-[12.5px] text-ink-800 outline-none ring-2 ring-sky-100"
                        value={editingTitle}
                        onChange={(event) => setEditingTitle(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') saveRename(conversation);
                          if (event.key === 'Escape') cancelRename();
                        }}
                        aria-label={t('chat.conversations.renameAria', { title: conversation.title })}
                        autoFocus
                      />
                      <button
                        type="button"
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-emerald-600 hover:bg-emerald-50 disabled:text-ink-faint"
                        onClick={() => saveRename(conversation)}
                        disabled={busy || !editingTitle.trim()}
                        aria-label={t('chat.conversations.saveName')}
                        title={t('chat.conversations.save')}
                      >
                        <Check size={13.5} />
                      </button>
                      <button
                        type="button"
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-ink-muted-400 hover:bg-surface-raised"
                        onClick={cancelRename}
                        aria-label={t('chat.conversations.cancelRename')}
                        title={t('chat.conversations.cancel')}
                      >
                        <X size={13.5} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-5 pr-2 text-left group-hover:pr-14 focus-within:pr-14 disabled:cursor-not-allowed"
                        onClick={() => onSelect(conversation)}
                        disabled={busy}
                        aria-pressed={active}
                        aria-label={conversation.title}
                        title={conversation.title}
                      >
                        <span
                          aria-hidden="true"
                          className={[
                            'h-[6px] w-[6px] shrink-0 rounded-full',
                            active ? 'bg-sky-500' : 'bg-ink-muted-400/50',
                          ].join(' ')}
                        />
                        <span className="truncate text-[12.5px] font-medium text-ink-800">
                          {conversation.title}
                        </span>
                      </button>
                      <div className="pointer-events-none absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-[6px] bg-surface/95 px-0.5 opacity-0 transition focus-within:pointer-events-auto focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
                        <button
                          type="button"
                          className="flex h-6 w-6 items-center justify-center rounded-[5px] text-ink-muted-400 transition hover:bg-surface hover:text-ink-800 focus:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
                          onClick={() => beginRename(conversation)}
                          disabled={busy}
                          title={t('chat.conversations.rename')}
                          aria-label={t('chat.conversations.rename')}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="flex h-6 w-6 items-center justify-center rounded-[5px] text-ink-muted-400 transition hover:bg-rose-50 hover:text-rose-600 focus:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
                          onClick={() => onDelete(conversation)}
                          disabled={busy}
                          title={t('chat.conversations.delete')}
                          aria-label={t('chat.conversations.delete')}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
            {hasMore ? (
              <button
                type="button"
                className="ml-5 mt-1 flex h-8 w-[calc(100%-1.25rem)] items-center justify-center gap-2 rounded-[6px] text-[11px] text-ink-muted-500 hover:bg-surface hover:text-ink-800 disabled:cursor-not-allowed disabled:text-ink-faint"
                onClick={onLoadMore}
                disabled={loadingMore || mutation !== null}
              >
                {loadingMore ? <Loader2 className="animate-spin" size={13} /> : null}
                {loadingMore ? t('chat.conversations.loadingMore') : t('chat.conversations.loadMore')}
              </button>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
