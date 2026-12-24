import type { QuickAction } from '../domain/capability';
import { CircleHelp } from 'lucide-react';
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
  quickActions,
  onQuickAction,
}: {
  rightCollapsed: boolean;
  quickActions: QuickAction[];
  onQuickAction: (prompt: string) => void;
}) {
  const { t } = useI18n();
  const greetingKey = useGreetingKey();
  return (
    <section
      className={[
        'relative flex min-h-0 flex-1 flex-col items-center justify-center px-6 pb-32 transition-[padding]',
        rightCollapsed ? '' : 'xl:pr-8',
      ].join(' ')}
    >
      <div className="flex flex-col items-center">
        <div className="hero-mark">
          <BrandLogo size="lg" />
        </div>
        <h1 className="mt-5 text-[24px] font-bold tracking-tight text-ink-900">{t(greetingKey)}</h1>
        <p className="mt-2 flex items-center gap-1.5 text-[13px] text-ink-muted-500">
          <CircleHelp size={15} className="text-amber-500" />
          {t('components.welcome.prompt')}
        </p>
      </div>

      <div className="mt-8 grid w-full max-w-[620px] grid-cols-3 gap-2.5">
        {quickActions.map((action) => (
          <QuickActionButton key={action.title} action={action} onClick={() => onQuickAction(action.prompt)} />
        ))}
      </div>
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
      className="flex h-[58px] items-center gap-2.5 rounded-lg border border-line-200 bg-surface px-3 text-left shadow-xs transition hover:border-line-300 hover:shadow-sm"
      onClick={onClick}
    >
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${toneClass}`}>
        <Icon size={16} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-semibold text-ink-800">{action.title}</span>
        <span className="mt-0.5 block truncate text-[11px] text-ink-muted-500">{action.subtitle}</span>
      </span>
    </button>
  );
}
