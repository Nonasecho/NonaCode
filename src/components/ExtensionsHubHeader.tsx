import { ArrowLeft, Brain, Sparkles, Zap } from 'lucide-react';
import type { AppView } from '../domain/appView';
import { useI18n } from '../i18n';

export type ExtensionsHubView = Extract<AppView, 'skills' | 'mcp' | 'memory'>;

export function ExtensionsHubHeader({
  activeView,
  onSelectView,
  onBackToWorkbench,
}: {
  activeView: ExtensionsHubView;
  onSelectView: (view: ExtensionsHubView) => void;
  onBackToWorkbench: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="shrink-0 border-b border-line-200 bg-surface-canvas px-5 pt-3">
      <div className="flex items-center justify-between gap-3 pb-2.5">
        <div className="min-w-0">
          <h2 className="truncate text-[14px] font-semibold text-ink-900">
            {t('components.extensions.title')}
          </h2>
          <p className="truncate text-[11.5px] text-ink-muted-500">
            {t('components.extensions.subtitle')}
          </p>
        </div>
        <button
          type="button"
          onClick={onBackToWorkbench}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-line-200 bg-surface px-2.5 text-[11.5px] font-medium text-ink-700 transition hover:bg-surface-raised hover:text-ink-900"
        >
          <ArrowLeft size={13} />
          <span>{t('components.header.backToWorkbench')}</span>
        </button>
      </div>
      <nav
        aria-label={t('components.extensions.tabsAria')}
        className="flex items-center gap-4"
      >
        <ExtensionsTabButton
          icon={Sparkles}
          label={t('components.sidebar.skills')}
          active={activeView === 'skills'}
          onClick={() => onSelectView('skills')}
        />
        <ExtensionsTabButton
          icon={Zap}
          label="MCP"
          active={activeView === 'mcp'}
          onClick={() => onSelectView('mcp')}
        />
        <ExtensionsTabButton
          icon={Brain}
          label={t('components.sidebar.memory')}
          active={activeView === 'memory'}
          onClick={() => onSelectView('memory')}
        />
      </nav>
    </div>
  );
}

function ExtensionsTabButton({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: typeof Sparkles;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={[
        'inline-flex items-center gap-1.5 border-b-2 pb-2.5 pt-1 text-[12px] font-semibold transition',
        active
          ? 'border-blue-600 text-blue-600'
          : 'border-transparent text-ink-muted-500 hover:text-ink-900',
      ].join(' ')}
    >
      <Icon size={13} />
      <span>{label}</span>
    </button>
  );
}
