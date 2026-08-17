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
        'flex h-10 w-full items-center gap-3 rounded-[8px] px-3 text-left transition',
        active ? 'bg-white font-medium text-slate-950 shadow-sm' : 'hover:bg-white/75',
      ].join(' ')}
      onClick={onClick}
    >
      <Icon size={17} />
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
        'flex h-10 w-10 items-center justify-center rounded-[10px] transition',
        active ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:bg-white hover:text-slate-950',
      ].join(' ')}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <Icon size={18} />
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
    <div className="flex h-7 items-center justify-between px-4 text-[12px] font-medium text-slate-500">
      <div className="flex min-w-0 items-center gap-2">
        <ChevronDown size={14} />
        <span className="truncate">{label}</span>
      </div>
      <div className="flex items-center gap-1">
        {onRefresh ? (
          <button
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-slate-400 hover:bg-white hover:text-slate-700 disabled:cursor-not-allowed disabled:text-slate-300"
            onClick={onRefresh}
            disabled={disabled}
            title={t('shell.workspace.refreshTitle')}
            aria-label={t('shell.workspace.refreshTitle')}
            aria-busy={refreshPending}
          >
            {refreshPending ? <Loader2 className="animate-spin" size={14} /> : <RefreshCw size={14} />}
          </button>
        ) : null}
        {onAdd ? (
          <button
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-slate-400 hover:bg-white hover:text-slate-700 disabled:cursor-not-allowed disabled:text-slate-300"
            onClick={onAdd}
            disabled={disabled}
            title={t('shell.workspace.addTitle')}
            aria-label={t('shell.workspace.addTitle')}
            aria-busy={addPending}
          >
            {addPending ? <Loader2 className="animate-spin" size={14} /> : <FolderPlus size={15} />}
          </button>
        ) : null}
        <span className="min-w-6 rounded-full bg-white px-2 py-0.5 text-center text-[11px] text-slate-500">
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
      className="flex h-[62px] w-full items-center gap-4 rounded-[8px] border border-slate-200 bg-white px-4 text-left outline-none transition hover:border-slate-300 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-sky-300"
      onClick={onClick}
      title={tool.title}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-slate-100 text-slate-600">
        <Icon size={19} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-medium text-slate-800">{tool.title}</span>
        <span className="mt-0.5 block truncate text-[12px] text-slate-500">{tool.subtitle}</span>
      </span>
    </button>
  );
}
