export type CommandPaletteActionId =
  | 'newChat'
  | 'searchHistory'
  | 'openGit'
  | 'openFiles'
  | 'openTerminal'
  | 'openTasks'
  | 'openSkills'
  | 'openMcp'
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
  { id: 'searchHistory', labelKey: 'components.cmdk.searchHistory' },
  { id: 'openGit', labelKey: 'components.cmdk.openGit' },
  { id: 'openFiles', labelKey: 'components.cmdk.openFiles' },
  { id: 'openTerminal', labelKey: 'components.cmdk.openTerminal' },
  { id: 'openTasks', labelKey: 'components.cmdk.openTasks' },
  { id: 'openSkills', labelKey: 'components.cmdk.openSkills' },
  { id: 'openMcp', labelKey: 'components.cmdk.openMcp' },
  { id: 'openMemory', labelKey: 'components.cmdk.openMemory' },
  { id: 'openSettings', labelKey: 'components.cmdk.openSettings' },
  { id: 'toggleTheme', labelKey: 'components.cmdk.toggleTheme' },
];
