export const SETTINGS_SECTION_ORDER = ['providers', 'agents', 'stages'] as const;

export type SettingsSection = (typeof SETTINGS_SECTION_ORDER)[number];
