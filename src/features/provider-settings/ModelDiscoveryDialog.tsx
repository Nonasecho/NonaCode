import { Check, X } from 'lucide-react';
import type { ModelProtocol, ProviderModelDiscoveryCandidate } from '../../domain/providerModelSettings';
import { MODEL_PROTOCOLS } from '../../domain/providerModelSettings';
import { formatModelCapacity } from '../../domain/providerModelSettingsForm';
import { useI18n } from '../../i18n';

export interface ModelDiscoveryDialogProps {
  candidates: ProviderModelDiscoveryCandidate[];
  picked: Set<string>;
  /** Per-candidate protocol choice: '' = not chosen yet (blocks adoption). */
  protocolChoices: Record<string, ModelProtocol | ''>;
  onTogglePicked: (candidateId: string) => void;
  onProtocolChoice: (candidateId: string, protocol: ModelProtocol | '') => void;
  onClose: () => void;
  onAdopt: () => void;
}

export function ModelDiscoveryDialog({
  candidates,
  picked,
  protocolChoices,
  onTogglePicked,
  onProtocolChoice,
  onClose,
  onAdopt,
}: ModelDiscoveryDialogProps) {
  const { t } = useI18n();
  // Adoption requires a protocol on EVERY picked candidate: preselected ones
  // from the catalog can be overridden, unprefilled ones must be chosen by
  // hand, and nothing is copied from other candidates or an old provider
  // protocol.
  const missingProtocol = candidates.some(
    (candidate) => picked.has(candidate.id) && (protocolChoices[candidate.id] ?? '') === '',
  );
  return (
    <div className="absolute inset-4 z-20 flex min-h-0 items-center justify-center rounded-2xl bg-overlay p-4" role="dialog" aria-modal="true" aria-label={t('settings.providers.models.discovery.dialogAria')}>
      <div className="flex max-h-full w-full max-w-[620px] flex-col overflow-hidden rounded-2xl border border-line-200 bg-surface shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-line-200 px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold text-ink-900">{t('settings.providers.models.discovery.title')}</h2>
            <p className="mt-1 text-[11px] text-ink-muted-500">{t('settings.providers.models.discovery.description')}</p>
          </div>
          <button type="button" className="icon-button" aria-label={t('settings.providers.models.discovery.close')} onClick={onClose}><X size={17} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <p className="mb-3 text-[11px] text-ink-muted-500">{t('settings.providers.models.discovery.protocolHint')}</p>
          <div className="space-y-2">
            {candidates.map((candidate) => {
              const chosen = protocolChoices[candidate.id] ?? '';
              const suggestion = candidate.protocolSuggestion;
              return (
                <label key={candidate.id} className="flex cursor-pointer items-center gap-3 rounded-xl border border-line-200 px-3 py-3 hover:bg-surface-base">
                  <input type="checkbox" checked={picked.has(candidate.id)} onChange={() => onTogglePicked(candidate.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block break-all font-mono text-[12px] font-semibold text-ink-800">{candidate.id}</span>
                    {candidate.label && candidate.label !== candidate.id ? <span className="mt-0.5 block text-[11px] text-ink-muted-500">{candidate.label}</span> : null}
                    {suggestion ? (
                      <span className="mt-1 block text-[10px] text-emerald-700">
                        {t('settings.providers.models.discovery.protocolFromCatalog', { source: suggestion.source })}
                      </span>
                    ) : null}
                  </span>
                  {candidate.contextWindow ? (
                    <span className="shrink-0 text-[10px] text-ink-muted-400">{formatModelCapacity(candidate.contextWindow)}</span>
                  ) : null}
                  <span className="shrink-0">
                    <select
                      className="settings-input w-[170px]"
                      aria-label={t('settings.providers.field.protocol')}
                      value={chosen}
                      onChange={(event) => onProtocolChoice(candidate.id, event.target.value as ModelProtocol | '')}
                    >
                      <option value="">{t('settings.providers.field.protocolPlaceholder')}</option>
                      {MODEL_PROTOCOLS.map((protocol) => <option key={protocol} value={protocol}>{protocol}</option>)}
                    </select>
                  </span>
                </label>
              );
            })}
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="settings-secondary-button" onClick={onClose}>{t('settings.providers.cancel')}</button>
            <button type="button" className="settings-primary-button" onClick={onAdopt} disabled={picked.size === 0 || missingProtocol}>
              <Check size={14} />{t('settings.providers.models.discovery.addSelected')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
