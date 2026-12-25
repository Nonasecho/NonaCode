import { useRef, type KeyboardEvent } from 'react';
import { Bot, CalendarClock, ListChecks, ServerCog, Settings2, Workflow, Wrench } from 'lucide-react';
import {
  SETTINGS_SECTION_ORDER,
  type SettingsSection,
} from '../../domain/settingsNavigation';
import { useI18n } from '../../i18n';

export function SettingsSectionTabs({
  activeSection,
  onChange,
}: {
  activeSection: SettingsSection;
  onChange: (section: SettingsSection) => void;
}) {
  const { t } = useI18n();
  const providerTabRef = useRef<HTMLButtonElement>(null);
  const agentTabRef = useRef<HTMLButtonElement>(null);
  const stageTabRef = useRef<HTMLButtonElement>(null);
  const executionTabRef = useRef<HTMLButtonElement>(null);
  const cronTabRef = useRef<HTMLButtonElement>(null);
  const appTabRef = useRef<HTMLButtonElement>(null);
  const toolsTabRef = useRef<HTMLButtonElement>(null);

  function selectFromKeyboard(event: KeyboardEvent<HTMLButtonElement>, section: SettingsSection) {
    let nextSection: SettingsSection | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const currentIndex = SETTINGS_SECTION_ORDER.indexOf(section);
      const offset = event.key === 'ArrowRight' ? 1 : -1;
      nextSection = SETTINGS_SECTION_ORDER[
        (currentIndex + offset + SETTINGS_SECTION_ORDER.length) % SETTINGS_SECTION_ORDER.length
      ];
    } else if (event.key === 'Home') {
      nextSection = 'providers';
    } else if (event.key === 'End') {
      nextSection = 'tools';
    }
    if (!nextSection) return;
    event.preventDefault();
    onChange(nextSection);
    const nextRef = nextSection === 'providers'
      ? providerTabRef
      : nextSection === 'agents'
        ? agentTabRef
        : nextSection === 'stages'
          ? stageTabRef
          : nextSection === 'execution'
            ? executionTabRef
            : nextSection === 'cron'
              ? cronTabRef
              : nextSection === 'app'
                ? appTabRef
                : toolsTabRef;
    nextRef.current?.focus();
  }

  return (
    <div className="flex h-12 shrink-0 items-center overflow-x-auto border-b border-line-200 bg-surface px-5">
      <div
        className="flex min-w-max items-center gap-1"
        role="tablist"
        aria-label={t('settings.tabs.aria')}
      >
        <button
          type="button"
          role="tab"
          ref={providerTabRef}
          id="settings-tab-providers"
          aria-selected={activeSection === 'providers'}
          aria-controls="settings-panel-providers"
          tabIndex={activeSection === 'providers' ? 0 : -1}
          className={`${primaryTabClass(activeSection === 'providers')} order-1`}
          onClick={() => onChange('providers')}
          onKeyDown={(event) => selectFromKeyboard(event, 'providers')}
        >
          <ServerCog size={13} />
          {t('settings.tabs.providers')}
        </button>

        <span
          aria-hidden="true"
          className="order-2 mx-2 inline-flex items-center gap-1.5 border-l border-line-200 pl-3 text-[10.5px] font-medium text-ink-muted-400"
        >
          {t('settings.tabs.advancedBadge')}
        </span>

        <button
          type="button"
          role="tab"
          ref={agentTabRef}
          id="settings-tab-agents"
          aria-selected={activeSection === 'agents'}
          aria-controls="settings-panel-agents"
          tabIndex={activeSection === 'agents' ? 0 : -1}
          className={`${secondaryTabClass(activeSection === 'agents')} order-3`}
          onClick={() => onChange('agents')}
          onKeyDown={(event) => selectFromKeyboard(event, 'agents')}
        >
          <Bot size={12} />
          {t('settings.tabs.agents')}
        </button>
        <button
          type="button"
          role="tab"
          ref={stageTabRef}
          id="settings-tab-stages"
          aria-selected={activeSection === 'stages'}
          aria-controls="settings-panel-stages"
          tabIndex={activeSection === 'stages' ? 0 : -1}
          className={`${secondaryTabClass(activeSection === 'stages')} order-3`}
          onClick={() => onChange('stages')}
          onKeyDown={(event) => selectFromKeyboard(event, 'stages')}
        >
          <Workflow size={12} />
          {t('settings.tabs.workflow')}
        </button>
        <button
          type="button"
          role="tab"
          ref={executionTabRef}
          id="settings-tab-execution"
          aria-selected={activeSection === 'execution'}
          aria-controls="settings-panel-execution"
          tabIndex={activeSection === 'execution' ? 0 : -1}
          className={`${secondaryTabClass(activeSection === 'execution')} order-3`}
          onClick={() => onChange('execution')}
          onKeyDown={(event) => selectFromKeyboard(event, 'execution')}
        >
          <ListChecks size={12} />
          {t('settings.tabs.execution')}
        </button>
        <button
          type="button"
          role="tab"
          ref={cronTabRef}
          id="settings-tab-cron"
          aria-selected={activeSection === 'cron'}
          aria-controls="settings-panel-cron"
          tabIndex={activeSection === 'cron' ? 0 : -1}
          className={`${secondaryTabClass(activeSection === 'cron')} order-3`}
          onClick={() => onChange('cron')}
          onKeyDown={(event) => selectFromKeyboard(event, 'cron')}
        >
          <CalendarClock size={12} />
          {t('settings.tabs.cron')}
        </button>
        <button
          type="button"
          role="tab"
          ref={appTabRef}
          id="settings-tab-app"
          aria-selected={activeSection === 'app'}
          aria-controls="settings-panel-app"
          tabIndex={activeSection === 'app' ? 0 : -1}
          className={`${primaryTabClass(activeSection === 'app')} order-1`}
          onClick={() => onChange('app')}
          onKeyDown={(event) => selectFromKeyboard(event, 'app')}
        >
          <Settings2 size={13} />
          {t('settings.tabs.app')}
        </button>
        <button
          type="button"
          role="tab"
          ref={toolsTabRef}
          id="settings-tab-tools"
          aria-selected={activeSection === 'tools'}
          aria-controls="settings-panel-tools"
          tabIndex={activeSection === 'tools' ? 0 : -1}
          className={`${primaryTabClass(activeSection === 'tools')} order-1`}
          onClick={() => onChange('tools')}
          onKeyDown={(event) => selectFromKeyboard(event, 'tools')}
        >
          <Wrench size={13} />
          {t('settings.tabs.tools')}
        </button>
      </div>
    </div>
  );
}

function primaryTabClass(active: boolean): string {
  return [
    'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-blue-400',
    active
      ? 'bg-blue-50 text-blue-700 font-semibold shadow-xs'
      : 'text-ink-700 hover:bg-surface-raised hover:text-ink-900',
  ].join(' ');
}

function secondaryTabClass(active: boolean): string {
  return [
    'inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-blue-400',
    active
      ? 'bg-surface-muted text-ink-900 font-semibold shadow-xs'
      : 'text-ink-muted-400 hover:bg-surface-raised hover:text-ink-700',
  ].join(' ');
}
