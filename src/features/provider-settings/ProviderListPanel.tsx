import { Plus, ServerCog, X } from 'lucide-react';
import type { ProviderDefinition } from '../../domain/providerModelSettings';
import { useI18n } from '../../i18n';
import { ProviderStatusDot } from './ProviderSettingsShared';

export interface ProviderListPanelProps {
  providers: ProviderDefinition[];
  selectedProviderId: string | null;
  busy: boolean;
  addingProvider: boolean;
  onSelectProvider: (providerId: string) => void;
  onToggleAdd: () => void;
}

/**
 * Left rail of the Provider settings surface. Selecting a row drives the
 * editor on the right; adding a Provider is a sibling mode, not an in-list
 * accordion, so the page always reads as list + detail.
 */
export function ProviderListPanel({
  providers,
  selectedProviderId,
  busy,
  addingProvider,
  onSelectProvider,
  onToggleAdd,
}: ProviderListPanelProps) {
  const { t } = useI18n();
  return (
    <aside
      className="flex w-full shrink-0 flex-col overflow-hidden rounded-t-[8px] border border-b-0 border-line-200 bg-surface md:w-[230px] md:rounded-l-[8px] md:rounded-tr-none md:border-b md:border-r-0 xl:w-[270px]"
      role="region"
      aria-label={t('settings.providers.list.aria')}
    >
      <div className="flex items-center justify-between border-b border-line-100 px-4 py-3">
        <div className="text-[11px] font-semibold text-ink-muted-500">{t('settings.providers.list.title')}</div>
        <button
          type="button"
          className="icon-button h-8 w-8"
          aria-label={t(addingProvider ? 'settings.providers.add.cancel' : 'settings.providers.add.aria')}
          title={t(addingProvider ? 'settings.providers.add.cancel' : 'settings.providers.add.aria')}
          onClick={onToggleAdd}
          disabled={busy}
        >
          {addingProvider ? <X size={15} /> : <Plus size={15} />}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {providers.map((provider) => {
          const selected = provider.id === selectedProviderId && !addingProvider;
          return (
            <button
              key={provider.id}
              type="button"
              className={[
                'mb-1 flex w-full items-center gap-2 rounded-[8px] px-2 py-2 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-sky-300',
                selected ? 'bg-sky-50' : 'hover:bg-surface-base',
              ].join(' ')}
              aria-pressed={selected}
              aria-label={t('settings.providers.selectAria', { label: provider.displayName })}
              onClick={() => onSelectProvider(provider.id)}
            >
              <span
                className={[
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px]',
                  'bg-accent text-white',
                ].join(' ')}
              >
                <ServerCog size={14} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <ProviderStatusDot status={provider.credential.status} />
                  <span className="truncate text-[12px] font-semibold text-ink-800">{provider.displayName}</span>
                </span>
                <span className="mt-0.5 block truncate text-[10px] text-ink-muted-400">
                  {t(`settings.providers.credential.${provider.credential.status}`)}
                  {' · '}
                  {t('settings.providers.modelCount', { count: provider.models.length })}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
