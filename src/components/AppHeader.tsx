import {
  ArrowLeft,
  Folder,
  GitBranch,
  ListChecks,
  Moon,
  PanelRight,
  Search,
  Sun,
  Terminal,
} from 'lucide-react';
import type { AppView } from '../domain/appView';
import type { ToolDockSurfaceId } from '../domain/toolDock';
import type { Workspace } from '../domain/workspace';
import { useI18n } from '../i18n';

export interface AppHeaderDockState {
  open: boolean;
  activeSurfaceId: ToolDockSurfaceId | null;
  label: string;
  pipelineCount: number;
  runningJobCount: number;
  onToggle: () => void;
  onOpenSurface: (surfaceId: ToolDockSurfaceId) => void;
}

export interface AppHeaderProps {
  statusText: string;
  hasError: boolean;
  activeView: AppView;
  activeWorkspace: Workspace | null;
  activeTitle?: string | null;
  effectiveTheme?: 'light' | 'dark';
  searchOpen: boolean;
  rightDock?: AppHeaderDockState | null;
  onNavigate: (view: AppView) => void;
  onSearch: () => void;
  onToggleTheme?: () => void;
}

export function AppHeader({
  statusText,
  hasError,
  activeView,
  activeWorkspace,
  activeTitle,
  effectiveTheme = 'light',
  searchOpen,
  rightDock,
  onNavigate,
  onSearch,
  onToggleTheme,
}: AppHeaderProps) {
  const { t } = useI18n();
  const isDark = effectiveTheme === 'dark';
  const gitActive = activeView === 'git';
  const filesActive = activeView === 'files';
  const terminalActive = activeView === 'workbench' && Boolean(rightDock?.open && rightDock.activeSurfaceId === 'terminal');
  const tasksActive = activeView === 'workbench' && Boolean(rightDock?.open && rightDock.activeSurfaceId === 'pipelines');

  return (
    <header className="flex h-[48px] shrink-0 items-center justify-between gap-3 border-b border-line-200 bg-surface px-4">
      <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-ink-muted-500">
        {activeView !== 'workbench' ? (
          <button
            type="button"
            onClick={() => onNavigate('workbench')}
            aria-label={t('components.sidebar.workbench')}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-line-200 bg-surface-raised px-2.5 text-[12px] font-medium text-ink-700 transition hover:bg-surface-muted hover:text-ink-900"
          >
            <ArrowLeft size={13} />
            <span>{t('components.sidebar.workbench')}</span>
          </button>
        ) : null}

        <span className="max-w-[340px] truncate text-[13.5px] font-semibold text-ink-900">
          {activeTitle || activeWorkspace?.name || t('components.header.workspaceLoading')}
        </span>

        {activeWorkspace ? (
          <button
            type="button"
            onClick={() => onNavigate(gitActive ? 'workbench' : 'git')}
            title={activeWorkspace.path}
            className="hidden h-6 max-w-[180px] items-center gap-1 rounded-md bg-surface-raised px-2 font-mono text-[11px] text-ink-muted-500 transition hover:bg-surface-muted hover:text-ink-800 sm:inline-flex"
          >
            <GitBranch size={11} className="shrink-0" />
            <span className="truncate">{activeWorkspace.name}</span>
          </button>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {hasError ? (
          <div className="mr-1 hidden h-6 items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-medium text-rose-700 sm:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
            {statusText}
          </div>
        ) : (
          <span className="sr-only" role="status">{statusText}</span>
        )}

        <button
          type="button"
          onClick={() => onNavigate(gitActive ? 'workbench' : 'git')}
          aria-pressed={gitActive}
          className={headerPillClass(gitActive)}
        >
          <GitBranch size={13} className="shrink-0" />
          <span>{t('components.header.changes')}</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate(filesActive ? 'workbench' : 'files')}
          aria-pressed={filesActive}
          className={headerPillClass(filesActive)}
        >
          <Folder size={13} className="shrink-0" />
          <span>{t('components.sidebar.files')}</span>
        </button>

        {rightDock ? (
          <>
            <button
              type="button"
              onClick={() => rightDock.onOpenSurface('terminal')}
              aria-pressed={terminalActive}
              className={headerPillClass(terminalActive)}
            >
              <span
                aria-hidden="true"
                className={[
                  'h-1.5 w-1.5 shrink-0 rounded-full',
                  rightDock.runningJobCount > 0 ? 'bg-emerald-500' : 'bg-ink-muted-400/60',
                ].join(' ')}
              />
              <Terminal size={13} className="hidden shrink-0 sm:inline-block" />
              <span>{t('components.header.terminal')}</span>
            </button>

            <button
              type="button"
              onClick={() => rightDock.onOpenSurface('pipelines')}
              aria-pressed={tasksActive}
              className={`hidden sm:inline-flex ${headerPillClass(tasksActive)}`}
            >
              <ListChecks size={13} className="shrink-0" />
              <span>{t('components.header.tasks')}</span>
              {rightDock.pipelineCount > 0 ? (
                <span className="font-mono text-[11px] opacity-75">{rightDock.pipelineCount}</span>
              ) : null}
            </button>
          </>
        ) : null}

        <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-line-200" />

        <button
          className={['icon-button', searchOpen ? 'bg-blue-50 text-blue-600' : ''].join(' ')}
          aria-label={t('components.header.searchHistory')}
          aria-pressed={searchOpen}
          title={t('components.header.searchHistory')}
          onClick={onSearch}
        >
          <Search size={15} />
        </button>

        <button
          className="icon-button"
          aria-label={t('components.header.theme')}
          aria-pressed={isDark}
          title={t('components.header.theme')}
          onClick={onToggleTheme}
        >
          {isDark ? <Sun size={15} /> : <Moon size={15} />}
        </button>

        {rightDock ? (
          <button
            className={['icon-button', rightDock.open ? 'bg-blue-50 text-blue-600' : ''].join(' ')}
            aria-label={rightDock.label}
            aria-pressed={rightDock.open}
            title={rightDock.label}
            onClick={rightDock.onToggle}
          >
            <PanelRight size={15} />
          </button>
        ) : null}
      </div>
    </header>
  );
}

function headerPillClass(active: boolean): string {
  return [
    'inline-flex h-[29px] items-center gap-1.5 rounded-[8px] border px-2.5 text-[12px] font-medium transition',
    active
      ? 'border-blue-300 bg-blue-50 font-semibold text-blue-600'
      : 'border-transparent bg-surface-raised text-ink-700 hover:bg-surface-muted hover:text-ink-900',
  ].join(' ');
}
