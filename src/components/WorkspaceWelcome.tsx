import type { QuickAction } from '../domain/capability';
import { CircleHelp, Code2 } from 'lucide-react';
import { useEffect, useState } from 'react';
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
        'relative flex min-h-0 flex-1 flex-col items-center justify-center px-8 pb-40 transition-[padding]',
        rightCollapsed ? '' : 'xl:pr-10',
      ].join(' ')}
    >
      <div className="flex flex-col items-center">
        <div className="hero-mark">
          <Code2 size={34} strokeWidth={2.2} />
        </div>
        <h1 className="mt-7 text-[28px] font-semibold tracking-normal text-slate-900">{t(greetingKey)}</h1>
        <p className="mt-3 flex items-center gap-2 text-[14px] text-slate-500">
          <CircleHelp size={16} className="text-amber-500" />
          {t('components.welcome.prompt')}
        </p>
      </div>

      <div className="mt-10 grid w-full max-w-[608px] grid-cols-3 gap-3">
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
    sky: 'bg-sky-100 text-sky-600',
    amber: 'bg-amber-100 text-amber-600',
    emerald: 'bg-emerald-100 text-emerald-600',
  }[action.tone];

  return (
    <button
      className="flex h-[64px] items-center gap-3 rounded-[8px] border border-slate-200 bg-white px-4 text-left shadow-sm transition hover:border-slate-300 hover:shadow-md"
      onClick={onClick}
    >
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] ${toneClass}`}>
        <Icon size={18} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-medium text-slate-800">{action.title}</span>
        <span className="mt-0.5 block truncate text-[12px] text-slate-500">{action.subtitle}</span>
      </span>
    </button>
  );
}
