import type {
  AppSettingsMutationInput,
  AppSettingsSnapshot,
} from '../domain/appSettings';

export interface AppSettingsService {
  loadSettings(): Promise<AppSettingsSnapshot>;
  mutateSettings(input: AppSettingsMutationInput): Promise<AppSettingsSnapshot>;
}
