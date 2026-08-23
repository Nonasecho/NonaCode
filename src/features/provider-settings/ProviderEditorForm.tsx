import type { FormEvent } from 'react';
import { LoaderCircle, Save, Trash2 } from 'lucide-react';
import type { ProviderDefinition } from '../../domain/providerModelSettings';
import { PROVIDER_PROTOCOLS } from '../../domain/providerModelSettings';
import type { ProviderDraft } from '../../domain/providerModelSettingsForm';
import { useI18n } from '../../i18n';
import { Field } from './ProviderSettingsShared';

export interface ProviderEditorFormProps {
  provider: ProviderDefinition;
  draft: ProviderDraft | null;
  error: string | null;
  credential: string;
  credentialError: string | null;
  busy: boolean;
  mutationPending: boolean;
  confirmDelete: boolean;
  onChange: (updater: (current: ProviderDraft | null) => ProviderDraft | null) => void;
  onCredentialChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onRemove: () => void;
}

/**
 * One Provider's configuration for the right-hand editor pane.
 *
 * The API key leads because it is the field a user most often comes here to
 * fill in; name, endpoint, and protocol stay visible beside it so the pane
 * can edit the Provider without a second disclosure.
 */
export function ProviderEditorForm({
  provider,
  draft,
  error,
  credential,
  credentialError,
  busy,
  mutationPending,
  confirmDelete,
  onChange,
  onCredentialChange,
  onSubmit,
  onRemove,
}: ProviderEditorFormProps) {
  const { t } = useI18n();
  const configured = provider.credential.status !== 'missing';
  if (!draft) return null;
  return (
    <form className="space-y-4" aria-label={t('settings.providers.form.aria')} onSubmit={onSubmit}>
      <div className="grid gap-3 lg:grid-cols-2">
        <Field label={t('settings.providers.field.displayName')}>
          <input
            className="settings-input"
            value={draft.displayName}
            onChange={(event) => onChange((current) => current && ({ ...current, displayName: event.target.value }))}
            disabled={busy}
          />
        </Field>
        <Field label={t('settings.providers.field.baseUrl')}>
          <input
            className="settings-input"
            value={draft.baseUrl}
            onChange={(event) => onChange((current) => current && ({ ...current, baseUrl: event.target.value }))}
            disabled={busy}
          />
        </Field>
        <Field label={t('settings.providers.credential.inputAria')}>
            <input
              type="password"
              autoComplete="off"
              className="settings-input"
              aria-label={t('settings.providers.credential.inputAria')}
              value={credential}
              onChange={(event) => onCredentialChange(event.target.value)}
              placeholder={configured
                ? t('settings.providers.credential.keepExisting')
                : t('settings.providers.credential.placeholder')}
              disabled={busy}
            />
        </Field>
        {credentialError ? <p className="mt-1 text-[11px] text-rose-600" role="alert">{credentialError}</p> : null}
        <Field label={t('settings.providers.field.protocol')}>
          <select
            className="settings-input"
            value={draft.protocol}
            onChange={(event) => onChange((current) => current && ({
              ...current,
              protocol: event.target.value as ProviderDraft['protocol'],
            }))}
            disabled={busy}
          >
            {PROVIDER_PROTOCOLS.map((protocol) => <option key={protocol} value={protocol}>{protocol}</option>)}
          </select>
        </Field>
      </div>

      {error ? <p className="text-[11px] text-rose-600" role="alert">{error}</p> : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
        {provider.kind === 'custom' ? (
          <button
            type="button"
            className={[
              'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[11px] font-semibold',
              confirmDelete ? 'bg-rose-600 text-white' : 'border border-rose-200 text-rose-600 hover:bg-rose-50',
            ].join(' ')}
            onClick={onRemove}
            disabled={busy}
          >
            <Trash2 size={13} />
            {t(confirmDelete ? 'settings.providers.delete.confirm' : 'settings.providers.delete.action')}
          </button>
        ) : <span />}
        <button type="submit" className="settings-primary-button" disabled={busy}>
          {mutationPending ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}
          {t('settings.providers.save')}
        </button>
      </div>
    </form>
  );
}
