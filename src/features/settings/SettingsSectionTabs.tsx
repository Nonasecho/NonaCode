import { useRef, type KeyboardEvent } from 'react';
import { ArrowLeft, Bot, CalendarClock, ListChecks, ServerCog, Settings2, Workflow, Wrench } from 'lucide-react';
import {
  SETTINGS_SECTION_ORDER,
  type SettingsSection,
} from '../../domain/settingsNavigation';
import { useI18n } from '../../i18n';

export function SettingsSectionTabs({
  activeSection,
  onChange,
  onBackToChat,
}: {
  activeSection: SettingsSection;
  onChange: (section: SettingsSection) => void;
  onBackToChat?: () => void;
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
    if (
      event.key === 'ArrowLeft'
      || event.key === 'ArrowRight'
      || event.key === 'ArrowUp'
      || event.key === 'ArrowDown'
    ) {
      const currentIndex = SETTINGS_SECTION_ORDER.indexOf(section);
      const offset = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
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
    <aside className="flex shrink-0 flex-col justify-between border-b border-line-200 bg-surface-canvas p-3 md:w-[224px] md:border-r md:border-b-0">
      <div
        className="flex flex-wrap gap-1 md:flex-col"
        role="tablist"
        aria-label={t('settings.tabs.aria')}
      >
        <p className="hidden px-2.5 pb-1 pt-0.5 text-[11px] font-semibold text-ink-muted-400 md:block">
          {t('settings.tabs.commonGroup')}
        </p>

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
          <ServerCog size={14} className="shrink-0" />
          <span className="truncate">{t('settings.tabs.providers')}</span>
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
          <Settings2 size={14} className="shrink-0" />
          <span className="truncate">{t('settings.tabs.app')}</span>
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
          <Wrench size={14} className="shrink-0" />
          <span className="truncate">{t('settings.tabs.tools')}</span>
        </button>

        <div
          aria-hidden="true"
          className="order-2 mx-1 flex items-center text-[11px] font-semibold text-ink-muted-400 md:mx-0 md:mt-4 md:border-t md:border-line-200 md:px-2.5 md:pb-1 md:pt-3"
        >
          {t('settings.tabs.advancedBadge')}
        </div>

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
          <Bot size={13} className="shrink-0" />
          <span className="truncate">{t('settings.tabs.agents')}</span>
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
          <Workflow size={13} className="shrink-0" />
          <span className="truncate">{t('settings.tabs.workflow')}</span>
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
          <ListChecks size={13} className="shrink-0" />
          <span className="truncate">{t('settings.tabs.execution')}</span>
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
          <CalendarClock size={13} className="shrink-0" />
          <span className="truncate">{t('settings.tabs.cron')}</span>
        </button>
      </div>

      {onBackToChat ? (
        <button
          type="button"
          onClick={onBackToChat}
          className="mt-4 hidden h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line-200 bg-surface px-3 text-[12px] font-medium text-ink-700 transition hover:bg-surface-raised hover:text-ink-900 md:inline-flex"
        >
          <ArrowLeft size={13} />
          <span>{t('settings.tabs.backToChat')}</span>
        </button>
      ) : null}
    </aside>
  );
}

function primaryTabClass(active: boolean): string {
  return [
    'inline-flex h-8 items-center gap-2 rounded-lg px-2.5 text-left text-[12.5px] font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-blue-400 md:w-full',
    active
      ? 'bg-blue-50 font-semibold text-blue-600 shadow-xs'
      : 'text-ink-700 hover:bg-surface-raised hover:text-ink-900',
  ].join(' ');
}

function secondaryTabClass(active: boolean): string {
  return [
    'inline-flex h-8 items-center gap-2 rounded-lg px-2.5 text-left text-[12px] font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-blue-400 md:w-full',
    active
      ? 'bg-surface font-semibold text-ink-900 shadow-xs'
      : 'text-ink-muted-500 hover:bg-surface-raised hover:text-ink-800',
  ].join(' ');
}
