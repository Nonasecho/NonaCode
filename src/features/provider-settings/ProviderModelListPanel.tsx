import type { FormEvent } from 'react';
import { ChevronDown, Plus, Search } from 'lucide-react';
import type { ModelProtocolSuggestion, ProviderDefinition, ProviderModelSettingsSnapshot } from '../../domain/providerModelSettings';
import { MODEL_PROTOCOLS } from '../../domain/providerModelSettings';
import { formatModelCapacity, type ModelDraft } from '../../domain/providerModelSettingsForm';
import { useI18n } from '../../i18n';
import { Field } from './ProviderSettingsShared';

export interface ProviderModelListPanelState {
  provider: ProviderDefinition;
  snapshot: ProviderModelSettingsSnapshot;
  busy: boolean;
  discoveryPending: boolean;
  discoveryError: string | null;
  editingModelId: string | null;
  modelDraft: ModelDraft;
  modelFormError: string | null;
  /** Catalog prefill for a newly typed model id (null while loading / none). */
  modelProtocolSuggestion: ModelProtocolSuggestion | null;
}

export interface ProviderModelListPanelActions {
  onDiscoverModels: () => void;
  onAddModel: () => void;
  onSetDefault: (modelId: string) => void;
  onToggleModel: (model: ProviderDefinition['models'][number]) => void;
  onEditModel: (model: ProviderDefinition['models'][number]) => void;
  onRemoveModel: (modelId: string) => void;
  onModelDraftChange: (updater: (current: ModelDraft) => ModelDraft) => void;
  /** Fired when the model id input loses focus so the View can query the catalog. */
  onModelIdBlur: () => void;
  onModelSave: (event: FormEvent<HTMLFormElement>) => void;
  onModelCancel: () => void;
}

export interface ProviderModelListPanelProps {
  state: ProviderModelListPanelState;
  actions: ProviderModelListPanelActions;
}

export function ProviderModelListPanel({ state, actions }: ProviderModelListPanelProps) {
  const {
    provider,
    snapshot,
    busy,
    discoveryPending,
    discoveryError,
    editingModelId,
    modelDraft,
    modelFormError,
    modelProtocolSuggestion,
  } = state;
  const {
    onDiscoverModels,
    onAddModel,
    onSetDefault,
    onToggleModel,
    onEditModel,
    onRemoveModel,
    onModelDraftChange,
    onModelIdBlur,
    onModelSave,
    onModelCancel,
  } = actions;
  const { t } = useI18n();
  const creating = !editingModelId;
  return (
    <section className="rounded-2xl border border-line-200 p-5" aria-label={t('settings.providers.models.aria')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-ink-900">{t('settings.providers.models.title')}</h2>
          <p className="mt-1 text-[11px] text-ink-muted-500">{t('settings.providers.models.description')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="settings-secondary-button" onClick={onDiscoverModels} disabled={busy}>
            <Search size={14} />{discoveryPending ? t('settings.providers.models.discovery.loading') : t('settings.providers.models.discovery.action')}
          </button>
          <button type="button" className="settings-secondary-button" onClick={onAddModel} disabled={busy}>
            <Plus size={14} />{t('settings.providers.models.add')}
          </button>
        </div>
      </div>
      {discoveryError ? <p className="mt-3 text-[11px] text-rose-600" role="alert">{discoveryError}</p> : null}
      {provider.models.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-line-200 px-4 py-8 text-center text-[12px] text-ink-muted-400">{t('settings.providers.models.empty')}</div>
      ) : (
        <div className="mt-4 space-y-1.5">
          {provider.models.map((model) => {
            const isDefault = snapshot.defaultModelId === model.id;
            return (
              <div key={model.id} className="flex items-center gap-2 rounded-xl border border-line-200 px-3 py-2">
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="truncate text-[12px] font-semibold text-ink-800">{model.label}</span>
                  {model.label !== model.id ? (
                    <span className="truncate font-mono text-[10px] text-ink-muted-400">{model.id}</span>
                  ) : null}
                  {isDefault ? <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">{t('settings.providers.models.default')}</span> : null}
                  {!model.enabled ? <span className="shrink-0 rounded-full bg-surface-raised px-2 py-0.5 text-[10px] text-ink-muted-500">{t('settings.providers.models.disabled')}</span> : null}
                  <span className="shrink-0 rounded-full bg-sky-50 px-2 py-0.5 font-mono text-[10px] text-sky-700" title={t('settings.providers.field.protocol')}>
                    {model.protocol}
                  </span>
                </span>
                {model.contextWindow ? (
                  <span className="shrink-0 text-[10px] tabular-nums text-ink-muted-500" title={t('settings.providers.models.contextWindow')}>
                    {formatModelCapacity(model.contextWindow)}
                  </span>
                ) : null}
                <span className="flex shrink-0 items-center gap-1.5">
                  {!isDefault && model.enabled ? <button type="button" className="settings-mini-button" onClick={() => onSetDefault(model.id)} disabled={busy}>{t('settings.providers.models.setDefault')}</button> : null}
                  <button type="button" className="settings-mini-button" onClick={() => onToggleModel(model)} disabled={busy}>{t(model.enabled ? 'settings.providers.models.disable' : 'settings.providers.models.enable')}</button>
                  <button type="button" className="settings-mini-button" onClick={() => onEditModel(model)} disabled={busy}>{t('settings.providers.models.edit')}</button>
                  <button type="button" className="settings-mini-button text-rose-600" onClick={() => onRemoveModel(model.id)} disabled={busy} aria-label={t('settings.providers.models.deleteAria', { label: model.label })}>{t('settings.providers.models.delete')}</button>
                </span>
              </div>
            );
          })}
        </div>
      )}
      {editingModelId !== null ? (
        <form className="mt-4 grid gap-3 rounded-xl bg-surface-base p-4 lg:grid-cols-2" aria-label={t(editingModelId ? 'settings.providers.models.editForm' : 'settings.providers.models.addForm')} onSubmit={onModelSave}>
          <Field label={t('settings.providers.field.modelId')}>
            <input className="settings-input font-mono" value={modelDraft.id} onChange={(event) => onModelDraftChange((current) => ({ ...current, id: event.target.value }))} onBlur={onModelIdBlur} disabled={busy || Boolean(editingModelId)} />
          </Field>
          <Field label={t('settings.providers.field.displayName')}>
            <input className="settings-input" value={modelDraft.label} onChange={(event) => onModelDraftChange((current) => ({ ...current, label: event.target.value }))} disabled={busy} />
          </Field>
          {/* The protocol is a required, first-class choice — not an advanced
              setting — because it decides whether the Model can be called at
              all. Prefills from the catalog are visible and overridable. */}
          <Field
            label={t('settings.providers.field.protocol')}
            help={creating && modelProtocolSuggestion
              ? t('settings.providers.field.protocolSuggested', { source: modelProtocolSuggestion.source })
              : undefined}
          >
            <select
              className="settings-input"
              value={modelDraft.protocol}
              onChange={(event) => onModelDraftChange((current) => ({
                ...current,
                protocol: event.target.value as ModelDraft['protocol'],
              }))}
              disabled={busy}
            >
              <option value="" disabled={Boolean(editingModelId)}>
                {t('settings.providers.field.protocolPlaceholder')}
              </option>
              {MODEL_PROTOCOLS.map((protocol) => (
                <option key={protocol} value={protocol}>
                  {t(`settings.providers.protocolLabel.${protocol}`)}
                </option>
              ))}
            </select>
          </Field>
          {/* The description is no longer edited here, but an imported Model may
              carry one — the draft keeps it so saving cannot silently drop it. */}
          <details className="lg:col-span-2 rounded-lg border border-line-200 bg-surface p-3">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-[11px] font-semibold text-ink-muted-600"><ChevronDown size={14} />{t('settings.providers.models.advanced')}</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label={t('settings.providers.models.contextWindow')}>
                <input className="settings-input" inputMode="decimal" value={modelDraft.contextWindow} placeholder="128K" onChange={(event) => onModelDraftChange((current) => ({ ...current, contextWindow: event.target.value }))} disabled={busy} />
              </Field>
              <Field label={t('settings.providers.models.maxTokens')}>
                <input className="settings-input" inputMode="decimal" value={modelDraft.maxTokens} placeholder="16K" onChange={(event) => onModelDraftChange((current) => ({ ...current, maxTokens: event.target.value }))} disabled={busy} />
              </Field>
              {/* Optional sampling defaults (§14.10): empty = the key is never
                  sent and the provider's own default applies. */}
              <Field label={t('settings.providers.models.temperature')}>
                <input className="settings-input" inputMode="decimal" value={modelDraft.temperature} placeholder="0.7" onChange={(event) => onModelDraftChange((current) => ({ ...current, temperature: event.target.value }))} disabled={busy} />
              </Field>
              <Field label={t('settings.providers.models.topP')}>
                <input className="settings-input" inputMode="decimal" value={modelDraft.topP} placeholder="0.95" onChange={(event) => onModelDraftChange((current) => ({ ...current, topP: event.target.value }))} disabled={busy} />
              </Field>
            </div>
          </details>
          <label className="flex items-center gap-2 text-[12px] text-ink-muted-600">
            <input type="checkbox" checked={modelDraft.enabled} onChange={(event) => onModelDraftChange((current) => ({ ...current, enabled: event.target.checked }))} disabled={busy} />
            {t('settings.providers.models.enableModel')}
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="settings-secondary-button" onClick={onModelCancel} disabled={busy}>{t('settings.providers.cancel')}</button>
            <button type="submit" className="settings-primary-button" disabled={busy || modelDraft.protocol === ''}>{t('settings.providers.models.save')}</button>
          </div>
          {modelFormError ? <p className="lg:col-span-2 text-[11px] text-rose-600" role="alert">{modelFormError}</p> : null}
        </form>
      ) : null}
    </section>
  );
}
