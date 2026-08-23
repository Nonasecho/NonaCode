import { Check, X } from 'lucide-react';
import type { ProviderModelDiscoveryCandidate } from '../../domain/providerModelSettings';
import { formatModelCapacity } from '../../domain/providerModelSettingsForm';
import { useI18n } from '../../i18n';

export interface ModelDiscoveryDialogProps {
  candidates: ProviderModelDiscoveryCandidate[];
  picked: Set<string>;
  onTogglePicked: (candidateId: string) => void;
  onClose: () => void;
  onAdopt: () => void;
}

export function ModelDiscoveryDialog({ candidates, picked, onTogglePicked, onClose, onAdopt }: ModelDiscoveryDialogProps) {
  const { t } = useI18n();
  return (
    <div className="absolute inset-4 z-20 flex min-h-0 items-center justify-center rounded-2xl bg-slate-950/25 p-4" role="dialog" aria-modal="true" aria-label={t('settings.providers.models.discovery.dialogAria')}>
      <div className="flex max-h-full w-full max-w-[620px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold text-slate-900">{t('settings.providers.models.discovery.title')}</h2>
            <p className="mt-1 text-[11px] text-slate-500">{t('settings.providers.models.discovery.description')}</p>
          </div>
          <button type="button" className="icon-button" aria-label={t('settings.providers.models.discovery.close')} onClick={onClose}><X size={17} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <div className="space-y-2">
            {candidates.map((candidate) => (
              <label key={candidate.id} className="flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200 px-3 py-3 hover:bg-slate-50">
                <input type="checkbox" checked={picked.has(candidate.id)} onChange={() => onTogglePicked(candidate.id)} />
                <span className="min-w-0 flex-1">
                  <span className="block break-all font-mono text-[12px] font-semibold text-slate-800">{candidate.id}</span>
                  {candidate.label && candidate.label !== candidate.id ? <span className="mt-0.5 block text-[11px] text-slate-500">{candidate.label}</span> : null}
                </span>
                <span className="shrink-0 text-[10px] text-slate-400">{candidate.contextWindow ? formatModelCapacity(candidate.contextWindow) : ''}</span>
              </label>
            ))}
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="settings-secondary-button" onClick={onClose}>{t('settings.providers.cancel')}</button>
            <button type="button" className="settings-primary-button" onClick={onAdopt} disabled={picked.size === 0}><Check size={14} />{t('settings.providers.models.discovery.addSelected')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
