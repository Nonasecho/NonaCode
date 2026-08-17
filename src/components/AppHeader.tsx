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
    <header className="flex h-[84px] shrink-0 items-center justify-between border-b border-transparent px-7">
      <div className="min-w-0 text-[13px] text-slate-500">
        <div className="flex items-center gap-2">
          <span className="font-medium text-slate-800">NonaCode</span>
          <span>/</span>
          <span className="truncate font-medium text-slate-700">{activeWorkspace?.name ?? t('components.header.workspaceLoading')}</span>
        </div>
        <div
          className="mt-1 max-w-[420px] truncate text-[11px] text-slate-400"
          title={activeWorkspace?.path}
        >
          {activeWorkspace?.path ?? t('components.header.pathLoading')}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <div
          className={[
            'mr-2 hidden h-8 items-center gap-2 rounded-full border px-3 text-[12px] xl:flex',
            hasError
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700',
          ].join(' ')}
        >
          <span className={['h-2 w-2 rounded-full', hasError ? 'bg-rose-500' : 'bg-emerald-500'].join(' ')} />
          {statusText}
        </div>
        <button
          className={['icon-button', searchOpen ? 'bg-sky-50 text-sky-700' : ''].join(' ')}
          aria-label={t('components.header.searchHistory')}
          aria-pressed={searchOpen}
          onClick={onSearch}
        >
          <Search size={18} />
        </button>
        <button className="icon-button" aria-label={t('components.header.theme')}>
          <Moon size={18} />
        </button>
        <button
          className={['icon-button', settingsOpen ? 'bg-sky-50 text-sky-700' : ''].join(' ')}
          aria-label={t('components.header.settings')}
          aria-pressed={settingsOpen}
          onClick={onSettings}
        >
          <Settings size={18} />
        </button>
      </div>
    </header>
  );
}
