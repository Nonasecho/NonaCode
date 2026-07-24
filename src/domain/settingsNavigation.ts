export const SETTINGS_SECTION_ORDER = ['providers', 'agents', 'stages', 'execution', 'cron', 'app', 'tools'] as const;

export type SettingsSection = (typeof SETTINGS_SECTION_ORDER)[number];
