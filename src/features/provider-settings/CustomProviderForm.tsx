import type { FormEvent } from 'react';
import { PROVIDER_PROTOCOLS } from '../../domain/providerModelSettings';
import { type NewProviderDraft } from '../../domain/providerModelSettingsForm';
import { useI18n } from '../../i18n';
import { Field } from './ProviderSettingsShared';

export interface CustomProviderFormProps {
  draft: NewProviderDraft;
  credential: string;
  credentialError: string | null;
  error: string | null;
  busy: boolean;
  onChange: (updater: (current: NewProviderDraft) => NewProviderDraft) => void;
  onCredentialChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}

/**
 * Create card for a Provider. It asks only for what the user actually knows —
 * a name, an endpoint, a protocol, and (optionally) an API key up front — and
 * derives the identifier from the name behind the scenes, without asking the
 * user to think about it.
 */
export function CustomProviderForm({
  draft,
  credential,
  credentialError,
  error,
  busy,
  onChange,
  onCredentialChange,
  onSubmit,
  onCancel,
}: CustomProviderFormProps) {
  const { t } = useI18n();
  return (
    <form className="space-y-3" aria-label={t('settings.providers.add.formAria')} onSubmit={onSubmit}>
      <Field label={t('settings.providers.field.displayName')}>
        <input
          className="settings-input"
          value={draft.displayName}
          placeholder="Anthropic"
          onChange={(event) => onChange((current) => ({ ...current, displayName: event.target.value }))}
          disabled={busy}
        />
      </Field>
      <Field label={t('settings.providers.field.baseUrl')}>
        <input
          className="settings-input"
          value={draft.baseUrl}
          placeholder={t('settings.providers.field.baseUrlPlaceholder')}
          onChange={(event) => onChange((current) => ({ ...current, baseUrl: event.target.value }))}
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
          placeholder={t('settings.providers.credential.placeholder')}
          disabled={busy}
        />
      </Field>
      {credentialError ? <p className="text-[11px] text-rose-600" role="alert">{credentialError}</p> : null}
      <Field label={t('settings.providers.field.protocol')}>
        <select
          className="settings-input"
          value={draft.protocol}
          onChange={(event) => onChange((current) => ({
            ...current,
            protocol: event.target.value as NewProviderDraft['protocol'],
          }))}
          disabled={busy}
        >
          {PROVIDER_PROTOCOLS.map((protocol) => <option key={protocol} value={protocol}>{protocol}</option>)}
        </select>
      </Field>
      {error ? <p className="text-[11px] text-rose-600" role="alert">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <button type="button" className="settings-secondary-button" onClick={onCancel} disabled={busy}>
          {t('settings.providers.cancel')}
        </button>
        <button type="submit" className="settings-primary-button" disabled={busy}>
          {t('settings.providers.create')}
        </button>
      </div>
    </form>
  );
}
