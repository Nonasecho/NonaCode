import type { Workspace } from '../domain/workspace';
import { Moon, PanelRight, Search, Settings, Sun } from 'lucide-react';
import { useI18n } from '../i18n';

export function AppHeader({
  statusText,
  hasError,
  activeWorkspace,
  activeTitle,
  effectiveTheme = 'light',
  searchOpen,
  settingsOpen,
  rightDockToggle,
  onSearch,
  onToggleTheme,
  onSettings,
}: {
  statusText: string;
  hasError: boolean;
  activeWorkspace: Workspace | null;
  activeTitle?: string | null;
  effectiveTheme?: 'light' | 'dark';
  searchOpen: boolean;
  settingsOpen: boolean;
  rightDockToggle?: { open: boolean; label: string; onToggle: () => void } | null;
  onSearch: () => void;
  onToggleTheme?: () => void;
  onSettings: () => void;
}) {
  const { t } = useI18n();
  const isDark = effectiveTheme === 'dark';
  return (
    <header className="flex h-[48px] shrink-0 items-center justify-between border-b border-line-200 bg-surface px-4">
      <div className="flex min-w-0 items-center gap-2 text-[12px] text-ink-muted-500">
        <span className="truncate font-semibold text-ink-800">
          {activeWorkspace?.name ?? t('components.header.workspaceLoading')}
        </span>
        {activeTitle ? (
          <>
            <span className="text-ink-faint">/</span>
            <span className="max-w-[320px] truncate font-medium text-ink-700">{activeTitle}</span>
          </>
        ) : activeWorkspace?.path ? (
          <span
            className="hidden max-w-[280px] truncate text-[11px] font-mono text-ink-muted-400 lg:inline-block"
            title={activeWorkspace.path}
          >
            ({activeWorkspace.path})
          </span>
        ) : null}
      </div>

      <div className="flex items-center gap-1.5">
        {hasError ? (
          <div className="mr-1 hidden h-6 items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-medium text-rose-700 sm:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
            {statusText}
          </div>
        ) : (
          <span className="sr-only" role="status">{statusText}</span>
        )}
        <button
          className={['icon-button', searchOpen ? 'bg-blue-50 text-blue-600' : ''].join(' ')}
          aria-label={t('components.header.searchHistory')}
          aria-pressed={searchOpen}
          onClick={onSearch}
        >
          <Search size={15} />
        </button>
        <button
          className="icon-button"
          aria-label={t('components.header.theme')}
          aria-pressed={isDark}
          onClick={onToggleTheme}
        >
          {isDark ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        {rightDockToggle ? (
          <button
            className={['icon-button', rightDockToggle.open ? 'bg-blue-50 text-blue-600' : ''].join(' ')}
            aria-label={rightDockToggle.label}
            aria-pressed={rightDockToggle.open}
            title={rightDockToggle.label}
            onClick={rightDockToggle.onToggle}
          >
            <PanelRight size={15} />
          </button>
        ) : null}
        <button
          className={['icon-button', settingsOpen ? 'bg-blue-50 text-blue-600' : ''].join(' ')}
          aria-label={t('components.header.settings')}
          aria-pressed={settingsOpen}
          onClick={onSettings}
        >
          <Settings size={15} />
        </button>
      </div>
    </header>
  );
}

