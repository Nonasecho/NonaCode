export type V4SettingsTabId = 'cli' | 'app' | 'memory' | 'mcp' | 'tools';

export interface V4SettingsTabSpec {
  id: V4SettingsTabId;
  labelKey: string;
}

export const V4_SETTINGS_TABS: readonly V4SettingsTabSpec[] = [
  { id: 'cli', labelKey: 'settings.v4.tabCli' },
  { id: 'app', labelKey: 'settings.v4.tabApp' },
  { id: 'memory', labelKey: 'settings.v4.tabMemory' },
  { id: 'mcp', labelKey: 'settings.v4.tabMcp' },
  { id: 'tools', labelKey: 'settings.v4.tabTools' },
];
