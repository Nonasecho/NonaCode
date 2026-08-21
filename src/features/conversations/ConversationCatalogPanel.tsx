import { useState } from 'react';
import {
  Check,
  ChevronDown,
  Globe2,
  KeyRound,
  Loader2,
  LockKeyhole,
  MessageSquareText,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type { ConversationSummary } from '../../domain/conversation';
import { useI18n } from '../../i18n';

export interface ConversationCatalogPanelProps {
  conversations: ConversationSummary[];
  total: number;
  activeConversationId: string | null;
  loading: boolean;
  loadingMore: boolean;
  mutation: string | null;
  error: string | null;
  hasMore: boolean;
  statusMessage: string;
  onCreate: () => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onSelect: (conversation: ConversationSummary) => void;
  onRename: (conversation: ConversationSummary, title: string) => void;
  onDelete: (conversation: ConversationSummary) => void;
  onTogglePinned: (conversation: ConversationSummary) => void;
  onToggleShared: (conversation: ConversationSummary) => void;
}

export function ConversationCatalogPanel({
  conversations,
  total,
  activeConversationId,
  loading,
  loadingMore,
  mutation,
  error,
  hasMore,
  statusMessage,
  onCreate,
  onRefresh,
  onLoadMore,
  onSelect,
  onRename,
  onDelete,
  onTogglePinned,
  onToggleShared,
}: ConversationCatalogPanelProps) {
  const { t } = useI18n();
  const [menuConversationId, setMenuConversationId] = useState<string | null>(null);
  const [editingConversationId, setEditingConversationId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  const beginRename = (conversation: ConversationSummary) => {
    setMenuConversationId(null);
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
    <section className="flex min-h-0 flex-1 flex-col border-t border-slate-100 pt-2.5" aria-label={t('chat.conversations.aria')}>
      <div className="flex h-6 shrink-0 items-center justify-between px-3 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
        <div className="flex min-w-0 items-center gap-1.5">
          <ChevronDown size={13} />
          <span className="truncate">{t('chat.conversations.title')}</span>
          <span className="min-w-5 rounded-full bg-slate-100 px-1.5 py-0.5 text-center font-mono text-[10px] font-medium text-slate-500">
            {total}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:text-slate-300"
            onClick={onRefresh}
            disabled={loading || loadingMore || mutation !== null}
            title={t('chat.conversations.refresh')}
            aria-label={t('chat.conversations.refresh')}
          >
            {loading ? <Loader2 className="animate-spin" size={12} /> : <RefreshCw size={12} />}
          </button>
          <button
            className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:text-slate-300"
            onClick={onCreate}
            disabled={loading || mutation !== null}
            title={t('chat.conversations.create')}
            aria-label={t('chat.conversations.create')}
          >
            <Plus size={13} />
          </button>
        </div>
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {statusMessage}
      </p>

      {error ? (
        <div className="mx-3 mt-2 flex items-center gap-2 rounded-[6px] border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] leading-4 text-rose-700">
          <span className="min-w-0 flex-1">{error}</span>
          <button
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-rose-600 hover:bg-rose-100"
            onClick={onRefresh}
            aria-label={t('chat.conversations.retryLoad')}
            title={t('chat.conversations.retry')}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      ) : null}

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-2 pb-2" role="list" aria-label={t('chat.conversations.listAria')}>
        {loading && conversations.length === 0 ? (
          <div className="flex h-20 items-center justify-center text-slate-400" role="status" aria-label={t('chat.conversations.loading')}>
            <Loader2 className="animate-spin" size={17} />
          </div>
        ) : conversations.length === 0 ? (
          <div className="px-3 py-4 text-[12px] text-slate-500">{t('chat.conversations.empty')}</div>
        ) : (
          <>
            <div className="space-y-1">
              {conversations.map((conversation) => {
                const active = conversation.id === activeConversationId;
                const editing = conversation.id === editingConversationId;
                const menuOpen = conversation.id === menuConversationId;
                const busy = mutation !== null;

                return (
                  <div
                    key={conversation.id}
                    className={[
                      'group relative flex items-center rounded-[8px] pr-1 transition focus-within:bg-white/80',
                      active ? 'bg-slate-200/80' : 'hover:bg-white/80',
                    ].join(' ')}
                    role="listitem"
                  >
                    {editing ? (
                      <div className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2">
                        <input
                          className="min-w-0 flex-1 rounded-[5px] border border-sky-300 bg-white px-2 py-1 text-[13px] text-slate-800 outline-none ring-2 ring-sky-100"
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
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-emerald-600 hover:bg-emerald-50 disabled:text-slate-300"
                          onClick={() => saveRename(conversation)}
                          disabled={busy || !editingTitle.trim()}
                          aria-label={t('chat.conversations.saveName')}
                          title={t('chat.conversations.save')}
                        >
                          <Check size={14} />
                        </button>
                        <button
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-slate-400 hover:bg-slate-100"
                          onClick={cancelRename}
                          aria-label={t('chat.conversations.cancelRename')}
                          title={t('chat.conversations.cancel')}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left disabled:cursor-not-allowed"
                          onClick={() => onSelect(conversation)}
                          disabled={busy}
                          aria-pressed={active}
                          aria-label={`${conversation.title}${conversation.unreadCount ? t('chat.conversations.unread', { count: conversation.unreadCount }) : ''}`}
                        >
                          <MessageSquareText className={['shrink-0', active ? 'text-sky-600' : 'text-slate-400'].join(' ')} size={15} />
                          <span className="min-w-0 flex-1">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-slate-800" title={conversation.title}>
                                {conversation.title}
                              </span>
                              {conversation.pinned ? <Pin className="shrink-0 text-amber-500" size={12} /> : null}
                              {conversation.shareState === 'shared' ? <Globe2 className="shrink-0 text-emerald-600" size={12} /> : null}
                              {conversation.unreadCount ? (
                                <span className="shrink-0 rounded-full bg-sky-100 px-1.5 text-[10px] text-sky-700">
                                  {conversation.unreadCount}
                                </span>
                              ) : null}
                            </span>
                          </span>
                        </button>
                        <button
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-slate-400 opacity-0 transition hover:bg-white hover:text-slate-700 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 group-hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
                          onClick={() => setMenuConversationId(menuOpen ? null : conversation.id)}
                          disabled={busy}
                          title={t('chat.conversations.actions')}
                          aria-label={t('chat.conversations.openActions', { title: conversation.title })}
                          aria-expanded={menuOpen}
                        >
                          <MoreHorizontal size={16} />
                        </button>
                        {menuOpen ? (
                          <div className="absolute right-1 top-10 z-10 w-40 rounded-[7px] border border-slate-200 bg-white p-1 shadow-lg" role="menu">
                            <CatalogMenuButton icon={Pencil} label={t('chat.conversations.rename')} onClick={() => beginRename(conversation)} />
                            <CatalogMenuButton
                              icon={Pin}
                              label={conversation.pinned ? t('chat.conversations.unpin') : t('chat.conversations.pin')}
                              onClick={() => {
                                setMenuConversationId(null);
                                onTogglePinned(conversation);
                              }}
                            />
                            <CatalogMenuButton
                              icon={conversation.shareState === 'shared' ? LockKeyhole : Share2}
                              label={conversation.shareState === 'shared' ? t('chat.conversations.unshare') : t('chat.conversations.share')}
                              onClick={() => {
                                setMenuConversationId(null);
                                onToggleShared(conversation);
                              }}
                            />
                            <CatalogMenuButton
                              icon={Trash2}
                              label={t('chat.conversations.delete')}
                              danger
                              onClick={() => {
                                setMenuConversationId(null);
                                onDelete(conversation);
                              }}
                            />
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            {hasMore ? (
              <button
                className="mt-2 flex h-8 w-full items-center justify-center gap-2 rounded-[6px] text-[11px] text-slate-500 hover:bg-white hover:text-slate-800 disabled:cursor-not-allowed disabled:text-slate-300"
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

function CatalogMenuButton({
  icon: Icon,
  label,
  danger = false,
  onClick,
}: {
  icon: typeof Pencil;
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={[
        'flex h-8 w-full items-center gap-2 rounded-[5px] px-2 text-left text-[12px] transition',
        danger ? 'text-rose-600 hover:bg-rose-50' : 'text-slate-700 hover:bg-slate-100',
      ].join(' ')}
      onClick={onClick}
      role="menuitem"
    >
      <Icon size={14} />
      <span>{label}</span>
    </button>
  );
}
