import {
  FileDiff,
  Folder,
  RefreshCw,
  X,
} from 'lucide-react';
import type { Workspace } from '../domain/workspace';
import type { WorkspaceFilesViewProps } from '../features/files/WorkspaceFilesView';
import type { GitViewState } from '../features/git/gitViewState';
import { useI18n } from '../i18n';
import type { RightInspectorTab } from './AppHeader';
import { SimpleInspectorDiffPane } from './SimpleInspectorDiffPane';
import { SimpleInspectorFilesPane } from './SimpleInspectorFilesPane';

export interface RightInspectorPaneState {
  width: number;
  activeTab: RightInspectorTab;
  activeWorkspace: Workspace | null;
  gitChangeCount: number;
  gitState: GitViewState;
  filesViewProps: WorkspaceFilesViewProps;
}

export interface RightInspectorPaneActions {
  onSelectTab: (tab: RightInspectorTab) => void;
  onClose: () => void;
}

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
    gitChangeCount,
    gitState,
    filesViewProps,
  } = state;
  const { onSelectTab, onClose } = actions;

  const isRefreshing = activeTab === 'diff'
    ? gitState.loading.repository || gitState.remoteOpPending === 'refresh'
    : filesViewProps.state.loading;

  const handleRefresh = () => {
    if (activeTab === 'diff') {
      gitState.actions.onRefresh();
    } else {
      filesViewProps.actions.onRefresh();
    }
  };

  return (
    <aside
      aria-label={t('components.v4.inspectorAria')}
      style={{ width: `${width}px` }}
      className="flex h-full shrink-0 flex-col border-l border-line-200 bg-surface"
    >
      <div className="flex h-[40px] shrink-0 items-center justify-between border-b border-line-200 bg-surface-canvas px-2.5">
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

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            aria-label={activeTab === 'diff' ? t('git.refreshAria') : t('files.refreshAria')}
            title={activeTab === 'diff' ? t('git.refresh') : t('files.refresh')}
            className="icon-button !h-7 !w-7"
          >
            <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
          </button>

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
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          className={activeTab === 'diff' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}
          hidden={activeTab !== 'diff'}
        >
          <SimpleInspectorDiffPane state={gitState} />
        </div>

        <div
          className={activeTab === 'files' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}
          hidden={activeTab !== 'files'}
        >
          <SimpleInspectorFilesPane {...filesViewProps} />
        </div>
      </div>
    </aside>
  );
}
