export type V4SettingsTabId = 'cli' | 'app' | 'memory';

export interface V4SettingsTabSpec {
  id: V4SettingsTabId;
  labelKey: string;
}

export const V4_SETTINGS_TABS: readonly V4SettingsTabSpec[] = [
  { id: 'cli', labelKey: 'settings.v4.tabCli' },
  { id: 'app', labelKey: 'settings.v4.tabApp' },
  { id: 'memory', labelKey: 'settings.v4.tabMemory' },
];

export interface SimplifiedShortcutSpec {
  id: string;
  actionKey: string;
  keys: string;
}

export const SIMPLIFIED_SHORTCUT_SPECS: readonly SimplifiedShortcutSpec[] = [
  { id: 'newChat', actionKey: 'settings.v4.shortcut.newChat', keys: 'Ctrl+N' },
  { id: 'cmdk', actionKey: 'settings.v4.shortcut.cmdk', keys: 'Ctrl+K' },
  { id: 'sidebar', actionKey: 'settings.v4.shortcut.sidebar', keys: 'Ctrl+B' },
  { id: 'inspector', actionKey: 'settings.v4.shortcut.inspector', keys: 'Ctrl+J' },
  { id: 'settings', actionKey: 'settings.v4.shortcut.settings', keys: 'Ctrl+,' },
  { id: 'recall', actionKey: 'settings.v4.shortcut.recall', keys: '↑ / ↓' },
];
