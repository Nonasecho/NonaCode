import {
  Folder,
  GitBranch,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Search,
  Settings,
  Sun,
  Terminal,
} from 'lucide-react';
import type { Workspace } from '../domain/workspace';
import { useI18n } from '../i18n';
import { BrandLogo } from './BrandLogo';

export type RightInspectorTab = 'diff' | 'files';

export interface AppHeaderInspectorState {
  open: boolean;
  activeTab: RightInspectorTab;
  terminalDrawerOpen: boolean;
  label: string;
  gitBranch: string | null;
  gitChangeCount: number;
  runningJobCount: number;
}

export interface AppHeaderStateProps {
  statusText: string;
  hasError: boolean;
  leftCollapsed: boolean;
  activeWorkspace: Workspace | null;
  activeTitle: string | null;
  effectiveTheme: 'light' | 'dark';
  searchOpen: boolean;
  settingsOpen: boolean;
  inspector: AppHeaderInspectorState;
}

export interface AppHeaderActionsProps {
  onToggleLeftSidebar: () => void;
  onFocusWorkbench: () => void;
  onOpenCommandPalette: () => void;
  onSearch: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
  onToggleInspector: () => void;
  onOpenInspectorTab: (tab: RightInspectorTab) => void;
  onOpenTerminalDrawer: () => void;
}

export function AppHeader({
  state,
  actions,
}: {
  state: AppHeaderStateProps;
  actions: AppHeaderActionsProps;
}) {
  const { t } = useI18n();
  const {
    statusText,
    hasError,
    leftCollapsed,
    activeWorkspace,
    activeTitle,
    effectiveTheme,
    searchOpen,
    settingsOpen,
    inspector,
  } = state;
  const {
    onToggleLeftSidebar,
    onFocusWorkbench,
    onOpenCommandPalette,
    onSearch,
    onOpenSettings,
    onToggleTheme,
    onToggleInspector,
    onOpenInspectorTab,
    onOpenTerminalDrawer,
  } = actions;

  const isDark = effectiveTheme === 'dark';
  const diffActive = inspector.open && inspector.activeTab === 'diff';
  const filesActive = inspector.open && inspector.activeTab === 'files';
  const terminalActive = inspector.open && inspector.terminalDrawerOpen;
  const sidebarToggleLabel = leftCollapsed
    ? t('components.sidebar.expand')
    : t('components.sidebar.collapse');

  return (
    <header className="flex h-[43px] shrink-0 select-none items-center justify-between gap-3 border-b border-line-200 bg-surface-canvas px-3">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          className="icon-button !h-7 !w-7"
          onClick={onToggleLeftSidebar}
          aria-label={sidebarToggleLabel}
          title={`${sidebarToggleLabel} (Ctrl+B)`}
        >
          {leftCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>

        <button
          type="button"
          onClick={onFocusWorkbench}
          className="flex shrink-0 items-center gap-2 rounded-md px-1 py-0.5 text-left transition hover:bg-surface-raised"
        >
          <BrandLogo size="sm" />
          <span className="text-[13px] font-bold tracking-tight text-ink-900">NonaCode</span>
        </button>

        <span aria-hidden="true" className="h-3.5 w-px bg-line-200" />

        <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-ink-muted-500">
          <span className="max-w-[160px] truncate font-medium text-ink-700" title={activeWorkspace?.path}>
            {activeWorkspace?.name || t('components.header.workspaceLoading')}
          </span>
          {inspector.gitBranch ? (
            <>
              <span aria-hidden="true" className="text-ink-muted-400">/</span>
              <button
                type="button"
                onClick={() => onOpenInspectorTab('diff')}
                className="hidden h-[22px] max-w-[170px] items-center gap-1 rounded-[6px] border border-line-200 bg-surface px-1.5 font-mono text-[11px] text-ink-700 transition hover:border-line-300 hover:text-ink-900 sm:inline-flex"
              >
                <GitBranch size={11} className="shrink-0 text-sky-600" />
                <span className="truncate">{inspector.gitBranch}</span>
              </button>
            </>
          ) : null}
          {activeTitle ? (
            <>
              <span aria-hidden="true" className="hidden text-ink-muted-400 md:inline">·</span>
              <span className="hidden max-w-[240px] truncate text-[12px] text-ink-muted-500 md:inline">
                {activeTitle}
              </span>
            </>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {hasError ? (
          <div className="mr-1 hidden h-6 items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-medium text-rose-700 lg:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
            {statusText}
          </div>
        ) : (
          <span className="sr-only" role="status">{statusText}</span>
        )}

        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label={t('components.header.commandPalette')}
          title={`${t('components.header.commandPalette')} (Ctrl+K)`}
          className="hidden h-[27px] items-center gap-2 rounded-[7px] border border-line-200 bg-surface px-2.5 text-[11.5px] font-medium text-ink-muted-500 transition hover:border-line-300 hover:text-ink-900 md:inline-flex"
        >
          <Search size={12} />
          <span>{t('components.v4.quickJump')}</span>
          <kbd className="rounded border border-line-200 bg-surface-base px-1 py-px font-mono text-[10px] text-ink-muted-400">
            Ctrl+K
          </kbd>
        </button>

        <button
          type="button"
          className={['icon-button !h-7 !w-7', searchOpen ? 'nona-sky-pill-active border' : ''].join(' ')}
          aria-label={t('components.header.searchHistory')}
          aria-pressed={searchOpen}
          title={t('components.header.searchHistory')}
          onClick={onSearch}
        >
          <Search size={14} />
        </button>

        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-line-200" />

        <button
          type="button"
          onClick={() => onOpenInspectorTab('diff')}
          aria-pressed={diffActive}
          className={headerPillClass(diffActive)}
        >
          <GitBranch size={12} className="shrink-0" />
          <span>{t('components.header.changes')}</span>
          {inspector.gitChangeCount > 0 ? (
            <span
              aria-hidden="true"
              className="rounded-full bg-sky-500/15 px-1.5 py-px font-mono text-[10px] font-semibold text-sky-700"
            >
              {inspector.gitChangeCount}
            </span>
          ) : null}
        </button>

        <button
          type="button"
          onClick={() => onOpenInspectorTab('files')}
          aria-pressed={filesActive}
          className={headerPillClass(filesActive)}
        >
          <Folder size={12} className="shrink-0" />
          <span>{t('components.sidebar.files')}</span>
        </button>

        <button
          type="button"
          onClick={onOpenTerminalDrawer}
          aria-pressed={terminalActive}
          className={headerPillClass(terminalActive)}
        >
          <span
            aria-hidden="true"
            className={[
              'h-1.5 w-1.5 shrink-0 rounded-full',
              inspector.runningJobCount > 0 ? 'bg-emerald-500' : 'bg-ink-muted-400/60',
            ].join(' ')}
          />
          <Terminal size={12} className="hidden shrink-0 sm:inline-block" />
          <span>{t('components.header.terminal')}</span>
        </button>

        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-line-200" />

        <button
          type="button"
          className={['icon-button !h-7 !w-7', settingsOpen ? 'nona-sky-pill-active border' : ''].join(' ')}
          aria-label={t('components.header.settings')}
          aria-pressed={settingsOpen}
          title={`${t('components.header.settings')} (Ctrl+,)`}
          onClick={onOpenSettings}
        >
          <Settings size={14} />
        </button>

        <button
          type="button"
          className="icon-button !h-7 !w-7"
          aria-label={t('components.header.theme')}
          aria-pressed={isDark}
          title={t('components.header.theme')}
          onClick={onToggleTheme}
        >
          {isDark ? <Sun size={14} /> : <Moon size={14} />}
        </button>

        <button
          type="button"
          className={['icon-button !h-7 !w-7', inspector.open ? 'nona-sky-pill-active border' : ''].join(' ')}
          aria-label={inspector.label}
          aria-pressed={inspector.open}
          title={`${inspector.label} (Ctrl+J)`}
          onClick={onToggleInspector}
        >
          <PanelRight size={14} />
        </button>
      </div>
    </header>
  );
}

function headerPillClass(active: boolean): string {
  return [
    'inline-flex h-[27px] items-center gap-1.5 rounded-[7px] border px-2 text-[11.5px] font-medium transition',
    active
      ? 'nona-sky-pill-active font-semibold'
      : 'border-transparent bg-surface text-ink-700 hover:border-line-200 hover:bg-surface-raised hover:text-ink-900',
  ].join(' ');
}
