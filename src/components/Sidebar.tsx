import type { LucideIcon } from 'lucide-react';
import {
  Brain,
  Folder,
  GitBranch,
  Loader2,
  MessageSquarePlus,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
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

function CompactNavPill({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={[
        'flex h-7 items-center justify-center gap-1.5 rounded-[7px] px-2 text-[11px] font-medium transition',
        active
          ? 'bg-blue-50 font-semibold text-blue-600 shadow-xs'
          : 'text-ink-muted-500 hover:bg-surface-raised hover:text-ink-900',
      ].join(' ')}
    >
      <Icon size={13} className={active ? 'shrink-0 text-blue-600' : 'shrink-0 text-ink-muted-400'} />
      <span className="truncate">{label}</span>
    </button>
  );
}

export function Sidebar({ navigation, workspaces, conversations }: SidebarProps) {
  const { t } = useI18n();
  const { collapsed, onToggle, activeView, onNavigate } = navigation;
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
      <aside className="flex h-full w-[60px] shrink-0 flex-col items-center border-r border-line-200 bg-surface py-3">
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
        <nav className="mt-4 flex flex-col gap-1">
          <RailButton icon={MessageSquareText} label={t('components.sidebar.workbench')} active={activeView === 'workbench'} onClick={() => onNavigate('workbench')} />
          <RailButton icon={Folder} label={t('components.sidebar.files')} active={activeView === 'files'} onClick={() => onNavigate('files')} />
          <RailButton icon={GitBranch} label="Git" active={activeView === 'git'} onClick={() => onNavigate('git')} />
          <RailButton icon={Sparkles} label={t('components.sidebar.skills')} active={activeView === 'skills'} onClick={() => onNavigate('skills')} />
          <RailButton icon={Zap} label="MCP" active={activeView === 'mcp'} onClick={() => onNavigate('mcp')} />
          <RailButton icon={Brain} label={t('components.sidebar.memory')} active={activeView === 'memory'} onClick={() => onNavigate('memory')} />
        </nav>
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-[252px] shrink-0 flex-col border-r border-line-200 bg-surface">
      <div className="flex h-[48px] shrink-0 items-center justify-between border-b border-line-100 px-3.5">
        <div className="flex items-center gap-2.5">
          <div className="brand-mark">
            <BrandLogo size="sm" />
          </div>
          <span className="text-[14px] font-bold tracking-tight text-ink-900">NonaCode</span>
        </div>
        <button className="panel-toggle" onClick={onToggle} aria-label={t('components.sidebar.collapse')}>
          <PanelLeftClose size={16} />
        </button>
      </div>

      <div className="shrink-0 px-3 pt-2.5 pb-1.5">
        <button
          type="button"
          onClick={handlePrimaryNewChat}
          disabled={!canStartPrimaryChat}
          className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[8px] bg-blue-600 px-3 text-[12.5px] font-medium text-white shadow-xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <MessageSquarePlus size={14} />
          <span>{t('components.sidebar.newChatPrimary')}</span>
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col pt-1.5">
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
        <div className="mt-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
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
                      'group flex items-center pr-1 transition focus-within:bg-surface-panel',
                      isActive ? 'rounded-[8px] bg-surface-muted' : 'rounded-[8px] hover:bg-surface-panel',
                    ].join(' ')}
                  >
                    <button
                      className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left disabled:cursor-not-allowed"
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
                        <Loader2 className="shrink-0 animate-spin text-ink-muted-500" size={15} />
                      ) : isMissing ? (
                        <TriangleAlert className="shrink-0 text-amber-500" size={15} />
                      ) : (
                        <Folder
                          size={15}
                          className={[
                            'shrink-0',
                            isActive ? 'text-blue-600' : 'text-ink-muted-500 group-hover:text-ink-700',
                          ].join(' ')}
                        />
                      )}
                      <span className="flex min-w-0 flex-1 items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-medium text-ink-800">{workspace.name}</span>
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
        className="shrink-0 border-t border-line-100 bg-surface-base/40 px-2 py-2"
      >
        <div className="grid grid-cols-3 gap-1">
          <CompactNavPill
            icon={MessageSquareText}
            label={t('components.sidebar.workbench')}
            active={activeView === 'workbench'}
            onClick={() => onNavigate('workbench')}
          />
          <CompactNavPill
            icon={Folder}
            label={t('components.sidebar.files')}
            active={activeView === 'files'}
            onClick={() => onNavigate('files')}
          />
          <CompactNavPill
            icon={GitBranch}
            label="Git"
            active={activeView === 'git'}
            onClick={() => onNavigate('git')}
          />
          <CompactNavPill
            icon={Sparkles}
            label={t('components.sidebar.skills')}
            active={activeView === 'skills'}
            onClick={() => onNavigate('skills')}
          />
          <CompactNavPill
            icon={Zap}
            label="MCP"
            active={activeView === 'mcp'}
            onClick={() => onNavigate('mcp')}
          />
          <CompactNavPill
            icon={Brain}
            label={t('components.sidebar.memory')}
            active={activeView === 'memory'}
            onClick={() => onNavigate('memory')}
          />
        </div>
      </nav>
    </aside>
  );
}
