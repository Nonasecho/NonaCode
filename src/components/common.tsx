import type { LucideIcon } from 'lucide-react';
import { ChevronDown, FolderPlus, Loader2, RefreshCw } from 'lucide-react';
import { useI18n } from '../i18n';

export function SidebarButton({
  icon: Icon,
  label,
  active = false,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      className={[
        'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[12.5px] font-medium transition',
        active
          ? 'bg-blue-50 font-semibold text-blue-600 shadow-xs'
          : 'text-ink-muted-600 hover:bg-surface-raised hover:text-ink-900',
      ].join(' ')}
      onClick={onClick}
    >
      <Icon size={16} className={active ? 'text-blue-600' : 'text-ink-muted-400'} />
      <span>{label}</span>
    </button>
  );
}

export function RailButton({
  icon: Icon,
  label,
  active = false,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      className={[
        'flex h-9 w-9 items-center justify-center rounded-lg transition',
        active ? 'bg-blue-50 text-blue-600 shadow-xs' : 'text-ink-muted-500 hover:bg-surface-raised hover:text-ink-900',
      ].join(' ')}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <Icon size={17} />
    </button>
  );
}

export function SectionTitle({
  label,
  count,
  addPending = false,
  refreshPending = false,
  disabled = false,
  onAdd,
  onRefresh,
}: {
  label: string;
  count: number;
  addPending?: boolean;
  refreshPending?: boolean;
  disabled?: boolean;
  onAdd?: () => void;
  onRefresh?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex h-6 items-center justify-between px-3 text-[11px] font-semibold text-ink-muted-400 uppercase tracking-wider">
      <div className="flex min-w-0 items-center gap-1.5">
        <ChevronDown size={13} />
        <span className="truncate">{label}</span>
      </div>
      <div className="flex items-center gap-1">
        {onRefresh ? (
          <button
            className="flex h-6 w-6 items-center justify-center rounded text-ink-muted-400 hover:bg-surface hover:text-ink-700 disabled:cursor-not-allowed disabled:text-ink-faint"
            onClick={onRefresh}
            disabled={disabled}
            title={t('shell.workspace.refreshTitle')}
            aria-label={t('shell.workspace.refreshTitle')}
            aria-busy={refreshPending}
          >
            {refreshPending ? <Loader2 className="animate-spin" size={12} /> : <RefreshCw size={12} />}
          </button>
        ) : null}
        {onAdd ? (
          <button
            className="flex h-6 w-6 items-center justify-center rounded text-ink-muted-400 hover:bg-surface hover:text-ink-700 disabled:cursor-not-allowed disabled:text-ink-faint"
            onClick={onAdd}
            disabled={disabled}
            title={t('shell.workspace.addTitle')}
            aria-label={t('shell.workspace.addTitle')}
            aria-busy={addPending}
          >
            {addPending ? <Loader2 className="animate-spin" size={12} /> : <FolderPlus size={13} />}
          </button>
        ) : null}
        <span className="min-w-5 rounded-full bg-surface-block-70 px-1.5 py-0.5 text-center text-[10px] font-medium text-ink-muted-600">
          {count}
        </span>
      </div>
    </div>
  );
}

export function ToolActionButton({
  tool,
  onClick,
}: {
  tool: import('../domain/capability').ToolAction;
  onClick?: () => void;
}) {
  const Icon = tool.icon;

  return (
    <button
      type="button"
      className="flex h-[62px] w-full items-center gap-4 rounded-[8px] border border-line-200 bg-surface px-4 text-left outline-none transition hover:border-line-300 hover:bg-surface-base focus-visible:ring-2 focus-visible:ring-sky-300"
      onClick={onClick}
      title={tool.title}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-surface-raised text-ink-muted-600">
        <Icon size={19} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-medium text-ink-800">{tool.title}</span>
        <span className="mt-0.5 block truncate text-[12px] text-ink-muted-500">{tool.subtitle}</span>
      </span>
    </button>
  );
}
