import type { Workspace } from '../domain/workspace';
import { Search, Settings, Moon } from 'lucide-react';
import { useI18n } from '../i18n';

export function AppHeader({
  statusText,
  hasError,
  activeWorkspace,
  searchOpen,
  settingsOpen,
  onSearch,
  onSettings,
}: {
  statusText: string;
  hasError: boolean;
  activeWorkspace: Workspace | null;
  searchOpen: boolean;
  settingsOpen: boolean;
  onSearch: () => void;
  onSettings: () => void;
}) {
  const { t } = useI18n();
  return (
    <header className="flex h-[52px] shrink-0 items-center justify-between border-b border-line-200 bg-surface px-5">
      <div className="flex min-w-0 items-center gap-2 text-[12px] text-ink-muted-500">
        <span className="font-semibold text-ink-800">NonaCode</span>
        <span className="text-ink-faint">/</span>
        <span className="truncate font-medium text-ink-700">{activeWorkspace?.name ?? t('components.header.workspaceLoading')}</span>
        {activeWorkspace?.path ? (
          <span
            className="hidden max-w-[280px] truncate text-[11px] font-mono text-ink-muted-400 lg:inline-block"
            title={activeWorkspace.path}
          >
            ({activeWorkspace.path})
          </span>
        ) : null}
      </div>

      <div className="flex items-center gap-2">
        <div
          className={[
            'mr-1 hidden h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium sm:flex',
            hasError
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700',
          ].join(' ')}
        >
          <span className={['h-1.5 w-1.5 rounded-full', hasError ? 'bg-rose-500' : 'bg-emerald-500'].join(' ')} />
          {statusText}
        </div>
        <button
          className={['icon-button', searchOpen ? 'bg-blue-50 text-blue-600' : ''].join(' ')}
          aria-label={t('components.header.searchHistory')}
          aria-pressed={searchOpen}
          onClick={onSearch}
        >
          <Search size={16} />
        </button>
        <button className="icon-button" aria-label={t('components.header.theme')}>
          <Moon size={16} />
        </button>
        <button
          className={['icon-button', settingsOpen ? 'bg-blue-50 text-blue-600' : ''].join(' ')}
          aria-label={t('components.header.settings')}
          aria-pressed={settingsOpen}
          onClick={onSettings}
        >
          <Settings size={16} />
        </button>
      </div>
    </header>
  );
}
