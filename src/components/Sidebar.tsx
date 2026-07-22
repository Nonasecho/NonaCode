import type { HealthStatus } from '../domain/health';
import type { Workspace, WorkspaceCatalog } from '../domain/workspace';
import type { ConversationSummary } from '../domain/conversation';
import type { AppView } from '../app/AppShell';
import { ConversationCatalogPanel } from '../features/conversations/ConversationCatalogPanel';
import {
  BookOpen,
  Brain,
  Code2,
  Folder,
  GitBranch,
  Loader2,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  Trash2,
  TriangleAlert,
  Zap,
} from 'lucide-react';
import { RailButton, SectionTitle, SidebarButton } from './common';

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
  onConversationCreate: () => void;
  onConversationRefresh: () => void;
  onConversationLoadMore: () => void;
  onConversationSelect: (conversation: ConversationSummary) => void;
  onConversationRename: (conversation: ConversationSummary, title: string) => void;
  onConversationDelete: (conversation: ConversationSummary) => void;
  onConversationTogglePinned: (conversation: ConversationSummary) => void;
  onConversationToggleShared: (conversation: ConversationSummary) => void;
}) {
  if (collapsed) {
    return (
      <aside className="flex h-full w-[72px] shrink-0 flex-col items-center border-r border-slate-200 bg-[#f2f4f8] py-4">
        <div className="brand-mark">
          <Code2 size={18} strokeWidth={2.4} />
        </div>
        <button className="panel-toggle mt-4" onClick={onToggle} aria-label="展开左侧栏">
          <PanelLeftOpen size={18} />
        </button>
        <nav className="mt-6 flex flex-col gap-2">
          <RailButton icon={Sparkles} label="Skills" active={activeView === 'skills'} onClick={() => onNavigate('skills')} />
          <RailButton icon={Zap} label="MCP" active={activeView === 'mcp'} onClick={() => onNavigate('mcp')} />
          <RailButton icon={MessageSquareText} label="工作台" active={activeView === 'workbench'} onClick={() => onNavigate('workbench')} />
          <RailButton icon={Brain} label="Memory" active={activeView === 'memory'} onClick={() => onNavigate('memory')} />
          <RailButton icon={Folder} label="文件" active={activeView === 'files'} onClick={() => onNavigate('files')} />
          <RailButton icon={GitBranch} label="Git" active={activeView === 'git'} onClick={() => onNavigate('git')} />
          <RailButton icon={BookOpen} label="最近会话" />
        </nav>
        <div className="mt-auto h-2 w-2 rounded-full bg-emerald-500" />
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-[272px] shrink-0 flex-col border-r border-slate-200 bg-[#f2f4f8]">
      <div className="flex h-[74px] shrink-0 items-center justify-between px-5">
        <div className="flex items-center gap-3">
          <div className="brand-mark">
            <Code2 size={18} strokeWidth={2.4} />
          </div>
          <span className="text-[15px] font-semibold text-slate-950">NonaCode</span>
        </div>
        <button className="panel-toggle" onClick={onToggle} aria-label="收起左侧栏">
          <PanelLeftClose size={18} />
        </button>
      </div>

      <nav className="shrink-0 space-y-1 px-3 text-[14px] text-slate-700">
        <SidebarButton icon={Sparkles} label="Skills" active={activeView === 'skills'} onClick={() => onNavigate('skills')} />
        <SidebarButton icon={Zap} label="MCP" active={activeView === 'mcp'} onClick={() => onNavigate('mcp')} />
        <SidebarButton icon={MessageSquareText} label="工作台" active={activeView === 'workbench'} onClick={() => onNavigate('workbench')} />
        <SidebarButton icon={Brain} label="Memory" active={activeView === 'memory'} onClick={() => onNavigate('memory')} />
        <SidebarButton icon={Folder} label="文件" active={activeView === 'files'} onClick={() => onNavigate('files')} />
        <SidebarButton icon={GitBranch} label="Git" active={activeView === 'git'} onClick={() => onNavigate('git')} />
      </nav>

      <div className="mt-5 flex min-h-0 flex-1 flex-col border-t border-slate-200 pt-4">
        <div className="flex min-h-0 flex-1 flex-col">
          <SectionTitle
            label="工作空间"
            count={workspaces.length}
            busy={mutation !== null}
            disabled={interactionDisabled}
            onAdd={onWorkspaceAdd}
            onRefresh={onWorkspaceRefresh}
          />
          {error ? (
            <div className="mx-3 mt-2 rounded-[6px] border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] leading-4 text-rose-700">
              {error}
            </div>
          ) : null}
          <div className="mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2">
            {loading ? (
              <div className="flex h-20 items-center justify-center text-slate-400">
                <Loader2 className="animate-spin" size={17} />
              </div>
            ) : workspaces.length === 0 ? (
              <div className="px-3 py-4 text-[12px] text-slate-500">暂无工作空间</div>
            ) : (
              workspaces.map((workspace) => {
                const isActive = workspace.path === activeWorkspace?.path;
                const isMissing = workspace.status === 'missing';
                const isMutating = mutation === workspace.path;

                return (
                  <div
                    key={workspace.id}
                    className={[
                      'group flex min-h-[54px] items-center rounded-[8px] pr-1 transition focus-within:bg-white/80',
                      isActive ? 'bg-slate-200/80' : 'hover:bg-white/80',
                    ].join(' ')}
                  >
                    <button
                      className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left disabled:cursor-not-allowed"
                      onClick={() => onWorkspaceSelect(workspace)}
                      disabled={isMissing || interactionDisabled}
                      aria-pressed={isActive}
                      aria-label={`${workspace.name}${isMissing ? '（缺失）' : ''}：${workspace.path}`}
                      title={isMissing ? `目录不可用：${workspace.path}` : workspace.path}
                    >
                      {isMutating ? (
                        <Loader2 className="shrink-0 animate-spin text-slate-500" size={17} />
                      ) : isMissing ? (
                        <TriangleAlert className="shrink-0 text-amber-500" size={17} />
                      ) : (
                        <Folder
                          size={17}
                          className={[
                            'shrink-0',
                            isActive ? 'text-orange-500' : 'text-slate-500 group-hover:text-slate-700',
                          ].join(' ')}
                        />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-[14px] font-medium text-slate-800">{workspace.name}</span>
                          {workspace.kind === 'history' ? (
                            <span className="shrink-0 text-[10px] text-slate-400">历史</span>
                          ) : null}
                          {isMissing ? (
                            <span className="shrink-0 text-[10px] font-medium text-amber-600">缺失</span>
                          ) : null}
                        </span>
                        <span className="block truncate text-[12px] text-slate-500">{workspace.path}</span>
                      </span>
                    </button>
                    {workspace.kind !== 'default' ? (
                      <button
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-slate-400 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 group-hover:opacity-100 group-focus-within:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
                        onClick={() => onWorkspaceRemove(workspace)}
                        disabled={interactionDisabled}
                        title="从列表移除"
                        aria-label={`从列表移除 ${workspace.name}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>
        <ConversationCatalogPanel
          conversations={conversations}
          total={conversationTotal}
          activeConversationId={activeConversationId}
          loading={conversationLoading}
          loadingMore={conversationLoadingMore}
          mutation={conversationMutation}
          error={conversationError}
          hasMore={conversationHasMore}
          statusMessage={conversationStatusMessage}
          onCreate={onConversationCreate}
          onRefresh={onConversationRefresh}
          onLoadMore={onConversationLoadMore}
          onSelect={onConversationSelect}
          onRename={onConversationRename}
          onDelete={onConversationDelete}
          onTogglePinned={onConversationTogglePinned}
          onToggleShared={onConversationToggleShared}
        />
      </div>

      <div className="shrink-0 border-t border-slate-200 px-4 py-4">
        <div className="rounded-[8px] border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
          <div className="flex items-center gap-2 text-[12px] font-medium text-slate-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            本地索引
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-500">
            {health ? `${health.chatHistoryTableCount} tables · ${health.memoryEntryCount} memories` : 'pending'}
          </div>
        </div>
      </div>
    </aside>
  );
}
