import type { HealthStatus } from '../domain/health';
import type { Workspace, WorkspaceCatalog } from '../domain/workspace';
import type { ConversationSummary } from '../domain/conversation';
import type { AppView } from '../app/AppShell';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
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
import { useI18n } from '../i18n';

const SIDEBAR_SPLIT_MIN_PERCENT = 20;
const SIDEBAR_SPLIT_MAX_PERCENT = 80;
const SIDEBAR_SPLIT_KEYBOARD_STEP = 5;

function clampSidebarSplitPercent(value: number): number {
  return Math.min(SIDEBAR_SPLIT_MAX_PERCENT, Math.max(SIDEBAR_SPLIT_MIN_PERCENT, Math.round(value)));
}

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
  const { t } = useI18n();
  const [splitPercent, setSplitPercent] = useState(50);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const splitDragStateRef = useRef<{ pointerId: number } | null>(null);

  function updateSplitFromClientY(clientY: number) {
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.height <= 0) return;
    setSplitPercent(clampSidebarSplitPercent(((clientY - rect.top) / rect.height) * 100));
  }

  function handleSplitPointerDown(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    splitDragStateRef.current = { pointerId: event.pointerId };
    updateSplitFromClientY(event.clientY);
  }

  function handleSplitPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (splitDragStateRef.current?.pointerId !== event.pointerId) return;
    updateSplitFromClientY(event.clientY);
  }

  function handleSplitPointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (splitDragStateRef.current?.pointerId !== event.pointerId) return;
    splitDragStateRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  }

  function handleSplitKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next: number | null = null;
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = splitPercent - SIDEBAR_SPLIT_KEYBOARD_STEP;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = splitPercent + SIDEBAR_SPLIT_KEYBOARD_STEP;
    if (event.key === 'Home') next = SIDEBAR_SPLIT_MIN_PERCENT;
    if (event.key === 'End') next = SIDEBAR_SPLIT_MAX_PERCENT;
    if (next === null) return;
    event.preventDefault();
    setSplitPercent(clampSidebarSplitPercent(next));
  }

  useEffect(() => () => {
    splitDragStateRef.current = null;
  }, []);

  if (collapsed) {
    return (
      <aside className="flex h-full w-[72px] shrink-0 flex-col items-center border-r border-slate-200 bg-[#f2f4f8] py-4">
        <div className="brand-mark">
          <Code2 size={18} strokeWidth={2.4} />
        </div>
        <button className="panel-toggle mt-4" onClick={onToggle} aria-label={t('components.sidebar.expand')}>
          <PanelLeftOpen size={18} />
        </button>
        <nav className="mt-6 flex flex-col gap-2">
          <RailButton icon={Sparkles} label={t('components.sidebar.skills')} active={activeView === 'skills'} onClick={() => onNavigate('skills')} />
          <RailButton icon={Zap} label="MCP" active={activeView === 'mcp'} onClick={() => onNavigate('mcp')} />
          <RailButton icon={MessageSquareText} label={t('components.sidebar.workbench')} active={activeView === 'workbench'} onClick={() => onNavigate('workbench')} />
          <RailButton icon={Brain} label={t('components.sidebar.memory')} active={activeView === 'memory'} onClick={() => onNavigate('memory')} />
          <RailButton icon={Folder} label={t('components.sidebar.files')} active={activeView === 'files'} onClick={() => onNavigate('files')} />
          <RailButton icon={GitBranch} label="Git" active={activeView === 'git'} onClick={() => onNavigate('git')} />
          <RailButton icon={BookOpen} label={t('components.sidebar.recentConversations')} />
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
        <button className="panel-toggle" onClick={onToggle} aria-label={t('components.sidebar.collapse')}>
          <PanelLeftClose size={18} />
        </button>
      </div>

      <nav className="shrink-0 space-y-1 px-3 text-[14px] text-slate-700">
        <SidebarButton icon={Sparkles} label={t('components.sidebar.skills')} active={activeView === 'skills'} onClick={() => onNavigate('skills')} />
        <SidebarButton icon={Zap} label="MCP" active={activeView === 'mcp'} onClick={() => onNavigate('mcp')} />
        <SidebarButton icon={MessageSquareText} label={t('components.sidebar.workbench')} active={activeView === 'workbench'} onClick={() => onNavigate('workbench')} />
        <SidebarButton icon={Brain} label={t('components.sidebar.memory')} active={activeView === 'memory'} onClick={() => onNavigate('memory')} />
        <SidebarButton icon={Folder} label={t('components.sidebar.files')} active={activeView === 'files'} onClick={() => onNavigate('files')} />
        <SidebarButton icon={GitBranch} label="Git" active={activeView === 'git'} onClick={() => onNavigate('git')} />
      </nav>

      <div ref={splitContainerRef} className="mt-4 flex min-h-0 flex-1 flex-col border-t border-slate-200 pt-3">
        <div
          className="flex min-h-0 flex-col"
          style={{ flexBasis: `${splitPercent}%` }}
        >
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
              <div className="flex h-16 items-center justify-center text-slate-400">
                <Loader2 className="animate-spin" size={17} />
              </div>
            ) : workspaces.length === 0 ? (
              <div className="px-3 py-3 text-[12px] text-slate-500">{t('components.sidebar.emptyWorkspace')}</div>
            ) : (
              workspaces.map((workspace) => {
                const isActive = workspace.path === activeWorkspace?.path;
                const isMissing = workspace.status === 'missing';
                const isMutating = mutation === workspace.path;

                return (
                  <div
                    key={workspace.id}
                    className={[
                      'group flex items-center rounded-[8px] pr-1 transition focus-within:bg-white/80',
                      isActive ? 'bg-slate-200/80' : 'hover:bg-white/80',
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
                        <Loader2 className="shrink-0 animate-spin text-slate-500" size={16} />
                      ) : isMissing ? (
                        <TriangleAlert className="shrink-0 text-amber-500" size={16} />
                      ) : (
                        <Folder
                          size={16}
                          className={[
                            'shrink-0',
                            isActive ? 'text-orange-500' : 'text-slate-500 group-hover:text-slate-700',
                          ].join(' ')}
                        />
                      )}
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-slate-800">{workspace.name}</span>
                        {workspace.kind === 'history' ? (
                          <span className="shrink-0 text-[10px] text-slate-400">{t('components.sidebar.history')}</span>
                        ) : null}
                        {isMissing ? (
                          <span className="shrink-0 text-[10px] font-medium text-amber-600">{t('components.sidebar.missing')}</span>
                        ) : null}
                      </span>
                    </button>
                    {workspace.kind !== 'default' ? (
                      <button
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-slate-400 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 group-hover:opacity-100 group-focus-within:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
                        onClick={() => onWorkspaceRemove(workspace)}
                        disabled={interactionDisabled}
                        title={t('components.sidebar.removeWorkspace')}
                        aria-label={t('components.sidebar.removeWorkspaceAria', { name: workspace.name })}
                      >
                        <Trash2 size={14} />
                      </button>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div
          role="separator"
          aria-label={t('components.sidebar.resize')}
          aria-orientation="horizontal"
          aria-valuemin={SIDEBAR_SPLIT_MIN_PERCENT}
          aria-valuemax={SIDEBAR_SPLIT_MAX_PERCENT}
          aria-valuenow={splitPercent}
          tabIndex={0}
          className="group relative h-3 shrink-0 cursor-row-resize touch-none outline-none"
          onPointerDown={handleSplitPointerDown}
          onPointerMove={handleSplitPointerMove}
          onPointerUp={handleSplitPointerEnd}
          onPointerCancel={handleSplitPointerEnd}
          onKeyDown={handleSplitKeyDown}
        >
          <div className="absolute inset-x-8 top-1/2 h-1 -translate-y-1/2 rounded-full bg-slate-300/70 transition group-hover:bg-slate-400 group-focus-visible:bg-sky-400" />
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
            {t('components.sidebar.localIndex')}
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-500">
            {health ? t('components.sidebar.localIndexStats', { tables: health.chatHistoryTableCount, memories: health.memoryEntryCount }) : t('components.sidebar.pending')}
          </div>
        </div>
      </div>
    </aside>
  );
}
