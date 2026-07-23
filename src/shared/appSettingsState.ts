import type {
  AppGeneralSettings,
  AppLanguage,
  AppSettingsMutationInput,
  AppSettingsSnapshot,
  AppTheme,
  AppUpdateSnapshot,
} from '../domain/appSettings';

export type AppUpdatePendingAction = 'check' | 'download';

export interface AppSettingsState {
  settingsSnapshot: AppSettingsSnapshot | null;
  updateSnapshot: AppUpdateSnapshot | null;
  settingsLoading: boolean;
  settingsError: string | null;
  showingRetainedSettings: boolean;
  settingsMutationPending: boolean;
  settingsMutationError: string | null;
  settingsMutationRetryAvailable: boolean;
  updateLoading: boolean;
  updateError: string | null;
  showingRetainedUpdate: boolean;
  updatePendingAction: AppUpdatePendingAction | null;
  updateActionError: string | null;
  updateRetryAvailable: boolean;
  feedback: string | null;
  refreshSettings: () => Promise<boolean>;
  refreshUpdate: () => Promise<boolean>;
  mutateSettings: (input: AppSettingsMutationInput) => Promise<boolean>;
  setTheme: (theme: AppTheme) => Promise<boolean>;
  setLanguage: (language: AppLanguage) => Promise<boolean>;
  setGeneralPreference: (key: keyof AppGeneralSettings, enabled: boolean) => Promise<boolean>;
  retrySettingsMutation: () => void;
  checkForUpdates: () => Promise<boolean>;
  downloadUpdate: () => Promise<boolean>;
  retryUpdateAction: () => void;
  clearFeedback: () => void;
  cancelVisibleWork: () => void;
}
