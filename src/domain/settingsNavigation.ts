export const SETTINGS_SECTION_ORDER = ['providers', 'agents', 'stages', 'execution', 'cron', 'app'] as const;

export type SettingsSection = (typeof SETTINGS_SECTION_ORDER)[number];
