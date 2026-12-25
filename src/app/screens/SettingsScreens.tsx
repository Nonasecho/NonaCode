import type { ComponentProps } from 'react';

import { AgentSettingsView } from '../../features/agent-settings/AgentSettingsView';
import { AppSettingsView } from '../../features/app-settings/AppSettingsView';
import { CronTaskView } from '../../features/cron/CronTaskView';
import { ExecutionCoordinationView } from '../../features/execution-coordination/ExecutionCoordinationView';
import { ProviderModelSettingsView } from '../../features/provider-settings/ProviderModelSettingsView';
import { SettingsSectionTabs } from '../../features/settings/SettingsSectionTabs';
import { StageWorkflowView } from '../../features/stage-workflow/StageWorkflowView';
import { SystemToolsView } from '../../features/system-tools/SystemToolsView';

/**
 * The settings view: the section tabs plus the seven section panels.
 *
 * Extracted from `AppShell` (#1①) so the shell only routes to it. The panels keep the
 * shell's original visibility rules exactly: providers/agents/stages/execution mount and
 * unmount with the section, while cron/app/tools stay mounted and are hidden with CSS so
 * their loaded state survives tab switches.
 */
export function SettingsScreens({
  section,
  onChangeSection,
  onBackToChat,
  providerProps,
  agentProps,
  stageProps,
  executionProps,
  cronTaskState,
  cronRunState,
  appSettingsState,
  systemToolsState,
}: {
  section: ComponentProps<typeof SettingsSectionTabs>['activeSection'];
  onChangeSection: ComponentProps<typeof SettingsSectionTabs>['onChange'];
  onBackToChat?: () => void;
  providerProps: ComponentProps<typeof ProviderModelSettingsView>;
  agentProps: ComponentProps<typeof AgentSettingsView>;
  stageProps: ComponentProps<typeof StageWorkflowView>;
  executionProps: ComponentProps<typeof ExecutionCoordinationView>;
  cronTaskState: Parameters<typeof CronTaskView>[0]['state'];
  cronRunState: Parameters<typeof CronTaskView>[0]['runState'];
  appSettingsState: Parameters<typeof AppSettingsView>[0]['state'];
  systemToolsState: Parameters<typeof SystemToolsView>[0]['state'];
}) {
  return (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
          <SettingsSectionTabs
            activeSection={section}
            onChange={onChangeSection}
            onBackToChat={onBackToChat}
          />
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {section === 'providers' ? (
            <div
              id="settings-panel-providers"
              role="tabpanel"
              aria-labelledby="settings-tab-providers"
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <ProviderModelSettingsView {...providerProps} />
            </div>
          ) : section === 'agents' ? (
            <div
              id="settings-panel-agents"
              role="tabpanel"
              aria-labelledby="settings-tab-agents"
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <AgentSettingsView {...agentProps} />
            </div>
          ) : section === 'stages' ? (
            <div
              id="settings-panel-stages"
              role="tabpanel"
              aria-labelledby="settings-tab-stages"
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <StageWorkflowView {...stageProps} />
            </div>
          ) : section === 'execution' ? (
            <div
              id="settings-panel-execution"
              role="tabpanel"
              aria-labelledby="settings-tab-execution"
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
            <ExecutionCoordinationView {...executionProps} />
            </div>
          ) : null}
          <div
            id="settings-panel-cron"
            role="tabpanel"
            aria-labelledby="settings-tab-cron"
            className={`${section === 'cron' ? 'flex' : 'hidden'} min-h-0 min-w-0 flex-1 flex-col overflow-hidden`}
            hidden={section !== 'cron'}
          >
            <CronTaskView state={cronTaskState} runState={cronRunState} />
          </div>
          <div
            id="settings-panel-app"
            role="tabpanel"
            aria-labelledby="settings-tab-app"
            className={[
              section === 'app' ? 'flex' : 'hidden',
              'min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
            ].join(' ')}
            hidden={section !== 'app'}
          >
            <AppSettingsView state={appSettingsState} />
          </div>
          <div
            id="settings-panel-tools"
            role="tabpanel"
            aria-labelledby="settings-tab-tools"
            className={[
              section === 'tools' ? 'flex' : 'hidden',
              'min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
            ].join(' ')}
            hidden={section !== 'tools'}
          >
            <SystemToolsView state={systemToolsState} />
          </div>
          </div>
        </div>
  );
}
