import { BadgeCheck, CircleOff, LoaderCircle, ServerCog, ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ProviderDefinition } from '../../domain/providerModelSettings';
import { useI18n } from '../../i18n';

export function Field({
  label,
  className = '',
  help,
  children,
}: {
  label: string;
  className?: string;
  /** Optional hint rendered OUTSIDE the label so it never pollutes the accessible name. */
  help?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <label className="block text-[11px] font-semibold text-ink-muted-600"><span className="mb-1.5 block">{label}</span>{children}</label>
      {help ? <p className="mt-1 text-[11px] font-normal text-neutral-500">{help}</p> : null}
    </div>
  );
}

export function CredentialIcon({ status }: { status: ProviderDefinition['credential']['status'] }) {
  if (status === 'configured') return <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600"><BadgeCheck size={18} /></span>;
  if (status === 'needs-attention') return <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600"><ShieldAlert size={18} /></span>;
  return <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-surface-raised text-ink-muted-400"><CircleOff size={18} /></span>;
}

/**
 * At-a-glance credential readiness for a list row. Purely decorative: the row
 * spells the same status out in text beside it, so the dot carries no label of
 * its own and stays out of the accessible name.
 */
export function ProviderStatusDot({ status }: { status: ProviderDefinition['credential']['status'] }) {
  const tone = status === 'configured'
    ? 'bg-emerald-500'
    : status === 'needs-attention'
      ? 'bg-amber-500'
      : 'bg-border-strong';
  return <span aria-hidden className={['h-1.5 w-1.5 shrink-0 rounded-full', tone].join(' ')} />;
}

export function ImportCount({ label, value }: { label: string; value: number }) {
  return <div className="rounded-xl bg-surface-base px-3 py-2"><div className="text-[10px] text-ink-muted-400">{label}</div><div className="mt-1 text-[14px] font-semibold text-ink-800">{value}</div></div>;
}

export function LoadingState() {
  const { t } = useI18n();
  return <div className="flex min-h-0 flex-1 items-center justify-center" role="status"><div className="flex items-center gap-2 rounded-xl bg-surface px-4 py-3 text-[12px] text-ink-muted-500 shadow-sm"><LoaderCircle size={16} className="animate-spin" />{t('settings.providers.loading')}</div></div>;
}

export function EmptyState({ onRefresh }: { onRefresh: () => void }) {
  const { t } = useI18n();
  return <div className="flex min-h-0 flex-1 items-center justify-center p-6"><div className="max-w-[360px] rounded-2xl border border-dashed border-line-300 bg-surface px-6 py-8 text-center"><ServerCog size={28} className="mx-auto text-ink-faint" /><h2 className="mt-3 text-[14px] font-semibold text-ink-800">{t('settings.providers.empty.title')}</h2><p className="mt-2 text-[11px] leading-5 text-ink-muted-500">{t('settings.providers.empty.description')}</p><button type="button" className="settings-primary-button mx-auto mt-4" onClick={onRefresh}>{t('settings.providers.empty.reload')}</button></div></div>;
}

import { PROVIDER_QUICK_PRESETS, type ProviderQuickPreset } from '../../domain/providerQuickPresets';

/**
 * Legitimate empty configuration (snapshot loaded, zero Providers): guide the
 * user into adding one with 1-click presets instead of implying a failed load.
 */
export function NoProvidersState({
  busy,
  onAddProvider,
  onImport,
  onSelectPreset,
  children,
}: {
  busy: boolean;
  onAddProvider: () => void;
  onImport: () => void;
  onSelectPreset?: (preset: ProviderQuickPreset) => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-[600px] rounded-2xl border border-line-200 bg-surface px-6 py-7 text-center shadow-xs">
        <ServerCog size={28} className="mx-auto text-blue-600" />
        <h2 className="mt-3 text-[15px] font-semibold text-ink-900">{t('settings.providers.noProviders.title')}</h2>
        <p className="mt-1.5 text-[12px] leading-5 text-ink-muted-500">{t('settings.providers.noProviders.description')}</p>

        {onSelectPreset ? (
          <div className="mt-5 text-left">
            <p className="mb-2 text-[11px] font-semibold text-ink-muted-600">{t('settings.providers.presets.title')}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PROVIDER_QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  disabled={busy}
                  onClick={() => onSelectPreset(preset)}
                  className="flex h-10 items-center justify-center rounded-xl border border-line-200 bg-surface-base px-2.5 text-center text-[11.5px] font-medium text-ink-800 transition hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="truncate">{t(preset.labelKey)}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="mt-5 flex items-center justify-center gap-3">
          <button type="button" className="settings-primary-button" onClick={onAddProvider} disabled={busy}>
            {t('settings.providers.noProviders.action')}
          </button>
          <button
            type="button"
            className="text-[11.5px] font-semibold text-ink-muted-500 underline hover:text-ink-700 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={onImport}
            disabled={busy}
          >
            {t('settings.providers.noProviders.import')}
          </button>
        </div>
        {children ? <div className="mt-4 text-left">{children}</div> : null}
      </div>
    </div>
  );
}


