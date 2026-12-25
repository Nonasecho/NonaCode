import { useLayoutEffect, useRef, useState } from 'react';
import {
  Check,
  Globe2,
  Loader2,
  LockKeyhole,
  MoreHorizontal,
  Pencil,
  Pin,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { conversationMarqueeText, type ConversationSummary } from '../../domain/conversation';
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
  onTogglePinned: (conversation: ConversationSummary) => void;
  onToggleShared: (conversation: ConversationSummary) => void;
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
    onTogglePinned,
    onToggleShared,
  } = actions;
  const { t } = useI18n();
  const [menuConversationId, setMenuConversationId] = useState<string | null>(null);
  const [editingConversationId, setEditingConversationId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [hoveredConversationId, setHoveredConversationId] = useState<string | null>(null);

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
    <section className="flex flex-col pt-0.5" aria-label={t('chat.conversations.aria')}>
      <p className="sr-only" role="status" aria-live="polite">
        {statusMessage}
      </p>
      <p className="sr-only">{t('chat.conversations.titleCount', { count: total })}</p>

      {error ? (
        <div className="ml-5 mr-1 mt-1 flex items-center gap-2 rounded-[6px] border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] leading-4 text-rose-700">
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

      <div className="space-y-0.5" role="list" aria-label={t('chat.conversations.listAria')}>
        {loading && conversations.length === 0 ? (
          <div className="flex h-10 items-center justify-center text-ink-muted-400" role="status" aria-label={t('chat.conversations.loading')}>
            <Loader2 className="animate-spin" size={15} />
          </div>
        ) : conversations.length === 0 ? (
          <div className="px-8 py-2 text-[12px] text-ink-muted-500">{t('chat.conversations.empty')}</div>
        ) : (
          <>
            {conversations.map((conversation) => {
              const active = conversation.id === activeConversationId;
              const editing = conversation.id === editingConversationId;
              const menuOpen = conversation.id === menuConversationId;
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
                  onMouseEnter={() => setHoveredConversationId(conversation.id)}
                  onMouseLeave={() => setHoveredConversationId((current) => current === conversation.id ? null : current)}
                >
                  {editing ? (
                    <div className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-6 pr-1">
                      <input
                        className="min-w-0 flex-1 rounded-[5px] border border-sky-300 bg-surface px-2 py-1 text-[13px] text-ink-800 outline-none ring-2 ring-sky-100"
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
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-emerald-600 hover:bg-emerald-50 disabled:text-ink-faint"
                        onClick={() => saveRename(conversation)}
                        disabled={busy || !editingTitle.trim()}
                        aria-label={t('chat.conversations.saveName')}
                        title={t('chat.conversations.save')}
                      >
                        <Check size={14} />
                      </button>
                      <button
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-ink-muted-400 hover:bg-surface-raised"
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
                        className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-5 pr-1 text-left disabled:cursor-not-allowed"
                        onClick={() => onSelect(conversation)}
                        disabled={busy}
                        aria-pressed={active}
                        aria-label={`${conversation.title}${conversation.unreadCount ? t('chat.conversations.unread', { count: conversation.unreadCount }) : ''}`}
                      >
                        <span
                          aria-hidden="true"
                          className={[
                            'h-[7px] w-[7px] shrink-0 rounded-full',
                            conversation.unreadCount
                              ? 'bg-amber-500'
                              : active
                                ? 'bg-blue-600'
                                : 'bg-ink-muted-400/50',
                          ].join(' ')}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <ConversationTitleMarquee
                              title={conversation.title}
                              fullText={conversationMarqueeText(conversation)}
                              hovering={hoveredConversationId === conversation.id}
                            />
                            {conversation.pinned ? <Pin className="shrink-0 text-amber-500" size={12} /> : null}
                            {conversation.shareState === 'shared' ? <Globe2 className="shrink-0 text-emerald-600" size={12} /> : null}
                            {conversation.unreadCount ? (
                              <span className="shrink-0 rounded-full bg-amber-100 px-1.5 text-[10px] font-semibold text-amber-700">
                                {conversation.unreadCount}
                              </span>
                            ) : null}
                          </span>
                        </span>
                      </button>
                      <button
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-ink-muted-400 opacity-0 transition hover:bg-surface hover:text-ink-700 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 group-hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
                        onClick={() => setMenuConversationId(menuOpen ? null : conversation.id)}
                        disabled={busy}
                        title={t('chat.conversations.actions')}
                        aria-label={t('chat.conversations.openActions', { title: conversation.title })}
                        aria-expanded={menuOpen}
                      >
                        <MoreHorizontal size={16} />
                      </button>
                      {menuOpen ? (
                        <div className="absolute right-1 top-9 z-10 w-40 rounded-[7px] border border-line-200 bg-surface p-1 shadow-lg" role="menu">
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
            {hasMore ? (
              <button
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

function ConversationTitleMarquee({
  title,
  fullText,
  hovering,
}: {
  title: string;
  fullText: string;
  hovering: boolean;
}) {
  const viewportRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [distance, setDistance] = useState(0);
  const scrolling = hovering && distance > 0;
  const durationMs = Math.min(24_000, Math.max(3_000, (distance / 36) * 1000 + 800));

  useLayoutEffect(() => {
    if (!hovering) {
      setDistance(0);
      return;
    }
    const viewport = viewportRef.current;
    const text = textRef.current;
    if (!viewport || !text) return;
    setDistance(Math.max(0, text.scrollWidth - viewport.clientWidth));
  }, [fullText, hovering]);

  return (
    <span ref={viewportRef} className="conversation-title-marquee" data-testid="conversation-title-marquee">
      <span
        ref={textRef}
        className={[
          'conversation-title-marquee-text text-[13px] font-medium text-ink-800',
          hovering ? 'is-hovering' : '',
          scrolling ? 'is-scrolling' : '',
        ].join(' ')}
        style={scrolling ? {
          ['--marquee-distance' as string]: `${distance}px`,
          ['--marquee-duration' as string]: `${durationMs}ms`,
        } : undefined}
      >
        {hovering ? fullText : title}
      </span>
    </span>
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
        danger ? 'text-rose-600 hover:bg-rose-50' : 'text-ink-700 hover:bg-surface-raised',
      ].join(' ')}
      onClick={onClick}
      role="menuitem"
    >
      <Icon size={14} />
      <span>{label}</span>
    </button>
  );
}
