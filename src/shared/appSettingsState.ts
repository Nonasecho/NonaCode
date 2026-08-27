import type {
  AppGeneralSettings,
  AppLanguage,
  AppNetworkProxyMode,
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
  /**
   * 保存网络代理设置：`password` 三态（undefined=保持、null=保持、''=清除、
   * 非空=设置）。
   */
  setNetworkProxy: (
    mode: AppNetworkProxyMode,
    url: string,
    password?: string | null,
  ) => Promise<boolean>;
  retrySettingsMutation: () => void;
  checkForUpdates: () => Promise<boolean>;
  downloadUpdate: () => Promise<boolean>;
  retryUpdateAction: () => void;
  clearFeedback: () => void;
  cancelVisibleWork: () => void;
}
