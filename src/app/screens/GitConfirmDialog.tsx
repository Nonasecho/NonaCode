import { useI18n } from '../../i18n';

/**
 * Modal confirmation for a remote Git operation, extracted from `AppShell` (#1①).
 * Renders nothing while no confirmation is pending, so the shell can mount it
 * unconditionally.
 */
export function GitConfirmDialog({
  confirm,
  onResolve,
}: {
  confirm: { message: string } | null;
  onResolve: (confirmed: boolean) => void;
}) {
  const { t } = useI18n();
  if (!confirm) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('git.confirm.dialogAria')}
    >
      <div className="w-full max-w-md overflow-hidden rounded-[8px] border border-line-200 bg-surface shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-line-200 px-5 py-4">
          <h2 className="text-[15px] font-semibold text-ink-900">{t('git.confirm.title')}</h2>
          <button
            type="button"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] text-ink-muted-500 hover:bg-surface-raised hover:text-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            onClick={() => {
              onResolve(false);
            }}
            aria-label={t('git.confirm.cancelAria')}
            title={t('git.confirm.cancel')}
          >
            ×
          </button>
        </div>
        <div className="px-5 py-4 text-[12px] leading-5 text-ink-muted-600">
          {confirm.message}
        </div>
        <div className="flex justify-end gap-2 border-t border-line-200 px-5 py-4">
          <button
            type="button"
            className="settings-secondary-button"
            onClick={() => {
              onResolve(false);
            }}
          >
            {t('git.confirm.cancel')}
          </button>
          <button
            type="button"
            className="settings-primary-button"
            onClick={() => {
              onResolve(true);
            }}
          >
            {t('git.confirm.ok')}
          </button>
        </div>
      </div>
    </div>
  );
}
