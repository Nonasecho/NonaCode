import { useMemo, useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Loader2,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  TriangleAlert,
  X,
  Zap,
} from 'lucide-react';
import type { Workspace } from '../domain/workspace';
import {
  ConversationCatalogPanel,
  type ConversationCatalogPanelActions,
  type ConversationCatalogPanelState,
} from '../features/conversations/ConversationCatalogPanel';
import { useI18n } from '../i18n';

export interface SidebarNavigationProps {
  collapsed: boolean;
  width: number;
  onOpenMemory: () => void;
  onOpenMcp: () => void;
}

export interface SidebarWorkspacesProps {
  items: Workspace[];
  activeWorkspace: Workspace | null;
  loading: boolean;
  mutation: string | null;
  interactionDisabled: boolean;
  error: string | null;
  onAdd: () => void;
  onRefresh: () => void;
  onSelect: (workspace: Workspace) => void;
  onRemove: (workspace: Workspace) => void;
}

export interface SidebarConversationsProps {
  state: ConversationCatalogPanelState;
  actions: ConversationCatalogPanelActions & {
    onCreate: (workspace: Workspace) => void;
  };
}

export interface SidebarProps {
  navigation: SidebarNavigationProps;
  workspaces: SidebarWorkspacesProps;
  conversations: SidebarConversationsProps;
}

export function Sidebar({ navigation, workspaces, conversations }: SidebarProps) {
  const { t } = useI18n();
  const { collapsed, width, onOpenMemory, onOpenMcp } = navigation;
  const {
    items: workspaceItems,
    activeWorkspace,
    loading,
    mutation,
    interactionDisabled,
    error,
    onAdd: onWorkspaceAdd,
    onRefresh: onWorkspaceRefresh,
    onSelect: onWorkspaceSelect,
    onRemove: onWorkspaceRemove,
  } = workspaces;
  const { state: conversationState, actions: conversationActions } = conversations;
  const [filterText, setFilterText] = useState('');

  const normalizedFilter = filterText.trim().toLowerCase();
  const filteredConversations = useMemo(() => {
    if (!normalizedFilter) return conversationState.conversations;
    return conversationState.conversations.filter((item) =>
      item.title.toLowerCase().includes(normalizedFilter)
      || item.preview.toLowerCase().includes(normalizedFilter));
  }, [conversationState.conversations, normalizedFilter]);

  const filteredWorkspaces = useMemo(() => {
    if (!normalizedFilter) return workspaceItems;
    return workspaceItems.filter((ws) =>
      ws.name.toLowerCase().includes(normalizedFilter)
      || ws.path.toLowerCase().includes(normalizedFilter)
      || (ws.path === activeWorkspace?.path && filteredConversations.length > 0));
  }, [activeWorkspace?.path, filteredConversations.length, normalizedFilter, workspaceItems]);

  if (collapsed) {
    return null;
  }

  const canStartPrimaryChat = Boolean(
    activeWorkspace && activeWorkspace.status === 'available' && !interactionDisabled,
  );
  const addPending = mutation === '__add__';
  const refreshPending = mutation === '__refresh__';

  const handlePrimaryNewChat = () => {
    if (activeWorkspace && activeWorkspace.status === 'available' && !interactionDisabled) {
      conversationActions.onCreate(activeWorkspace);
    }
  };

  const projectedConversationState: ConversationCatalogPanelState = {
    ...conversationState,
    conversations: filteredConversations,
  };

  return (
    <aside
      style={{ width: `${width}px` }}
      className="flex h-full shrink-0 flex-col border-r border-line-200 bg-surface-canvas"
    >
      <div className="flex shrink-0 flex-col gap-2 px-2.5 pt-2.5 pb-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handlePrimaryNewChat}
            disabled={!canStartPrimaryChat}
            className="nona-sky-btn flex h-[31px] flex-1 items-center justify-center gap-1.5 rounded-[8px] px-3 text-[12px] font-semibold shadow-xs disabled:cursor-not-allowed disabled:opacity-45"
          >
            <MessageSquarePlus size={13.5} />
            <span>{t('components.sidebar.newChatPrimary')}</span>
          </button>

          <button
            type="button"
            onClick={onWorkspaceAdd}
            disabled={interactionDisabled}
            aria-label={t('shell.workspace.addTitle')}
            title={t('shell.workspace.addTitle')}
            aria-busy={addPending}
            className="flex h-[31px] w-[31px] shrink-0 items-center justify-center rounded-[8px] border border-line-200 bg-surface text-ink-muted-500 transition hover:border-line-300 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {addPending ? <Loader2 size={13.5} className="animate-spin" /> : <FolderPlus size={13.5} />}
          </button>

          <button
            type="button"
            onClick={onWorkspaceRefresh}
            disabled={interactionDisabled}
            aria-label={t('shell.workspace.refreshTitle')}
            title={t('shell.workspace.refreshTitle')}
            aria-busy={refreshPending}
            className="flex h-[31px] w-[31px] shrink-0 items-center justify-center rounded-[8px] border border-line-200 bg-surface text-ink-muted-500 transition hover:border-line-300 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RefreshCw size={13} className={refreshPending ? 'animate-spin' : ''} />
          </button>
        </div>

        <div className="relative flex items-center">
          <Search size={12.5} className="pointer-events-none absolute left-2.5 text-ink-muted-400" />
          <input
            type="text"
            value={filterText}
            onChange={(event) => setFilterText(event.target.value)}
            placeholder={t('components.v4.filterPlaceholder')}
            aria-label={t('components.v4.filterPlaceholder')}
            className="h-[28px] w-full rounded-[7px] border border-line-200 bg-surface pl-7 pr-6 text-[11.5px] text-ink-800 outline-none transition placeholder:text-ink-muted-400 focus:border-sky-400"
          />
          {filterText ? (
            <button
              type="button"
              onClick={() => setFilterText('')}
              className="absolute right-1.5 rounded p-0.5 text-ink-muted-400 hover:text-ink-700"
              aria-label="清空筛选"
            >
              <X size={11} />
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div className="mx-2.5 mb-1.5 rounded-[7px] border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] leading-4 text-rose-700">
          {error}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2">
        {loading ? (
          <div className="flex h-16 items-center justify-center text-ink-muted-400">
            <Loader2 className="animate-spin" size={16} />
          </div>
        ) : filteredWorkspaces.length === 0 ? (
          <div className="px-3 py-3 text-[12px] text-ink-muted-500">
            {t('components.sidebar.emptyWorkspace')}
          </div>
        ) : (
          filteredWorkspaces.map((workspace) => {
            const isActive = workspace.path === activeWorkspace?.path;
            const isMissing = workspace.status === 'missing';
            const isMutating = mutation === workspace.path;
            const canCreateConversation = !isMissing && !interactionDisabled;

            return (
              <div key={workspace.id} className="rounded-[8px]">
                <div
                  className={[
                    'group flex items-center pr-1 transition',
                    isActive
                      ? 'rounded-[8px] bg-surface-raised/80'
                      : 'rounded-[8px] hover:bg-surface-raised/60',
                  ].join(' ')}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-left disabled:cursor-not-allowed"
                    onClick={() => onWorkspaceSelect(workspace)}
                    disabled={isMissing || interactionDisabled}
                    aria-pressed={isActive}
                    aria-busy={isMutating}
                    aria-label={t('components.sidebar.workspaceAria', {
                      name: workspace.name,
                      missing: isMissing ? t('components.sidebar.missingSuffix') : '',
                      path: workspace.path,
                    })}
                    title={
                      isMissing
                        ? t('components.sidebar.missingDirectory', { path: workspace.path })
                        : workspace.path
                    }
                  >
                    {isMutating ? (
                      <Loader2 className="shrink-0 animate-spin text-ink-muted-500" size={13} />
                    ) : isMissing ? (
                      <TriangleAlert className="shrink-0 text-amber-500" size={13} />
                    ) : isActive ? (
                      <ChevronDown size={13} className="shrink-0 text-ink-muted-500" />
                    ) : (
                      <ChevronRight size={13} className="shrink-0 text-ink-muted-400" />
                    )}
                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span className="truncate text-[12px] font-semibold text-ink-800">
                        {workspace.name}
                      </span>
                      {isMissing ? (
                        <span className="shrink-0 text-[10px] font-medium text-amber-600">
                          {t('components.sidebar.missing')}
                        </span>
                      ) : null}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-ink-muted-400 opacity-80 transition hover:bg-surface hover:text-ink-800 disabled:cursor-not-allowed disabled:opacity-40"
                    onClick={() => conversationActions.onCreate(workspace)}
                    disabled={!canCreateConversation}
                    title={t('components.sidebar.addConversation')}
                    aria-label={t('components.sidebar.addConversationAria', { name: workspace.name })}
                  >
                    <Plus size={13} />
                  </button>

                  {workspace.kind !== 'default' ? (
                    <button
                      type="button"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-ink-muted-400 opacity-80 transition hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={() => onWorkspaceRemove(workspace)}
                      disabled={interactionDisabled}
                      title={t('components.sidebar.removeWorkspace')}
                      aria-label={t('components.sidebar.removeWorkspaceAria', { name: workspace.name })}
                    >
                      <Trash2 size={12.5} />
                    </button>
                  ) : null}
                </div>

                {isActive && !isMissing ? (
                  <ConversationCatalogPanel
                    state={projectedConversationState}
                    actions={conversationActions}
                  />
                ) : null}
              </div>
            );
          })
        )}
      </div>

      <div className="flex h-[38px] shrink-0 items-center justify-between border-t border-line-200 px-3 text-[11.5px] text-ink-muted-500">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
          <span className="truncate font-medium text-ink-700">
            {t('components.v4.cliWorkbenchReady')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onOpenMemory}
            title={t('components.sidebar.memory')}
            aria-label={t('components.sidebar.memory')}
            className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-line-200 bg-surface px-2 text-[11px] font-medium text-ink-700 transition hover:border-line-300 hover:text-ink-900"
          >
            <Brain size={11.5} className="text-sky-600" />
            <span>{t('components.sidebar.memory')}</span>
          </button>

          <button
            type="button"
            onClick={onOpenMcp}
            title="MCP"
            aria-label="MCP"
            className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-line-200 bg-surface px-2 text-[11px] font-medium text-ink-700 transition hover:border-line-300 hover:text-ink-900"
          >
            <Zap size={11.5} className="text-sky-600" />
            <span>MCP</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
