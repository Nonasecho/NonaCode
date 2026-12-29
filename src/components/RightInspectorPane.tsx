import { useCallback, useEffect, useState, type ComponentProps, type MouseEvent as ReactMouseEvent } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FileDiff,
  Folder,
  Terminal,
  X,
} from 'lucide-react';
import type { Workspace } from '../domain/workspace';
import { WorkspaceFilesView } from '../features/files/WorkspaceFilesView';
import type { GitViewState } from '../features/git/gitViewState';
import { WorkspaceGitView } from '../features/git/WorkspaceGitView';
import { BackgroundJobsDockSurface } from '../features/terminal-jobs/BackgroundJobsDockSurface';
import { TerminalDockSurface } from '../features/terminal-jobs/TerminalDockSurface';
import type { useTerminalJobsState } from '../features/terminal-jobs/useTerminalJobsState';
import { useI18n } from '../i18n';
import type { RightInspectorTab } from './AppHeader';

export type BottomDrawerTab = 'terminal' | 'jobs';

export interface RightInspectorPaneState {
  width: number;
  activeTab: RightInspectorTab;
  drawerOpen: boolean;
  drawerHeight: number;
  drawerTab: BottomDrawerTab;
  activeWorkspace: Workspace | null;
  gitChangeCount: number;
  gitState: GitViewState;
  filesViewProps: ComponentProps<typeof WorkspaceFilesView>;
  terminalJobsState: ReturnType<typeof useTerminalJobsState>;
}

export interface RightInspectorPaneActions {
  onSelectTab: (tab: RightInspectorTab) => void;
  onClose: () => void;
  onToggleDrawer: () => void;
  onSelectDrawerTab: (tab: BottomDrawerTab) => void;
  onDrawerHeightChange: (height: number) => void;
  onResetDrawerHeight: () => void;
}

const MIN_DRAWER_HEIGHT = 120;
const MAX_DRAWER_HEIGHT = 440;

export function RightInspectorPane({
  state,
  actions,
}: {
  state: RightInspectorPaneState;
  actions: RightInspectorPaneActions;
}) {
  const { t } = useI18n();
  const {
    width,
    activeTab,
    drawerOpen,
    drawerHeight,
    drawerTab,
    activeWorkspace,
    gitChangeCount,
    gitState,
    filesViewProps,
    terminalJobsState,
  } = state;
  const {
    onSelectTab,
    onClose,
    onToggleDrawer,
    onSelectDrawerTab,
    onDrawerHeightChange,
    onResetDrawerHeight,
  } = actions;

  const [draggingDrawer, setDraggingDrawer] = useState(false);

  const handleDrawerDragStart = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!drawerOpen) {
      onToggleDrawer();
    }
    const startY = event.clientY;
    const startHeight = drawerHeight;
    setDraggingDrawer(true);

    const handleMove = (moveEvent: globalThis.MouseEvent) => {
      const delta = startY - moveEvent.clientY;
      const next = Math.max(MIN_DRAWER_HEIGHT, Math.min(MAX_DRAWER_HEIGHT, startHeight + delta));
      onDrawerHeightChange(next);
    };

    const handleUp = () => {
      setDraggingDrawer(false);
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
  }, [drawerHeight, drawerOpen, onDrawerHeightChange, onToggleDrawer]);

  useEffect(() => {
    if (!draggingDrawer) return undefined;
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [draggingDrawer]);

  return (
    <aside
      aria-label={t('components.v4.inspectorAria')}
      style={{ width: `${width}px` }}
      className="flex h-full shrink-0 flex-col border-l border-line-200 bg-surface"
    >
      <div className="flex h-[38px] shrink-0 items-center justify-between border-b border-line-200 bg-surface-canvas px-2.5">
        <div
          role="tablist"
          aria-label={t('components.v4.inspectorAria')}
          className="inline-flex items-center gap-1 rounded-[7px] border border-line-200 bg-surface p-0.5"
        >
          <button
            type="button"
            role="tab"
            onClick={() => onSelectTab('diff')}
            aria-selected={activeTab === 'diff'}
            className={[
              'inline-flex h-[25px] items-center gap-1.5 rounded-[5px] px-2.5 text-[11.5px] font-medium transition',
              activeTab === 'diff'
                ? 'nona-sky-pill-active font-semibold'
                : 'text-ink-muted-500 hover:text-ink-900',
            ].join(' ')}
          >
            <FileDiff size={12.5} />
            <span>{t('components.v4.tabDiff')}</span>
            {gitChangeCount > 0 ? (
              <span
                aria-hidden="true"
                className="rounded-full bg-sky-500/15 px-1.5 py-px font-mono text-[10px] font-semibold text-sky-700"
              >
                {gitChangeCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            onClick={() => onSelectTab('files')}
            aria-selected={activeTab === 'files'}
            className={[
              'inline-flex h-[25px] items-center gap-1.5 rounded-[5px] px-2.5 text-[11.5px] font-medium transition',
              activeTab === 'files'
                ? 'nona-sky-pill-active font-semibold'
                : 'text-ink-muted-500 hover:text-ink-900',
            ].join(' ')}
          >
            <Folder size={12.5} />
            <span>{t('components.v4.tabFiles')}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={t('dock.collapse')}
          title={`${t('dock.collapse')} (Ctrl+J)`}
          className="icon-button !h-7 !w-7"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          className={activeTab === 'diff' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}
          hidden={activeTab !== 'diff'}
        >
          <WorkspaceGitView state={gitState} />
        </div>

        <div
          className={activeTab === 'files' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}
          hidden={activeTab !== 'files'}
        >
          <WorkspaceFilesView {...filesViewProps} />
        </div>
      </div>

      {drawerOpen ? (
        <div
          role="separator"
          aria-orientation="horizontal"
          onMouseDown={handleDrawerDragStart}
          onDoubleClick={onResetDrawerHeight}
          className={['nona-resizer-h', draggingDrawer ? 'is-dragging' : ''].join(' ')}
        />
      ) : null}

      <section
        style={drawerOpen ? { height: `${drawerHeight}px` } : undefined}
        className="flex shrink-0 flex-col border-t border-line-200 bg-surface-canvas"
      >
        <div className="flex h-[32px] shrink-0 items-center justify-between px-2.5">
          <div role="tablist" className="flex items-center gap-1">
            <button
              type="button"
              role="tab"
              onClick={() => {
                if (!drawerOpen) onToggleDrawer();
                onSelectDrawerTab('terminal');
              }}
              aria-selected={drawerOpen && drawerTab === 'terminal'}
              className={drawerTabButtonClass(drawerOpen && drawerTab === 'terminal')}
            >
              <Terminal size={11.5} />
              <span>{t('components.v4.drawerTerminal')}</span>
            </button>

            <button
              type="button"
              role="tab"
              onClick={() => {
                if (!drawerOpen) onToggleDrawer();
                onSelectDrawerTab('jobs');
              }}
              aria-selected={drawerOpen && drawerTab === 'jobs'}
              className={drawerTabButtonClass(drawerOpen && drawerTab === 'jobs')}
            >
              <span
                aria-hidden="true"
                className={[
                  'h-1.5 w-1.5 rounded-full',
                  terminalJobsState.runningJobCount > 0 ? 'bg-emerald-500' : 'bg-ink-muted-400/60',
                ].join(' ')}
              />
              <span>{t('components.v4.drawerJobs')}</span>
              {terminalJobsState.runningJobCount > 0 ? (
                <span className="font-mono text-[10px] font-semibold text-emerald-600">
                  {terminalJobsState.runningJobCount}
                </span>
              ) : null}
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleDrawer}
            aria-label={drawerOpen ? t('components.v4.drawerCollapse') : t('components.v4.drawerExpand')}
            title={drawerOpen ? t('components.v4.drawerCollapse') : t('components.v4.drawerExpand')}
            className="icon-button !h-6 !w-6"
          >
            {drawerOpen ? <ChevronDown size={13.5} /> : <ChevronUp size={13.5} />}
          </button>
        </div>

        {drawerOpen ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-line-100 bg-surface">
            {drawerTab === 'terminal' ? (
              <TerminalDockSurface workspace={activeWorkspace} state={terminalJobsState} />
            ) : (
              <BackgroundJobsDockSurface workspace={activeWorkspace} state={terminalJobsState} />
            )}
          </div>
        ) : null}
      </section>
    </aside>
  );
}

function drawerTabButtonClass(active: boolean): string {
  return [
    'inline-flex h-[22px] items-center gap-1.5 rounded-[5px] px-2 text-[11px] font-medium transition',
    active ? 'nona-sky-pill-active font-semibold' : 'text-ink-muted-500 hover:text-ink-900',
  ].join(' ');
}
