import type { HealthStatus } from '../domain/health';
import type { Workspace } from '../domain/workspace';
import type { ConversationSummary } from '../domain/conversation';
import type { AppView } from '../domain/appView';
import { ConversationCatalogPanel } from '../features/conversations/ConversationCatalogPanel';
import {
  Brain,
  Folder,
  GitBranch,
  Loader2,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Sparkles,
  Trash2,
  TriangleAlert,
  Zap,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { RailButton, SectionTitle, SidebarButton } from './common';
import { useI18n } from '../i18n';

export function Sidebar({
  collapsed,
  onToggle,
  activeView,
  onNavigate,
  health,
  workspaces,
  activeWorkspace,
  loading,
  mutation,
  interactionDisabled,
  error,
  onWorkspaceAdd,
  onWorkspaceRefresh,
  onWorkspaceSelect,
  onWorkspaceRemove,
  conversations,
  conversationTotal,
  activeConversationId,
  conversationLoading,
  conversationLoadingMore,
  conversationMutation,
  conversationError,
  conversationHasMore,
  conversationStatusMessage,
  onConversationCreate,
  onConversationRefresh,
  onConversationLoadMore,
  onConversationSelect,
  onConversationRename,
  onConversationDelete,
  onConversationTogglePinned,
  onConversationToggleShared,
}: {
  collapsed: boolean;
  onToggle: () => void;
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  health: HealthStatus | null;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  loading: boolean;
  mutation: string | null;
  interactionDisabled: boolean;
  error: string | null;
  onWorkspaceAdd: () => void;
  onWorkspaceRefresh: () => void;
  onWorkspaceSelect: (workspace: Workspace) => void;
  onWorkspaceRemove: (workspace: Workspace) => void;
  conversations: ConversationSummary[];
  conversationTotal: number;
  activeConversationId: string | null;
  conversationLoading: boolean;
  conversationLoadingMore: boolean;
  conversationMutation: string | null;
  conversationError: string | null;
  conversationHasMore: boolean;
  conversationStatusMessage: string;
  onConversationCreate: (workspace: Workspace) => void;
  onConversationRefresh: () => void;
  onConversationLoadMore: () => void;
  onConversationSelect: (conversation: ConversationSummary) => void;
  onConversationRename: (conversation: ConversationSummary, title: string) => void;
  onConversationDelete: (conversation: ConversationSummary) => void;
  onConversationTogglePinned: (conversation: ConversationSummary) => void;
  onConversationToggleShared: (conversation: ConversationSummary) => void;
}) {
  const { t } = useI18n();

  if (collapsed) {
    return (
      <aside className="flex h-full w-[64px] shrink-0 flex-col items-center border-r border-line-200 bg-surface py-3.5">
        <div className="brand-mark">
          <BrandLogo size="sm" />
        </div>
        <button className="panel-toggle mt-3" onClick={onToggle} aria-label={t('components.sidebar.expand')}>
          <PanelLeftOpen size={16} />
        </button>
        <nav className="mt-5 flex flex-col gap-1.5">
          <RailButton icon={MessageSquareText} label={t('components.sidebar.workbench')} active={activeView === 'workbench'} onClick={() => onNavigate('workbench')} />
          <RailButton icon={Brain} label={t('components.sidebar.memory')} active={activeView === 'memory'} onClick={() => onNavigate('memory')} />
          <RailButton icon={Folder} label={t('components.sidebar.files')} active={activeView === 'files'} onClick={() => onNavigate('files')} />
          <RailButton icon={GitBranch} label="Git" active={activeView === 'git'} onClick={() => onNavigate('git')} />
          <RailButton icon={Sparkles} label={t('components.sidebar.skills')} active={activeView === 'skills'} onClick={() => onNavigate('skills')} />
          <RailButton icon={Zap} label="MCP" active={activeView === 'mcp'} onClick={() => onNavigate('mcp')} />
        </nav>
        <div className="mt-auto h-2 w-2 rounded-full bg-emerald-500 shadow-xs" />
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-[256px] shrink-0 flex-col border-r border-line-200 bg-surface">
      <div className="flex h-[60px] shrink-0 items-center justify-between px-4 border-b border-line-100">
        <div className="flex items-center gap-2.5">
          <div className="brand-mark">
            <BrandLogo size="sm" />
          </div>
          <span className="text-[14px] font-bold text-ink-900 tracking-tight">NonaCode</span>
        </div>
        <button className="panel-toggle" onClick={onToggle} aria-label={t('components.sidebar.collapse')}>
          <PanelLeftClose size={16} />
        </button>
      </div>

      <nav className="shrink-0 space-y-0.5 px-2.5 py-3 text-[13px]">
        <SidebarButton icon={MessageSquareText} label={t('components.sidebar.workbench')} active={activeView === 'workbench'} onClick={() => onNavigate('workbench')} />
        <SidebarButton icon={Brain} label={t('components.sidebar.memory')} active={activeView === 'memory'} onClick={() => onNavigate('memory')} />
        <SidebarButton icon={Folder} label={t('components.sidebar.files')} active={activeView === 'files'} onClick={() => onNavigate('files')} />
        <SidebarButton icon={GitBranch} label="Git" active={activeView === 'git'} onClick={() => onNavigate('git')} />
        <SidebarButton icon={Sparkles} label={t('components.sidebar.skills')} active={activeView === 'skills'} onClick={() => onNavigate('skills')} />
        <SidebarButton icon={Zap} label="MCP" active={activeView === 'mcp'} onClick={() => onNavigate('mcp')} />
      </nav>

      <div className="mt-1 flex min-h-0 flex-1 flex-col border-t border-line-100 pt-2.5">
        <SectionTitle
          label={t('components.sidebar.workspace')}
          count={workspaces.length}
          addPending={mutation === '__add__'}
          refreshPending={mutation === '__refresh__'}
          disabled={interactionDisabled}
          onAdd={onWorkspaceAdd}
          onRefresh={onWorkspaceRefresh}
        />
        {error ? (
          <div className="mx-3 mt-2 rounded-[6px] border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] leading-4 text-rose-700">
            {error}
          </div>
        ) : null}
        <div className="mt-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-1">
          {loading ? (
            <div className="flex h-16 items-center justify-center text-ink-muted-400">
              <Loader2 className="animate-spin" size={17} />
            </div>
          ) : workspaces.length === 0 ? (
            <div className="px-3 py-3 text-[12px] text-ink-muted-500">{t('components.sidebar.emptyWorkspace')}</div>
          ) : (
            workspaces.map((workspace) => {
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
                      className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-1.5 text-left disabled:cursor-not-allowed"
                      onClick={() => onWorkspaceSelect(workspace)}
                      disabled={isMissing || interactionDisabled}
                      aria-pressed={isActive}
                      aria-busy={isMutating}
                      aria-label={t('components.sidebar.workspaceAria', { name: workspace.name, missing: isMissing ? t('components.sidebar.missingSuffix') : '', path: workspace.path })}
                      title={isMissing ? t('components.sidebar.missingDirectory', { path: workspace.path }) : workspace.path}
                    >
                      {isMutating ? (
                        <Loader2 className="shrink-0 animate-spin text-ink-muted-500" size={16} />
                      ) : isMissing ? (
                        <TriangleAlert className="shrink-0 text-amber-500" size={16} />
                      ) : (
                        <Folder
                          size={16}
                          className={[
                            'shrink-0',
                            isActive ? 'text-orange-500' : 'text-ink-muted-500 group-hover:text-ink-700',
                          ].join(' ')}
                        />
                      )}
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-ink-800">{workspace.name}</span>
                        {workspace.kind === 'history' ? (
                          <span className="shrink-0 text-[10px] text-ink-muted-400">{t('components.sidebar.history')}</span>
                        ) : null}
                        {isMissing ? (
                          <span className="shrink-0 text-[10px] font-medium text-amber-600">{t('components.sidebar.missing')}</span>
                        ) : null}
                      </span>
                    </button>
                    <button
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-ink-muted-400 transition hover:bg-surface hover:text-ink-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={() => onConversationCreate(workspace)}
                      disabled={!canCreateConversation}
                      title={t('components.sidebar.addConversation')}
                      aria-label={t('components.sidebar.addConversationAria', { name: workspace.name })}
                    >
                      <Plus size={14} />
                    </button>
                    {workspace.kind !== 'default' ? (
                      <button
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-ink-muted-400 transition hover:bg-rose-50 hover:text-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 disabled:cursor-not-allowed disabled:opacity-40"
                        onClick={() => onWorkspaceRemove(workspace)}
                        disabled={interactionDisabled}
                        title={t('components.sidebar.removeWorkspace')}
                        aria-label={t('components.sidebar.removeWorkspaceAria', { name: workspace.name })}
                      >
                        <Trash2 size={14} />
                      </button>
                    ) : null}
                  </div>
                  {isActive && !isMissing ? (
                    <ConversationCatalogPanel
                      state={{
                        conversations,
                        total: conversationTotal,
                        activeConversationId,
                        loading: conversationLoading,
                        loadingMore: conversationLoadingMore,
                        mutation: conversationMutation,
                        error: conversationError,
                        hasMore: conversationHasMore,
                        statusMessage: conversationStatusMessage,
                      }}
                      actions={{
                        onRefresh: onConversationRefresh,
                        onLoadMore: onConversationLoadMore,
                        onSelect: onConversationSelect,
                        onRename: onConversationRename,
                        onDelete: onConversationDelete,
                        onTogglePinned: onConversationTogglePinned,
                        onToggleShared: onConversationToggleShared,
                      }}
                    />
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="shrink-0 border-t border-line-200 px-4 py-4">
        <div className="rounded-[8px] border border-line-200 bg-surface px-3 py-2.5 shadow-sm">
          <div className="flex items-center gap-2 text-[12px] font-medium text-ink-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            {t('components.sidebar.localIndex')}
          </div>
          <div className="mt-1 truncate text-[11px] text-ink-muted-500">
            {health ? t('components.sidebar.localIndexStats', { tables: health.chatHistoryTableCount, memories: health.memoryEntryCount }) : t('components.sidebar.pending')}
          </div>
        </div>
      </div>
    </aside>
  );
}
