import { useEffect } from 'react';
import { X } from 'lucide-react';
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

  useEffect(() => {
    if (!confirm) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onResolve(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirm, onResolve]);

  if (!confirm) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('git.confirm.dialogAria')}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onResolve(false);
        }
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-line-200 bg-surface shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-line-200 px-5 py-4">
          <h2 className="text-[15px] font-semibold text-ink-900">{t('git.confirm.title')}</h2>
          <button
            type="button"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] text-ink-muted-500 hover:bg-surface-raised hover:text-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            onClick={() => {
              onResolve(false);
            }}
            aria-label={t('git.confirm.cancelAria')}
            title={t('git.confirm.cancel')}
          >
            <X size={14} />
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
            className="nona-sky-btn inline-flex h-8 items-center justify-center rounded-lg px-3.5 text-[12px] font-semibold"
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
