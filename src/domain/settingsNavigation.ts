export const SETTINGS_SECTION_ORDER = ['providers', 'agents', 'stages', 'execution', 'cron'] as const;

export type SettingsSection = (typeof SETTINGS_SECTION_ORDER)[number];
