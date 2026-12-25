import type { QuickAction } from '../domain/capability';
import { ArrowRight, KeyRound, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrandLogo } from './BrandLogo';
import { useI18n } from '../i18n';

function greetingKeyFor(date: Date): string {
  const hour = date.getHours();
  if (hour < 5) return 'components.welcome.greeting.lateNight';
  if (hour < 12) return 'components.welcome.greeting.morning';
  if (hour < 18) return 'components.welcome.greeting.afternoon';
  return 'components.welcome.greeting.evening';
}

function useGreetingKey(): string {
  const [key, setKey] = useState(() => greetingKeyFor(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => setKey(greetingKeyFor(new Date())), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return key;
}

export function WorkspaceWelcome({
  rightCollapsed,
  needsModelSetup = false,
  quickActions,
  onQuickAction,
  onConfigureModels,
}: {
  rightCollapsed: boolean;
  needsModelSetup?: boolean;
  quickActions: QuickAction[];
  onQuickAction: (prompt: string) => void;
  onConfigureModels?: () => void;
}) {
  const { t } = useI18n();
  const greetingKey = useGreetingKey();
  return (
    <section
      className={[
        'relative flex min-h-0 flex-1 flex-col items-center justify-center px-6 pb-36 transition-[padding]',
        rightCollapsed ? '' : 'xl:pr-8',
      ].join(' ')}
    >
      <div className="flex flex-col items-center text-center">
        <div className="hero-mark">
          <BrandLogo size="lg" />
        </div>
        <h1 className="mt-4 text-[26px] font-bold tracking-tight text-ink-900">{t(greetingKey)}</h1>
        <p className="mt-1.5 flex items-center gap-1.5 text-[13.5px] text-ink-muted-500">
          <Sparkles size={14} className="text-blue-500" />
          {t('components.welcome.prompt')}
        </p>
      </div>

      {needsModelSetup && onConfigureModels ? (
        <div className="mt-7 w-full max-w-[540px] rounded-2xl border border-blue-200 bg-blue-50/70 p-4 shadow-xs">
          <div className="flex items-start gap-3.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
              <KeyRound size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[14px] font-semibold text-ink-900">{t('components.welcome.setupTitle')}</h2>
              <p className="mt-1 text-[12px] leading-5 text-ink-muted-600">
                {t('components.welcome.setupDescription')}
              </p>
              <button
                type="button"
                onClick={onConfigureModels}
                className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-[12.5px] font-medium text-white shadow-xs transition hover:bg-blue-700"
              >
                <span>{t('components.welcome.setupCta')}</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {quickActions.length > 0 ? (
        <div className="mt-7 grid w-full max-w-[660px] grid-cols-1 gap-2.5 sm:grid-cols-3">
          {quickActions.map((action) => (
            <QuickActionButton key={action.title} action={action} onClick={() => onQuickAction(action.prompt)} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function QuickActionButton({ action, onClick }: { action: QuickAction; onClick: () => void }) {
  const Icon = action.icon;
  const toneClass = {
    sky: 'bg-blue-50 text-blue-600',
    amber: 'bg-amber-50 text-amber-600',
    emerald: 'bg-emerald-50 text-emerald-600',
  }[action.tone];

  return (
    <button
      type="button"
      className="flex h-[62px] items-center gap-3 rounded-xl border border-line-200 bg-surface px-3.5 text-left shadow-xs transition hover:border-blue-300 hover:shadow-sm"
      onClick={onClick}
    >
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${toneClass}`}>
        <Icon size={16} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-semibold text-ink-800">{action.title}</span>
        <span className="mt-0.5 block truncate text-[11px] text-ink-muted-500">{action.subtitle}</span>
      </span>
    </button>
  );
}
