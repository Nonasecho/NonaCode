import { useEffect, useState } from 'react';
import {
  Brain,
  Settings2,
  Terminal,
  X,
} from 'lucide-react';
import type { AppServices } from '../app/createAppServices';
import { MemoryBrowserView } from '../features/memory/MemoryBrowserView';
import { useMemoryBrowserState } from '../features/memory/useMemoryBrowserState';
import { CliAgentsQuickSetupPanel } from '../features/provider-settings/CliAgentsQuickSetupPanel';
import { V4_SETTINGS_TABS, type V4SettingsTabId } from '../features/settings/v4SettingsPresentation';
import type { ProviderModelSettingsSnapshot } from '../domain/providerModelSettings';
import type { AppSettingsState } from '../shared/appSettingsState';
import { useI18n } from '../i18n';
import { SimpleGeneralSettingsPanel } from './SimpleGeneralSettingsPanel';

export interface SettingsModalState {
  open: boolean;
  activeTab: V4SettingsTabId;
  workspacePath: string | null;
  services: AppServices;
  providerSnapshot: ProviderModelSettingsSnapshot | null;
  appSettingsState: AppSettingsState;
}

export interface SettingsModalActions {
  onClose: () => void;
  onSelectTab: (tab: V4SettingsTabId) => void;
  onRefreshProviders: () => Promise<boolean>;
}

export function SettingsModal({
  state,
  actions,
}: {
  state: SettingsModalState;
  actions: SettingsModalActions;
}) {
  const { t } = useI18n();
  const {
    open,
    activeTab,
    workspacePath,
    services,
    providerSnapshot,
    appSettingsState,
  } = state;
  const { onClose, onSelectTab, onRefreshProviders } = actions;

  const [visitedMemory, setVisitedMemory] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (activeTab === 'memory') setVisitedMemory(true);
  }, [activeTab, open]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  const memoryVisible = open && activeTab === 'memory';
  const mountMemory = visitedMemory || memoryVisible;

  const memoryBrowserState = useMemoryBrowserState(
    services.memoryBrowser,
    services.memoryMutation,
    workspacePath,
    memoryVisible,
    services.platform.confirm,
  );

  if (!open && !mountMemory) {
    return null;
  }

  const renderTabIcon = (tabId: V4SettingsTabId) => {
    switch (tabId) {
      case 'cli':
        return <Terminal size={14} className="shrink-0" />;
      case 'app':
        return <Settings2 size={14} className="shrink-0" />;
      case 'memory':
        return <Brain size={14} className="shrink-0" />;
    }
  };

  return (
    <div
      hidden={!open}
      className={
        open
          ? 'fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4 backdrop-blur-[2px]'
          : 'hidden'
      }
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.v4.dialogAria')}
        className="flex h-[min(560px,86vh)] w-[min(780px,94vw)] flex-col overflow-hidden rounded-[14px] border border-line-200 bg-surface shadow-2xl"
      >
        <div className="flex h-[44px] shrink-0 items-center justify-between border-b border-line-200 bg-surface-canvas px-4">
          <div className="flex items-center gap-2">
            <span className="text-[13.5px] font-semibold text-ink-900">
              {t('settings.v4.dialogTitle')}
            </span>
            <kbd className="rounded border border-line-200 bg-surface px-1.5 py-px font-mono text-[10px] text-ink-muted-400">
              Ctrl+,
            </kbd>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="nona-sky-btn inline-flex h-7 items-center rounded-[7px] px-3 text-[11.5px] font-semibold"
            >
              {t('settings.v4.done')}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('settings.v4.close')}
              title={t('settings.v4.close')}
              className="icon-button !h-7 !w-7"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className="flex w-[176px] shrink-0 flex-col border-r border-line-200 bg-surface-canvas p-2.5">
            <nav
              role="tablist"
              aria-label={t('settings.tabs.aria')}
              className="flex flex-col gap-1"
            >
              {V4_SETTINGS_TABS.map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`settings-tab-${tab.id}`}
                    aria-selected={selected}
                    onClick={() => onSelectTab(tab.id)}
                    className={[
                      'flex h-8 items-center gap-2 rounded-[8px] border px-2.5 text-left text-[12px] transition',
                      selected
                        ? 'nona-sky-pill-active font-semibold'
                        : 'border-transparent text-ink-700 hover:bg-surface-raised hover:text-ink-900',
                    ].join(' ')}
                  >
                    {renderTabIcon(tab.id)}
                    <span className="truncate">{t(tab.labelKey)}</span>
                  </button>
                );
              })}
            </nav>
          </aside>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-surface">
            {open && activeTab === 'cli' ? (
              <div
                role="tabpanel"
                aria-labelledby="settings-tab-cli"
                className="flex min-h-0 flex-1 flex-col"
              >
                <CliAgentsQuickSetupPanel
                  service={services.providerModelSettings}
                  snapshot={providerSnapshot}
                  onSettingsChanged={onRefreshProviders}
                />
              </div>
            ) : null}

            {open && activeTab === 'app' ? (
              <div
                role="tabpanel"
                aria-labelledby="settings-tab-app"
                className="flex min-h-0 flex-1 flex-col overflow-y-auto"
              >
                <SimpleGeneralSettingsPanel state={appSettingsState} />
              </div>
            ) : null}

            {mountMemory ? (
              <div
                role="tabpanel"
                aria-labelledby="settings-tab-memory"
                className={memoryVisible ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}
                hidden={!memoryVisible}
              >
                <div className="shrink-0 border-b border-line-200 bg-sky-50/40 px-4 py-2 text-[11.5px] text-ink-700">
                  {t('settings.v4.memoryBanner')}
                </div>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                  <MemoryBrowserView state={memoryBrowserState} />
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
