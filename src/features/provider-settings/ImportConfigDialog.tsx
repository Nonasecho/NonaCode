import type { FormEvent } from 'react';
import { AlertTriangle, BadgeCheck, Download, LoaderCircle, X } from 'lucide-react';
import type { ProviderModelImportPending, ProviderModelImportPreview } from '../../domain/providerModelSettings';
import { useI18n } from '../../i18n';
import { ImportCount } from './ProviderSettingsShared';

export interface ImportConfigDialogProps {
  importSource: string;
  importPreview: ProviderModelImportPreview | null;
  importPending: ProviderModelImportPending | null;
  importError: string | null;
  importNotice: string | null;
  onSourceChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onApply: (previewId: string) => void;
  onClose: () => void;
}

export function ImportConfigDialog({
  importSource,
  importPreview,
  importPending,
  importError,
  importNotice,
  onSourceChange,
  onSubmit,
  onApply,
  onClose,
}: ImportConfigDialogProps) {
  const { t } = useI18n();
  return (
    <div className="absolute inset-4 z-20 flex min-h-0 items-center justify-center rounded-2xl bg-overlay p-4" role="dialog" aria-modal="true" aria-label={t('settings.providers.import.dialogAria')}>
      <div className="flex max-h-full w-full max-w-[760px] flex-col overflow-hidden rounded-2xl border border-line-200 bg-surface shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-line-200 px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold text-ink-900">{t('settings.providers.import.title')}</h2>
            <p className="mt-1 text-[11px] text-ink-muted-500">{t('settings.providers.import.description')}</p>
          </div>
          <button type="button" className="icon-button" aria-label={t('settings.providers.import.closeAria')} onClick={onClose} disabled={importPending !== null}><X size={17} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <form onSubmit={onSubmit} aria-label={t('settings.providers.import.formAria')}>
            <label className="block text-[11px] font-semibold text-ink-muted-600" htmlFor="provider-import-source">{t('settings.providers.import.versionJson')}</label>
            <textarea id="provider-import-source" className="mt-2 min-h-[180px] w-full resize-y rounded-xl border border-line-200 bg-surface-base px-3 py-3 font-mono text-[11px] leading-5 text-ink-700 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100" aria-label={t('settings.providers.import.jsonAria')} value={importSource} onChange={(event) => onSourceChange(event.target.value)} placeholder={'{"version":1,"providers":[]}'} disabled={importPending !== null} />
            <div className="mt-3 flex justify-end"><button type="submit" className="settings-primary-button" disabled={!importSource.trim() || importPending !== null}>{importPending === 'preview' ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}{t('settings.providers.import.preview')}</button></div>
          </form>
          {importError ? <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[12px] text-rose-700" role="alert">{importError}</div> : null}
          {importNotice ? <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] text-amber-800" role="status">{importNotice}</div> : null}
          {importPreview ? (
            <section className="mt-5 rounded-2xl border border-line-200 p-4" aria-label={t('settings.providers.import.resultAria')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold text-ink-900">{t('settings.providers.import.resultTitle')}</h3>
                  <p className="mt-1 text-[10px] text-ink-muted-400">{t('settings.providers.import.resultDescription')}</p>
                </div>
                <span className={['rounded-full px-2 py-1 text-[10px] font-semibold', importPreview.canApply ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'].join(' ')}>{importPreview.canApply ? (importPreview.hasChanges ? t('settings.providers.import.status.applyable') : t('settings.providers.import.status.noChanges')) : t('settings.providers.import.status.conflicts')}</span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] text-ink-muted-600 sm:grid-cols-3">
                <ImportCount label={t('settings.providers.import.count.providersCreated')} value={importPreview.counts.providersCreated} />
                <ImportCount label={t('settings.providers.import.count.providersUpdated')} value={importPreview.counts.providersUpdated} />
                <ImportCount label={t('settings.providers.import.count.modelsCreated')} value={importPreview.counts.modelsCreated} />
                <ImportCount label={t('settings.providers.import.count.modelsUpdated')} value={importPreview.counts.modelsUpdated} />
                <ImportCount label={t('settings.providers.import.count.credentialChanges')} value={importPreview.counts.credentialChanges} />
                <ImportCount label={t('settings.providers.import.count.unchanged')} value={importPreview.counts.unchanged} />
              </div>
              {importPreview.clearedRoles.length > 0 ? (
                <div className="mt-4 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="status">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                  <span>{t('settings.providers.import.clearedRolesPreview', { roles: importPreview.clearedRoles.join(', ') })}</span>
                </div>
              ) : null}
              {importPreview.conflicts.length > 0 ? (
                <div className="mt-4 space-y-2" role="alert">
                  {importPreview.conflicts.map((item) => (
                    <div key={`${item.code}-${item.providerId}-${item.modelId}`} className="flex gap-2 rounded-xl bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
                      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                      <span className="min-w-0 break-words">{item.message}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              {importPreview.warnings.length > 0 ? (
                <div className="mt-4 space-y-2">
                  {importPreview.warnings.map((item) => (
                    <div key={`${item.code}-${item.providerId}-${item.modelId}`} className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] text-amber-700">{item.message}</div>
                  ))}
                </div>
              ) : null}
              <div className="mt-4 flex justify-end gap-2">
                <button type="button" className="settings-secondary-button" onClick={onClose} disabled={importPending !== null}>{t('settings.providers.cancel')}</button>
                <button type="button" className="settings-primary-button" onClick={() => onApply(importPreview.id)} disabled={!importPreview.canApply || importPending !== null}>{importPending === 'apply' ? <LoaderCircle size={14} className="animate-spin" /> : <BadgeCheck size={14} />}{importPreview.hasChanges ? t('settings.providers.import.apply') : t('settings.providers.import.confirmNoChanges')}</button>
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
