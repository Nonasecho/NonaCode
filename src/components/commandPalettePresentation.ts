export type CommandPaletteActionId =
  | 'newChat'
  | 'resetCliSession'
  | 'searchHistory'
  | 'openGit'
  | 'openFiles'
  | 'openTerminal'
  | 'openMemory'
  | 'openMcp'
  | 'openSettings'
  | 'toggleTheme';

export interface CommandPaletteActionSpec {
  id: CommandPaletteActionId;
  labelKey: string;
  shortcut?: string;
}

export const COMMAND_PALETTE_ACTIONS: readonly CommandPaletteActionSpec[] = [
  { id: 'newChat', labelKey: 'components.cmdk.newChat', shortcut: 'Ctrl+N' },
  { id: 'resetCliSession', labelKey: 'components.cmdk.resetCliSession' },
  { id: 'searchHistory', labelKey: 'components.cmdk.searchHistory' },
  { id: 'openGit', labelKey: 'components.cmdk.openGit', shortcut: 'Ctrl+J' },
  { id: 'openFiles', labelKey: 'components.cmdk.openFiles' },
  { id: 'openTerminal', labelKey: 'components.cmdk.openTerminal' },
  { id: 'openMemory', labelKey: 'components.cmdk.openMemory' },
  { id: 'openMcp', labelKey: 'components.cmdk.openMcp' },
  { id: 'openSettings', labelKey: 'components.cmdk.openSettings', shortcut: 'Ctrl+,' },
  { id: 'toggleTheme', labelKey: 'components.cmdk.toggleTheme' },
];
