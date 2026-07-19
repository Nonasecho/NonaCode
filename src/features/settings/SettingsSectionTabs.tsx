import { useRef, type KeyboardEvent } from 'react';
import { Bot, ServerCog } from 'lucide-react';

export type SettingsSection = 'providers' | 'agents';

export function SettingsSectionTabs({
  activeSection,
  onChange,
}: {
  activeSection: SettingsSection;
  onChange: (section: SettingsSection) => void;
}) {
  const providerTabRef = useRef<HTMLButtonElement>(null);
  const agentTabRef = useRef<HTMLButtonElement>(null);

  function selectFromKeyboard(event: KeyboardEvent<HTMLButtonElement>, section: SettingsSection) {
    let nextSection: SettingsSection | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      nextSection = section === 'providers' ? 'agents' : 'providers';
    } else if (event.key === 'Home') {
      nextSection = 'providers';
    } else if (event.key === 'End') {
      nextSection = 'agents';
    }
    if (!nextSection) return;
    event.preventDefault();
    onChange(nextSection);
    (nextSection === 'providers' ? providerTabRef : agentTabRef).current?.focus();
  }

  return (
    <div className="flex h-12 shrink-0 items-center border-b border-slate-200 bg-white px-6">
      <div className="flex h-9 items-center gap-1 rounded-[8px] bg-slate-100 p-1" role="tablist" aria-label="设置类别">
        <button
          type="button"
          role="tab"
          ref={providerTabRef}
          id="settings-tab-providers"
          aria-selected={activeSection === 'providers'}
          aria-controls="settings-panel-providers"
          tabIndex={activeSection === 'providers' ? 0 : -1}
          className={tabClass(activeSection === 'providers')}
          onClick={() => onChange('providers')}
          onKeyDown={(event) => selectFromKeyboard(event, 'providers')}
        >
          <ServerCog size={14} />
          Provider 与 Model
        </button>
        <button
          type="button"
          role="tab"
          ref={agentTabRef}
          id="settings-tab-agents"
          aria-selected={activeSection === 'agents'}
          aria-controls="settings-panel-agents"
          tabIndex={activeSection === 'agents' ? 0 : -1}
          className={tabClass(activeSection === 'agents')}
          onClick={() => onChange('agents')}
          onKeyDown={(event) => selectFromKeyboard(event, 'agents')}
        >
          <Bot size={14} />
          Agent 与委派
        </button>
      </div>
    </div>
  );
}

function tabClass(active: boolean): string {
  return [
    'inline-flex h-7 items-center gap-1.5 rounded-[6px] px-3 text-[11px] font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-sky-300',
    active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800',
  ].join(' ');
}
