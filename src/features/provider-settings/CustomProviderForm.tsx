import type { FormEvent } from 'react';
import { Sparkles } from 'lucide-react';
import { MODEL_PROTOCOLS, type ModelProtocol } from '../../domain/providerModelSettings';
import { type NewProviderDraft } from '../../domain/providerModelSettingsForm';
import { useI18n } from '../../i18n';
import {
  PROVIDER_QUICK_PRESETS,
  type PresetSuggestedModel,
  type ProviderQuickPreset,
} from '../../domain/providerQuickPresets';
import { Field } from './ProviderSettingsShared';

export interface QuickModelSetupBinding {
  activePresetKey: string | null;
  modelId: string;
  protocol: ModelProtocol;
  onSelectPreset: (preset: ProviderQuickPreset) => void;
  onPickSuggestedModel: (model: PresetSuggestedModel) => void;
  onModelIdChange: (value: string) => void;
  onProtocolChange: (value: ModelProtocol) => void;
}

export interface CustomProviderFormProps {
  draft: NewProviderDraft;
  credential: string;
  credentialError: string | null;
  error: string | null;
  busy: boolean;
  quickModel?: QuickModelSetupBinding;
  onChange: (updater: (current: NewProviderDraft) => NewProviderDraft) => void;
  onCredentialChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}

export function CustomProviderForm({
  draft,
  credential,
  credentialError,
  error,
  busy,
  quickModel,
  onChange,
  onCredentialChange,
  onSubmit,
  onCancel,
}: CustomProviderFormProps) {
  const { t } = useI18n();
  const activePreset = quickModel
    ? PROVIDER_QUICK_PRESETS.find((item) => item.key === quickModel.activePresetKey) ?? null
    : null;

  return (
    <form className="space-y-4" aria-label={t('settings.providers.add.formAria')} onSubmit={onSubmit}>
      {quickModel ? (
        <div className="rounded-xl border border-blue-100 bg-blue-50/45 p-3.5">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-800">
            <Sparkles size={13} className="text-blue-600" />
            <span>{t('settings.providers.presets.title')}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-ink-muted-500">{t('settings.providers.presets.subtitle')}</p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {PROVIDER_QUICK_PRESETS.map((preset) => {
              const selected = quickModel.activePresetKey === preset.key;
              return (
                <button
                  key={preset.key}
                  type="button"
                  disabled={busy}
                  onClick={() => quickModel.onSelectPreset(preset)}
                  className={[
                    'inline-flex h-7 items-center rounded-lg border px-2.5 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
                    selected
                      ? 'border-blue-500 bg-blue-600 text-white shadow-xs'
                      : 'border-line-200 bg-surface text-ink-700 hover:border-blue-300 hover:text-blue-700',
                  ].join(' ')}
                >
                  {t(preset.labelKey)}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('settings.providers.field.displayName')}>
          <input
            className="settings-input"
            value={draft.displayName}
            placeholder="DeepSeek / OpenAI"
            onChange={(event) => onChange((current) => ({ ...current, displayName: event.target.value }))}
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
      </div>

      <Field label={t('settings.providers.field.baseUrl')} help={t('settings.providers.field.baseUrlHelp')}>
        <input
          className="settings-input"
          value={draft.baseUrl}
          placeholder={t('settings.providers.field.baseUrlPlaceholder')}
          onChange={(event) => onChange((current) => ({ ...current, baseUrl: event.target.value }))}
          disabled={busy}
        />
      </Field>

      {quickModel ? (
        <div className="rounded-xl border border-line-200 bg-surface-base/60 p-3.5 space-y-3">
          <div className="text-[11.5px] font-semibold text-ink-800">{t('settings.providers.quickModel.title')}</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('settings.providers.quickModel.idLabel')}>
              <input
                className="settings-input"
                value={quickModel.modelId}
                placeholder={t('settings.providers.quickModel.idPlaceholder')}
                onChange={(event) => quickModel.onModelIdChange(event.target.value)}
                disabled={busy}
              />
            </Field>
            <Field label={t('settings.providers.quickModel.protocolAria')}>
              <select
                className="settings-input"
                aria-label={t('settings.providers.quickModel.protocolAria')}
                value={quickModel.protocol}
                onChange={(event) => quickModel.onProtocolChange(event.target.value as ModelProtocol)}
                disabled={busy}
              >
                {MODEL_PROTOCOLS.map((protocol) => (
                  <option key={protocol} value={protocol}>
                    {t(`settings.providers.protocolLabel.${protocol}`)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {activePreset && activePreset.suggestedModels.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10.5px] text-ink-muted-500">{t('settings.providers.quickModel.recommended')}</span>
              {activePreset.suggestedModels.map((model) => (
                <button
                  key={model.id}
                  type="button"
                  disabled={busy}
                  onClick={() => quickModel.onPickSuggestedModel(model)}
                  className={[
                    'rounded-md border px-2 py-0.5 font-mono text-[10.5px] transition',
                    quickModel.modelId === model.id
                      ? 'border-blue-300 bg-blue-50 font-semibold text-blue-700'
                      : 'border-line-200 bg-surface text-ink-muted-600 hover:border-blue-200 hover:text-ink-900',
                  ].join(' ')}
                >
                  {model.id}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {credentialError ? <p className="text-[11px] text-rose-600" role="alert">{credentialError}</p> : null}
      {error ? <p className="text-[11px] text-rose-600" role="alert">{error}</p> : null}
      <div className="flex justify-end gap-2 pt-1">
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
