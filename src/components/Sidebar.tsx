import {
  Brain,
  Folder,
  FolderPlus,
  Loader2,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  TriangleAlert,
  Zap,
} from 'lucide-react';
import type { AppView } from '../domain/appView';
import type { Workspace } from '../domain/workspace';
import {
  ConversationCatalogPanel,
  type ConversationCatalogPanelActions,
  type ConversationCatalogPanelState,
} from '../features/conversations/ConversationCatalogPanel';
import { useI18n } from '../i18n';
import { BrandLogo } from './BrandLogo';
import { RailButton, SectionTitle } from './common';

export interface SidebarNavigationProps {
  collapsed: boolean;
  onToggle: () => void;
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  onOpenCommandPalette?: () => void;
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
  const { collapsed, onToggle, activeView, onNavigate, onOpenCommandPalette } = navigation;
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
  const canStartPrimaryChat = Boolean(
    activeWorkspace && activeWorkspace.status === 'available' && !interactionDisabled,
  );
  const inExtensionsHub = activeView === 'skills' || activeView === 'mcp' || activeView === 'memory';

  const handlePrimaryNewChat = () => {
    onNavigate('workbench');
    if (activeWorkspace && activeWorkspace.status === 'available' && !interactionDisabled) {
      conversationActions.onCreate(activeWorkspace);
    }
  };

  const handleConversationSelect: ConversationCatalogPanelActions['onSelect'] = (conversation) => {
    if (activeView !== 'workbench') {
      onNavigate('workbench');
    }
    conversationActions.onSelect(conversation);
  };

  if (collapsed) {
    return (
      <aside className="flex h-full w-[60px] shrink-0 flex-col items-center border-r border-line-200 bg-surface-canvas py-3">
        <div className="brand-mark">
          <BrandLogo size="sm" />
        </div>
        <button className="panel-toggle mt-2.5" onClick={onToggle} aria-label={t('components.sidebar.expand')}>
          <PanelLeftOpen size={16} />
        </button>
        <button
          type="button"
          onClick={handlePrimaryNewChat}
          disabled={!canStartPrimaryChat}
          title={t('components.sidebar.newChatPrimary')}
          aria-label={t('components.sidebar.newChatPrimary')}
          className="mt-3 flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white shadow-xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus size={16} />
        </button>
        <nav className="mt-4 flex flex-1 flex-col gap-1">
          <RailButton icon={Sparkles} label={t('components.sidebar.skills')} active={activeView === 'skills'} onClick={() => onNavigate('skills')} />
          <RailButton icon={Zap} label="MCP" active={activeView === 'mcp'} onClick={() => onNavigate('mcp')} />
          <RailButton icon={Brain} label={t('components.sidebar.memory')} active={activeView === 'memory'} onClick={() => onNavigate('memory')} />
        </nav>
        <div className="mt-auto pt-2">
          <RailButton icon={Settings} label={t('components.header.settings')} active={activeView === 'settings'} onClick={() => onNavigate('settings')} />
        </div>
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-[252px] shrink-0 flex-col border-r border-line-200 bg-surface-canvas">
      <div className="flex h-[48px] shrink-0 items-center justify-between border-b border-line-100 px-3.5">
        <button
          type="button"
          onClick={() => onNavigate('workbench')}
          className="flex min-w-0 items-center gap-2.5 text-left"
        >
          <div className="brand-mark">
            <BrandLogo size="sm" />
          </div>
          <span className="truncate text-[14px] font-bold tracking-tight text-ink-900">NonaCode</span>
        </button>
        <button className="panel-toggle" onClick={onToggle} aria-label={t('components.sidebar.collapse')}>
          <PanelLeftClose size={16} />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 px-2.5 pt-2.5 pb-1.5">
        <button
          type="button"
          onClick={handlePrimaryNewChat}
          disabled={!canStartPrimaryChat}
          className="flex h-[33px] flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-blue-600 px-3 text-[12.5px] font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <MessageSquarePlus size={14} />
          <span>{t('components.sidebar.newChatPrimary')}</span>
        </button>
        {onOpenCommandPalette ? (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            title={`${t('components.header.commandPalette')} (Ctrl+K)`}
            aria-label={t('components.sidebar.quickCommandAria')}
            className="flex h-[33px] w-[33px] shrink-0 items-center justify-center rounded-[8px] border border-line-200 bg-surface text-ink-muted-500 shadow-xs transition hover:border-line-300 hover:text-ink-900"
          >
            <Search size={14} />
          </button>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col pt-1">
        <SectionTitle
          label={t('components.sidebar.workspace')}
          count={workspaceItems.length}
          addPending={mutation === '__add__'}
          refreshPending={mutation === '__refresh__'}
          disabled={interactionDisabled}
          onAdd={onWorkspaceAdd}
          onRefresh={onWorkspaceRefresh}
        />
        {error ? (
          <div className="mx-3 mt-1.5 rounded-[6px] border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] leading-4 text-rose-700">
            {error}
          </div>
        ) : null}
        <div className="mt-1 min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2">
          {loading ? (
            <div className="flex h-16 items-center justify-center text-ink-muted-400">
              <Loader2 className="animate-spin" size={17} />
            </div>
          ) : workspaceItems.length === 0 ? (
            <div className="px-3 py-3 text-[12px] text-ink-muted-500">{t('components.sidebar.emptyWorkspace')}</div>
          ) : (
            workspaceItems.map((workspace) => {
              const isActive = workspace.path === activeWorkspace?.path;
              const isMissing = workspace.status === 'missing';
              const isMutating = mutation === workspace.path;
              const canCreateConversation = !isMissing && !interactionDisabled;

              return (
                <div key={workspace.id} className="rounded-[8px]">
                  <div
                    className={[
                      'group flex items-center pr-1 transition focus-within:bg-surface-raised',
                      isActive ? 'rounded-[8px] bg-surface-raised/80' : 'rounded-[8px] hover:bg-surface-raised/70',
                    ].join(' ')}
                  >
                    <button
                      className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left disabled:cursor-not-allowed"
                      onClick={() => onWorkspaceSelect(workspace)}
                      disabled={isMissing || interactionDisabled}
                      aria-pressed={isActive}
                      aria-busy={isMutating}
                      aria-label={t('components.sidebar.workspaceAria', {
                        name: workspace.name,
                        missing: isMissing ? t('components.sidebar.missingSuffix') : '',
                        path: workspace.path,
                      })}
                      title={isMissing ? t('components.sidebar.missingDirectory', { path: workspace.path }) : workspace.path}
                    >
                      {isMutating ? (
                        <Loader2 className="shrink-0 animate-spin text-ink-muted-500" size={14} />
                      ) : isMissing ? (
                        <TriangleAlert className="shrink-0 text-amber-500" size={14} />
                      ) : (
                        <Folder
                          size={14}
                          className={[
                            'shrink-0',
                            isActive ? 'text-blue-600' : 'text-ink-muted-500 group-hover:text-ink-700',
                          ].join(' ')}
                        />
                      )}
                      <span className="flex min-w-0 flex-1 items-center gap-1.5">
                        <span className="truncate text-[12px] font-semibold text-ink-800">{workspace.name}</span>
                        {isMissing ? (
                          <span className="shrink-0 text-[10px] font-medium text-amber-600">{t('components.sidebar.missing')}</span>
                        ) : null}
                      </span>
                    </button>
                    <button
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-ink-muted-400 opacity-80 transition hover:bg-surface hover:text-ink-700 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={() => {
                        onNavigate('workbench');
                        conversationActions.onCreate(workspace);
                      }}
                      disabled={!canCreateConversation}
                      title={t('components.sidebar.addConversation')}
                      aria-label={t('components.sidebar.addConversationAria', { name: workspace.name })}
                    >
                      <Plus size={13} />
                    </button>
                    {workspace.kind !== 'default' ? (
                      <button
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-ink-muted-400 opacity-80 transition hover:bg-rose-50 hover:text-rose-600 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 disabled:cursor-not-allowed disabled:opacity-40"
                        onClick={() => onWorkspaceRemove(workspace)}
                        disabled={interactionDisabled}
                        title={t('components.sidebar.removeWorkspace')}
                        aria-label={t('components.sidebar.removeWorkspaceAria', { name: workspace.name })}
                      >
                        <Trash2 size={13} />
                      </button>
                    ) : null}
                  </div>
                  {isActive && !isMissing ? (
                    <ConversationCatalogPanel
                      state={conversationState}
                      actions={{
                        onRefresh: conversationActions.onRefresh,
                        onLoadMore: conversationActions.onLoadMore,
                        onSelect: handleConversationSelect,
                        onRename: conversationActions.onRename,
                        onDelete: conversationActions.onDelete,
                        onTogglePinned: conversationActions.onTogglePinned,
                        onToggleShared: conversationActions.onToggleShared,
                      }}
                    />
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>

      <nav
        aria-label={t('components.sidebar.toolsSection')}
        className="shrink-0 space-y-1 border-t border-line-200 p-2"
      >
        <button
          type="button"
          onClick={() => onNavigate(inExtensionsHub ? 'workbench' : 'skills')}
          aria-pressed={inExtensionsHub}
          className={[
            'flex h-8 w-full items-center justify-between rounded-[8px] px-2.5 text-[12.5px] font-medium transition',
            inExtensionsHub
              ? 'bg-blue-50 font-semibold text-blue-600 shadow-xs'
              : 'text-ink-700 hover:bg-surface-raised hover:text-ink-900',
          ].join(' ')}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Sparkles size={14} className={inExtensionsHub ? 'shrink-0 text-blue-600' : 'shrink-0 text-ink-muted-400'} />
            <span className="truncate">{t('components.sidebar.extensionsHub')}</span>
          </span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            aria-pressed={activeView === 'settings'}
            className={[
              'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[8px] px-2.5 text-[12.5px] font-medium transition',
              activeView === 'settings'
                ? 'bg-blue-50 font-semibold text-blue-600 shadow-xs'
                : 'text-ink-700 hover:bg-surface-raised hover:text-ink-900',
            ].join(' ')}
          >
            <Settings size={14} className={activeView === 'settings' ? 'shrink-0 text-blue-600' : 'shrink-0 text-ink-muted-400'} />
            <span className="truncate">{t('components.header.settings')}</span>
          </button>

          <button
            type="button"
            onClick={onWorkspaceAdd}
            disabled={interactionDisabled}
            title={t('shell.workspace.addTitle')}
            className="flex h-8 shrink-0 items-center gap-1 rounded-[8px] px-2.5 text-[12px] font-medium text-ink-muted-500 transition hover:bg-surface-raised hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FolderPlus size={13} className="shrink-0" />
            <span>{t('components.sidebar.projectShort')}</span>
          </button>
        </div>
      </nav>
    </aside>
  );
}
