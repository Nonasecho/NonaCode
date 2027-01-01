import {
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import type { Workspace } from '../domain/workspace';
import { useI18n } from '../i18n';
import { BrandLogo } from './BrandLogo';

export type RightInspectorTab = 'diff' | 'files';

export interface AppHeaderInspectorState {
  open: boolean;
  label: string;
  gitBranch: string | null;
  gitChangeCount: number;
}

export interface AppHeaderStateProps {
  statusText: string;
  hasError: boolean;
  leftCollapsed: boolean;
  activeWorkspace: Workspace | null;
  effectiveTheme: 'light' | 'dark';
  settingsOpen: boolean;
  inspector: AppHeaderInspectorState;
}

export interface AppHeaderActionsProps {
  onToggleLeftSidebar: () => void;
  onFocusWorkbench: () => void;
  onOpenCommandPalette: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
  onToggleInspector: () => void;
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
    effectiveTheme,
    settingsOpen,
    inspector,
  } = state;
  const {
    onToggleLeftSidebar,
    onFocusWorkbench,
    onOpenCommandPalette,
    onOpenSettings,
    onToggleTheme,
    onToggleInspector,
  } = actions;

  const isDark = effectiveTheme === 'dark';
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
          <span className="max-w-[180px] truncate font-medium text-ink-700" title={activeWorkspace?.path}>
            {activeWorkspace?.name || t('components.header.workspaceLoading')}
          </span>
          {inspector.gitBranch ? (
            <>
              <span aria-hidden="true" className="text-ink-muted-400">/</span>
              <span className="hidden max-w-[180px] truncate font-mono text-[11px] text-ink-muted-500 sm:inline">
                {inspector.gitBranch}
              </span>
            </>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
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
          className="hidden h-[27px] items-center gap-2 rounded-[7px] border border-line-200 bg-surface px-2.5 text-[11.5px] font-medium text-ink-muted-500 transition hover:border-line-300 hover:text-ink-900 sm:inline-flex"
        >
          <Search size={12} />
          <span>{t('components.v4.quickJump')}</span>
          <kbd className="rounded border border-line-200 bg-surface-base px-1 py-px font-mono text-[10px] text-ink-muted-400">
            Ctrl+K
          </kbd>
        </button>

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

        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-line-200" />

        <button
          type="button"
          onClick={onToggleInspector}
          aria-label={inspector.label}
          aria-pressed={inspector.open}
          title={`${inspector.label} (Ctrl+J)`}
          className={[
            'inline-flex h-[27px] items-center gap-1.5 rounded-[7px] border px-2.5 text-[11.5px] font-medium transition',
            inspector.open
              ? 'nona-sky-pill-active font-semibold'
              : 'border-line-200 bg-surface text-ink-700 hover:border-line-300 hover:bg-surface-raised hover:text-ink-900',
          ].join(' ')}
        >
          <PanelRight size={13} className="shrink-0" />
          <span>{t('components.v4.reviewBtn')}</span>
          {inspector.gitChangeCount > 0 ? (
            <span
              aria-hidden="true"
              className="rounded-full bg-sky-500/15 px-1.5 py-px font-mono text-[10px] font-semibold text-sky-700"
            >
              {inspector.gitChangeCount}
            </span>
          ) : null}
        </button>
      </div>
    </header>
  );
}
