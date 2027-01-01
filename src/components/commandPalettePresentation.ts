export type CommandPaletteActionId =
  | 'newChat'
  | 'resetCliSession'
  | 'openGit'
  | 'openFiles'
  | 'openMemory'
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
  { id: 'openGit', labelKey: 'components.cmdk.openGit', shortcut: 'Ctrl+J' },
  { id: 'openFiles', labelKey: 'components.cmdk.openFiles' },
  { id: 'openMemory', labelKey: 'components.cmdk.openMemory' },
  { id: 'openSettings', labelKey: 'components.cmdk.openSettings', shortcut: 'Ctrl+,' },
  { id: 'toggleTheme', labelKey: 'components.cmdk.toggleTheme' },
];
