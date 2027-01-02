import { X } from 'lucide-react';
import { useI18n } from '../../i18n';

/**
 * The shell's transient error banner, extracted from `AppShell` (#1①).
 * Renders nothing when there is no message.
 */
export function ShellNotificationBanner({
  message,
  onDismiss,
}: {
  message: string | null;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  if (!message) return null;

  return (
    <div className="mx-3 mt-1.5 flex items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
      <span className="flex-1">{message}</span>
      <button
        type="button"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] hover:bg-rose-100"
        onClick={onDismiss}
        aria-label={t('shell.notice.closeAria')}
      >
        <X size={13} />
      </button>
    </div>
  );
}
